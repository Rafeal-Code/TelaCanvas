// Round 17 首帧生成: shared shapes for image-generation candidates of a shot's first frame.
// Candidates live in their own ledger/media (frames/) and are never bound automatically — only the
// explicit "用这版作首帧" action materializes a candidate into assets/ and sets shot.firstFrame.
// Existing image assets keep working through the normal first-frame picker; changing the frame
// never rewrites archived video takes or their frozen input snapshots.

export type FrameStage = 'queued' | 'generating' | 'saving' | 'ready' | 'failed' | 'unknown';

export const FRAME_STAGE_LABEL: Record<FrameStage, string> = {
  queued: '排队',
  generating: '生成',
  saving: '正在保存',
  ready: '待选用',
  failed: '生成失败',
  unknown: '提交待核对',
};

export const FRAME_ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
export const FRAME_MEGAPIXELS = '4mp';

export function isActiveFrameStage(stage: FrameStage): boolean {
  return stage === 'queued' || stage === 'generating' || stage === 'saving';
}

export function isProblemFrameStage(stage: FrameStage): boolean {
  return stage === 'failed' || stage === 'unknown';
}

export interface FrameInputView {
  prompt: string;
  promptNeg: string;
  aspect: string;
  megapixels: string;
  /** effective output size reported by Studio when known (e.g. 2560x1440) */
  size: string | null;
}

export interface FrameInputStored extends FrameInputView {
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  projectId: string;
}

/** The frozen image request shared by preview-cmd and /api/generate/image. */
export interface FrameStudioParams {
  image_submode: 'standard';
  checkpoint: 'auto';
  lora: 'none';
  image_vae: 'auto';
  prompt: string;
  prompt_neg: string;
  aspect: string;
  megapixels: string;
  size: '';
  ref_images: [];
  batch_count: 1;
  seed: -1;
}

export function buildFrameStudioParams(input: Pick<FrameInputView, 'prompt' | 'promptNeg' | 'aspect' | 'megapixels'>): FrameStudioParams {
  return {
    image_submode: 'standard',
    checkpoint: 'auto',
    lora: 'none',
    image_vae: 'auto',
    prompt: input.prompt,
    prompt_neg: input.promptNeg,
    aspect: input.aspect,
    megapixels: input.megapixels || FRAME_MEGAPIXELS,
    size: '',
    ref_images: [],
    batch_count: 1,
    seed: -1,
  };
}

/** Friendly model label from Studio's effective checkpoint/lora (never local paths). */
export function frameModelLabel(checkpoint: string | null | undefined, lora?: string | null): string {
  const ck = String(checkpoint ?? '').trim();
  const lo = String(lora ?? '').trim();
  if (!ck) return 'Studio 生图模型';
  const low = ck.toLowerCase();
  let family = '生图模型';
  if (low.includes('h3-image') || low.includes('h3_image')) family = 'H3-Image 原生生图';
  else if (low.includes('image')) family = '图像模型';
  let precision = '';
  if (low.includes('nvfp4')) precision = 'NVFP4';
  else if (low.includes('int4')) precision = 'INT4';
  else if (low.includes('int8')) precision = 'INT8';
  else if (low.includes('fp16') || low.includes('bf16')) precision = 'BF16/FP16';
  const parts = [family, precision].filter(Boolean);
  if (lo && lo !== 'none' && lo !== 'auto') parts.push('含 LoRA');
  return parts.join(' · ');
}

export interface FrameCandidateView {
  id: string;
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  prompt: string;
  promptNeg: string;
  aspect: string;
  megapixels: string;
  size: string | null;
  modelLabel: string;
  checkpoint: string | null;
  lora: string | null;
  studioVersion: string | null;
  taskId: string | null;
  seed: number | null;
  width?: number;
  height?: number;
  bytes: number;
  /** project-relative media path (frames/fc_*.png) */
  file: string;
  available: boolean;
  createdAt: string;
  archivedAt: string;
}

export interface FrameJobView {
  id: string;
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  stage: FrameStage;
  active: boolean;
  input: FrameInputView;
  modelLabel: string;
  studioVersion: string | null;
  taskId: string | null;
  candidateId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  archivedAt: string | null;
}

export interface FrameJobsResult {
  jobs: FrameJobView[];
  candidates: FrameCandidateView[];
}

export function formatFrameElapsed(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  if (total < 60) return `${total} 秒`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m} 分 ${String(s).padStart(2, '0')} 秒`;
}
