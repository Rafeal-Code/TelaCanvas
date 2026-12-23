// Round 11 先用假 Studio 跑通一镜: panel state for per-shot submission review, the single submit
// action, stage/elapsed polling and archived candidate takes. Polling only ever updates these
// signals — it never changes the selected shot, the project or pops dialogs.
import { effect, signal } from '@preact/signals';
import { errorMessage, toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import type { EnhanceKind, EnhancePrepareView, RenderJobView, RenderJobsResult, RenderPrepareView, RenderQueueView, RenderTakeView, UpscalerChoice } from '../../core/render';
import { S } from './state';
import { draft } from './proposalSync';
import { localPrefs, preflight } from './preflight';
import { viewId } from './selectionSync';
import { locateShot } from './shotSelection';
import { commit } from './queue';

export const renderJobs = signal<RenderJobView[]>([]);
export const renderTakes = signal<RenderTakeView[]>([]);
/** review of the exact input the next click will submit (only when preflight is ready) */
export const renderPreview = signal<RenderPrepareView | null>(null);
export const renderPreviewLoading = signal(false);
export const renderPreviewError = signal<string | null>(null);
export const renderSubmitting = signal(false);
/** bumped after a submit so the review re-prepares (a prepare record is single-use) */
export const renderRefreshNonce = signal(0);
/** live clock while a job is active: elapsed seconds tick without fake percentages */
export const renderClock = signal(Date.now());
/** round 12: read-only Studio queue snapshot (for 提交待核对 → 人工关联) */
export const renderQueueView = signal<RenderQueueView | null>(null);
export const renderQueueLoading = signal(false);
export const renderQueueError = signal<string | null>(null);
export const renderQueueJobId = signal<string | null>(null);
/** round 12: job id whose archive retry is running */
export const renderRetryingArchive = signal<string | null>(null);
/** round 12: job id currently being linked to a Studio task */
export const renderLinkingJob = signal<string | null>(null);
/** round 14: candidate whose frozen params are reused for the next review / order */
export const renderReuse = signal<{ shotId: string; takeId: string } | null>(null);
/** Round 21: show derived enhancement candidates (配音 / 放大); turning it off still keeps originals */
export const showEnhanceCandidates = signal(true);
/** Round 21: review / submit state for a dub or upscale derivation of one archived take */
export const enhancePrepare = signal<EnhancePrepareView | null>(null);
export const enhancePreparing = signal(false);
export const enhancePrepareError = signal<string | null>(null);
export const enhanceSubmitting = signal(false);

/** Round 14: reuse one archived take's frozen params ("按这版参数再出一版"); never changes selection. */
export function setRenderReuse(shotId: string, takeId: string): boolean {
  const take = renderTakes.value.find((t) => t.id === takeId && t.shotId === shotId);
  if (!take) {
    toast('这个候选不属于当前镜头', 'err');
    return false;
  }
  if (!take.available) {
    toast('候选原片文件已不在工程目录里，不能复用它的参数', 'err');
    return false;
  }
  renderReuse.value = { shotId, takeId };
  renderPreview.value = null;
  renderRefreshNonce.value++;
  return true;
}

export function clearRenderReuse(): void {
  if (!renderReuse.value) return;
  renderReuse.value = null;
  renderPreview.value = null;
  renderRefreshNonce.value++;
}

/** Round 14: select / unselect a take as this shot's chosen version via an undoable project op. */
export function selectTakeForShot(shotId: string, takeId: string | null): boolean {
  if (!S.project.value?.shots[shotId]) return false;
  if (takeId) {
    const take = renderTakes.value.find((t) => t.id === takeId && t.shotId === shotId);
    if (!take) {
      toast('这个候选不属于当前镜头', 'err');
      return false;
    }
    if (!take.available) {
      toast('候选原片文件已不在工程目录里，不能选用', 'err');
      return false;
    }
  }
  const changes = commit([{ op: 'select_take', id: shotId, takeId }]);
  if (!changes) return false;
  toast(changes[0] ?? (takeId ? '已选用这一版（可以撤销）' : '已取消选用（可以撤销）'));
  return true;
}

function applyJobs(jobs: RenderJobView[], takes: RenderTakeView[]): void {
  renderJobs.value = jobs;
  renderTakes.value = takes;
  renderClock.value = Date.now();
}

let jobsSeq = 0;

/** Ask the server for job stages + candidates. Never touches selection or opens a dialog. */
export async function refreshRenderJobs(): Promise<RenderJobsResult | null> {
  const path = S.projectPath.value;
  if (!path) return null;
  const my = ++jobsSeq;
  try {
    const res = await call<RenderJobsResult>('render.jobs', {});
    if (my !== jobsSeq || S.projectPath.value !== path) return null;
    applyJobs(res.jobs ?? [], res.takes ?? []);
    return res;
  } catch {
    return null;
  }
}

let prepSeq = 0;

/** Refresh the pre-submit review (server freezes the input and re-checks with Studio read-only). */
export async function refreshRenderPreview(shotIdArg?: string): Promise<RenderPrepareView | null> {
  const shotId = shotIdArg ?? S.selectedShotId.value;
  if (!shotId || !S.project.value) {
    renderPreview.value = null;
    renderPreviewLoading.value = false;
    return null;
  }
  const path = S.projectPath.value;
  const my = ++prepSeq;
  const reuseTakeId = renderReuse.value && renderReuse.value.shotId === shotId ? renderReuse.value.takeId : null;
  renderPreviewLoading.value = true;
  renderPreviewError.value = null;
  try {
    const res = await call<{ prepare: RenderPrepareView }>(
      'render.prepare',
      { shotId, viewId: viewId(), ...(reuseTakeId ? { reuseTakeId } : {}) },
    );
    const current = S.projectPath.value === path && S.selectedShotId.value === shotId;
    if (my === prepSeq && current) {
      renderPreview.value = res.prepare;
      renderPreviewLoading.value = false;
    }
    return current ? res.prepare : null;
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (my === prepSeq) {
      renderPreviewLoading.value = false;
      const current = S.projectPath.value === path && S.selectedShotId.value === shotId;
      if (current) {
        renderPreview.value = null;
        // not_ready is the normal "preflight still has fixes" case; the preflight card already explains it.
        // When reusing a specific version, the reason (e.g. its first frame changed) must stay visible.
        renderPreviewError.value = code === 'not_ready' && !reuseTakeId ? null : errorMessage(e);
      }
    }
    return null;
  }
}

let submitPromise: Promise<boolean> | null = null;

/**
 * Submit exactly once. Double clicks share the in-flight promise, and the server's single-use
 * prepare record returns the same job if a second request still arrives.
 */
export function submitRender(shotId: string): Promise<boolean> {
  if (submitPromise) return submitPromise;
  submitPromise = (async () => {
    renderSubmitting.value = true;
    try {
      let preview = renderPreview.value;
      if (!preview || preview.shotId !== shotId) preview = await refreshRenderPreview(shotId);
      if (!preview || preview.shotId !== shotId) {
        toast('本次送出的内容还没核对完，请稍候再点生成', 'err');
        return false;
      }
      try {
        // while the server uploads the frame / asks Studio to queue the task, poll the job ledger so
        // the in-place stage can already show 检查中 instead of only a disabled button
        const submitCall = call<{ job: RenderJobView; takes: RenderTakeView[] }>('render.submit', { prepareId: preview.prepareId });
        const kick = setTimeout(() => void refreshRenderJobs(), 60);
        const poll = setInterval(() => void refreshRenderJobs(), 300);
        let res: { job: RenderJobView; takes: RenderTakeView[] };
        try {
          res = await submitCall;
        } finally {
          clearTimeout(kick);
          clearInterval(poll);
        }
        const nextJobs = renderJobs.value.filter((j) => j.id !== res.job.id);
        nextJobs.push(res.job);
        applyJobs(nextJobs, res.takes ?? renderTakes.value);
        renderPreview.value = null;
        renderPreviewLoading.value = false;
        renderReuse.value = null;
        renderRefreshNonce.value++;
        return true;
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code === 'stale') {
          renderPreview.value = null;
          renderReuse.value = null;
          renderRefreshNonce.value++;
          toast('输入有变化，已刷新本次核对内容；请再核对后点一次生成');
          return false;
        }
        toast(errorMessage(e), 'err');
        return false;
      }
    } finally {
      renderSubmitting.value = false;
      submitPromise = null;
    }
  })();
  return submitPromise;
}

