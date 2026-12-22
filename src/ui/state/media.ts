// Round 10 video playback layer for the panel.
//   - Cards ask only for a cached poster; media bytes are requested after a click.
//   - Full-page HTTP plays the original through the controlled /media endpoint (Range/206).
//   - Surface mode probes direct localhost media first; when the host blocks it, playback falls
//     back to a small FFmpeg proxy fetched in bounded RPC chunks, with an "打开原片" entry.
//   - One player is active at a time, and switching the selected shot stops/unloads players and
//     revokes blob URLs so repeated reviews do not accumulate memory.
import { effect, signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { Asset } from '../../core/types';
import { call } from '../lib/transport';
import { S } from './state';

export interface MediaPrepareItem {
  ok: boolean;
  cached: boolean;
  bytes?: number;
  width?: number;
  height?: number;
  code?: string;
  error?: string;
}

export interface MediaPrepareResult {
  assetId: string;
  takeId?: string;
  poster?: MediaPrepareItem;
  proxy?: MediaPrepareItem;
}

export interface MediaGrant {
  url: string;
  token: string;
  expiresAt: number;
  variant: string;
  bytes: number;
  takeId?: string;
}

/** Round 11: video playback also covers archived candidate takes, not only project assets. */
export type MediaTargetKind = 'asset' | 'take';

export interface MediaErrorInfo {
  code: string;
  message: string;
  sourceMissing: boolean;
}

export type PosterState =
  | { status: 'loading' }
  | { status: 'ready'; url: string; width?: number; height?: number }
  | { status: 'failed'; error: MediaErrorInfo };

export interface VideoSource {
  url: string;
  variant: 'original' | 'proxy';
  blobUrl?: string;
  release: () => void;
}

export interface LoadVideoResult {
  ok: boolean;
  source?: VideoSource;
  error?: MediaErrorInfo;
}

/** Bumps when a poster is rebuilt so open cards re-request it. */
export const mediaRevision = signal(0);

/** Bumps on shot switch: mounted players stop, unload their <video> and revoke blob URLs. */
export const mediaEpoch = signal(0);

const CHUNK_LIMIT = 512 * 1024;
const MAX_PROXY_BYTES = 96 * 1024 * 1024;

function isDirectUrl(url: string): boolean {
  return url.startsWith('data:') || url.startsWith('blob:');
}

function mode(): string {
  return S.transport?.mode ?? 'http';
}

// ---------------------------------------------------------------------------
// Direct-media capability (surface mode)
// ---------------------------------------------------------------------------

let directProbe: { key: string; value: Promise<boolean> } | null = null;

function probeKey(): string {
  const url = S.boot.value?.webUrl ?? location.origin;
  return `${mode()}|${url}`;
}

async function probeDirect(url: string): Promise<boolean> {
  if (isDirectUrl(url)) return true;
  if (mode() !== 'surface') return true;
  const key = probeKey();
  if (directProbe && directProbe.key === key) return directProbe.value;
  const value = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const res = await fetch(url, { method: 'HEAD', signal: controller.signal, cache: 'no-store' });
      clearTimeout(timer);
      return res.status > 0;
    } catch {
      return false;
    }
  })();
  directProbe = { key, value };
  return value;
}

