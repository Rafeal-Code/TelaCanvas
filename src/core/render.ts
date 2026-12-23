// Round 11/12: pure types + labels shared by the server render adapter, the browser mock and the
// panel. A submission freezes its exact input, advances through explicit stages (never fake
// percentages), and lands as a candidate take that never auto-selects itself. Round 12 adds the
// fault distinctions: 发送结果未知 (unknown), 生成失败 (failed) and 视频已生成但归档失败
// (archive_failed), plus input diffs and orphan/review markers.
import { AUDIO_MODE_LABELS } from './shotPreflight';
import type { AudioMode } from './shotPreflight';
import { REF_SLOT_LABELS, RENDER_MODE_LABELS } from './refs';
import type { RefSlot, RenderMode } from './types';

export type RenderStage =
  | 'checking'
  | 'queued'
  | 'generating'
  | 'saving'
  | 'ready'
  | 'failed'
  | 'unknown'
  | 'archive_failed';

/** The five user-visible stages in order; the others are explicit problem states, not steps. */
export const RENDER_STAGES: RenderStage[] = ['checking', 'queued', 'generating', 'saving', 'ready'];

export const RENDER_STAGE_LABEL: Record<RenderStage, string> = {
  checking: '检查中',
  queued: '排队',
  generating: '生成',
  saving: '正在保存',
  ready: '待选用',
  failed: '生成失败',
  unknown: '提交待核对',
  archive_failed: '归档失败',
};

export const RENDER_VERSION_COUNT = 1;

export function isActiveRenderStage(stage: RenderStage): boolean {
  return stage === 'checking' || stage === 'queued' || stage === 'generating' || stage === 'saving';
}

/** A problem state that needs the user's eyes (never counted as a running task). */
export function isProblemRenderStage(stage: RenderStage): boolean {
  return stage === 'failed' || stage === 'unknown' || stage === 'archive_failed';
}

export type RenderPromptSource = 'manual' | 'template';

// ---------------------------------------------------------------------------
// Round 21: 声音与增强 — dubbing (配音) and upscaling (放大) are separate operations that derive a
// NEW candidate take from an existing archived take. The source take is never modified or replaced
// and Shot.selectedTakeId is never changed automatically.
// ---------------------------------------------------------------------------

export type EnhanceKind = 'dub' | 'upscale';

export const ENHANCE_KIND_LABEL: Record<EnhanceKind, string> = { dub: '配音', upscale: '放大' };

export type UpscalerChoice = 'relayvsr-x2' | 'relayvsr-x4' | 'seedvr2-3b' | 'seedvr2-7b';

export interface UpscalerOption {
  id: UpscalerChoice;
  label: string;
  short: string;
  scale: number;
  hint: string;
}

export const UPSCALER_OPTIONS: UpscalerOption[] = [
  {
    id: 'relayvsr-x2',
    label: 'RelayVSR ×2 · 快速清晰',
    short: 'RelayVSR ×2',
    scale: 2,
    hint: '2 倍放大，速度快、显存占用较小；需已安装 RelayVSR ×2 模型包',
  },
  {
    id: 'relayvsr-x4',
    label: 'RelayVSR ×4 · 四倍清晰',
    short: 'RelayVSR ×4',
    scale: 4,
    hint: '4 倍放大，直接输出更高分辨率；需已安装 RelayVSR ×4 模型包',
  },
  {
    id: 'seedvr2-3b',
    label: 'SeedVR2 3B · 质感 ×2',
    short: 'SeedVR2 3B',
    scale: 2,
    hint: '偏重人脸纹理与时序细节的质感超分，显存需求高于 RelayVSR',
  },
  {
    id: 'seedvr2-7b',
    label: 'SeedVR2 7B · 质感旗舰 ×2',
    short: 'SeedVR2 7B',
    scale: 2,
    hint: '旗舰质感超分，显存需求最高；低显存机器可能无法运行',
  },
];

export function upscalerOption(id: string | null | undefined): UpscalerOption | null {
  return UPSCALER_OPTIONS.find((o) => o.id === id) ?? null;
}