let enhancePrepSeq = 0;

/** Round 21: read-only review for 配音/放大 of one archived take (never uploads or submits). */
export async function refreshEnhancePrepare(
  shotId: string,
  takeId: string,
  kind: EnhanceKind,
  opts: { prompt?: string; upscaler?: UpscalerChoice } = {},
): Promise<EnhancePrepareView | null> {
  const my = ++enhancePrepSeq;
  enhancePreparing.value = true;
  enhancePrepareError.value = null;
  try {
    const res = await call<{ prepare: EnhancePrepareView }>('enhance.prepare', {
      shotId,
      takeId,
      kind,
      ...(kind === 'dub' ? { prompt: opts.prompt ?? '' } : { upscaler: opts.upscaler ?? 'relayvsr-x2' }),
    });
    if (my === enhancePrepSeq) {
      enhancePrepare.value = res.prepare;
      enhancePreparing.value = false;
    }
    return res.prepare;
  } catch (e) {
    if (my === enhancePrepSeq) {
      enhancePrepare.value = null;
      enhancePrepareError.value = errorMessage(e);
      enhancePreparing.value = false;
    }
    return null;
  }
}

export function clearEnhancePrepare(): void {
  enhancePrepSeq++;
  enhancePrepare.value = null;
  enhancePrepareError.value = null;
  enhancePreparing.value = false;
}

