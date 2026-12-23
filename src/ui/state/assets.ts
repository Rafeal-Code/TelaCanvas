// Asset previews: images stream from the controlled /media endpoint (short-lived grant, works for
// large originals and linked files); other kinds use base64 read-back. Thumbnails shrink once.
import { useEffect, useState } from 'preact/hooks';
import { mimeOfExt } from '../../core/mime';
import type { Asset } from '../../core/types';
import { call } from '../lib/transport';
import { S } from './state';

export function assetMime(asset: Asset): string {
  return mimeOfExt((asset.file || asset.name).split('.').pop() ?? '');
}

const urlCache = new Map<string, Promise<string>>();
const thumbCache = new Map<string, Promise<string>>();

function cacheKeyOf(asset: Asset): string {
  return `${asset.id}|${asset.linked ? asset.file : ''}|${asset.bytes}`;
}

async function base64ObjectUrl(asset: Asset): Promise<string> {
  const r = await call<{ asset: Asset; dataBase64?: string; tooLarge?: boolean }>('assets.read', { id: asset.id });
  if (r.tooLarge || !r.dataBase64) throw new Error('文件太大，无法预览');
  const bin = atob(r.dataBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: assetMime(r.asset) }));
}

async function probeHead(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function imageUrlFor(asset: Asset): Promise<string> {
  try {
    const grant = await call<{ url?: string }>('media.grant', { assetId: asset.id, variant: 'original' });
    if (!grant.url) throw new Error('no media url');
    if (S.transport?.mode === 'surface' && !(await probeHead(grant.url))) throw new Error('direct media blocked');
    return grant.url;
  } catch {
    return base64ObjectUrl(asset);
  }
}

function toObjectUrl(asset: Asset): Promise<string> {
  const key = cacheKeyOf(asset);
  let p = urlCache.get(key);
  if (!p) {
    p = (asset.kind === 'image' ? imageUrlFor(asset) : base64ObjectUrl(asset)).catch((e) => {
      urlCache.delete(key);
      throw e;
    });
    urlCache.set(key, p);
  }
  return p;
}

async function shrink(url: string, max: number): Promise<string> {
  const img = new Image();
  if (/^https?:/i.test(url)) img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode().catch(() => undefined);
  const scale = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
  if (scale >= 1) return url;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((img.naturalWidth || 1) * scale);
    canvas.height = Math.round((img.naturalHeight || 1) * scale);
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    return url;
  }
}

/** Small preview (≤ 420px) for cards. */
export function thumbUrl(asset: Asset): Promise<string> {
  const key = cacheKeyOf(asset);
  let p = thumbCache.get(key);
  if (!p) {
    p = toObjectUrl(asset)
      .then((url) => (asset.kind === 'image' ? shrink(url, 420) : url))
      .catch((e) => {
        thumbCache.delete(key);
        throw e;
      });
    thumbCache.set(key, p);
  }
  return p;
}

/** Full-size URL (images via /media; video/audio via base64 read-back). */
export function fullUrl(asset: Asset): Promise<string> {
  return toObjectUrl(asset);
}

function useResolved(p: Promise<string> | null): { url: string | null; error: string | null } {
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  useEffect(() => {
    let alive = true;
    setState({ url: null, error: null });
    p?.then(
      (url) => alive && setState({ url, error: null }),
      (e) => alive && setState({ url: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [p]);
  return state;
}

export function useThumb(asset: Asset | undefined) {
  return useResolved(asset ? thumbUrl(asset) : null);
}

export function useFullUrl(asset: Asset | undefined) {
  return useResolved(asset ? fullUrl(asset) : null);
}
