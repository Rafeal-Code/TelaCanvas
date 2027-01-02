// Option lists and small helpers shared by the canvas, the inspector and the recipes.

export const VIDEO_ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const;
export type VideoAspect = (typeof VIDEO_ASPECTS)[number];

export const VIDEO_MP = ['0.5', '0.7', '0.98', '1.5', '2.0'] as const;
export type VideoMp = (typeof VIDEO_MP)[number];

export const IMAGE_ASPECTS = ['1:1', '3:4', '4:3', '9:16', '16:9'] as const;
export type ImageAspect = (typeof IMAGE_ASPECTS)[number];

export const IMAGE_MP = ['4mp', '8mp'] as const;
export type ImageMp = (typeof IMAGE_MP)[number];

export const SECOND_PRESETS = [2.5, 3, 5, 6.58, 10, 15] as const;
export const MIN_SECONDS = 1;
export const MAX_SECONDS = 60;
export const MAX_VERSIONS = 4;
export const MAX_REFS_VIDEO = 9;
export const MAX_REFS_IMAGE = 6;
export const MAX_REFS_SWAP = 6;
export const MAX_EDIT_CLIPS = 20;

export const ASPECT_LABEL: Record<string, string> = {
  '16:9': '横屏 16:9',
  '9:16': '竖屏 9:16',
  '1:1': '方形 1:1',
  '4:3': '4:3',
  '3:4': '3:4',
  '21:9': '宽银幕 21:9',
};

export const VIDEO_MP_LABEL: Record<string, string> = {
  '0.5': '标清 0.5MP',
  '0.7': '准高清 0.7MP',
  '0.98': '高清 0.98MP',
  '1.5': '超清 1.5MP',
  '2.0': '超清+ 2.0MP',
};

export const IMAGE_MP_LABEL: Record<string, string> = {
  '4mp': '标准 4MP',
  '8mp': '高清 8MP',
};

export const CHAR_TYPES = [
  { value: 'anime', label: '动漫 / 二次元' },
  { value: 'cartoon_3d', label: '3D 卡通' },
  { value: 'realistic', label: '写实' },
] as const;
export type CharType = (typeof CHAR_TYPES)[number]['value'];

export const UPSCALERS = [
  { value: 'seedvr2-3b', label: 'SeedVR2 3B（推荐）' },
  { value: 'seedvr2-7b', label: 'SeedVR2 7B（更慢更吃显存）' },
  { value: 'relayvsr-x2', label: 'RelayVSR ×2' },
  { value: 'relayvsr-x4', label: 'RelayVSR ×4' },
] as const;
export type UpscalerId = (typeof UPSCALERS)[number]['value'];

/**
 * Tela snaps video length to the 17k+5 frame grid at 24 fps (5 s -> 124 f,
 * 6.58 s -> 158 f, 15 s -> 362 f). Used only to tell the user what they get.
 */
export function snappedFrames(seconds: number): number {
  const raw = (clampSeconds(seconds) * 24 - 5) / 17;
  return 17 * Math.max(1, Math.round(raw)) + 5;
}

export function snappedSeconds(seconds: number): number {
  return snappedFrames(seconds) / 24;
}

export function clampSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return 5;
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(seconds * 100) / 100));
}

/**
 * Parse a custom-duration text draft on Enter/blur (never per keystroke, so typing "33"
 * does not write a transient "3" and Escape can discard the draft cleanly).
 * Blank or non-numeric text returns null (caller restores the current value).
 */
export function parseCustomSeconds(draft: string): number | null {
  const text = draft.trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? clampSeconds(n) : null;
}

export function clampCount(count: number): number {
  if (!Number.isFinite(count)) return 1;
  return Math.min(MAX_VERSIONS, Math.max(1, Math.round(count)));
}

export function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed) || seed < 0) return -1;
  return Math.min(2 ** 31 - 1, Math.floor(seed));
}

/** One 16:9-ish line describing the output size of a video request. */
export function videoSizeLabel(mp: VideoMp): string {
  return VIDEO_MP_LABEL[mp] ?? mp;
}