let enhanceSubmitPromise: Promise<{ ok: boolean; job: RenderJobView | null; error: string | null; code: string | null }> | null = null;

/** Round 21: submit the prepared 配音/放大 once; double clicks share the promise and the server is idempotent. */
export function submitEnhance(prepareId: string): Promise<{ ok: boolean; job: RenderJobView | null; error: string | null; code: string | null }> {
  if (enhanceSubmitPromise) return enhanceSubmitPromise;
  enhanceSubmitPromise = (async () => {
    enhanceSubmitting.value = true;
    try {
      const res = await call<{ job: RenderJobView; takes: RenderTakeView[] }>('enhance.submit', { prepareId });
      const nextJobs = renderJobs.value.filter((j) => j.id !== res.job.id);
      nextJobs.push(res.job);
      applyJobs(nextJobs, res.takes ?? renderTakes.value);
      enhancePrepare.value = null;
      const err = res.job.stage === 'failed' ? res.job.error ?? '提交失败' : null;
      return { ok: !err, job: res.job, error: err, code: null };
    } catch (e) {
      const code = (e as { code?: string })?.code ?? null;
      if (code === 'stale' || code === 'not_ready') enhancePrepare.value = null;
      return { ok: false, job: null, error: errorMessage(e), code };
    } finally {
      enhanceSubmitting.value = false;
      enhanceSubmitPromise = null;
    }
  })();
  return enhanceSubmitPromise;
}

/** Top bar chip click: go to the shot of the first active job (explicit user navigation only). */
export function locateActiveRender(): { ok: boolean; count: number } {
  const active = renderJobs.value.filter((j) => j.active);
  if (!active.length) return { ok: false, count: 0 };
  const project = S.project.value;
  const target = active.find((j) => !!project?.shots[j.shotId]);
  if (!target) {
    toast('活动任务对应的镜头已经不在工程里');
    return { ok: false, count: active.length };
  }
  locateShot(target.shotId);
  return { ok: true, count: active.length };
}

export function takesForShot(shotId: string): RenderTakeView[] {
  return renderTakes.value.filter((t) => t.shotId === shotId);
}

export function jobsForShot(shotId: string): RenderJobView[] {
  return renderJobs.value.filter((j) => j.shotId === shotId);
}

/** Round 12: candidates whose original shot was deleted — kept for claiming, never auto-assigned. */
export function orphanTakes(): RenderTakeView[] {
  return renderTakes.value.filter((t) => t.orphan);
}

/** Read-only Studio queue snapshot (never cancels/changes anything in Studio). */
export async function loadRenderQueue(jobId?: string): Promise<RenderQueueView | null> {
  renderQueueLoading.value = true;
  renderQueueError.value = null;
  renderQueueJobId.value = jobId ?? null;
  try {
    const res = await call<{ queue: RenderQueueView }>('render.queue', jobId ? { jobId } : {});
    renderQueueView.value = res.queue;
    return res.queue;
  } catch (e) {
    renderQueueError.value = errorMessage(e);
    return null;
  } finally {
    renderQueueLoading.value = false;
  }
}

export function clearRenderQueue(): void {
  renderQueueView.value = null;
  renderQueueError.value = null;
  renderQueueJobId.value = null;
}

