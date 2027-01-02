// The zip reader against archives built here byte by byte: store and deflate, zip64, names in
// UTF-8 and GBK, and everything that must be refused before a file lands in an install folder.

import { afterEach, describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanEntryName, crc32, decodeZipName, extractZip, readZipEntries, singleTopFolder, ZipError } from './zip';
import { tempDir } from './testing';

interface Spec {
  name: string | Buffer;
  data?: Buffer;
  deflate?: boolean;
  dir?: boolean;
  /** Unix mode in the high external-attrs word (0o120777 = symlink). */
  mode?: number;
  /** Write 0xffffffff sizes plus a zip64 extra field, and the zip64 end records. */
  zip64?: boolean;
}

/** Enough of the zip format to exercise the reader: local headers, central directory, end record. */
function buildZip(specs: Spec[], opts: { zip64?: boolean; comment?: string } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  const offsets: number[] = [];
  let pos = 0;
  for (const spec of specs) {
    const name = Buffer.isBuffer(spec.name) ? spec.name : Buffer.from(spec.name, 'utf8');
    const raw = spec.data ?? Buffer.alloc(0);
    const data = spec.deflate ? deflateRawSync(raw) : raw;
    const method = spec.deflate ? 8 : 0;
    const crc = crc32(raw);
    offsets.push(pos);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(spec.name instanceof Buffer ? 0 : 0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);
    pos += 30 + name.length + data.length;

    const big = !!opts.zip64 || !!spec.zip64;
    const ownOffset = offsets[offsets.length - 1]!;
    const extra = big ? Buffer.concat([(() => { const b = Buffer.alloc(4); b.writeUInt16LE(0x0001, 0); b.writeUInt16LE(24, 2); return b; })(), (() => { const b = Buffer.alloc(24); b.writeBigUInt64LE(BigInt(raw.length), 0); b.writeBigUInt64LE(BigInt(data.length), 8); b.writeBigUInt64LE(BigInt(ownOffset), 16); return b; })()]) : Buffer.alloc(0);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(spec.name instanceof Buffer ? 0 : 0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(big ? 0xffffffff : data.length, 20);
    central.writeUInt32LE(big ? 0xffffffff : raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((((spec.mode ?? (spec.dir ? 0o040755 : 0o100644)) << 16) | (spec.dir ? 0x10 : 0)) >>> 0, 38);
    central.writeUInt32LE(big ? 0xffffffff : ownOffset, 42);
    centrals.push(central, name, extra);
  }
  const cd = Buffer.concat(centrals);
  const localPart = Buffer.concat(locals);
  const comment = Buffer.from(opts.comment ?? '', 'utf8');
  if (opts.zip64) {
    const eocd64 = Buffer.alloc(56);
    eocd64.writeUInt32LE(0x06064b50, 0);
    eocd64.writeBigUInt64LE(44n, 4);
    eocd64.writeUInt16LE(45, 12);
    eocd64.writeUInt16LE(45, 14);
    eocd64.writeBigUInt64LE(BigInt(specs.length), 24);
    eocd64.writeBigUInt64LE(BigInt(specs.length), 32);
    eocd64.writeBigUInt64LE(BigInt(cd.length), 40);
    eocd64.writeBigUInt64LE(BigInt(localPart.length), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(localPart.length + cd.length), 8);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0xffff, 8);
    eocd.writeUInt16LE(0xffff, 10);
    eocd.writeUInt32LE(0xffffffff, 12);
    eocd.writeUInt32LE(0xffffffff, 16);
    return Buffer.concat([localPart, cd, eocd64, locator, eocd, comment]);
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(specs.length, 8);
  eocd.writeUInt16LE(specs.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  eocd.writeUInt16LE(comment.length, 20);
  return Buffer.concat([localPart, cd, eocd, comment]);
}

const dirs: string[] = [];
const work = (name: string) => {
  const d = tempDir(`telacanvas-zip-${name}`);
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const write = (dir: string, zip: Buffer) => {
  const file = join(dir, 'archive.zip');
  writeFileSync(file, zip);
  return file;
};

describe('zip names', () => {
  it('cleans separators and refuses anything that would leave the target folder', () => {
    expect(cleanEntryName('bin\\tela.exe')).toBe('bin/tela.exe');
    expect(cleanEntryName('./a/./b/')).toBe('a/b');
    expect(() => cleanEntryName('../evil.txt')).toThrow(ZipError);
    expect(() => cleanEntryName('bin/../../evil.txt')).toThrow(ZipError);
    expect(() => cleanEntryName('C:\\evil.txt')).toThrow(ZipError);
    expect(() => cleanEntryName('/etc/passwd')).toThrow(ZipError);
    expect(() => cleanEntryName('a\0b')).toThrow(ZipError);
    expect(() => cleanEntryName('/')).toThrow(ZipError);
  });

  it('reads UTF-8 names when flagged, and falls back to GBK for archives from older Windows tools', () => {
    const utf8 = Buffer.from('启动Tela创作中台.bat', 'utf8');
    expect(decodeZipName(utf8, true)).toBe('启动Tela创作中台.bat');
    // Not valid UTF-8, no flag: the GBK bytes of 启动.
    const gbk = Buffer.from([0xc6, 0xf4, 0xb6, 0xaf]);
    expect(decodeZipName(gbk, false)).toBe('启动');
    expect(() => decodeZipName(gbk, true)).toThrow();
    expect(decodeZipName(Buffer.from('plain.txt'), false)).toBe('plain.txt');
  });
});

describe('readZipEntries', () => {
  it('lists stored and deflated files with sizes, CRC and offsets, and marks folders', () => {
    const dir = work('list');
    const file = write(dir, buildZip([
      { name: 'tela-0.6.3/', dir: true },
      { name: 'tela-0.6.3/bin/tela.exe', data: Buffer.from('MZ fake engine'), deflate: true },
      { name: 'tela-0.6.3/presets/readme.txt', data: Buffer.from('hello') },
    ], { comment: 'made by the test' }));
    const entries = readZipEntries(file);
    expect(entries.map((e) => [e.name, e.dir, e.method, e.size])).toEqual([
      ['tela-0.6.3', true, 0, 0],
      ['tela-0.6.3/bin/tela.exe', false, 8, 14],
      ['tela-0.6.3/presets/readme.txt', false, 0, 5],
    ]);
    expect(entries[1]!.crc).toBe(crc32(Buffer.from('MZ fake engine')));
    expect(singleTopFolder(entries)).toBe('tela-0.6.3');
  });

  it('reads a zip64 directory (0xffffffff sizes plus extra fields and the big end records)', () => {
    const dir = work('zip64');
    const file = write(dir, buildZip([{ name: 'bin/big.bin', data: Buffer.alloc(5000, 7), deflate: true }, { name: 'a.txt', data: Buffer.from('a') }], { zip64: true }));
    const entries = readZipEntries(file);
    expect(entries.map((e) => [e.name, e.size, e.compressedSize])).toEqual([['bin/big.bin', 5000, entries[0]!.compressedSize], ['a.txt', 1, 1]]);
    expect(entries[1]!.localOffset).toBeGreaterThan(0);
  });

  it('refuses traversal entries, symlinks, unknown methods and case-colliding names', () => {
    const dir = work('refuse');
    expect(() => readZipEntries(write(dir, buildZip([{ name: '../evil.txt', data: Buffer.from('x') }])))).toThrow(/越出目标文件夹/);
    expect(() => readZipEntries(write(dir, buildZip([{ name: 'link', data: Buffer.from('x'), mode: 0o120777 }])))).toThrow(/符号链接/);
    expect(() => readZipEntries(write(dir, buildZip([{ name: 'bin/tela.exe', data: Buffer.from('MZ'), deflate: true }, { name: 'Bin/TELA.EXE', data: Buffer.from('MZ') }])))).toThrow(/只差大小写/);
    const bad = buildZip([{ name: 'a.txt', data: Buffer.from('a') }]);
    bad.writeUInt16LE(99, 30 + 5 + 1 + 10); // central directory starts after the local record; method is at +10
    expect(() => readZipEntries(write(dir, bad))).toThrow(/不认识的压缩方式/);
  });

  it('says so when the file is truncated or not a zip at all', () => {
    const dir = work('broken');
    const whole = buildZip([{ name: 'a.txt', data: Buffer.from('a') }]);
    const cut = write(dir, whole.subarray(0, whole.length - 10));
    expect(() => readZipEntries(cut)).toThrow(/找不到压缩包的目录/);
    const junk = join(dir, 'junk.zip');
    writeFileSync(junk, '<html>Not Found</html>');
    expect(() => readZipEntries(junk)).toThrow(ZipError);
  });
});

describe('extractZip', () => {
  it('extracts deflated and stored files with the right bytes, drops the wrapper folder and reports progress', async () => {
    const dir = work('extract');
    const payload = Buffer.alloc(200_000);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 31) & 0xff;
    const file = write(dir, buildZip([
      { name: 'Tela-H3-Studio-0.5.9/', dir: true },
      { name: 'Tela-H3-Studio-0.5.9/studio/', dir: true },
      { name: 'Tela-H3-Studio-0.5.9/studio/app.py', data: Buffer.from('print("studio")\n') },
      { name: 'Tela-H3-Studio-0.5.9/studio/static/big.css', data: payload, deflate: true },
      { name: 'Tela-H3-Studio-0.5.9/run_tela.py', data: Buffer.from('import studio.app\n') },
      { name: 'Tela-H3-Studio-0.5.9/启动Tela创作中台.bat', data: Buffer.from('@echo off\r\n') },
    ]));
    const dest = join(dir, 'out');
    const reports: number[] = [];
    const result = await extractZip(file, dest, { stripFolder: singleTopFolder(readZipEntries(file))!, onProgress: (done) => reports.push(done) });
    // 16 (app.py) + 18 (run_tela.py) + 11 (the .bat) + the big style sheet
    expect(result).toEqual({ files: 4, bytes: payload.length + 45 });
    expect(readFileSync(join(dest, 'studio', 'app.py'), 'utf8')).toBe('print("studio")\n');
    expect(readFileSync(join(dest, 'studio', 'static', 'big.css')).equals(payload)).toBe(true);
    expect(existsSync(join(dest, 'run_tela.py'))).toBe(true);
    expect(existsSync(join(dest, '启动Tela创作中台.bat'))).toBe(true);
    expect(existsSync(join(dest, 'Tela-H3-Studio-0.5.9'))).toBe(false);
    expect(reports[reports.length - 1]).toBe(result.bytes);
  });

  it('stops on a corrupt member (CRC) and leaves the earlier files on disk', async () => {
    const dir = work('crc');
    const zip = buildZip([{ name: 'a.txt', data: Buffer.from('first') }, { name: 'b.txt', data: Buffer.from('second'), deflate: true }]);
    // Flip one byte of the deflated payload of b.txt: the inflated bytes no longer match their CRC.
    const bOffset = 30 + 5 + 5 + 30 + 5;
    zip[bOffset + 2] ^= 0x01;
    const file = write(dir, zip);
    await expect(extractZip(file, join(dir, 'out'))).rejects.toThrow(ZipError);
    expect(existsSync(join(dir, 'out', 'a.txt'))).toBe(true);
  });

  it('honours an abort signal between files and refuses an archive that would inflate past the limit', async () => {
    const dir = work('abort');
    const file = write(dir, buildZip([{ name: 'a.txt', data: Buffer.from('a') }, { name: 'b.txt', data: Buffer.from('b') }, { name: 'c.txt', data: Buffer.from('c') }]));
    const controller = new AbortController();
    controller.abort();
    await expect(extractZip(file, join(dir, 'out'), { signal: controller.signal })).rejects.toThrow();
    expect(existsSync(join(dir, 'out', 'a.txt'))).toBe(false);
    mkdirSync(join(dir, 'out'), { recursive: true });
    await expect(extractZip(file, join(dir, 'out'), { maxTotalBytes: 2 })).rejects.toThrow(/超出了合理范围/);
  });
});
