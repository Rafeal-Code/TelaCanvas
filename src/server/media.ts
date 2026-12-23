// Round 10 video playback support: cached poster / low-bitrate proxy clips built with FFmpeg,
// short-lived media grants so the long-lived service key never lands in a URL, and byte-range
// helpers used by the controlled /media endpoint and the surface-mode chunk reader.
// Nothing here accepts an arbitrary local path: every lookup starts from an active project's
// asset id and only resolves files inside that project.
import { execFile } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Asset } from '../core/types';
import { mimeOfExt } from '../core/mime';
import { assetSourcePath, probeImageSize } from './assets';

export type MediaVariant = 'poster' | 'proxy' | 'original';
export type MediaPrepareKind = 'poster' | 'proxy';
/** Round 11: media lookups accept a project asset or an archived candidate take (both project-local). */
export type MediaTargetKind = 'asset' | 'take';

export const MEDIA_GRANT_TTL_MS = 10 * 60 * 1000;
export const MEDIA_CHUNK_MAX = 512 * 1024;
const POSTER_TIMEOUT_MS = 30_000;
const PROXY_TIMEOUT_MS = 180_000;

export interface MediaPrepareItem {
  ok: boolean;
  cached: boolean;
  bytes?: number;
  width?: number;
  height?: number;
  code?: 'not_video' | 'source_missing' | 'ffmpeg_unavailable' | 'ffmpeg_failed';
  error?: string;
}

export interface MediaPrepareResult {
  assetId: string;
  poster?: MediaPrepareItem;
  proxy?: MediaPrepareItem;
}

export interface MediaGrant {
  token: string;
  assetId: string;
  kind: MediaTargetKind;
  variant: MediaVariant;
  projectPath: string;
  expiresAt: number;
}

export interface MediaRunResult {
  code: number;
  stderr: string;
  unavailable?: boolean;
}

export type MediaRun = (cmd: string, args: string[], timeoutMs: number) => Promise<MediaRunResult>;

export interface MediaDeps {
  run?: MediaRun;
  ffmpeg?: string;
  now?: () => number;
}

export function previewsDir(projectDir: string): string {
  const dir = join(projectDir, '.previews');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Asset ids are generated ids, but never trust them as file names. */
function idKey(assetId: string): string {
  return assetId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'asset';
}

export function posterPath(projectDir: string, assetId: string): string {
  return join(projectDir, '.previews', `${idKey(assetId)}-poster.jpg`);
}

export function proxyPath(projectDir: string, assetId: string): string {
  return join(projectDir, '.previews', `${idKey(assetId)}-proxy.mp4`);
}

/** Resolve an asset's file: project-local copies are confined to the project; linked assets point at their original path. */
export function resolveAssetSource(projectDir: string, asset: Asset): string | null {
  return assetSourcePath(projectDir, asset);
}

export function clearAssetPreviews(projectDir: string, assetId: string): void {
  for (const file of [posterPath(projectDir, assetId), proxyPath(projectDir, assetId)]) {
    try {
      rmSync(file, { force: true });
    } catch {
      /* best effort */
    }
  }
}

const defaultRun: MediaRun = (cmd, args, timeoutMs) =>
  new Promise((resolveRun) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 }, (error, _stdout, stderr) => {
      if (!error) {
        resolveRun({ code: 0, stderr: '' });
        return;
      }
      const err = error as NodeJS.ErrnoException & { code?: string | number };
      if (err.code === 'ENOENT') {
        resolveRun({ code: -1, stderr: '', unavailable: true });
        return;
      }
      resolveRun({ code: typeof err.code === 'number' ? err.code : 1, stderr: String(stderr ?? '').split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 240) });
    });
  });

