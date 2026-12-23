// Round 09 把「模型齐了」和「这镜能跑」分开: pure per-shot preflight shared by the server,
// the browser mock and the tests. It only reads the project, local machine/workflow preferences
// and the sanitized Studio preview — it never writes the project, changes a parameter silently,
// calls Studio's generate endpoints or starts a GPU task.
//
// Local device/workflow preferences (resolution tier, audio mode, planning GPU, model precision)
// live in this machine's StoryDesk data dir, never in project.json: the project keeps the
// portable creative choices (prompt, duration, aspect, first frame, references, characters).
import { MODEL_PURPOSES, precisionLabel } from './modelPlan';
import type { ModelGpuDevice, ModelPlan, ModelPrecision, ModelPrecisionChoice, ModelPurposeId } from './modelPlan';
import { buildRefPlan, formatRefOrder, formatRefPositions, renderModeOf } from './refs';
import type { RefPlanItem } from './refs';
import { castOf } from './selectors';
import type { StudioEnvReport } from './studioEnv';
import type { AudioMode, Project, RenderMode, Scene, Shot } from './types';

// ---------------------------------------------------------------------------
// Video size grid (read-only copy of Tela Studio 0.5.x VIDEO_SIZE_MAP / H3 frame snapping)
// ---------------------------------------------------------------------------

export const VIDEO_MP_TIERS = ['0.38', '0.4', '0.5', '0.57', '0.7', '0.98', '1.5', '2.0'] as const;
export type VideoMpTier = (typeof VIDEO_MP_TIERS)[number];
export const DEFAULT_VIDEO_MP: VideoMpTier = '0.98';

export const VIDEO_SIZE_MAP: Record<VideoMpTier, Record<string, string>> = {
  '0.38': { '16:9': '832x480', '21:9': '928x416', '9:16': '480x832', '4:3': '704x544', '3:4': '544x704', '1:1': '608x608' },
  '0.4': { '16:9': '832x480', '21:9': '960x416', '9:16': '480x832', '4:3': '736x544', '3:4': '544x736', '1:1': '640x640' },
  '0.5': { '16:9': '928x544', '21:9': '1088x448', '9:16': '544x928', '4:3': '832x608', '3:4': '608x832', '1:1': '704x704' },
  '0.57': { '16:9': '1024x576', '21:9': '1120x480', '9:16': '576x1024', '4:3': '864x640', '3:4': '640x864', '1:1': '768x768' },
  '0.7': { '16:9': '1120x640', '21:9': '1280x544', '9:16': '640x1120', '4:3': '960x736', '3:4': '736x960', '1:1': '832x832' },
  '0.98': { '16:9': '1312x736', '21:9': '1504x640', '9:16': '736x1312', '4:3': '1152x864', '3:4': '864x1152', '1:1': '992x992' },
  '1.5': { '16:9': '1632x928', '21:9': '1856x800', '9:16': '928x1632', '4:3': '1408x1056', '3:4': '1056x1408', '1:1': '1216x1216' },
  '2.0': { '16:9': '1888x1056', '21:9': '2144x928', '9:16': '1056x1888', '4:3': '1632x1216', '3:4': '1216x1632', '1:1': '1408x1408' },
};

/** Aspects Studio 0.5.x maps to a concrete size at every MP tier. */
export const SUPPORTED_ASPECTS = ['16:9', '21:9', '9:16', '4:3', '3:4', '1:1'] as const;

/** Accept full-width colons / stray spaces the same way the rest of the UI does. */
export function normalizeAspectKey(aspect: string | null | undefined): string {
  return String(aspect ?? '')
    .trim()
    .replace(/：/g, ':')
    .replace(/\s+/g, '');
}

export function normalizeVideoMp(raw: unknown): VideoMpTier {
  const value = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  return (VIDEO_MP_TIERS as readonly string[]).includes(value) ? (value as VideoMpTier) : DEFAULT_VIDEO_MP;
}

export function isSupportedAspect(aspect: string | null | undefined): boolean {
  const key = normalizeAspectKey(aspect);
  return (SUPPORTED_ASPECTS as readonly string[]).includes(key);
}

/** Studio's WxH for aspect × MP tier, or null when Studio has no mapping for that pair. */
export function videoSizeFor(aspect: string | null | undefined, mp: string): string | null {
  const key = normalizeAspectKey(aspect);
  const tier = normalizeVideoMp(mp);
  return VIDEO_SIZE_MAP[tier]?.[key] ?? null;
}

export function formatSizeDims(size: string | null | undefined): string {
  const m = /^(\d+)\s*x\s*(\d+)$/i.exec(String(size ?? '').trim());
  return m ? `${m[1]}×${m[2]}` : String(size ?? '').trim();
}

export function formatMpChoice(mp: string, aspect: string | null | undefined): string {
  const size = videoSizeFor(aspect, mp);
  const tier = normalizeVideoMp(mp);
  return size ? `${tier} MP · ${formatSizeDims(size)}` : `${tier} MP`;
}

/** Resolution tiers strictly below `mp`, highest first. */
export function lowerMpTiers(mp: string): VideoMpTier[] {
  const cur = normalizeVideoMp(mp);
  const idx = VIDEO_MP_TIERS.indexOf(cur);
  if (idx <= 0) return [];
  return [...VIDEO_MP_TIERS.slice(0, idx)].reverse();
}

/** MiniMax-H3 snaps durations onto the nearest 17k+5 frame grid at 24 fps (Studio 0.5.x). */
export function h3Frames(seconds: number): number {
  const s = Math.max(0.5, Number.isFinite(seconds) ? seconds : 5);
  const k = Math.max(1, Math.round((s * 24 - 5) / 17));
  return 17 * k + 5;
}

// ---------------------------------------------------------------------------
// Local machine / workflow preferences (never stored in project.json)
// ---------------------------------------------------------------------------

export type { AudioMode } from './types';
export const AUDIO_MODE_LABELS: Record<AudioMode, string> = { generate: '生成音轨', none: '静音' };

/** Round 21 声音模式: a shot's own choice wins; shots without one follow this machine's preference. */
export function resolvedAudioMode(shot: Pick<Shot, 'audioMode'> | null | undefined, prefs: Pick<LocalPrefs, 'audioMode'>): AudioMode {
  return shot?.audioMode === 'generate' || shot?.audioMode === 'none' ? shot.audioMode : prefs.audioMode;
}
export const PRECISION_CHOICES: ModelPrecisionChoice[] = ['auto', 'int4', 'int8', 'nvfp4'];