/** Durable description of a derived (enhanced) job/take. No local paths are shown in views. */
export interface RenderDeriveStored {
  kind: EnhanceKind;
  /** the archived take this candidate was derived from (same shot) */
  sourceTakeId: string;
  /** source take file (project-relative takes/tk_*.mp4) and frozen digest of its bytes */
  sourceFile: string;
  sourceSha256: string;
  sourceBytes: number;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceDuration?: number;
  /** 1-based version of the source take when this derive was prepared */
  sourceVersion?: number | null;
  /** dub: frozen dialogue/voice prompt sent to Studio */
  prompt?: string;
  /** upscale: chosen upscaler preset and scale */
  upscaler?: UpscalerChoice;
  scale?: number;
}

export interface RenderDeriveView {
  kind: EnhanceKind;
  kindLabel: string;
  sourceTakeId: string;
  sourceVersion: number | null;
  sourceAvailable: boolean;
  prompt?: string;
  upscaler?: UpscalerChoice;
  scale?: number;
  /** e.g. 给 V2 配音 / 放大 V2 · RelayVSR ×2 */
  label: string;
  /** e.g. 无损配音 · 画面沿用原片 / 放大 2× · RelayVSR ×2 */
  summary: string;
}

export function deriveSummary(kind: EnhanceKind, upscaler?: UpscalerChoice, scale?: number): string {
  if (kind === 'dub') return '无损配音 · 画面沿用原片';
  const opt = upscalerOption(upscaler);
  const sc = scale ?? opt?.scale ?? 2;
  return `放大 ${sc}× · ${opt?.short ?? '超分'}`;
}

export function deriveLabel(kind: EnhanceKind, sourceVersion: number | null | undefined, upscaler?: UpscalerChoice, scale?: number): string {
  const src = sourceVersion != null && sourceVersion > 0 ? `V${sourceVersion}` : '原片';
  if (kind === 'dub') return `给 ${src} 配音`;
  const opt = upscalerOption(upscaler);
  return `放大 ${src} · ${opt?.short ?? `${scale ?? 2}×`}`;
}

export function deriveModelLabel(d: Pick<RenderDeriveStored, 'kind' | 'upscaler' | 'scale'>): string {
  if (d.kind === 'dub') return '无损配音';
  return deriveSummary(d.kind, d.upscaler, d.scale);
}

export function renderDeriveView(d: RenderDeriveStored, sourceVersion: number | null = d.sourceVersion ?? null, sourceAvailable = true): RenderDeriveView {
  const opt = d.kind === 'upscale' ? upscalerOption(d.upscaler) : null;
  return {
    kind: d.kind,
    kindLabel: ENHANCE_KIND_LABEL[d.kind],
    sourceTakeId: d.sourceTakeId,
    sourceVersion,
    sourceAvailable,
    ...(d.kind === 'dub' && d.prompt != null ? { prompt: d.prompt } : {}),
    ...(d.kind === 'upscale' && opt ? { upscaler: opt.id, scale: d.scale ?? opt.scale } : {}),
    label: deriveLabel(d.kind, sourceVersion, d.upscaler, d.scale),
    summary: deriveSummary(d.kind, d.upscaler, d.scale),
  };
}

/** Round 21: one-time review of a dub/upscale operation bound to a source take + frozen prompt/preset. */
export interface EnhancePrepareView {
  prepareId: string;
  shotId: string;
  displayNo: string;
  kind: EnhanceKind;
  kindLabel: string;
  sourceTakeId: string;
  sourceVersion: number | null;
  sourceAvailable: boolean;
  sourceDuration?: number;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceBytes: number;
  prompt?: string;
  upscaler?: UpscalerChoice;
  scale?: number;
  upscalerLabel?: string;
  label: string;
  summary: string;
  studioVersion: string | null;
  ready: boolean;
  reasons: string[];
  warnings: string[];
  expiresAt: string;
}

export interface RenderFirstFrameView {
  assetId: string;
  name: string;
  bytes: number;
  width?: number;
  height?: number;
}

