// Round 11 先用假 Studio 跑通一镜: pure types + labels shared by the server render adapter, the
// browser mock and the panel. A submission freezes its exact input, advances through explicit
// stages (never fake percentages), and lands as a candidate take that never auto-selects itself.
import type { AudioMode } from './shotPreflight';

export type RenderStage = 'checking' | 'queued' | 'generating' | 'saving' | 'ready' | 'failed';

/** The five user-visible stages in order; `failed` is a terminal error state, not a step. */
export const RENDER_STAGES: RenderStage[] = ['checking', 'queued', 'generating', 'saving', 'ready'];

export const RENDER_STAGE_LABEL: Record<RenderStage, string> = {
  checking: '检查中',
  queued: '排队',
  generating: '生成',
  saving: '正在保存',
  ready: '待选用',
  failed: '失败',
};

export const RENDER_VERSION_COUNT = 1;

export function isActiveRenderStage(stage: RenderStage): boolean {
  return stage === 'checking' || stage === 'queued' || stage === 'generating' || stage === 'saving';
}

export type RenderPromptSource = 'manual' | 'template';

export interface RenderFirstFrameView {
  assetId: string;
  name: string;
  bytes: number;
  width?: number;
  height?: number;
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
  versionCount: number;
}

/** Server/side ledger copy: same as the view plus the project-relative file and content hash. */
export interface RenderInputStored extends Omit<RenderInputView, 'firstFrame'> {
  firstFrame: (RenderFirstFrameView & { file: string; sha256: string }) | null;
}

export function renderInputView(input: RenderInputView | RenderInputStored): RenderInputView {
  const ff = input.firstFrame;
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
    firstFrame: ff
      ? {
          assetId: ff.assetId,
          name: ff.name,
          bytes: ff.bytes,
          ...(ff.width != null ? { width: ff.width } : {}),
          ...(ff.height != null ? { height: ff.height } : {}),
        }
      : null,
    versionCount: input.versionCount,
  };
}

export interface RenderPrepareView {
  prepareId: string;
  shotId: string;
  displayNo: string;
  projectId: string;
  revision: number;
  expiresAt: string;
  digest: string;
  input: RenderInputView;
}

export interface RenderJobView {
  id: string;
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  stage: RenderStage;
  active: boolean;
  taskId: string | null;
  takeId: string | null;
  input: RenderInputView;
  error: string | null;
  createdAt: string;
  submittedAt: string | null;
  updatedAt: string;
  finishedAt: string | null;
  archivedAt: string | null;
  elapsedMs: number;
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
  input: RenderInputView;
  /** project-relative media path (takes/<id>.mp4) */
  file: string;
}

export interface RenderJobsResult {
  jobs: RenderJobView[];
  takes: RenderTakeView[];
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
