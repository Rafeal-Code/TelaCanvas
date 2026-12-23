// Round 20 整场批量: pure types + labels shared by the server batch runner, the browser UI and
// tests. A batch runs a chosen list of shots from one scene one after another through the normal
// single-shot render pipeline (same preflight, freeze, submit and archive rules). It never
// auto-selects takes, never edits project.json and never cancels/resends Studio tasks.
import type { RenderStage } from './render';
import type { RenderMode } from './types';

export type BatchStatus = 'running' | 'paused' | 'done';

export const BATCH_STATUS_LABEL: Record<BatchStatus, string> = {
  running: '运行中',
  paused: '已暂停',
  done: '已完成',
};

export type BatchItemStatus =
  | 'pending'
  | 'dispatching'
  | 'running'
  | 'done'
  | 'failed'
  | 'needs_attention'
  | 'skipped';

export const BATCH_ITEM_STATUS_LABEL: Record<BatchItemStatus, string> = {
  pending: '待开始',
  dispatching: '正在提交',
  running: '生成中',
  done: '已完成',
  failed: '生成失败',
  needs_attention: '需人工处理',
  skipped: '已跳过',
};

export function isActiveBatchItem(status: BatchItemStatus): boolean {
  return status === 'dispatching' || status === 'running';
}

/** Stored per-item record in `.storydesk/batches.json` (never contains paths, hashes or secrets). */
export interface BatchItemStored {
  shotId: string;
  status: BatchItemStatus;
  jobId: string | null;
  takeId: string | null;
  error: string | null;
  /** why this item needs attention / was skipped */
  reason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface BatchSkippedStored {
  shotId: string;
  reason: string;
}

export interface StoredBatch {
  id: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  sceneTitle: string;
  status: BatchStatus;
  items: BatchItemStored[];
  skipped: BatchSkippedStored[];
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface BatchItemView {
  shotId: string;
  displayNo: string;
  summary: string;
  duration: number;
  status: BatchItemStatus;
  jobId: string | null;
  jobStage: RenderStage | null;
  takeId: string | null;
  error: string | null;
  reason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  orphan: boolean;
}

export interface BatchSkippedView {
  shotId: string;
  displayNo: string;
  summary: string;
  reason: string;
}

export interface BatchView {
  id: string;
  sceneId: string;
  sceneTitle: string;
  status: BatchStatus;
  items: BatchItemView[];
  skipped: BatchSkippedView[];
  counts: {
    total: number;
    pending: number;
    running: number;
    done: number;
    failed: number;
    needsAttention: number;
    skipped: number;
  };
  retryableFailed: number;
  needsAttention: number;
  active: boolean;
  totalSeconds: number;
  doneSeconds: number;
  pendingSeconds: number;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export type BatchSkipReason = 'selected' | 'running' | 'needs_review' | 'missing';

export interface BatchPlanMissing {
  id: string;
  label: string;
  message: string;
}

export interface BatchPlanShot {
  shotId: string;
  displayNo: string;
  summary: string;
  duration: number;
  renderMode: RenderMode;
  selectable: boolean;
  defaultSelected: boolean;
  skipReason: BatchSkipReason | null;
  skipLabel: string;
  activeStage: RenderStage | null;
  hasSelectedTake: boolean;
  selectedTakeId: string | null;
  preflightReady: boolean;
  headline: string;
  missing: BatchPlanMissing[];
  warnings: string[];
}

export interface BatchPlan {
  sceneId: string;
  sceneTitle: string;
  shots: BatchPlanShot[];
  defaultSelectedIds: string[];
  counts: {
    total: number;
    ready: number;
    missing: number;
    skippedSelected: number;
    skippedRunning: number;
    skippedNeedsReview: number;
  };
  totalDuration: number;
}

export interface BatchListResult {
  batches: BatchView[];
}