/** Round 12: manually bind a 提交待核对 job to the task id the user picked from Studio's queue. */
export async function linkRenderJob(jobId: string, taskId: string): Promise<boolean> {
  if (!taskId.trim() || renderLinkingJob.value) return false;
  renderLinkingJob.value = jobId;
  try {
    const res = await call<RenderJobsResult>('render.link', { jobId, taskId: taskId.trim() });
    applyJobs(res.jobs ?? [], res.takes ?? []);
    clearRenderQueue();
    toast('已关联到 Studio 任务，接下来按这个任务编号继续查进度');
    return true;
  } catch (e) {
    toast(errorMessage(e), 'err');
    return false;
  } finally {
    renderLinkingJob.value = null;
  }
}

/** Round 12: retry only saving the already-generated video (never re-renders). */
export async function retryRenderArchive(jobId: string): Promise<boolean> {
  if (renderRetryingArchive.value) return false;
  renderRetryingArchive.value = jobId;
  try {
    const res = await call<RenderJobsResult>('render.retryArchive', { jobId });
    applyJobs(res.jobs ?? [], res.takes ?? []);
    const job = (res.jobs ?? []).find((j) => j.id === jobId);
    if (job?.stage === 'ready') toast('已重新保存到候选（没有重新生成视频）');
    else if (job?.stage === 'archive_failed') toast('还是没能保存到工程目录，请检查磁盘空间后再试；视频仍在 Studio', 'err');
    return job?.stage === 'ready';
  } catch (e) {
    toast(errorMessage(e), 'err');
    return false;
  } finally {
    renderRetryingArchive.value = null;
  }
}

let syncStarted = false;

/** Called once from store.start: prepares the review when a ready shot is selected, polls active jobs. */
export function startRenderSync(): void {
  if (syncStarted) return;
  syncStarted = true;

  let prepTimer: ReturnType<typeof setTimeout> | null = null;
  let lastKey = '';
  effect(() => {
    const project = S.project.value;
    const path = S.projectPath.value;
    const shotId = S.selectedShotId.value;
    const view = S.view.value;
    const rev = project?.revision ?? 0;
    const draftId = draft.value?.id ?? '';
    const prefs = localPrefs.value;
    const pf = preflight.value;
    const nonce = renderRefreshNonce.value;
    const reuse = renderReuse.value && renderReuse.value.shotId === shotId ? renderReuse.value.takeId : '';
    const ready = !!pf && pf.shotId === shotId && pf.ready;
    const key =
      project && path && shotId && view === 'canvas' && ready
        ? `${path}|${shotId}|${rev}|${draftId}|${prefs.videoMp}|${prefs.audioMode}|${prefs.precision}|${prefs.gpuIndex}|${nonce}|${reuse}`
        : '';
    if (key === lastKey) return;
    lastKey = key;
    if (prepTimer) {
      clearTimeout(prepTimer);
      prepTimer = null;
    }
    if (!key) {
      renderPreview.value = null;
      renderPreviewError.value = null;
      renderPreviewLoading.value = false;
      return;
    }
    // switching to another shot drops a pending "reuse this version" choice (no accidental reuse)
    const curReuse = renderReuse.value;
    if (curReuse && curReuse.shotId !== shotId) renderReuse.value = null;
    if (renderPreview.value && renderPreview.value.shotId !== shotId) renderPreview.value = null;
    renderPreviewLoading.value = true;
    const sid = shotId ?? undefined;
    prepTimer = setTimeout(() => {
      prepTimer = null;
      void refreshRenderPreview(sid);
    }, 180);
  });

  let lastPath = '';
  effect(() => {
    const path = S.projectPath.value;
    const project = S.project.value;
    if ((path ?? '') === lastPath) return;
    lastPath = path ?? '';
    renderJobs.value = [];
    renderTakes.value = [];
    renderPreview.value = null;
    renderQueueView.value = null;
    renderReuse.value = null;
    clearEnhancePrepare();
    if (path && project) void refreshRenderJobs();
  });

  // keep current-shot annotations fresh (orphans after deleting a shot, 「按旧输入生成」 after edits)
  let revTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRevKey = '';
  effect(() => {
    const path = S.projectPath.value;
    const rev = S.project.value?.revision ?? 0;
    if (!path) return;
    const key = `${path}|${rev}`;
    if (key === lastRevKey) return;
    lastRevKey = key;
    if (revTimer) clearTimeout(revTimer);
    revTimer = setTimeout(() => {
      revTimer = null;
      void refreshRenderJobs();
    }, 220);
  });

  setInterval(() => {
    if (!S.projectPath.value || document.visibilityState === 'hidden') return;
    if (!renderJobs.value.some((j) => j.active)) return;
    renderClock.value = Date.now();
    void refreshRenderJobs();
  }, 500);
}
