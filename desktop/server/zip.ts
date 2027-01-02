// A small ZIP reader for the one-click install: the central directory, names, CRC-32, deflate.
// Everything is checked before a byte lands in the install folder: entries that could escape the
// target (.., drive letters, absolute paths), symlinks, names that collide on Windows, and a
// bomb-sized archive. Pure Node, no dependencies.

import { createInflateRaw } from 'node:zlib';
import { closeSync, createReadStream, createWriteStream, mkdirSync, openSync, readSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export interface ZipEntry {
  /** Slash-separated, relative, already cleaned. */
  name: string;
  dir: boolean;
  method: 0 | 8;
  crc: number;
  size: number;
  compressedSize: number;
  /** Offset of the local file header. */
  localOffset: number;
}

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

const EOCD_SIG = 0x06054b50;
const EOCD64_LOCATOR_SIG = 0x07064b50;
const EOCD64_SIG = 0x06064b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const MAX_COMMENT = 0xffff;
/** Uncompressed total above which an archive is refused (the engine zip is around 2 GB). */
export const DEFAULT_MAX_TOTAL_BYTES = 32 * 1024 ** 3;

/** CRC-32 (IEEE) table, the polynomial every zip uses. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Buffer, seed = 0): number {
  let c = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = (CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  return (c ^ 0xffffffff) >>> 0;
}

/** A name as it may appear in a zip: anything that would not stay inside the target folder throws. */
export function cleanEntryName(raw: string): string {
  if (!raw || raw.includes('\0')) throw new ZipError('压缩包里有一个文件名是空的或损坏的');
  const unified = raw.replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) throw new ZipError(`压缩包里有绝对路径的条目，已拒绝：${raw.slice(0, 80)}`);
  const parts = unified.split('/').filter((p) => p !== '' && p !== '.');
  if (!parts.length) throw new ZipError('压缩包里有一个文件名是空的');
  if (parts.some((p) => p === '..')) throw new ZipError(`压缩包里有越出目标文件夹的条目（..），已拒绝：${raw.slice(0, 80)}`);
  return parts.join('/');
}

let gbDecoder: { decode(bytes: Buffer): string } | null = null;

/** Zip names are UTF-8 when bit 11 says so; older Windows tools write GBK instead. */
export function decodeZipName(bytes: Buffer, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      gbDecoder ??= new TextDecoder('gb18030');
      return gbDecoder.decode(bytes);
    } catch {
      return bytes.toString('latin1');
    }
  }
}

interface RawEntry {
  name: Buffer;
  utf8: boolean;
  method: number;
  crc: number;
  size: number;
  compressedSize: number;
  localOffset: number;
  attrs: number;
}