export interface LocalPrefs {
  /** video resolution tier used for shot preflight / Studio preview on this machine */
  videoMp: VideoMpTier;
  /** whether the generated clip carries a soundtrack */
  audioMode: AudioMode;
  /** planning GPU for the model plan / preflight estimate; null = follow Studio's active GPU */
  gpuIndex: number | null;
  /** planning model precision; 'auto' = follow the GPU recommendation */
  precision: ModelPrecisionChoice;
}

export const DEFAULT_LOCAL_PREFS: LocalPrefs = { videoMp: DEFAULT_VIDEO_MP, audioMode: 'generate', gpuIndex: null, precision: 'auto' };

function normalizeAudioMode(raw: unknown): AudioMode {
  return raw === 'none' ? 'none' : 'generate';
}

function normalizePrecision(raw: unknown): ModelPrecisionChoice {
  return raw === 'int4' || raw === 'int8' || raw === 'nvfp4' ? raw : 'auto';
}

function normalizeGpuIndex(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
  return n;
}

export function normalizeLocalPrefs(raw: unknown): LocalPrefs {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    videoMp: normalizeVideoMp(o.videoMp),
    audioMode: normalizeAudioMode(o.audioMode),
    gpuIndex: normalizeGpuIndex(o.gpuIndex),
    precision: normalizePrecision(o.precision),
  };
}

/** Merge a partial patch onto the current prefs; unknown / invalid values fall back sensibly. */
export function mergeLocalPrefs(current: LocalPrefs, patch: unknown): LocalPrefs {
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? (patch as Record<string, unknown>) : {};
  return normalizeLocalPrefs({
    videoMp: 'videoMp' in p ? p.videoMp : current.videoMp,
    audioMode: 'audioMode' in p ? p.audioMode : current.audioMode,
    gpuIndex: 'gpuIndex' in p ? p.gpuIndex : current.gpuIndex,
    precision: 'precision' in p ? p.precision : current.precision,
  });
}

export function sameLocalPrefs(a: LocalPrefs, b: LocalPrefs): boolean {
  return a.videoMp === b.videoMp && a.audioMode === b.audioMode && a.gpuIndex === b.gpuIndex && a.precision === b.precision;
}

export interface PreflightDiff {
  field: 'resolution' | 'audio';
  label: string;
  oldText: string;
  newText: string;
}

