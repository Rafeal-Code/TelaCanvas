// Round 16 粗剪导出: shared plan/result shapes for the pre-export checklist.
// The server builds the checklist from the selected takes in script order; the panel only shows it
// and asks for confirmation before any bytes are written to exports/.

export type RoughcutOrientation = 'landscape' | 'portrait' | 'square';

export const ROUGHCUT_ORIENTATION_LABEL: Record<RoughcutOrientation, string> = {
  landscape: '横屏',
  portrait: '竖屏',
  square: '方屏',
};

export interface RoughcutClipView {
  shotId: string;
  sceneId: string;
  sceneNo: number;
  sceneLabel: string;
  shotNo: string;
  displayNo: string;
  title: string;
  takeId: string;
  takeLabel: string;
  plannedSeconds: number;
  actualSeconds: number;
  width: number | null;
  height: number | null;
  orientation: RoughcutOrientation | null;
  fps: number | null;
  hasAudio: boolean | null;
  videoCodec: string | null;
  audioCodec: string | null;
  probeOk: boolean;
  /** project-relative media path (never an absolute path) */
  file: string;
}

export interface RoughcutMissingView {
  shotId: string;
  sceneId: string;
  sceneNo: number;
  sceneLabel: string;
  shotNo: string;
  displayNo: string;
  title: string;
  plannedSeconds: number;
  reason: string;
  message: string;
}

export interface RoughcutIssue {
  code: 'missing_shots' | 'mixed_orientation' | 'mixed_size' | 'mixed_fps' | 'mixed_audio' | 'no_audio' | 'duration_diff' | 'probe_failed' | 'empty';
  severity: 'warn' | 'info';
  message: string;
  shotIds: string[];
}

export interface RoughcutPlanView {
  episodeId: string;
  episodeTitle: string;
  /** every shot in script order: playable clips have take info, missing shots are listed separately */
  clips: RoughcutClipView[];
  missing: RoughcutMissingView[];
  plannedSeconds: number;
  actualSeconds: number;
  missingSeconds: number;
  targetWidth: number | null;
  targetHeight: number | null;
  targetFps: number | null;
  /** first playable clip's orientation (multi-clip export normalizes to it when needed) */
  targetOrientation: RoughcutOrientation | null;
  issues: RoughcutIssue[];
  hasWarnings: boolean;
  canExport: boolean;
  singleClip: boolean;
}

export interface RoughcutExportFile {
  format: 'roughcut' | 'roughcut-list';
  path: string;
  bytes: number;
  name: string;
}

export interface RoughcutExportResult {
  files: RoughcutExportFile[];
  plan: RoughcutPlanView;
  /** true = single clip copied directly; false = multi-clip concatenated with FFmpeg */
  copied: boolean;
}

export function formatFps(fps: number | null | undefined): string {
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) return '未知帧率';
  const rounded = Math.round(fps * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} 帧/秒`;
}

export function roughcutFrameLabel(width: number | null | undefined, height: number | null | undefined, orientation?: RoughcutOrientation | null): string {
  if (!width || !height) return '尺寸未知';
  const o = orientation ?? (height > width ? 'portrait' : width > height ? 'landscape' : 'square');
  return `${ROUGHCUT_ORIENTATION_LABEL[o]} ${width}×${height}`;
}

export function roughcutAspectLabel(width: number | null | undefined, height: number | null | undefined): string {
  if (!width || !height) return '—';
  const r = width / height;
  const known: [number, string][] = [
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [1, '1:1'],
    [2.39, '2.39:1'],
  ];
  for (const [target, label] of known) {
    if (Math.abs(r - target) / target < 0.04) return label;
  }
  return `${(Math.round(r * 100) / 100).toFixed(2)}:1`;
}