/** Round 19: one ordinary reference image sent in multiref order (never an exact frame). */
export interface RenderRefView {
  assetId: string;
  name: string;
  slot: RefSlot;
  bytes: number;
  width?: number;
  height?: number;
}

export interface RenderRefStored extends RenderRefView {
  file: string;
  sha256: string;
}

export interface RenderModelView {
  checkpoint: string;
  lora: string;
  /** human label such as 首帧视频 FL2VA · INT4 + LightX2V 8 步加速 */
  label: string;
  size: string | null;
  frames: number;
}

/** Everything the panel shows before submitting; no local paths, hashes or secrets. */
export interface RenderInputView {
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  projectId: string;
  prompt: string;
  promptNeg: string;
  promptSource: RenderPromptSource;
  duration: number;
  aspect: string;
  audioMode: AudioMode;
  mp: string;
  size: string | null;
  frames: number;
  model: RenderModelView | null;
  firstFrame: RenderFirstFrameView | null;
  /** Round 18: optional tail frame sent as Studio last_frame (old snapshots omit it) */
  lastFrame?: RenderFirstFrameView | null;
  /** Round 19: fl2va (exact first frame) or multiref (ordered ordinary references); old snapshots omit it */
  renderMode?: RenderMode;
  /** Round 19: ordered ordinary reference images sent (multiref only; at most 9) */
  refs?: RenderRefView[];
  versionCount: number;
}

/** Server/side ledger copy: same as the view plus the project-relative file and content hash. */
export interface RenderInputStored extends Omit<RenderInputView, 'firstFrame' | 'lastFrame' | 'refs'> {
  firstFrame: (RenderFirstFrameView & { file: string; sha256: string }) | null;
  lastFrame?: (RenderFirstFrameView & { file: string; sha256: string }) | null;
  refs?: RenderRefStored[];
}

/**
 * Round 13: the one frozen Studio request payload shared by the submit-time preview-cmd and the
 * actual /api/generate/video order. Model and size come from the frozen effective preview values,
 * so Studio resolves exactly the same plan for both calls (no silent divergence).
 */
export interface RenderStudioParams {
  video_submode: 'fl2va' | 'multiref';
  checkpoint: string;
  lora: string;
  prompt: string;
  prompt_neg: string;
  seconds: number;
  aspect: string;
  mp: string;
  size: string;
  audio_mode: AudioMode;
  first_frame: string;
  last_frame: string;
  /** Round 19: ordered reference uploads for multiref (at most 9); absent for fl2va */
  ref_items?: string[];
  batch_count: 1;
  seed: -1;
}

export function buildRenderStudioParams(
  input: RenderInputView | RenderInputStored,
  firstFrame: string,
  lastFrame = '',
  refItems: string[] = [],
): RenderStudioParams {
  const multiref = input.renderMode === 'multiref';
  return {
    video_submode: multiref ? 'multiref' : 'fl2va',
    checkpoint: input.model?.checkpoint || 'auto',
    lora: input.model?.lora || 'auto',
    prompt: input.prompt,
    prompt_neg: input.promptNeg,
    seconds: input.duration,
    aspect: input.aspect,
    mp: input.mp,
    size: input.size ?? '',
    audio_mode: input.audioMode,
    first_frame: multiref ? '' : firstFrame,
    last_frame: multiref ? '' : lastFrame,
    ...(multiref ? { ref_items: [...refItems] } : {}),
    batch_count: 1,
    seed: -1,
  };
}

function frameView(ff: RenderFirstFrameView): RenderFirstFrameView {
  return {
    assetId: ff.assetId,
    name: ff.name,
    bytes: ff.bytes,
    ...(ff.width != null ? { width: ff.width } : {}),
    ...(ff.height != null ? { height: ff.height } : {}),
  };
}

function refView(ref: RenderRefView): RenderRefView {
  return {
    assetId: ref.assetId,
    name: ref.name,
    slot: ref.slot,
    bytes: ref.bytes,
    ...(ref.width != null ? { width: ref.width } : {}),
    ...(ref.height != null ? { height: ref.height } : {}),
  };
}