function ffmpegArgs(kind: MediaPrepareKind, source: string, temp: string): string[] {
  const common = ['-v', 'error', '-nostdin', '-y', '-threads', '2'];
  if (kind === 'poster') {
    return [...common, '-ss', '0', '-i', source, '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '4', temp];
  }
  return [
    ...common,
    '-i',
    source,
    '-vf',
    "scale='min(360,iw)':-2",
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '32',
    '-maxrate',
    '800k',
    '-bufsize',
    '1600k',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '48k',
    '-movflags',
    '+faststart',
    temp,
  ];
}

async function buildOne(
  projectDir: string,
  asset: Asset,
  kind: MediaPrepareKind,
  rebuild: boolean,
  deps: MediaDeps,
): Promise<MediaPrepareItem> {
  if (asset.kind !== 'video') return { ok: false, cached: false, code: 'not_video', error: '只有视频素材需要播放预览' };
  const source = resolveAssetSource(projectDir, asset);
  if (!source || !existsSync(source)) return { ok: false, cached: false, code: 'source_missing', error: '原片文件不在工程目录里' };
  previewsDir(projectDir);
  const target = kind === 'poster' ? posterPath(projectDir, asset.id) : proxyPath(projectDir, asset.id);
  const existing = () => {
    try {
      const st = statSync(target);
      return st.isFile() && st.size > 0 ? st.size : 0;
    } catch {
      return 0;
    }
  };
  let force = rebuild;
  if (!force) {
    let size = existing();
    if (size > 0 && asset.linked) {
      // linked originals can change in place: rebuild cached previews when the source is newer
      try {
        if (statSync(source).mtimeMs > statSync(target).mtimeMs) size = 0;
      } catch {
        size = 0;
      }
    }
    if (size === 0) force = true;
    else {
      const item: MediaPrepareItem = { ok: true, cached: true, bytes: size };
      if (kind === 'poster') {
        try {
          const dims = probeImageSize(new Uint8Array(readFileHead(target, 64 * 1024)));
          if (dims) {
            item.width = dims.width;
            item.height = dims.height;
          }
        } catch {
          /* dimensions are optional */
        }
      }
      return item;
    }
  }
  if (force) {
    try {
      rmSync(target, { force: true });
    } catch {
      /* best effort */
    }
  }
  const ext = kind === 'poster' ? '.jpg' : '.mp4';
  const temp = join(projectDir, '.previews', `.tmp-${idKey(asset.id)}-${kind}-${randomBytes(4).toString('hex')}${ext}`);
  const run = deps.run ?? defaultRun;
  const ffmpeg = deps.ffmpeg ?? process.env.STORYDESK_FFMPEG ?? 'ffmpeg';
  let res: MediaRunResult;
  try {
    res = await run(ffmpeg, ffmpegArgs(kind, source, temp), kind === 'poster' ? POSTER_TIMEOUT_MS : PROXY_TIMEOUT_MS);
  } catch (error) {
    res = { code: 1, stderr: error instanceof Error ? error.message.slice(0, 200) : 'FFmpeg 运行失败' };
  }
  if (res.unavailable) {
    rmTemp(temp);
    return { ok: false, cached: false, code: 'ffmpeg_unavailable', error: '这台电脑没有可用的 FFmpeg，无法生成预览' };
  }
  if (res.code !== 0) {
    rmTemp(temp);
    return { ok: false, cached: false, code: 'ffmpeg_failed', error: '视频解码失败，没能生成预览（原片没有改动）' };
  }
  let size = 0;
  try {
    const st = statSync(temp);
    size = st.isFile() ? st.size : 0;
  } catch {
    size = 0;
  }
  if (!size) {
    rmTemp(temp);
    return { ok: false, cached: false, code: 'ffmpeg_failed', error: 'FFmpeg 没有产出预览文件（原片没有改动）' };
  }
  try {
    renameSync(temp, target);
  } catch (error) {
    rmTemp(temp);
    return { ok: false, cached: false, code: 'ffmpeg_failed', error: error instanceof Error ? error.message.slice(0, 160) : '预览文件保存失败' };
  }
  const item: MediaPrepareItem = { ok: true, cached: false, bytes: size };
  if (kind === 'poster') {
    try {
      const dims = probeImageSize(new Uint8Array(readFileHead(target, 64 * 1024)));
      if (dims) {
        item.width = dims.width;
        item.height = dims.height;
      }
    } catch {
      /* dimensions are optional */
    }
  }
  return item;
}

function rmTemp(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    /* best effort */
  }
}

function readFileHead(path: string, maxBytes: number): Buffer {
  const size = Math.min(statSync(path).size, maxBytes);
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(size);
    const read = readSync(fd, buf, 0, size, 0);
    return buf.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

/** Build (or reuse) the poster / proxy files for one video asset. Never touches the original. */
export async function prepareAssetMedia(
  projectDir: string,
  asset: Asset,
  kinds: MediaPrepareKind[],
  opts: { rebuild?: boolean; deps?: MediaDeps } = {},
): Promise<MediaPrepareResult> {
  const out: MediaPrepareResult = { assetId: asset.id };
  const deps = opts.deps ?? {};
  for (const kind of kinds) {
    const item = await buildOne(projectDir, asset, kind, opts.rebuild === true, deps);
    if (kind === 'poster') out.poster = item;
    else out.proxy = item;
  }
  return out;
}

export interface MediaFileInfo {
  absolute: string;
  mime: string;
  size: number;
}

const VIDEO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};