function readRawEntries(file: string): RawEntry[] {
  const fd = openSync(file, 'r');
  try {
    const fileSize = statSync(file).size;
    if (fileSize < 22) throw new ZipError('这个文件太小，不是压缩包');
    const tailStart = Math.max(0, fileSize - (MAX_COMMENT + 22));
    const tail = Buffer.alloc(fileSize - tailStart);
    readSync(fd, tail, 0, tail.length, tailStart);
    // The end-of-central-directory record is found from the back, so a comment holding the signature cannot fool us.
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ZipError('找不到压缩包的目录（文件没下载完，或不是 zip）');
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      // Zip64: a locator sits right before the end record and points at the big one.
      if (eocd < 20 || tail.readUInt32LE(eocd - 20) !== EOCD64_LOCATOR_SIG) throw new ZipError('压缩包目录是 zip64 格式但记录不完整');
      const bigOffset = Number(tail.readBigUInt64LE(eocd - 12));
      const big = Buffer.alloc(56);
      readSync(fd, big, 0, 56, bigOffset);
      if (big.readUInt32LE(0) !== EOCD64_SIG) throw new ZipError('压缩包的 zip64 目录记录损坏');
      count = Number(big.readBigUInt64LE(32));
      cdSize = Number(big.readBigUInt64LE(40));
      cdOffset = Number(big.readBigUInt64LE(48));
    }
    if (!Number.isSafeInteger(cdOffset) || !Number.isSafeInteger(cdSize) || cdOffset + cdSize > fileSize) throw new ZipError('压缩包目录超出了文件范围（文件没下载完）');
    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOffset);
    const entries: RawEntry[] = [];
    let pos = 0;
    for (let n = 0; n < count; n++) {
      if (pos + 46 > cd.length || cd.readUInt32LE(pos) !== CENTRAL_SIG) throw new ZipError('压缩包目录损坏');
      const flags = cd.readUInt16LE(pos + 8);
      const method = cd.readUInt16LE(pos + 10);
      const crc = cd.readUInt32LE(pos + 16);
      let compressedSize = cd.readUInt32LE(pos + 20);
      let size = cd.readUInt32LE(pos + 24);
      const nameLength = cd.readUInt16LE(pos + 28);
      const extraLength = cd.readUInt16LE(pos + 30);
      const commentLength = cd.readUInt16LE(pos + 32);
      let localOffset = cd.readUInt32LE(pos + 42);
      const attrs = cd.readUInt32LE(pos + 38);
      const name = cd.subarray(pos + 46, pos + 46 + nameLength);
      // Zip64 extra: only the fields that were 0xffffffff above are present, in file order.
      let extra = pos + 46 + nameLength;
      const extraEnd = extra + extraLength;
      while (extra + 4 <= extraEnd) {
        const id = cd.readUInt16LE(extra);
        const len = cd.readUInt16LE(extra + 2);
        if (id === 0x0001) {
          let p = extra + 4;
          if (size === 0xffffffff) { size = Number(cd.readBigUInt64LE(p)); p += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = Number(cd.readBigUInt64LE(p)); p += 8; }
          if (localOffset === 0xffffffff) { localOffset = Number(cd.readBigUInt64LE(p)); p += 8; }
        }
        extra += 4 + len;
      }
      entries.push({ name: Buffer.from(name), utf8: (flags & 0x0800) !== 0, method, crc, size, compressedSize, localOffset, attrs });
      pos += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    closeSync(fd);
  }
}

/** Every entry of the archive, validated (names cleaned, nothing that could escape, nothing that collides). */
export function readZipEntries(file: string): ZipEntry[] {
  const raws = readRawEntries(file);
  const seen = new Set<string>();
  return raws.map((raw) => {
    const name = cleanEntryName(decodeZipName(raw.name, raw.utf8));
    const mode = (raw.attrs >>> 16) & 0o170000;
    if (mode === 0o120000) throw new ZipError(`压缩包里有符号链接，已拒绝：${name}`);
    if (raw.method !== 0 && raw.method !== 8) throw new ZipError(`压缩包里用了不认识的压缩方式（${raw.method}）：${name}`);
    const dir = raw.name.toString('latin1').replace(/\\/g, '/').endsWith('/') || (raw.attrs & 0x10) !== 0 || mode === 0o040000;
    // Windows cannot hold two entries that differ only by case: the second would quietly overwrite the first.
    const key = name.toLowerCase();
    if (seen.has(key)) throw new ZipError(`压缩包里有两个只差大小写的同名条目，已拒绝：${name}`);
    seen.add(key);
    return { name, dir, method: raw.method as 0 | 8, crc: raw.crc, size: raw.size, compressedSize: raw.compressedSize, localOffset: raw.localOffset } satisfies ZipEntry;
  });
}

/** The one top-level folder every file lives under, or null when the files sit at the root. */
export function singleTopFolder(entries: ZipEntry[]): string | null {
  const files = entries.filter((e) => !e.dir);
  if (!files.length) return null;
  const first = files[0].name.split('/')[0];
  return files.every((e) => e.name === first || e.name.startsWith(`${first}/`)) ? first : null;
}

export interface ExtractOptions {
  /** Drop this leading folder from every path (the wrapper a release zip is often packed in). */
  stripFolder?: string | null;
  maxTotalBytes?: number;
  onProgress?: (doneBytes: number, totalBytes: number, current: string) => void;
  signal?: AbortSignal;
}