export function renderInputView(input: RenderInputView | RenderInputStored): RenderInputView {
  const ff = input.firstFrame;
  const lf = input.lastFrame ?? null;
  const refs = input.refs ?? [];
  return {
    shotId: input.shotId,
    sceneId: input.sceneId,
    episodeId: input.episodeId,
    displayNo: input.displayNo,
    projectId: input.projectId,
    prompt: input.prompt,
    promptNeg: input.promptNeg,
    promptSource: input.promptSource,
    duration: input.duration,
    aspect: input.aspect,
    audioMode: input.audioMode,
    mp: input.mp,
    size: input.size,
    frames: input.frames,
    model: input.model ? { ...input.model } : null,
    firstFrame: ff ? frameView(ff) : null,
    ...(lf ? { lastFrame: frameView(lf) } : {}),
    ...(input.renderMode ? { renderMode: input.renderMode } : {}),
    ...(refs.length ? { refs: refs.map(refView) } : {}),
    versionCount: input.versionCount,
  };
}

// ---------------------------------------------------------------------------
// Round 12: input diff (what changed between the frozen snapshot and the shot now)
// ---------------------------------------------------------------------------

export interface RenderDiffCurrent {
  prompt: string;
  promptNeg: string;
  duration: number;
  aspect: string;
  audioMode: AudioMode;
  mp: string;
  size: string | null;
  model: { checkpoint: string; lora: string; label: string } | null;
  firstFrame: { assetId: string; name: string; sha256?: string } | null;
  lastFrame?: { assetId: string; name: string; sha256?: string } | null;
  renderMode?: RenderMode;
  refs?: { assetId: string; name: string; slot: RefSlot; sha256?: string }[];
}

export interface RenderInputDiff {
  field:
    | 'prompt'
    | 'promptNeg'
    | 'firstFrame'
    | 'lastFrame'
    | 'renderMode'
    | 'refs'
    | 'duration'
    | 'aspect'
    | 'audioMode'
    | 'mp'
    | 'size'
    | 'model';
  label: string;
  before: string;
  after: string;
}

type DiffRefLike = { assetId: string; name: string; slot: RefSlot; sha256?: string };

function refOrderLabel(refs: DiffRefLike[]): string {
  if (!refs.length) return '（无）';
  return refs.map((r, i) => `${i + 1}. ${REF_SLOT_LABELS[r.slot]}·${r.name}`).join(' → ');
}

function refsDiffer(a: DiffRefLike[], b: DiffRefLike[]): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.assetId !== y.assetId || x.slot !== y.slot) return true;
    const sx = x.sha256 ?? '';
    const sy = y.sha256 ?? '';
    if (sx && sy && sx !== sy) return true;
  }
  return false;
}

