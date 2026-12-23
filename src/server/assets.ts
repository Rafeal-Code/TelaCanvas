// Asset files: server-side import, chunked upload from the panel, base64 read-back with a cap,
// dimension probing for common image formats in pure JS, and trash on remove.
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { newId } from '../core/ids';
import type { Asset, AssetKind } from '../core/types';
import { asciiSlug } from './env';

export const MAX_READ_BYTES = 64 * 1024 * 1024; // base64 read-back cap (large AI images can exceed 8 MB)
export const MAX_CHUNK_BYTES = 512 * 1024; // panel upload chunk size
const TEXT_EXCERPT_CHARS = 4000;

const KIND_BY_EXT: Record<string, AssetKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', bmp: 'image', avif: 'image',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', m4a: 'audio',
  md: 'text', txt: 'text', json: 'text', csv: 'text', srt: 'text', ass: 'text',
};

export function kindOf(name: string): AssetKind | null {
  return KIND_BY_EXT[extname(name).slice(1).toLowerCase()] ?? null;
}

export function unsupportedMessage(name: string): string {
  return `不支持的文件类型「${extname(name) || basename(name)}」——支持图片 png/jpg/webp/gif/bmp/avif、视频 mp4/mov/webm/mkv、音频 mp3/wav/ogg/flac/m4a、文本 md/txt/json/csv/srt/ass`;
}

/** `<id8>-<ascii-slug>.<ext>` — original name may be Chinese, the file on disk never is. */
export function assetFileName(id: string, originalName: string): string {
  const ext = extname(originalName).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const base = asciiSlug(basename(originalName, extname(originalName)), 'file');
  return `${id.slice(-8)}-${base}.${ext}`;
}

// ---------------------------------------------------------------------------
// Dimension probing (pure JS, headers only — no decoding)
// ---------------------------------------------------------------------------

export interface Dimensions {
  width: number;
  height: number;
}

export function probeImageSize(bytes: Uint8Array): Dimensions | null {
  try {
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }
    if (bytes.length >= 30 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) };
    }
    if (bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return probeWebp(bytes);
    }
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      return probeJpeg(bytes);
    }
  } catch {
    return null;
  }
  return null;
}

function probeWebp(bytes: Uint8Array): Dimensions | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const format = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (format === 'VP8 ' && bytes.length >= 30) return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  if (format === 'VP8L' && bytes.length >= 25) {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (format === 'VP8X' && bytes.length >= 30) {
    return { width: (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1, height: (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1 };
  }
  return null;
}

function probeJpeg(bytes: Uint8Array): Dimensions | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) { at++; continue; }
    const marker = bytes[at + 1];
    // SOF0..SOF15 minus DHT/JPG/DAC
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    const size = (bytes[at + 2] << 8) | bytes[at + 3];
    at += 2 + size;
  }
  return null;
}

/** Text assets keep their first 4k chars on the record so the agent never needs to open the file. */
export function textExcerpt(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, TEXT_EXCERPT_CHARS * 4));
  return text.slice(0, TEXT_EXCERPT_CHARS);
}

// ---------------------------------------------------------------------------
// Building asset records
// ---------------------------------------------------------------------------

export interface AssetWithFile {
  asset: Asset;
  /** absolute path of the stored file */
  absolute: string;
}

export function storeFile(projectDir: string, sourcePath: string, id: string): AssetWithFile {
  const name = basename(sourcePath);
  const kind = kindOf(name);
  if (!kind) throw new Error(unsupportedMessage(name));
  const file = assetFileName(id, name);
  const dir = assetsDir(projectDir);
  const target = join(dir, file);
  copyFileSync(sourcePath, target);
  const bytes = statSync(target).size;
  const asset = finishAsset(id, name, file, kind, bytes, () => readSome(target));
  if (kind === 'video') applyVideoMeta(asset, target);
  return { asset, absolute: target };
}

export function storeBytes(projectDir: string, originalName: string, bytes: Uint8Array, id: string): AssetWithFile {
  const kind = kindOf(originalName);
  if (!kind) throw new Error(unsupportedMessage(originalName));
  const file = assetFileName(id, originalName);
  const target = join(assetsDir(projectDir), file);
  writeFileSync(target, bytes);
  const asset = finishAsset(id, basename(originalName), file, kind, bytes.length, () => bytes);
  if (kind === 'video') applyVideoMeta(asset, target);
  return { asset, absolute: target };
}

