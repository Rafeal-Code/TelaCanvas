// A reference to a media file on this machine.
// Assets are linked by absolute path by default and never moved or copied
// (the user's rule: read originals in place, copy only on explicit export).

export type MediaKind = 'image' | 'video' | 'audio';

export interface MediaRef {
  /** Absolute path on the host. May contain non-ASCII characters. */
  path: string;
  kind: MediaKind;
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  hasAudio?: boolean;
  bytes?: number;
  sha256?: string;
  /** Cached preview files inside the project's .cache folder (host-managed). */
  poster?: string;
  proxy?: string;
  /** Set by the host when the file no longer exists at `path`. */
  missing?: boolean;
}

export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.avif']);
export const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);
export const AUDIO_EXT = new Set(['.wav', '.mp3', '.flac', '.ogg', '.m4a']);

const EXT_KIND: Array<[Set<string>, MediaKind]> = [
  [IMAGE_EXT, 'image'],
  [VIDEO_EXT, 'video'],
  [AUDIO_EXT, 'audio'],
];

export function extOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot).toLowerCase() : '';
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function fileStem(path: string): string {
  const name = fileName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export function mediaKindFromPath(path: string): MediaKind | null {
  const ext = extOf(path);
  for (const [set, kind] of EXT_KIND) {
    if (set.has(ext)) return kind;
  }
  return null;
}

export function isMediaPath(path: string): boolean {
  return mediaKindFromPath(path) !== null;
}

/**
 * tela.exe fails with "ffprobe failed" on non-ASCII paths, so every file we
 * hand to Tela Studio must travel under an ASCII-only name (we upload it
 * ourselves with a generated name; the user's original file is never touched).
 */
export function isAsciiPath(path: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]+$/.test(path);
}

/** Normalised lowercase extension for uploading (.jpeg -> .jpg). */
export function uploadExt(path: string): string {
  const ext = extOf(path);
  return ext === '.jpeg' ? '.jpg' : ext;
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDuration(sec: number | undefined): string {
  if (sec === undefined || !Number.isFinite(sec)) return '';
  if (sec < 10) return `${sec.toFixed(sec < 1 ? 2 : 1).replace(/\.0$/, '')} 秒`;
  return `${sec.toFixed(1).replace(/\.0$/, '')} 秒`;
}

export function formatSize(ref: Pick<MediaRef, 'width' | 'height'>): string {
  return ref.width && ref.height ? `${ref.width}×${ref.height}` : '';
}