export interface ExtractResult {
  files: number;
  bytes: number;
}

/**
 * Extract into `dest` (which may not exist yet), checking the CRC of every file. Progress is
 * reported by uncompressed bytes. A failing entry leaves what was written so far in `dest`;
 * the caller extracts into a staging folder and moves it into place only on success.
 */
export async function extractZip(file: string, dest: string, opts: ExtractOptions = {}): Promise<ExtractResult> {
  const entries = readZipEntries(file).filter((e) => !(opts.stripFolder && e.dir && e.name === opts.stripFolder));
  const strip = opts.stripFolder ? `${opts.stripFolder}/` : '';
  const stripped = entries.map((e) => ({ ...e, name: strip && e.name.startsWith(strip) ? e.name.slice(strip.length) : e.name }));
  if (stripped.some((e) => !e.name || e.name === '/' || e.name.split('/').includes('..'))) throw new ZipError('压缩包里有一个条目去掉外层文件夹后不再是有效路径');
  const files = stripped.filter((e) => !e.dir);
  const total = files.reduce((sum, e) => sum + e.size, 0);
  if (total > (opts.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES)) throw new ZipError(`解压后要有 ${(total / 1024 ** 3).toFixed(1)} GB，超出了合理范围，已拒绝`);
  mkdirSync(dest, { recursive: true });
  for (const e of stripped.filter((x) => x.dir)) mkdirSync(join(dest, e.name), { recursive: true });
  const fd = openSync(file, 'r');
  let done = 0;
  let filesWritten = 0;
  let lastReport = 0;
  try {
    for (const e of files) {
      opts.signal?.throwIfAborted();
      const target = join(dest, ...e.name.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      // The local header carries its own name/extra lengths, so the data does not start at a fixed offset.
      const head = Buffer.alloc(30);
      readSync(fd, head, 0, 30, e.localOffset);
      if (head.readUInt32LE(0) !== LOCAL_SIG) throw new ZipError(`压缩包里 ${e.name} 的文件头损坏`);
      const dataStart = e.localOffset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      const source = createReadStream(file, { start: dataStart, end: dataStart + e.compressedSize - 1 });
      const checker = new ByteChecker(e);
      const out = createWriteStream(target, { flags: 'w' });
      try {
        if (e.method === 8) await pipeline(source, createInflateRaw(), checker, out, { signal: opts.signal });
        else await pipeline(source, checker, out, { signal: opts.signal });
      } catch (err) {
        if (err instanceof ZipError || opts.signal?.aborted) throw err;
        throw new ZipError(`${e.name} 解压失败：${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
      }
      filesWritten += 1;
      done += e.size;
      if (opts.onProgress && (done === total || Date.now() - lastReport > 150)) {
        lastReport = Date.now();
        opts.onProgress(done, total, e.name);
      }
    }
  } finally {
    closeSync(fd);
  }
  return { files: filesWritten, bytes: done };
}

/** Counts bytes and the CRC of what is inflated, and refuses more bytes than the entry promised. */
class ByteChecker extends Transform {
  private seen = 0;
  private crc = 0;
  constructor(private readonly entry: ZipEntry) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, callback: (err?: Error | null, data?: Buffer) => void): void {
    if (this.seen + chunk.length > this.entry.size) {
      callback(new ZipError(`${this.entry.name} 解压出来比压缩包记录的大，文件可能损坏`));
      return;
    }
    this.crc = crc32(chunk, this.crc);
    this.seen += chunk.length;
    callback(null, chunk);
  }
  override _flush(callback: (err?: Error | null) => void): void {
    if (this.seen !== this.entry.size) callback(new ZipError(`${this.entry.name} 没解压完整（${this.seen} / ${this.entry.size} 字节）`));
    else if (this.crc !== this.entry.crc) callback(new ZipError(`${this.entry.name} 校验不对（CRC），下载的压缩包可能损坏`));
    else callback();
  }
}
