// Round 20 整场批量: UI state for the per-scene batch plan and run status. The server owns the
// batch ledger and advances it on `batch.list`; this module only polls while a batch is active or
// has an in-flight shot, and never changes the selected shot or the project.
import { effect, signal } from '@preact/signals';
import type { BatchPlan, BatchView } from '../../core/batch';
import { errorMessage, toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import { S } from './state';
import { refreshRenderJobs } from './render';

export const batchViews = signal<Record<string, BatchView>>({});
export const batchPlan = signal<BatchPlan | null>(null);
export const batchPlanLoading = signal(false);
export const batchPlanError = signal<string | null>(null);
/** sceneId while a start/pause/resume/retry call is in flight (keeps buttons single-click) */
export const batchActing = signal<string | null>(null);

function adoptBatch(batch: BatchView | null | undefined): void {
  if (!batch) return;
  batchViews.value = { ...batchViews.value, [batch.sceneId]: batch };
}

function hasActiveWork(b: BatchView): boolean {
  return b.status === 'running' || b.items.some((i) => i.status === 'dispatching' || i.status === 'running');
}

let inFlight: Promise<void> | null = null;

/** Ask the server for batch views; the server reconciles Studio jobs and advances running batches. */
export function refreshBatches(): Promise<void> {
  if (inFlight) return inFlight;
  const path = S.projectPath.value;
  if (!path) return Promise.resolve();
  const run = (async () => {
    try {
      const res = await call<{ batches: BatchView[] }>('batch.list', {});
      if (S.projectPath.value !== path) return;
      const map: Record<string, BatchView> = {};
      for (const b of res.batches ?? []) map[b.sceneId] = b;
      batchViews.value = map;
    } catch {
      /* offline or between requests — the next poll retries */
    }
  })();
  inFlight = run;
  void run.finally(() => {
    if (inFlight === run) inFlight = null;
  });
  return run;
}

export async function loadBatchPlan(sceneId: string): Promise<BatchPlan | null> {
  batchPlanLoading.value = true;
  batchPlanError.value = null;
  try {
    const res = await call<{ plan: BatchPlan; batch: BatchView | null }>('batch.plan', { sceneId });
    batchPlan.value = res.plan;
    if (res.batch) adoptBatch(res.batch);
    return res.plan;
  } catch (e) {
    batchPlan.value = null;
    batchPlanError.value = errorMessage(e);
    return null;
  } finally {
    batchPlanLoading.value = false;
  }
}

export function clearBatchPlan(): void {
  batchPlan.value = null;
  batchPlanError.value = null;
  batchPlanLoading.value = false;
}

async function batchAction(sceneId: string, method: string, params: Record<string, unknown>, okMessage?: string): Promise<BatchView | null> {
  if (batchActing.value) return null;
  batchActing.value = sceneId;
  try {
    const res = await call<{ batch: BatchView }>(method, { sceneId, ...params });
    adoptBatch(res.batch);
    void refreshRenderJobs();
    if (okMessage) toast(okMessage);
    return res.batch ?? null;
  } catch (e) {
    toast(errorMessage(e), 'err');
    void refreshBatches();
    return null;
  } finally {
    batchActing.value = null;
  }
}

export function startBatch(sceneId: string, shotIds: string[]): Promise<BatchView | null> {
  return batchAction(sceneId, 'batch.start', { shotIds }, `批量已开始：${shotIds.length} 镜依次提交给 Studio`);
}

export function pauseBatch(sceneId: string): Promise<BatchView | null> {
  return batchAction(sceneId, 'batch.pause', {}, '已暂停批量：正在生成的这一镜会继续跑完并保存，后面还没开始的不会提交');
}

export function resumeBatch(sceneId: string): Promise<BatchView | null> {
  return batchAction(sceneId, 'batch.resume', {}, '继续批量：接着提交下一镜');
}

export function retryFailedBatch(sceneId: string): Promise<BatchView | null> {
  return batchAction(sceneId, 'batch.retryFailed', {}, '只补失败镜头：已完成/成功的镜头不会重跑');
}

let syncStarted = false;

/** Called once from store.start: load batches on project change and poll while work is in flight. */
export function startBatchSync(): void {
  if (syncStarted) return;
  syncStarted = true;
  let lastPath = '';
  effect(() => {
    const path = S.projectPath.value;
    if ((path ?? '') === lastPath) return;
    lastPath = path ?? '';
    batchViews.value = {};
    clearBatchPlan();
    batchActing.value = null;
    if (path) void refreshBatches();
  });
  setInterval(() => {
    if (!S.projectPath.value || document.visibilityState === 'hidden') return;
    if (!Object.values(batchViews.value).some(hasActiveWork)) return;
    void refreshBatches().then(() => void refreshRenderJobs());
  }, 700);
}