/** Old → new lines for the preference dialog (only changed fields; resolution shows the real WxH). */
export function diffLocalPrefs(before: LocalPrefs, after: LocalPrefs, aspect: string | null | undefined): PreflightDiff[] {
  const rows: PreflightDiff[] = [];
  if (before.videoMp !== after.videoMp) {
    rows.push({
      field: 'resolution',
      label: '分辨率',
      oldText: formatMpChoice(before.videoMp, aspect),
      newText: formatMpChoice(after.videoMp, aspect),
    });
  }
  if (before.audioMode !== after.audioMode) {
    rows.push({ field: 'audio', label: '声音', oldText: AUDIO_MODE_LABELS[before.audioMode], newText: AUDIO_MODE_LABELS[after.audioMode] });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Sanitized Studio preview (/api/preview-cmd) + checks
// ---------------------------------------------------------------------------

export interface StudioShotConflict {
  id: string;
  severity: 'error' | 'warn' | 'info';
  message: string;
  fixLabel?: string;
}

export interface ShotVramInfo {
  level: 'ok' | 'warn' | 'err';
  summary: string;
  vramTotalGb: number | null;
  safeBudgetGb: number | null;
  estPeakGb: number | null;
  streamFloorGb: number | null;
  streamFloorTight: boolean;
  commitTight: boolean;
  commitAvailGb: number | null;
  needCommitGb: number | null;
  vramBudget: string | null;
  /** mock-only simulated hardware marker */
  simulated?: boolean;
}

export interface ShotPreviewEffective {
  checkpoint: string;
  lora: string;
  size: string;
  frames: number;
  gpuDevice: number | null;
}

/** Whitelisted read-only fields from Studio's preview-cmd (never the raw command / paths). */
export interface StudioShotPreview {
  ready: boolean;
  reasons: string[];
  conflicts: StudioShotConflict[];
  vram: ShotVramInfo | null;
  effective: ShotPreviewEffective | null;
  /** lower tier whose Studio preview clears the VRAM check, when one was found */
  suggestedMp?: VideoMpTier | null;
  suggestedSize?: string | null;
  simulated?: boolean;
}

export type PreflightCheckId = 'files' | 'refs' | 'characters' | 'duration' | 'aspect' | 'model' | 'vram';
export type PreflightCheckState = 'ok' | 'warn' | 'fix';
export type PreflightActionKind =
  | 'select-frame'
  | 'open-refs'
  | 'open-env'
  | 'open-model-plan'
  | 'open-resolution'
  | 'fix-duration'
  | 'open-bible'
  | 'open-settings'
  | 'retry-preflight';

export interface PreflightAction {
  kind: PreflightActionKind;
  label: string;
  /** target seconds when kind = fix-duration */
  seconds?: number;
  /** suggested resolution tier when kind = open-resolution */
  suggestMp?: VideoMpTier;
}

export interface PreflightCheck {
  id: PreflightCheckId;
  label: string;
  /** one-word reason used in the headline when this check is the first fix */
  short: string;
  state: PreflightCheckState;
  message: string;
  detail?: string;
  action?: PreflightAction;
}

export interface PreflightParams {
  duration: number;
  aspect: string;
  mp: VideoMpTier;
  size: string | null;
  frames: number;
  audioMode: AudioMode;
  precision: ModelPrecisionChoice;
  gpuName: string | null;
  actualSize: string | null;
  actualCheckpoint: string | null;
  actualLora: string | null;
  /** Round 19: which generation mode these params belong to */
  renderMode?: RenderMode;
}

export interface ShotPreflight {
  shotId: string;
  displayNo: string;
  headline: string;
  ready: boolean;
  checks: PreflightCheck[];
  nextStep: { title: string; detail: string; action?: PreflightAction };
  /** which check the highlighted next step belongs to (the card hides its duplicate row action) */
  nextCheckId: PreflightCheckId | null;
  params: PreflightParams;
  modelMissing: number;
  modelMissingIds: string[];
  vramTight: boolean;
  /** Round 19: generation mode and the ordered ordinary-reference plan (exact frames are separate) */
  renderMode: RenderMode;
  refs: RefPlanItem[];
  refsSent: number;
  refsDropped: RefPlanItem[];
  simulated?: boolean;
}

export interface ShotPreflightInput {
  project: Project;
  /** effective shot: an accepted 「仅本次」 draft is already applied by the caller */
  shot: Shot;
  scene: Scene;
  displayNo: string;
  prefs: LocalPrefs;
  env: StudioEnvReport | null;
  envError?: string | null;
  modelPlan?: ModelPlan | null;
  preview?: StudioShotPreview | null;
  previewError?: string | null;
  /** file existence by asset id (false = referenced file is missing on disk); null = unknown */
  assetFileExists?: Record<string, boolean> | null;
  simulated?: boolean;
}

const uniqueStrings = (list: string[]): string[] => [...new Set(list)];

function clipList(names: string[], max = 3): string {
  if (names.length <= max) return names.join('、');
  return `${names.slice(0, max).join('、')} 等 ${names.length} 个`;
}

/** Compact description of Studio's effective video model pair (filenames → human label). */
export function describeEffectiveModel(effective: ShotPreviewEffective | null | undefined): string | null {
  if (!effective) return null;
  const ck = `${effective.checkpoint} ${effective.lora}`.toLowerCase();
  const prec = ck.includes('nvfp4') ? 'NVFP4' : ck.includes('int8') ? 'INT8' : ck.includes('int4') ? 'INT4' : '';
  const role = ck.includes('fl2va') ? 'FL2VA 首帧视频' : ck.includes('ref2va') || ck.includes('singularity') ? 'Ref2VA 多参考' : '';
  const accel =
    ck.includes('lightx2v') || ck.includes('8step')
      ? 'LightX2V 8 步加速'
      : ck.includes('pika') || ck.includes('ref2va') && ck.includes('6step')
        ? 'Pika 6 步加速'
        : '';
  const parts = [ [role, prec].filter(Boolean).join(' '), accel ].filter(Boolean);
  return parts.length ? parts.join(' + ') : effective.checkpoint || null;
}

function firstLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

interface CheckDraft {
  id: PreflightCheckId;
  label: string;
  short: string;
  state: PreflightCheckState;
  message: string;
  detail?: string;
  action?: PreflightAction;
}

function checkFiles(input: ShotPreflightInput): CheckDraft {
  const { project, shot } = input;
  const exists = input.assetFileExists ?? null;
  const base = { id: 'files' as const, label: '文件' };
  if (renderModeOf(shot) === 'multiref') {
    const kept: string[] = [];
    if (shot.firstFrame) kept.push('首帧');
    if (shot.lastFrame) kept.push('尾帧');
    return {
      ...base,
      short: '多参考',
      state: 'ok',
      message: kept.length ? `多参考生成：不发送${kept.join('/')}（精确起始帧保留在工程里）` : '多参考生成：不要求首帧（精确起始帧只在按首帧开始时使用）',
      detail: '普通参考图的文件和顺序在「参考」一栏核对；首帧/尾帧不会混进参考图。',
    };
  }
  const frameId = (shot.firstFrame ?? '').trim();
  if (!frameId) {
    return {
      ...base,
      short: '缺首帧',
      state: 'fix',
      message: '缺首帧：还没有选择开场图片',
      detail: '从工程素材里挑一张图作为这一镜的第一帧；按首帧生成必须要有它。',
      action: { kind: 'select-frame', label: '选择图片' },
    };
  }
  const asset = project.assets[frameId];
  if (!asset) {
    return { ...base, short: '首帧丢失', state: 'fix', message: '首帧素材已不在工程里，请重新选择', action: { kind: 'select-frame', label: '重新选择首帧' } };
  }
  if (asset.kind !== 'image') {
    return { ...base, short: '首帧不是图片', state: 'fix', message: `首帧必须是图片素材（当前是「${asset.label || asset.name}」）`, action: { kind: 'select-frame', label: '更换首帧' } };
  }
  if (exists && exists[frameId] === false) {
    return { ...base, short: '首帧文件缺失', state: 'fix', message: '首帧图片文件找不到了（可能被移动或删除），请重新选择', action: { kind: 'select-frame', label: '重新选择首帧' } };
  }
  // Round 18: tail frame is a separate optional endpoint control, not a generic reference
  const lastId = (shot.lastFrame ?? '').trim();
  if (lastId) {
    const lastAsset = project.assets[lastId];
    if (!lastAsset) {
      return { ...base, short: '尾帧丢失', state: 'fix', message: '尾帧素材已不在工程里，请重新选择', action: { kind: 'select-frame', label: '重新选择尾帧' } };
    }
    if (lastAsset.kind !== 'image') {
      return { ...base, short: '尾帧不是图片', state: 'fix', message: `尾帧必须是图片素材（当前是「${lastAsset.label || lastAsset.name}」）`, action: { kind: 'select-frame', label: '更换尾帧' } };
    }
    if (exists && exists[lastId] === false) {
      return { ...base, short: '尾帧文件缺失', state: 'fix', message: '尾帧图片文件找不到了（可能被移动或删除），请重新选择', action: { kind: 'select-frame', label: '重新选择尾帧' } };
    }
  }
  const lastAsset = lastId ? project.assets[lastId] : undefined;
  return {
    ...base,
    short: '文件齐全',
    state: 'ok',
    message: `首帧：${asset.label || asset.name}${lastAsset ? ` · 尾帧：${lastAsset.label || lastAsset.name}` : ''}`,
  };
}

function refProblemText(problem: RefPlanItem['problem']): string {
  if (problem === 'missing') return '素材已不在工程里';
  if (problem === 'not-image') return '不是图片素材';
  if (problem === 'file-missing') return '图片文件缺失';
  return '不可用';
}

/** Round 19: ordinary reference images — order, mode separation and the 9-image Studio cap. */
function checkRefs(input: ShotPreflightInput): CheckDraft {
  const { project, shot } = input;
  const base = { id: 'refs' as const, label: '参考' };
  const plan = buildRefPlan(project, shot, input.assetFileExists ?? null);
  if (plan.mode === 'fl2va') {
    if (plan.total === 0) {
      return {
        ...base,
        short: '按首帧',
        state: 'ok',
        message: '按首帧开始：使用精确起始帧，不使用普通参考图',
        detail: '首帧（和可选尾帧）单独控制，不算进参考图的 9 张上限。',
      };
    }
    return {
      ...base,
      short: '参考未启用',
      state: 'warn',
      message: `当前按首帧开始：${plan.total} 张普通参考图不会送出`,
      detail: '首帧才是精确起始帧。要按普通参考图生成，在「参考」区切到「多参考生成」。',
      action: { kind: 'open-refs', label: '去参考图' },
    };
  }
  if (plan.total === 0) {
    return {
      ...base,
      short: '缺参考图',
      state: 'fix',
      message: '多参考生成还没有参考图',
      detail: '在「参考」区给人物 / 服饰 / 场景至少添加 1 张图；也可以切回「按首帧开始」。',
      action: { kind: 'open-refs', label: '去加参考图' },
    };
  }
  const badSent = plan.sent.filter((x) => x.problem);
  if (badSent.length > 0) {
    const names = badSent.map((x) => `第 ${x.order} 张「${x.label}」（${x.slotLabel}，${refProblemText(x.problem)}）`);
    return {
      ...base,
      short: '参考图有问题',
      state: 'fix',
      message: `多参考里有 ${badSent.length} 张参考图不可用`,
      detail: `${names.join('、')}。请移除或更换后重新预检；不会自动删除。`,
      action: { kind: 'open-refs', label: '去参考图' },
    };
  }
  if (plan.dropped.length > 0) {
    return {
      ...base,
      short: '参考超限',
      state: 'warn',
      message: `普通参考共 ${plan.total} 张，超出 9 张上限；${plan.dropped.length} 张不会送出`,
      detail: `不会送出：${formatRefPositions(plan.dropped)}。前 9 张按顺序送出（${formatRefOrder(plan.sent)}）。`,
      action: { kind: 'open-refs', label: '调整参考' },
    };
  }
  return {
    ...base,
    short: '多参考',
    state: 'ok',
    message: `多参考：共 ${plan.total} 张，按顺序全部送出`,
    detail: `送出顺序：${formatRefOrder(plan.sent)}`,
  };
}

function checkCharacters(input: ShotPreflightInput): CheckDraft {
  const { project, shot, scene } = input;
  const base = { id: 'characters' as const, label: '角色' };
  const exists = input.assetFileExists ?? null;
  const chars = uniqueStrings([...castOf(project, scene), ...shot.refs.filter((id) => !!project.characters[id])]);
  const names = chars.map((id) => project.characters[id]?.name ?? id);
  const dangling = scene.cast.filter((id) => !project.characters[id]);
  const unknownSpeakers = uniqueStrings(
    scene.blocks
      .filter((b) => b.type === 'dialogue' && b.text.trim())
      .filter((b) => {
        if (b.speaker && project.characters[b.speaker]) return false;
        const label = b.speakerLabel?.trim() ?? '';
        if (!label) return true;
        const key = label.toLowerCase();
        return !Object.values(project.characters).some(
          (c) => c.name.toLowerCase() === key || c.aliases.some((a) => a.toLowerCase() === key),
        );
      })
      .map((b) => (b.speaker ? (project.characters[b.speaker]?.name ?? b.speaker) : b.speakerLabel?.trim() || '未写说话人')),
  );
  const missingRefFiles: string[] = [];
  for (const id of chars) {
    const ch = project.characters[id];
    for (const ref of ch.refs) {
      if (project.assets[ref] && exists && exists[ref] === false) missingRefFiles.push(`${ch.name}（${project.assets[ref].label || project.assets[ref].name}）`);
    }
  }
  const noRefs = chars.filter((id) => {
    const ch = project.characters[id];
    return !ch.refs.some((ref) => project.assets[ref] && project.assets[ref].kind === 'image');
  });
  if (unknownSpeakers.length > 0) {
    return {
      ...base,
      short: '角色未登记',
      state: 'warn',
      message: `有 ${unknownSpeakers.length} 位说话人还没登记角色：${clipList(unknownSpeakers)}`,
      detail: '登记到设定库后，提示词才能带入角色外形；按首帧生成不强制。',
      action: { kind: 'open-bible', label: '去设定库' },
    };
  }
  if (dangling.length > 0) {
    return {
      ...base,
      short: '角色引用失效',
      state: 'warn',
      message: `这一场引用了 ${dangling.length} 个不存在的角色，建议重新选择出场角色`,
      detail: '按首帧生成不依赖角色参考，先生成这一镜不会受影响。',
    };
  }
  if (missingRefFiles.length > 0) {
    return {
      ...base,
      short: '角色参考文件缺失',
      state: 'warn',
      message: `有 ${missingRefFiles.length} 张角色参考图文件找不到：${clipList(missingRefFiles)}`,
      detail: '按首帧生成仍可使用首帧；多参考出片前需要补回参考图。',
      action: { kind: 'open-bible', label: '去设定库' },
    };
  }
  if (chars.length === 0) {
    return { ...base, short: '无出场角色', state: 'ok', message: '这一场没有登记出场角色；按首帧生成不依赖角色参考' };
  }
  const extra = noRefs.length > 0 ? `尚未设参考图：${clipList(noRefs.map((id) => project.characters[id]?.name ?? id))}（按首帧生成不强制）` : '';
  return {
    ...base,
    short: '角色已登记',
    state: 'ok',
    message: `角色：${clipList(names)}（设定库已登记）`,
    ...(extra ? { detail: extra } : {}),
  };
}

function checkDuration(input: ShotPreflightInput, frames: number): CheckDraft {
  const { project, shot } = input;
  const base = { id: 'duration' as const, label: '时长' };
  const cap = project.settings.maxShotSeconds;
  const dur = shot.duration;
  if (!Number.isFinite(dur) || dur <= 0) {
    const target = Math.min(5, cap);
    return {
      ...base,
      short: '时长无效',
      state: 'fix',
      message: `这一镜的时长是 ${String(dur)}，不能用来生成`,
      detail: `可以改为 ${target} 秒（会先显示前后差异，确认后才改，可撤销）。`,
      action: { kind: 'fix-duration', label: `改到 ${target} 秒`, seconds: target },
    };
  }
  if (dur > cap) {
    const target = cap;
    return {
      ...base,
      short: '时长超上限',
      state: 'fix',
      message: `时长 ${dur} 秒超过工程单镜上限 ${cap} 秒`,
      detail: `可以改到 ${cap} 秒（会先显示前后差异，确认后才改，可撤销）。`,
      action: { kind: 'fix-duration', label: `改到 ${cap} 秒`, seconds: target },
    };
  }
  const f = frames > 0 ? frames : h3Frames(dur);
  return {
    ...base,
    short: '时长可用',
    state: 'ok',
    message: `时长 ${dur} 秒（Studio 实际约 ${f} 帧 ≈ ${(f / 24).toFixed(1)} 秒）`,
  };
}

function checkAspect(input: ShotPreflightInput, size: string | null): CheckDraft {
  const { project, prefs } = input;
  const base = { id: 'aspect' as const, label: '画幅' };
  const raw = String(project.settings.aspect ?? '').trim();
  if (!raw) {
    return {
      ...base,
      short: '未设画幅',
      state: 'fix',
      message: '工程还没设置画幅',
      detail: '去项目设置里选 16:9 / 9:16 等画幅；不会自动修改。',
      action: { kind: 'open-settings', label: '去项目设置' },
    };
  }
  if (!isSupportedAspect(raw)) {
    return {
      ...base,
      short: '画幅不支持',
      state: 'fix',
      message: `画幅 ${raw} 不在 Studio 支持的画幅里（16:9 / 21:9 / 9:16 / 4:3 / 3:4 / 1:1）`,
      detail: '去项目设置里换成 Studio 支持的画幅；不会自动修改工程。',
      action: { kind: 'open-settings', label: '去项目设置' },
    };
  }
  const key = normalizeAspectKey(raw);
  return {
    ...base,
    short: '画幅可用',
    state: 'ok',
    message: `画幅 ${key}${size ? ` · ${formatSizeDims(size)}（${prefs.videoMp} MP）` : ''}`,
  };
}

function checkModel(input: ShotPreflightInput): CheckDraft {
  const { env, envError, modelPlan, preview } = input;
  const base = { id: 'model' as const, label: '模型' };
  const subject = renderModeOf(input.shot) === 'multiref' ? '多参考模型' : '首帧视频模型';
  if (envError) {
    return {
      ...base,
      short: '环境未检测',
      state: 'fix',
      message: `环境检测失败：${firstLine(envError)}`,
      action: { kind: 'open-env', label: '去环境与模型' },
    };
  }
  if (!env) {
    return { ...base, short: '环境未检测', state: 'fix', message: '还没有检测本机环境', action: { kind: 'open-env', label: '去环境与模型' } };
  }
  if (env.state !== 'connected') {
    return {
      ...base,
      short: env.state === 'installed-not-running' ? 'Studio 未启动' : env.state === 'not-found' ? '未找到 Studio' : env.state === 'incompatible' ? '版本不兼容' : 'Studio 未连接',
      state: 'fix',
      message: `Tela Studio 未就绪（${env.stateLabel}）：${firstLine(env.summary)}`,
      action: { kind: 'open-env', label: '去环境与模型' },
    };
  }
  if (!env.compatible || !env.ready) {
    return {
      ...base,
      short: '环境未就绪',
      state: 'fix',
      message: `运行环境还有未处理项：${firstLine(env.summary)}`,
      detail: '先在「环境与模型」按推荐下一步处理，再回来预检；本页不会启动或改动任何程序。',
      action: { kind: 'open-env', label: '去环境与模型' },
    };
  }
  // Round 13: Studio's preview-cmd compiled the real plan. When Studio reports ready with an
  // effective model, that is authoritative — e.g. the machine has the INT8 text encoder installed
  // while the catalog's INT4 recommendation is not downloaded; Studio can already run this shot.
  if (preview?.ready) {
    const eff = preview.effective;
    if (eff && (eff.checkpoint || eff.lora)) {
      const label = describeEffectiveModel(eff) ?? eff.checkpoint;
      return {
        ...base,
        short: '模型已就绪',
        state: 'ok',
        message: `${subject}已就绪（实际解析：${label}）`,
        detail: [eff.checkpoint, eff.lora].filter(Boolean).join(' + '),
      };
    }
  }
  if (!modelPlan) {
    return { ...base, short: '模型清单未读到', state: 'fix', message: '没有读到模型清单，无法核对模型文件', action: { kind: 'open-model-plan', label: '查看模型方案' } };
  }
  if (!modelPlan.available) {
    return {
      ...base,
      short: '模型清单未读到',
      state: 'fix',
      message: `模型清单不可用：${modelPlan.reason ?? 'Studio 没有返回目录清单'}`,
      action: { kind: 'open-model-plan', label: '查看模型方案' },
    };
  }
  if (modelPlan.unsupportedGpu) {
    return { ...base, short: '显卡不支持', state: 'fix', message: `当前显卡（${modelPlan.device.name}）不在官方支持范围`, action: { kind: 'open-env', label: '去环境与模型' } };
  }
  const planError = modelPlan.conflicts.find((c) => c.severity === 'error');
  if (planError) {
    return {
      ...base,
      short: '模型组合待修复',
      state: 'fix',
      message: `${subject}组合需要先修复：${firstLine(planError.message)}`,
      action: { kind: 'open-model-plan', label: '去模型方案' },
    };
  }
  const missingIds = modelPlan.missingIds;
  if (missingIds.length > 0) {
    const missingNames = modelPlan.items.filter((i) => i.missing).map((i) => i.name.replace(/\s*\([^)]*\)\s*$/, ''));
    return {
      ...base,
      short: '模型未齐',
      state: 'fix',
      message: `${subject}还缺 ${missingIds.length} 个模型文件（净新增 ${Math.round(modelPlan.netNewGb * 10) / 10} GB）`,
      detail: `缺少：${clipList(missingNames)}。去环境与模型核对后按需下载；本页不会下载。`,
      action: { kind: 'open-model-plan', label: '去模型方案' },
    };
  }
  const previewError = preview?.reasons?.[0] ?? preview?.conflicts?.find((c) => c.severity === 'error')?.message;
  if (preview && !preview.ready) {
    return {
      ...base,
      short: 'Studio 预检未通过',
      state: 'fix',
      message: `Studio 预检未通过：${firstLine(previewError ?? '模型或运行环境未就绪')}`,
      action: { kind: 'open-env', label: '去环境与模型' },
    };
  }
  const eff = preview?.effective ?? null;
  if (eff) {
    const label = describeEffectiveModel(eff) ?? eff.checkpoint;
    return {
      ...base,
      short: '模型已就绪',
      state: 'ok',
      message: `${subject}已就绪（实际解析：${label}）`,
      detail: [eff.checkpoint, eff.lora].filter(Boolean).join(' + '),
    };
  }
  return { ...base, short: '模型已就绪', state: 'ok', message: `${subject}的 ${modelPlan.installedCount} 个模型文件已就绪` };
}

function checkVram(input: ShotPreflightInput, prefs: LocalPrefs): { check: CheckDraft; tight: boolean } {
  const { env, envError, preview, previewError } = input;
  const base = { id: 'vram' as const, label: '显存' };
  const aspect = input.project.settings.aspect;
  if (envError || !env || env.state !== 'connected' || !env.compatible || !env.ready) {
    return { check: { ...base, short: '待连接后预检', state: 'warn', message: '连接并就绪 Tela Studio 后才能做显存预检', detail: '先处理「模型」一栏的环境问题，再回来预检。' }, tight: false };
  }
  if (previewError) {
    return {
      check: {
        ...base,
        short: '预检未完成',
        state: 'fix',
        message: `显存预检没有完成：${firstLine(previewError)}`,
        action: { kind: 'retry-preflight', label: '重新预检' },
      },
      tight: false,
    };
  }
  if (!preview || !preview.vram) {
    return {
      check: { ...base, short: '预检未完成', state: 'fix', message: 'Studio 没有返回显存预检结果', action: { kind: 'retry-preflight', label: '重新预检' } },
      tight: false,
    };
  }
  const v = preview.vram;
  const tight = v.level !== 'ok' || v.streamFloorTight || v.commitTight;
  const vramBits: string[] = [];
  if (v.vramTotalGb != null) vramBits.push(`${v.vramTotalGb}G 显存`);
  if (v.safeBudgetGb != null) vramBits.push(`安全线 ${v.safeBudgetGb}G`);
  if (v.estPeakGb != null) vramBits.push(`预计峰值 ${v.estPeakGb}G`);
  if (!tight) {
    return {
      check: {
        ...base,
        short: '显存够用',
        state: 'ok',
        message: vramBits.length ? `显存够用：${vramBits.join('，')}` : `显存够用：${firstLine(v.summary)}`,
        ...(v.summary ? { detail: firstLine(v.summary) } : {}),
      },
      tight: false,
    };
  }
  if (v.commitTight) {
    const bits = [v.commitAvailGb != null ? `当前可用 ${v.commitAvailGb}G` : '', v.needCommitGb != null ? `预计需 ~${v.needCommitGb}G` : ''].filter(Boolean).join('，');
    return {
      check: {
        ...base,
        short: '提交内存偏紧',
        state: 'fix',
        message: `提交内存偏紧${bits ? `：${bits}` : ''}`,
        detail: `${firstLine(v.summary)} 可在 Tela Studio 设置里开启 text=int4 或调大虚拟内存；本页不会改 Studio 设置。`,
      },
      tight: true,
    };
  }
  const curText = formatMpChoice(prefs.videoMp, aspect);
  const sug = preview.suggestedMp && preview.suggestedMp !== prefs.videoMp ? preview.suggestedMp : null;
  if (sug) {
    const sugText = formatMpChoice(sug, aspect);
    return {
      check: {
        ...base,
        short: '显存紧张',
        state: 'fix',
        message: `显存紧张：建议把分辨率从 ${curText} 降到 ${sugText}`,
        detail: `${firstLine(v.summary)} 确认前不会改任何参数。`,
        action: { kind: 'open-resolution', label: '查看建议分辨率', suggestMp: sug },
      },
      tight: true,
    };
  }
  return {
    check: {
      ...base,
      short: '显存紧张',
      state: 'fix',
      message: `显存紧张：${firstLine(v.summary)}`,
      detail: '可手动降低分辨率档位（声音/时长也会影响占用）；本页不会自动改。',
      action: { kind: 'open-resolution', label: '调整分辨率' },
    },
    tight: true,
  };
}

function nextStepFor(check: CheckDraft, input: ShotPreflightInput, vramTight: boolean): { title: string; detail: string; action?: PreflightAction } {
  const { project, shot, prefs } = input;
  const aspect = project.settings.aspect;
  switch (check.id) {
    case 'files': {
      const noFrame = !(shot.firstFrame ?? '').trim();
      return {
        title: noFrame ? '缺首帧，选择图片' : '首帧有问题，重新选择图片',
        detail: check.detail ?? '从工程素材里选一张图作为这一镜的开场画面；不会立即开始生成。',
        action: check.action,
      };
    }
    case 'refs':
      return {
        title: check.message,
        detail: check.detail ?? '普通参考图只用于多参考生成；首帧/尾帧是单独的精确起始帧控制。',
        action: check.action,
      };
    case 'duration': {
      const target = check.action?.seconds;
      return {
        title: target != null ? `时长不符合要求，改到 ${target} 秒` : '先修正这一镜的时长',
        detail: check.detail ?? '确认前会显示改动前后的差异，不会自动修改时长。',
        action: check.action,
      };
    }
    case 'aspect':
      return { title: check.message, detail: check.detail ?? '去项目设置里调整画幅；不会自动修改工程。', action: check.action };
    case 'model':
      return { title: check.message, detail: check.detail ?? '在「环境与模型」里处理完再回来；本页不会启动程序或下载模型。', action: check.action };
    case 'vram': {
      if (vramTight) {
        const sug = check.action?.suggestMp;
        return {
          title: '显存紧张，查看建议分辨率',
          detail: sug
            ? `Studio 建议把本机分辨率从 ${formatMpChoice(prefs.videoMp, aspect)} 调到 ${formatMpChoice(sug, aspect)}；确认前不会改任何参数。`
            : (check.detail ?? '可查看建议分辨率；确认前不会自动改。'),
          action: check.action,
        };
      }
      return { title: check.message, detail: check.detail ?? '重新预检一次；本页不会启动任务。', action: check.action };
    }
    case 'characters':
      return { title: check.message, detail: check.detail ?? '按首帧生成不强制角色参考图；需要时可以补充。', action: check.action };
    default:
      return { title: check.message, detail: check.detail ?? '' };
  }
}

/** Build the per-shot checks, one highlighted next step and the conclusion line. Pure. */
export function buildShotPreflight(input: ShotPreflightInput): ShotPreflight {
  const { project, shot, prefs } = input;
  const aspectRaw = String(project.settings.aspect ?? '').trim();
  const aspect = normalizeAspectKey(aspectRaw) || aspectRaw;
  const mp = normalizeVideoMp(prefs.videoMp);
  const plannedSize = videoSizeFor(aspect, mp);
  const preview = input.preview ?? null;
  const frames = preview?.effective?.frames ?? (Number.isFinite(shot.duration) && shot.duration > 0 ? h3Frames(shot.duration) : 0);
  const refPlan = buildRefPlan(project, shot, input.assetFileExists ?? null);

  const files = checkFiles(input);
  const refs = checkRefs(input);
  const characters = checkCharacters(input);
  const duration = checkDuration(input, frames);
  const aspectCheck = checkAspect(input, plannedSize);
  const model = checkModel(input);
  const vramResult = checkVram(input, prefs);
  const vram = vramResult.check;

  const checks: PreflightCheck[] = [files, refs, characters, duration, aspectCheck, model, vram].map((c) => ({
    id: c.id,
    label: c.label,
    short: c.short,
    state: c.state,
    message: c.message,
    ...(c.detail ? { detail: c.detail } : {}),
    ...(c.action ? { action: c.action } : {}),
  }));

  // Fix order is independent of display order: files → refs → duration → aspect → model → vram → characters
  const fixOrder: PreflightCheckId[] = ['files', 'refs', 'duration', 'aspect', 'model', 'vram', 'characters'];
  const fixes = fixOrder.map((id) => checks.find((c) => c.id === id)!).filter((c) => c.state === 'fix');
  const warns = checks.filter((c) => c.state === 'warn');
  const firstFix = fixes[0] ?? null;
  const firstWarn = warns[0] ?? null;

  let headline: string;
  let nextStep: ShotPreflight['nextStep'];
  let nextCheckId: PreflightCheckId | null = null;
  if (firstFix) {
    headline = `还不能跑：${firstFix.short}`;
    nextStep = nextStepFor(firstFix, input, vramResult.tight);
    nextCheckId = firstFix.id;
  } else if (firstWarn) {
    headline = `可以跑，有 ${warns.length} 条提醒：${firstWarn.short}`;
    nextStep = nextStepFor(firstWarn, input, false);
    nextCheckId = firstWarn.id;
  } else {
    headline = '可以跑：预检通过';
    nextStep = {
      title: '这一镜可以跑，预检通过',
      detail: '文件、参考、角色、时长、画幅、模型和显存都通过。预检本身不会启动任务或显卡；核对「本次将送出」后点「生成视频」才会提交。',
    };
  }

  const modelPlan = input.modelPlan ?? null;
  const eff = preview?.effective ?? null;
  const params: PreflightParams = {
    duration: shot.duration,
    aspect,
    mp,
    size: plannedSize,
    frames,
    audioMode: resolvedAudioMode(shot, prefs),
    precision: prefs.precision,
    gpuName: modelPlan?.device?.name ?? input.env?.facts.gpu ?? null,
    actualSize: eff?.size ?? null,
    actualCheckpoint: eff?.checkpoint ?? null,
    actualLora: eff?.lora ?? null,
    renderMode: refPlan.mode,
  };

  return {
    shotId: shot.id,
    displayNo: input.displayNo,
    headline,
    ready: fixes.length === 0,
    checks,
    nextStep,
    nextCheckId,
    params,
    modelMissing: model.state === 'ok' ? 0 : modelPlan?.missingCount ?? 0,
    modelMissingIds: model.state === 'ok' ? [] : modelPlan?.missingIds ?? [],
    vramTight: vramResult.tight,
    renderMode: refPlan.mode,
    refs: refPlan.items,
    refsSent: refPlan.sent.length,
    refsDropped: refPlan.dropped,
    simulated: input.simulated || preview?.simulated ? true : undefined,
  };
}

// ---------------------------------------------------------------------------
// Browser-preview (mock) Studio preview simulator — same shape as the real sanitized preview
// ---------------------------------------------------------------------------

export interface SimulateShotPreviewInput {
  device: ModelGpuDevice | null;
  modelPlan: ModelPlan | null;
  aspect: string;
  mp: VideoMpTier;
  seconds: number;
  audioMode: AudioMode;
  /** Round 19: FL2VA first-frame vs Ref2VA multiref effective model */
  renderMode?: RenderMode;
  /** mock-only: pretend the card is a 6 GB GPU so a high tier trips the streaming budget */
  simulateVram?: boolean;
}

function safeVramGb(total: number, free: number): number {
  if (total <= 0) return 0;
  let reserve: number;
  let pad: number;
  if (total >= 28) [reserve, pad] = [3.2, 0.8];
  else if (total >= 20) [reserve, pad] = [2.8, 0.8];
  else if (total >= 14) [reserve, pad] = [2.2, 0.8];
  else if (total >= 9.5) [reserve, pad] = [1.8, 0.6];
  else if (total > 7) [reserve, pad] = [1.2, 0.5];
  else [reserve, pad] = [1.1, 0.4];
  const idleAvail = Math.max(3.5, total - reserve);
  const base = free > 0 && free >= total * 0.45 ? Math.min(idleAvail, free) : idleAvail;
  return Math.round(Math.max(3.5, base - pad) * 10) / 10;
}

function recommendedBudgetGb(total: number, safe: number): number {
  if (total <= 0) return 12;
  if (total <= 7) return safe >= 4.4 ? 4.5 : safe >= 4.1 ? 4.2 : 4;
  if (total <= 9) return safe >= 5.9 ? 6 : 5;
  if (total <= 11) return Math.max(6, Math.min(8, Math.floor(safe)));
  if (total <= 13.5) return Math.max(7, Math.min(9, Math.floor(safe)));
  if (total <= 17.5) return Math.max(10, Math.min(12, Math.floor(safe - 0.5)));
  if (total <= 27.5) return Math.max(12, Math.min(Math.floor(safe - 2), Math.floor(total - 6)));
  return Math.max(16, Math.min(Math.floor(safe - 3), Math.floor(total - 7)));
}

function precisionFromChoice(choice: ModelPrecisionChoice, device: ModelGpuDevice | null): ModelPrecision {
  if (choice !== 'auto') return choice;
  const rec = device?.recommendedPrecision;
  return rec === 'nvfp4' || rec === 'int8' ? rec : 'int4';
}

export function simulateShotPreview(input: SimulateShotPreviewInput): StudioShotPreview {
  const baseDevice: ModelGpuDevice = input.device ?? {
    index: 0,
    name: '模拟显卡',
    vramTotalGb: 12,
    vramFreeGb: 10.4,
    gpuCc: 86,
    ccSupported: true,
    isBlackwell: false,
    recommendedPrecision: 'int4',
  };
  const device: ModelGpuDevice = input.simulateVram
    ? { ...baseDevice, name: '模拟弱显卡（6 GB）', vramTotalGb: 6, vramFreeGb: 5.1, isBlackwell: false, recommendedPrecision: 'int4' }
    : baseDevice;
  const precision = precisionFromChoice(input.modelPlan?.precision.selected ?? 'auto', device);
  const aspect = normalizeAspectKey(input.aspect);
  const size = videoSizeFor(aspect, input.mp) ?? '1312x736';
  const m = /^(\d+)x(\d+)$/.exec(size);
  const width = m ? Number(m[1]) : 1312;
  const height = m ? Number(m[2]) : 736;
  const frames = h3Frames(input.seconds);
  const dur = Math.max(0.5, frames / 24);
  const mpVal = (Math.max(256, width) * Math.max(256, height)) / 1_000_000;
  const resident = precision === 'int8' ? 24.2 : precision === 'nvfp4' ? 13.8 : 12.8;
  const act = Math.round((0.75 + 0.42 * mpVal * Math.max(1, dur)) * 100) / 100;
  const estPeak = Math.round((resident + act) * 10) / 10;
  const keepRing = precision === 'int8' ? 3.1 : 2.2;
  const streamFloor = Math.round((keepRing + act) * 10) / 10;
  const total = input.simulateVram ? 6 : (device?.vramTotalGb ?? 12);
  const free = input.simulateVram ? 5.1 : (device?.vramFreeGb ?? 10.4);
  const safe = safeVramGb(total, free);
  const budgetGb = recommendedBudgetGb(total, safe);
  const budgetFlag = Number.isInteger(budgetGb) ? `${budgetGb}gb` : `${Math.floor(budgetGb * 1024 / 100) * 100}mb`;
  const streamFloorTight = streamFloor > budgetGb + 0.3;
  const commitTight = false;
  const commitAvail = 39;
  const needCommit = precision === 'int8' ? 50 : 29;
  const level: ShotVramInfo['level'] = commitTight ? 'err' : streamFloorTight ? 'warn' : 'ok';
  const summary = streamFloorTight
    ? `流式预算偏紧：当前安全线 (推荐安全) = ${budgetFlag}，但本任务全流式底噪约 ~${streamFloor}G（建议降分辨率档位、调高安全线或用 || 分段）。`
    : `按块流式护航 (推荐安全)：${Math.round(total)}G 显存 · 预算 ${budgetFlag} · 提交 ${commitAvail}G · 单次整段直出。`;
  const vram: ShotVramInfo = {
    level,
    summary,
    vramTotalGb: total,
    safeBudgetGb: safe,
    estPeakGb: estPeak,
    streamFloorGb: streamFloor,
    streamFloorTight,
    commitTight,
    commitAvailGb: commitAvail,
    needCommitGb: needCommit,
    vramBudget: budgetFlag,
    ...(input.simulateVram ? { simulated: true } : {}),
  };

  const plan = input.modelPlan;
  const multiref = input.renderMode === 'multiref';
  const videoItem = multiref
    ? plan?.items.find((i) => i.id.startsWith('dit_ref2va')) ?? plan?.items.find((i) => i.role === 'ref2va')
    : plan?.items.find((i) => i.id.startsWith('dit_fl2va')) ?? plan?.items.find((i) => i.role === 'fl2va');
  const loraItem = multiref
    ? plan?.items.find((i) => i.id.startsWith('lora_pika_ref2va'))
    : plan?.items.find((i) => i.id.startsWith('lora_lightx2v'));
  const checkpoint =
    videoItem?.filename ??
    (multiref
      ? precision === 'int8'
        ? 'minimax_h3_ref2va_pruned_int8_convrot.safetensors'
        : precision === 'nvfp4'
          ? 'minimax-h3-ref2va-nvfp4.safetensors'
          : 'minimax-h3-ref2va-int4.safetensors'
      : precision === 'int8'
        ? 'minimax-h3-fl2va-int8.safetensors'
        : precision === 'nvfp4'
          ? 'minimax-h3-fl2va-nvfp4.safetensors'
          : 'minimax-h3-fl2va-int4.safetensors');
  const lora = loraItem?.filename ?? (multiref ? 'pika_h3_flex_ref2va_v1_bf16.safetensors' : 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors');
  const eff = { checkpoint, lora, size, frames, gpuDevice: device?.index ?? 0 };

  const missing = plan?.missingCount ?? 0;
  const planError = plan?.conflicts.find((c) => c.severity === 'error');
  const ready = !!plan && plan.available && !plan.unsupportedGpu && missing === 0 && !planError;
  const reasons = !plan || !plan.available
    ? ['模型清单不可用']
    : plan.unsupportedGpu
      ? ['当前显卡不在官方支持范围']
      : planError
        ? [planError.message]
        : missing > 0
          ? [`缺少 ${missing} 个模型文件`]
          : [];

  return { ready, reasons, conflicts: [], vram, effective: eff, ...(input.simulateVram ? { simulated: true } : {}) };
}

/** Lower tier whose simulated preview clears the VRAM check, with its Studio size. */
export function simulateSuggestedMp(input: Omit<SimulateShotPreviewInput, 'mp'> & { currentMp: string }): { mp: VideoMpTier; size: string | null } | null {
  for (const tier of lowerMpTiers(input.currentMp)) {
    const p = simulateShotPreview({ ...input, mp: tier });
    const v = p.vram;
    if (!v || (v.level === 'ok' && !v.streamFloorTight && !v.commitTight)) return { mp: tier, size: videoSizeFor(input.aspect, tier) };
  }
  return null;
}

/** Model purpose ids the preflight checks (first-frame video for the default mode). */
export const PREFLIGHT_MODEL_PURPOSE = MODEL_PURPOSES[0].id;

/** Round 19: model purpose that matches the shot's generation mode (video = FL2VA, swap = Ref2VA). */
export function preflightPurposeFor(mode: RenderMode): ModelPurposeId {
  return mode === 'multiref' ? 'swap' : PREFLIGHT_MODEL_PURPOSE;
}

/** Human label for a local precision choice (for the preference summary line). */
export function precisionChoiceLabel(choice: ModelPrecisionChoice): string {
  return choice === 'auto' ? '跟随设备推荐' : precisionLabel(choice);
}