/**
 * Direct reference: record the original file in place (no copy into the project). The original
 * stays where it is; removing the asset later only drops the reference.
 */
export function linkFile(sourcePath: string, id: string): AssetWithFile {
  const abs = resolve(sourcePath);
  let st;
  try {
    st = statSync(abs);
  } catch {
    throw new Error('文件不存在');
  }
  if (!st.isFile()) throw new Error('只能引用文件，不能直接引用文件夹');
  const name = basename(abs);
  const kind = kindOf(name);
  if (!kind) throw new Error(unsupportedMessage(name));
  const asset: Asset = { id, file: abs, name, kind, label: '', tags: [], bytes: st.size, linked: true };
  if (kind === 'image') {
    const dims = probeImageSize(readSome(abs));
    if (dims && dims.width > 0 && dims.height > 0) {
      asset.width = dims.width;
      asset.height = dims.height;
    }
  }
  if (kind === 'text') asset.text = textExcerpt(readSome(abs));
  if (kind === 'video') applyVideoMeta(asset, abs);
  return { asset, absolute: abs };
}

/** Copy a linked asset's original into the project's assets folder, returning the copied record. */
export function copyAssetIntoProject(projectDir: string, asset: Asset): Asset {
  if (!asset.linked) return asset;
  const source = assetSourcePath(projectDir, asset);
  if (!source || !existsSync(source)) throw new Error('原文件已不在，无法复制进工程');
  const file = assetFileName(asset.id, asset.name || basename(asset.file));
  const target = join(assetsDir(projectDir), file);
  copyFileSync(source, target);
  const bytes = statSync(target).size;
  if (!bytes) throw new Error('复制进工程失败：目标文件为空');
  const { linked: _linked, ...rest } = asset;
  return { ...rest, file: `assets/${file}`, bytes };
}

/** Resolve a project-local or linked (absolute) asset file to its real path. */
export function assetSourcePath(projectDir: string, asset: Pick<Asset, 'file' | 'linked'>): string | null {
  if (!asset.file) return null;
  if (asset.linked) return isAbsolute(asset.file) ? resolve(asset.file) : null;
  const root = resolve(projectDir);
  // normalize Windows separators on POSIX too so '..\\file' can never bypass the confinement check
  const abs = resolve(root, asset.file.replace(/\\/g, '/'));
  if (abs !== root && !abs.startsWith(root + sep)) return null;
  return abs;
}