export function mediaMime(path: string): string {
  const ext = extname(path).toLowerCase();
  return VIDEO_MIME[ext] ?? mimeOfExt(ext.slice(1)) ?? 'application/octet-stream';
}

/** Resolve the actual file for a grant. Original = stored/linked source; poster/proxy = cached video preview. */
export function resolveMediaFile(projectDir: string, asset: Asset, variant: MediaVariant): MediaFileInfo | null {
  if (!asset || (asset.kind !== 'video' && asset.kind !== 'image')) return null;
  if (asset.kind === 'image' && variant !== 'original') return null;
  let absolute: string;
  let mime: string;
  if (variant === 'original') {
    const source = resolveAssetSource(projectDir, asset);
    if (!source) return null;
    absolute = source;
    mime = mediaMime(source);
  } else if (variant === 'poster') {
    absolute = posterPath(projectDir, asset.id);
    mime = 'image/jpeg';
  } else {
    absolute = proxyPath(projectDir, asset.id);
    mime = 'video/mp4';
  }
  try {
    const st = statSync(absolute);
    if (!st.isFile() || st.size <= 0) return null;
    return { absolute, mime, size: st.size };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Short-lived grants
// ---------------------------------------------------------------------------

export class MediaGrants {
  private grants = new Map<string, MediaGrant>();
  private now: () => number;
  private ttl: number;

  constructor(opts: { now?: () => number; ttlMs?: number } = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.ttl = opts.ttlMs ?? MEDIA_GRANT_TTL_MS;
  }

  private prune(): void {
    const now = this.now();
    for (const [token, grant] of this.grants) {
      if (grant.expiresAt <= now) this.grants.delete(token);
    }
  }

  issue(assetId: string, variant: MediaVariant, projectPath: string, kind: MediaTargetKind = 'asset', ttlMs?: number): MediaGrant {
    this.prune();
    // keep the map bounded even under rapid grant churn
    if (this.grants.size > 512) {
      const first = this.grants.keys().next().value;
      if (first) this.grants.delete(first);
    }
    const token = randomBytes(24).toString('base64url');
    const grant: MediaGrant = { token, assetId, kind, variant, projectPath, expiresAt: this.now() + (ttlMs ?? this.ttl) };
    this.grants.set(token, grant);
    return grant;
  }

  resolve(token: string): MediaGrant | null {
    this.prune();
    return this.grants.get(token) ?? null;
  }

  clear(): void {
    this.grants.clear();
  }
}

// ---------------------------------------------------------------------------
// Byte ranges and chunk reads
// ---------------------------------------------------------------------------

export type ParsedRange = { kind: 'none' } | { kind: 'range'; start: number; end: number } | { kind: 'unsatisfiable' };

export function parseRangeHeader(header: string | undefined, size: number): ParsedRange {
  if (!header || size <= 0) return { kind: 'none' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return { kind: 'none' };
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { kind: 'unsatisfiable' };
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return { kind: 'unsatisfiable' };
    return { kind: 'range', start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isFinite(start) || start >= size) return { kind: 'unsatisfiable' };
  const end = rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1;
  if (!Number.isFinite(end) || end < start) return { kind: 'unsatisfiable' };
  return { kind: 'range', start, end };
}

export interface MediaChunk {
  ok: boolean;
  dataBase64?: string;
  total?: number;
  nextOffset?: number;
  eof?: boolean;
  error?: string;
}

/** Surface fallback: read a bounded slice of a poster/proxy cache file (never the original). */
export function readMediaChunk(projectDir: string, asset: Asset, variant: 'poster' | 'proxy', offset: number, length?: number): MediaChunk {
  if ((variant as string) !== 'poster' && (variant as string) !== 'proxy') return { ok: false, error: '原片不能整段传给面板' };
  const info = resolveMediaFile(projectDir, asset, variant);
  if (!info) return { ok: false, error: '预览文件还没生成' };
  const start = Math.max(0, Math.floor(Number(offset) || 0));
  if (start > info.size) return { ok: false, error: '读取位置超出文件末尾' };
  const want = Math.max(1, Math.min(Math.floor(Number(length) || MEDIA_CHUNK_MAX), MEDIA_CHUNK_MAX));
  const count = Math.min(want, info.size - start);
  const buf = Buffer.alloc(count);
  const fd = openSync(info.absolute, 'r');
  try {
    if (count > 0) readSync(fd, buf, 0, count, start);
  } finally {
    closeSync(fd);
  }
  const nextOffset = start + count;
  return { ok: true, dataBase64: buf.toString('base64'), total: info.size, nextOffset, eof: nextOffset >= info.size };
}