/** Tests can reset the cached capability probe after changing host restrictions. */
export function resetDirectMediaProbe(): void {
  directProbe = null;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export function describeMediaError(code: string | undefined, message?: string): MediaErrorInfo {
  if (code === 'source_missing' || /原片文件已不在|找不到原片/.test(message ?? '')) {
    return { code: 'source_missing', message: '原片文件已不在工程目录里', sourceMissing: true };
  }
  if (code === 'ffmpeg_unavailable') {
    return { code, message: message || '这台电脑没有可用的 FFmpeg，无法生成代理片；原片已保存。', sourceMissing: false };
  }
  if (code === 'ffmpeg_failed') {
    return { code, message: message || '视频解码失败，没能生成预览（原片没有改动）。', sourceMissing: false };
  }
  if (code === 'unauthorized') {
    return { code, message: '媒体授权已过期，请重新播放。', sourceMissing: false };
  }
  if (code === 'network') {
    return { code, message: '连接本机媒体服务失败。', sourceMissing: false };
  }
  return { code: code || 'preview_failed', message: message || '预览没能加载（原片没有改动）。', sourceMissing: false };
}

export function mediaErrorFrom(e: unknown): MediaErrorInfo {
  const err = e as { code?: string; message?: string };
  const message = typeof err?.message === 'string' ? err.message : String(e ?? '未知错误');
  if (/原片文件已不在|找不到原片/.test(message)) return describeMediaError('source_missing', message);
  if (err?.code === 'unauthorized') return describeMediaError('unauthorized', message);
  if (err?.code === 'network' || /fetch|Failed to fetch|network/i.test(message)) return describeMediaError('network', message);
  if (/预览|FFmpeg|解码|代理/.test(message)) return describeMediaError(err?.code, message);
  return describeMediaError(err?.code, '预览没能加载（原片没有改动）。');
}

// ---------------------------------------------------------------------------
// RPC helpers
// ---------------------------------------------------------------------------

async function prepare(targetId: string, kinds: ('poster' | 'proxy')[], rebuild = false, kind: MediaTargetKind = 'asset'): Promise<MediaPrepareResult> {
  const ref = kind === 'take' ? { takeId: targetId } : { assetId: targetId };
  const res = await call<{ preview: MediaPrepareResult }>('media.prepare', { ...ref, kinds, rebuild });
  return res.preview;
}

async function grant(targetId: string, variant: 'poster' | 'proxy' | 'original', kind: MediaTargetKind = 'asset'): Promise<MediaGrant> {
  const ref = kind === 'take' ? { takeId: targetId } : { assetId: targetId };
  return call<MediaGrant>('media.grant', { ...ref, variant });
}

function targetCacheKey(kind: MediaTargetKind, assetId: string): string {
  return `${kind}:${assetId}`;
}

function bytesFromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

interface BlobResult {
  url: string;
  bytes: number;
  revoke: () => void;
}

/** Bounded-chunk RPC download used only for poster/proxy fallbacks (never the original). */
async function fetchBlobChunks(token: string, mime: string, onProgress?: (loaded: number, total: number) => void): Promise<BlobResult> {
  const parts: Uint8Array[] = [];
  let offset = 0;
  let total = 0;
  let loaded = 0;
  for (;;) {
    const r = await call<{ dataBase64: string; total: number; nextOffset: number; eof: boolean }>('media.readChunk', {
      token,
      offset,
      length: CHUNK_LIMIT,
    });
    const chunk = bytesFromBase64(r.dataBase64);
    parts.push(chunk);
    loaded += chunk.length;
    total = r.total;
    offset = r.nextOffset;
    if (loaded > MAX_PROXY_BYTES) throw new Error('代理片太大，无法在面板内加载；请用「打开原片」');
    onProgress?.(loaded, total);
    if (r.eof || offset >= total) break;
  }
  const blob = new Blob(parts as BlobPart[], { type: mime });
  const url = URL.createObjectURL(blob);
  let revoked = false;
  return {
    url,
    bytes: blob.size,
    revoke: () => {
      if (revoked) return;
      revoked = true;
      URL.revokeObjectURL(url);
    },
  };
}

// ---------------------------------------------------------------------------
// Poster cache (small, bounded; no media bytes loaded for cards)
// ---------------------------------------------------------------------------

interface PosterEntry {
  key: string;
  promise: Promise<PosterState>;
  blobUrl?: string;
}

const posterCache = new Map<string, PosterEntry>();
const posterOrder: string[] = [];
const POSTER_CACHE_MAX = 32;

function touchPoster(assetId: string): void {
  const at = posterOrder.indexOf(assetId);
  if (at >= 0) posterOrder.splice(at, 1);
  posterOrder.push(assetId);
  while (posterOrder.length > POSTER_CACHE_MAX) {
    const old = posterOrder.shift();
    if (!old) break;
    const entry = posterCache.get(old);
    if (entry?.blobUrl) {
      try {
        URL.revokeObjectURL(entry.blobUrl);
      } catch {
        /* already revoked */
      }
    }
    posterCache.delete(old);
  }
}

function dropPoster(assetId: string): void {
  const entry = posterCache.get(assetId);
  if (entry?.blobUrl) {
    try {
      URL.revokeObjectURL(entry.blobUrl);
    } catch {
      /* already revoked */
    }
  }
  posterCache.delete(assetId);
  const at = posterOrder.indexOf(assetId);
  if (at >= 0) posterOrder.splice(at, 1);
}

async function loadPoster(asset: Asset, kind: MediaTargetKind = 'asset'): Promise<PosterState> {
  try {
    const prepared = await prepare(asset.id, ['poster'], false, kind);
    if (!prepared.poster?.ok) {
      return { status: 'failed', error: describeMediaError(prepared.poster?.code, prepared.poster?.error) };
    }
    const g = await grant(asset.id, 'poster', kind);
    const width = prepared.poster.width;
    const height = prepared.poster.height;
    if (await probeDirect(g.url)) return { status: 'ready', url: g.url, width, height };
    const blob = await fetchBlobChunks(g.token, 'image/jpeg');
    const entry = posterCache.get(targetCacheKey(kind, asset.id));
    if (entry) entry.blobUrl = blob.url;
    return { status: 'ready', url: blob.url, width, height };
  } catch (e) {
    return { status: 'failed', error: mediaErrorFrom(e) };
  }
}

export function useVideoPoster(asset: Asset | undefined, kind: MediaTargetKind = 'asset'): PosterState {
  const rev = mediaRevision.value;
  const [state, setState] = useState<PosterState>({ status: 'loading' });
  const id = asset?.id ?? '';
  const file = asset?.file ?? '';
  const cacheKey = targetCacheKey(kind, id);
  useEffect(() => {
    if (!asset) return;
    let alive = true;
    setState({ status: 'loading' });
    const key = `${cacheKey}|${asset.file}|${rev}`;
    let entry = posterCache.get(cacheKey);
    if (!entry || entry.key !== key) {
      dropPoster(cacheKey);
      entry = { key, promise: loadPoster(asset, kind) };
      posterCache.set(cacheKey, entry);
      touchPoster(cacheKey);
    }
    entry.promise.then(
      (s) => {
        if (!alive) return;
        // attach the blob URL (if any) to the cache entry for later revocation
        if (s.status === 'ready' && s.url.startsWith('blob:')) {
          const cached = posterCache.get(cacheKey);
          if (cached) cached.blobUrl = s.url;
        }
        setState(s);
      },
      (e) => alive && setState({ status: 'failed', error: mediaErrorFrom(e) }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, id, file, rev, kind]);
  return state;
}

// ---------------------------------------------------------------------------
// Playback source loading
// ---------------------------------------------------------------------------

export interface LoadVideoOptions {
  /** surface fallback when direct playback is blocked */
  forceProxy?: boolean;
  onProgress?: (loaded: number, total: number) => void;
}

export async function loadVideoSource(asset: Asset, opts: LoadVideoOptions = {}, kind: MediaTargetKind = 'asset'): Promise<LoadVideoResult> {
  try {
    if (!opts.forceProxy) {
      const original = await grant(asset.id, 'original', kind);
      if (await probeDirect(original.url)) {
        return { ok: true, source: { url: original.url, variant: 'original', release: () => undefined } };
      }
    }
    const prepared = await prepare(asset.id, ['proxy'], false, kind);
    if (!prepared.proxy?.ok) {
      return { ok: false, error: describeMediaError(prepared.proxy?.code, prepared.proxy?.error) };
    }
    const g = await grant(asset.id, 'proxy', kind);
    if (isDirectUrl(g.url)) {
      return { ok: true, source: { url: g.url, variant: 'proxy', release: () => undefined } };
    }
    const blob = await fetchBlobChunks(g.token, 'video/mp4', opts.onProgress);
    return { ok: true, source: { url: blob.url, variant: 'proxy', blobUrl: blob.url, release: blob.revoke } };
  } catch (e) {
    return { ok: false, error: mediaErrorFrom(e) };
  }
}

export async function openOriginalMedia(asset: Asset, kind: MediaTargetKind = 'asset'): Promise<void> {
  const original = await grant(asset.id, 'original', kind);
  if (!S.transport) throw new Error('面板还没连上服务');
  await S.transport.openLink(original.url);
}

export async function rebuildMediaPreview(asset: Asset, kinds: ('poster' | 'proxy')[] = ['poster', 'proxy'], kind: MediaTargetKind = 'asset'): Promise<MediaPrepareResult> {
  const preview = await prepare(asset.id, kinds, true, kind);
  dropPoster(targetCacheKey(kind, asset.id));
  mediaRevision.value++;
  return preview;
}

// ---------------------------------------------------------------------------
// Single active player + stop on shot switch
// ---------------------------------------------------------------------------

const stopHandlers = new Map<string, () => void>();

/** Stop every other player (unloading their video and revoking blob URLs). */
export function claimMediaPlayback(key: string): void {
  for (const [other, stop] of [...stopHandlers]) {
    if (other !== key) stop();
  }
}

export function registerMediaPlayer(key: string, stop: () => void): () => void {
  stopHandlers.set(key, stop);
  return () => {
    if (stopHandlers.get(key) === stop) stopHandlers.delete(key);
  };
}

export function stopAllMediaPlayers(): void {
  for (const [, stop] of [...stopHandlers]) stop();
}

/** Called once from store.start: switching shots pauses and releases the player. */
export function startMediaSync(): void {
  let first = true;
  effect(() => {
    // subscribe to the selected shot
    void S.selectedShotId.value;
    if (first) {
      first = false;
      return;
    }
    // defer out of the signal effect: stopping a player updates component state, and bumping the
    // epoch inside the same effect would make @preact/signals report a write cycle
    queueMicrotask(() => {
      stopAllMediaPlayers();
      mediaEpoch.value++;
    });
  });
}

export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