export function assetFileAvailable(projectDir: string, asset: Pick<Asset, 'file' | 'linked'>): boolean {
  const path = assetSourcePath(projectDir, asset);
  if (!path) return false;
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Resolve a path frozen into a render input/take (relative to project or absolute linked original). */
export function resolveFrozenSourcePath(projectDir: string, file: string): string | null {
  if (!file) return null;
  if (isAbsolute(file)) return resolve(file);
  const root = resolve(projectDir);
  const abs = resolve(root, file.replace(/\\/g, '/'));
  if (abs === root || !abs.startsWith(root + sep)) return null;
  return abs;
}

/** Open the Windows native picker (files or one folder) and return the chosen absolute paths. */
export function pickNativePaths(kind: 'files' | 'folder'): Promise<string[]> {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('当前系统不能打开本机文件选择框，请直接粘贴文件或文件夹路径'));
  }
  const script =
    kind === 'folder'
      ? [
          'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
          '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
          "$d.Description = '选择要直接引用的素材文件夹（不会复制文件）'",
          "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { @($d.SelectedPath) | ConvertTo-Json -Compress }",
        ].join('; ')
      : [
          'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
          '$d = New-Object System.Windows.Forms.OpenFileDialog',
          '$d.Multiselect = $true',
          "$d.Title = '选择要直接引用的素材文件（不会复制文件）'",
          "$d.Filter = '支持的素材|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.avif;*.mp4;*.mov;*.webm;*.mkv;*.mp3;*.wav;*.ogg;*.flac;*.m4a;*.md;*.txt;*.json;*.csv;*.srt;*.ass|所有文件|*.*'",
          'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { @($d.FileNames) | ConvertTo-Json -Compress }',
        ].join('; ');
  return new Promise((resolvePaths, rejectPaths) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`],
      { timeout: 300_000, windowsHide: false, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        if (error) {
          rejectPaths(new Error('没能打开本机文件选择框，请直接粘贴文件或文件夹路径'));
          return;
        }
        const text = String(stdout ?? '').replace(/^\uFEFF/, '').trim();
        if (!text) {
          resolvePaths([]);
          return;
        }
        try {
          const parsed = JSON.parse(text);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          resolvePaths(list.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()));
        } catch {
          resolvePaths(text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
        }
      },
    );
  });
}

/** Video dimensions and duration come from ffprobe (header-only, fast); missing ffprobe just leaves them empty. */
export function probeVideoMeta(path: string): { width?: number; height?: number; duration?: number } {
  try {
    const ffprobe = process.env.STORYDESK_FFPROBE || 'ffprobe';
    const out = execFileSync(
      ffprobe,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', path],
      { timeout: 4000, windowsHide: true, maxBuffer: 256 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const parsed = JSON.parse(String(out)) as { streams?: { width?: unknown; height?: unknown }[]; format?: { duration?: unknown } };
    const stream = parsed.streams?.[0] ?? {};
    const width = Number(stream.width);
    const height = Number(stream.height);
    const duration = Number(parsed.format?.duration);
    const meta: { width?: number; height?: number; duration?: number } = {};
    if (Number.isFinite(width) && width > 0) meta.width = Math.round(width);
    if (Number.isFinite(height) && height > 0) meta.height = Math.round(height);
    if (Number.isFinite(duration) && duration > 0) meta.duration = Math.round(duration * 1000) / 1000;
    return meta;
  } catch {
    return {};
  }
}

function applyVideoMeta(asset: Asset, path: string): void {
  const meta = probeVideoMeta(path);
  if (meta.width) asset.width = meta.width;
  if (meta.height) asset.height = meta.height;
  if (meta.duration) asset.duration = meta.duration;
}

function finishAsset(id: string, name: string, file: string, kind: AssetKind, bytes: number, read: () => Uint8Array): Asset {
  const asset: Asset = { id, file: `assets/${file}`, name, kind, label: '', tags: [], bytes };
  if (kind === 'image') {
    const dims = probeImageSize(read());
    if (dims && dims.width > 0 && dims.height > 0) {
      asset.width = dims.width;
      asset.height = dims.height;
    }
  }
  if (kind === 'text') {
    asset.text = textExcerpt(read());
  }
  return asset;
}

/** Header bytes are enough for the dimension probe — never read a whole file into memory. */
function readSome(path: string): Uint8Array {
  const size = statSync(path).size;
  const max = 1024 * 1024;
  if (size <= max) return new Uint8Array(readFileSync(path));
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(max);
    const read = readSync(fd, buf, 0, max, 0);
    return new Uint8Array(buf.subarray(0, read));
  } finally {
    closeSync(fd);
  }
}

export function assetsDir(projectDir: string): string {
  const dir = join(projectDir, 'assets');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function trashDir(projectDir: string): string {
  const dir = join(projectDir, '.trash');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Move the file of an asset into <project>/.trash (never hard-delete user media; linked assets are left in place). */
export function trashAssetFile(projectDir: string, asset: Asset): void {
  if (asset.linked) return;
  const file = resolve(projectDir, asset.file);
  if (!existsSync(file)) return;
  const target = join(trashDir(projectDir), `${Date.now()}-${basename(file)}`);
  try {
    renameSync(file, target);
  } catch {
    try {
      copyFileSync(file, target);
      unlinkSync(file);
    } catch {
      /* keep going — the record is already gone */
    }
  }
}

/** Absolute path of an asset's file, for agent tools and the pipeline export. */
export function assetAbsolutePath(projectDir: string, asset: Asset): string {
  return assetSourcePath(projectDir, asset) ?? join(projectDir, asset.file);
}

export function readAssetBase64(projectDir: string, asset: Asset): { dataBase64: string } | { tooLarge: true } {
  const file = assetSourcePath(projectDir, asset);
  if (!file) throw new Error(`素材文件路径无效：${asset.label || asset.name}`);
  if (!existsSync(file)) {
    throw new Error(asset.linked ? `原文件已不在：${asset.label || asset.name}（可能被移动或删除）` : `素材文件已丢失：${asset.file}`);
  }
  const size = statSync(file).size;
  if (size > MAX_READ_BYTES) return { tooLarge: true };
  return { dataBase64: readFileSync(file).toString('base64') };
}

// ---------------------------------------------------------------------------
// Chunked upload (panel file picker → server tmp file)
// ---------------------------------------------------------------------------

export interface Upload {
  id: string;
  name: string;
  size: number;
  tmpPath: string;
  received: number;
  projectDir: string;
  /** wall clock when the upload session was opened; swept away after a day */
  startedAt: number;
}

const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

export class UploadManager {
  private uploads = new Map<string, Upload>();

  /** Drop upload sessions older than a day and unlink their tmp files (abandoned uploads). */
  private sweep(now: number = Date.now()): void {
    for (const [id, upload] of this.uploads) {
      if (now - upload.startedAt <= UPLOAD_TTL_MS) continue;
      try {
        rmSync(upload.tmpPath, { force: true });
      } catch {
        /* the tmp file may already be gone */
      }
      this.uploads.delete(id);
    }
  }

  begin(projectDir: string, name: string, size: number): string {
    this.sweep();
    if (!kindOf(name)) throw new Error(unsupportedMessage(name));
    const id = randomBytes(8).toString('hex');
    this.uploads.set(id, {
      id,
      name,
      size: Math.max(0, Math.round(size)),
      tmpPath: join(assetsDir(projectDir), `.tmp-${id}`),
      received: 0,
      projectDir,
      startedAt: Date.now(),
    });
    if (existsSync(this.uploads.get(id)!.tmpPath)) unlinkSync(this.uploads.get(id)!.tmpPath);
    return id;
  }

  chunk(uploadId: string, offset: number, dataBase64: string): number {
    this.sweep();
    const upload = this.uploads.get(uploadId);
    if (!upload) throw new Error(`上传会话不存在或已过期：${uploadId}`);
    const data = Buffer.from(dataBase64, 'base64');
    if (data.length > MAX_CHUNK_BYTES) throw new Error(`分片过大（${data.length} 字节，上限 ${MAX_CHUNK_BYTES}）`);
    if (offset !== upload.received) throw new Error(`分片不连续：期望偏移 ${upload.received}，收到 ${offset}`);
    if (upload.received === 0) writeFileSync(upload.tmpPath, data);
    else appendFileSync(upload.tmpPath, data);
    upload.received += data.length;
    return upload.received;
  }

  finish(uploadId: string): AssetWithFile {
    this.sweep();
    const upload = this.uploads.get(uploadId);
    if (!upload) throw new Error(`上传会话不存在或已过期：${uploadId}`);
    if (upload.size && upload.received !== upload.size) {
      throw new Error(`上传不完整：收到 ${upload.received} / ${upload.size} 字节`);
    }
    // zero chunks with size 0 is a legal empty file (e.g. an empty .md marker)
    const bytes = upload.received === 0 && !existsSync(upload.tmpPath) ? new Uint8Array(0) : new Uint8Array(readFileSync(upload.tmpPath));
    const id = newId('asset');
    const { asset, absolute } = storeBytes(upload.projectDir, upload.name, bytes, id);
    try {
      if (existsSync(upload.tmpPath)) unlinkSync(upload.tmpPath);
    } catch {
      /* best effort */
    }
    this.uploads.delete(uploadId);
    return { asset, absolute };
  }

  abort(uploadId: string): void {
    const upload = this.uploads.get(uploadId);
    if (!upload) return;
    try {
      rmSync(upload.tmpPath, { force: true });
    } catch {
      /* best effort */
    }
    this.uploads.delete(uploadId);
  }

  /** Forget uploads of a closed project (tmp files stay until the next begin reuses the name). */
  forgetProject(projectDir: string): void {
    for (const [id, upload] of this.uploads) {
      if (upload.projectDir === projectDir) this.uploads.delete(id);
    }
  }
}