/** Compare the frozen snapshot with the shot as it is now; empty means identical. */
export function diffRenderInputs(
  snapshot: RenderInputView | RenderInputStored,
  current: RenderDiffCurrent | null | undefined,
): RenderInputDiff[] {
  if (!current) return [];
  const out: RenderInputDiff[] = [];
  const add = (field: RenderInputDiff['field'], label: string, before: string, after: string) => {
    if (before !== after) out.push({ field, label, before, after });
  };
  add('prompt', '最终文案', snapshot.prompt, current.prompt);
  add('promptNeg', '负向文案', snapshot.promptNeg || '（无）', current.promptNeg || '（无）');

  const compareFrame = (
    field: 'firstFrame' | 'lastFrame',
    label: string,
    beforeFrame: RenderFirstFrameView | null,
    afterFrame: RenderDiffCurrent['firstFrame'],
  ) => {
    if (!beforeFrame && afterFrame) out.push({ field, label, before: `（当时没有${label}）`, after: afterFrame.name });
    else if (beforeFrame && !afterFrame) out.push({ field, label, before: beforeFrame.name, after: `（现在没有${label}）` });
    else if (beforeFrame && afterFrame) {
      const curSha = afterFrame.sha256;
      const snapSha = 'sha256' in beforeFrame ? beforeFrame.sha256 : '';
      const same = (curSha ?? '') && snapSha ? curSha === snapSha : afterFrame.assetId === beforeFrame.assetId;
      if (!same) {
        const sameName = beforeFrame.name === afterFrame.name;
        out.push({
          field,
          label,
          before: sameName ? `${beforeFrame.name}（原图）` : beforeFrame.name,
          after: sameName ? `${afterFrame.name}（内容已换）` : afterFrame.name,
        });
      }
    }
  };
  compareFrame('firstFrame', '首帧', snapshot.firstFrame, current.firstFrame);
  compareFrame('lastFrame', '尾帧', snapshot.lastFrame ?? null, current.lastFrame ?? null);

  const modeBefore: RenderMode = (snapshot.renderMode ?? 'fl2va') === 'multiref' ? 'multiref' : 'fl2va';
  const modeAfter: RenderMode = current.renderMode === 'multiref' ? 'multiref' : 'fl2va';
  add('renderMode', '出片方式', RENDER_MODE_LABELS[modeBefore], RENDER_MODE_LABELS[modeAfter]);
  const refsBefore: DiffRefLike[] = snapshot.refs ?? [];
  const refsAfter: DiffRefLike[] = current.refs ?? [];
  if (refsDiffer(refsBefore, refsAfter)) {
    out.push({
      field: 'refs',
      label: '参考图',
      before: refOrderLabel(refsBefore),
      after: refOrderLabel(refsAfter),
    });
  }

  add('duration', '时长', `${snapshot.duration} 秒`, `${current.duration} 秒`);
  add('aspect', '画幅', snapshot.aspect, current.aspect);
  add('audioMode', '声音', AUDIO_MODE_LABELS[snapshot.audioMode] ?? snapshot.audioMode, AUDIO_MODE_LABELS[current.audioMode] ?? current.audioMode);
  add('mp', '分辨率档位', `${snapshot.mp} MP`, `${current.mp} MP`);
  add('size', '分辨率', snapshot.size ?? '—', current.size ?? '—');
  const modelBefore = snapshot.model?.label ?? 'Studio 默认模型';
  const modelAfter = current.model?.label ?? 'Studio 默认模型';
  const modelSame =
    modelBefore === modelAfter &&
    (snapshot.model?.checkpoint ?? '') === (current.model?.checkpoint ?? '') &&
    (snapshot.model?.lora ?? '') === (current.model?.lora ?? '');
  if (!modelSame) out.push({ field: 'model', label: '模型', before: modelBefore, after: modelAfter });
  return out;
}

/** Round 14: express a frozen input as the "current" side of diffRenderInputs (version vs version). */
export function renderInputAsDiffCurrent(input: RenderInputView | RenderInputStored): RenderDiffCurrent {
  const ff = input.firstFrame;
  const lf = input.lastFrame ?? null;
  const lfSha = lf ? (lf as { sha256?: unknown }).sha256 : undefined;
  const refs = (input.refs ?? []).map((r) => ({
    assetId: r.assetId,
    name: r.name,
    slot: r.slot,
    ...('sha256' in r && typeof r.sha256 === 'string' && r.sha256 ? { sha256: r.sha256 } : {}),
  }));
  return {
    prompt: input.prompt,
    promptNeg: input.promptNeg,
    duration: input.duration,
    aspect: input.aspect,
    audioMode: input.audioMode,
    mp: input.mp,
    size: input.size,
    model: input.model ? { checkpoint: input.model.checkpoint, lora: input.model.lora, label: input.model.label } : null,
    ...(input.renderMode ? { renderMode: input.renderMode } : {}),
    ...(refs.length ? { refs } : {}),
    firstFrame: ff
      ? { assetId: ff.assetId, name: ff.name, ...('sha256' in ff && ff.sha256 ? { sha256: ff.sha256 } : {}) }
      : null,
    lastFrame: lf
      ? { assetId: lf.assetId, name: lf.name, ...(typeof lfSha === 'string' && lfSha ? { sha256: lfSha } : {}) }
      : null,
  };
}

/** Round 14: differences between two frozen inputs (e.g. V2 vs V1); empty means identical. */
export function diffRenderInputsBetween(
  base: RenderInputView | RenderInputStored,
  other: RenderInputView | RenderInputStored,
): RenderInputDiff[] {
  return diffRenderInputs(base, renderInputAsDiffCurrent(other));
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface RenderPrepareView {
  prepareId: string;
  shotId: string;
  displayNo: string;
  projectId: string;
  revision: number;
  expiresAt: string;
  digest: string;
  input: RenderInputView;
  /** verified local Tela Studio version frozen with this review (0.5.x) */
  studioVersion: string | null;
  /** Round 14: when reusing a take's frozen params, that take id (otherwise null) */
  reuseTakeId: string | null;
  /** Round 14: differences between the reused take's input and the shot's current input */
  reuseDiff: RenderInputDiff[];
}

export type RenderProblem = 'submission_unknown' | 'task_not_found' | 'studio_unreachable' | null;

export interface RenderJobView {
  id: string;
  submissionId: string;
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  stage: RenderStage;
  active: boolean;
  taskId: string | null;
  takeId: string | null;
  seed: number | null;
  studioVersion: string | null;
  input: RenderInputView;
  error: string | null;
  problem: RenderProblem;
  problemNote: string | null;
  inputStale: boolean;
  inputDiff: RenderInputDiff[];
  orphan: boolean;
  needsReview: boolean;
  reviewNote: string | null;
  archiveAttempts: number;
  createdAt: string;
  submittedAt: string | null;
  updatedAt: string;
  finishedAt: string | null;
  archivedAt: string | null;
  elapsedMs: number;
  /** Round 21: present when this job is a dub/upscale derivation of an archived take */
  derive?: RenderDeriveView;
}

export interface RenderTakeView {
  id: string;
  shotId: string;
  jobId: string;
  taskId: string | null;
  createdAt: string;
  archivedAt: string;
  bytes: number;
  width?: number;
  height?: number;
  duration?: number;
  seed: number | null;
  modelLabel: string;
  studioVersion: string | null;
  input: RenderInputView;
  /** project-relative media path (takes/<id>.mp4) */
  file: string;
  /** Round 14: the archived original still exists under takes/ (reference check) */
  available: boolean;
  inputStale: boolean;
  inputDiff: RenderInputDiff[];
  orphan: boolean;
  needsReview: boolean;
  reviewNote: string | null;
  /** Round 21: present when this take was derived by 配音 / 放大 from another archived take */
  derive?: RenderDeriveView;
}

export interface RenderJobsResult {
  jobs: RenderJobView[];
  takes: RenderTakeView[];
}

/** Read-only Studio queue summary used by 提交待核对 (never exposes local paths/secrets). */
export interface RenderQueueTaskView {
  id: string;
  status: string;
  kind: string;
  title: string;
  promptExcerpt: string;
  createdAt: string | null;
}

export interface RenderQueueView {
  reachable: boolean;
  message: string | null;
  activeId: string | null;
  pendingCount: number;
  tasks: RenderQueueTaskView[];
}

/** Stage + elapsed only: no invented progress percentage. */
export function formatRenderElapsed(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  if (total < 60) return `${total} 秒`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m} 分 ${String(s).padStart(2, '0')} 秒`;
}

export function renderElapsedMs(
  job: Pick<RenderJobView, 'createdAt' | 'finishedAt' | 'archivedAt' | 'updatedAt' | 'active'>,
  now = Date.now(),
): number {
  const start = Date.parse(job.createdAt);
  if (!Number.isFinite(start)) return 0;
  const endIso = job.finishedAt || job.archivedAt || (job.active ? null : job.updatedAt);
  const end = endIso ? Date.parse(endIso) : NaN;
  return Math.max(0, (Number.isFinite(end) ? end : now) - start);
}
