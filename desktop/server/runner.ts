// The run queue. One run executes at a time, strictly in order; every state change is written to
// `<project>/runs/<id>.json` before the UI hears about it. Runs survive a restart:
//   - nothing dispatched            -> back to the queue
//   - dispatched, no task id yet    -> `unknown` (the request may have reached Studio; never resent)
//   - task ids known, not finished  -> keep polling
//   - archive_failed                -> stays; `run.retryArchive` only re-downloads
// The runner never cancels, pauses or deletes anything inside Studio.

import type { ChildProcess } from 'node:child_process';
import { parsePlan } from '../core/contract';
import type { HostEvent, RunRecord } from '../core/contract';
import { nowIso } from './fsx';
import { resolveTools } from './ffmpeg';
import { logError, logInfo } from './log';
import { badRequest, conflict, notFound, unavailable } from './rpc';
import { cloneRun, newRunId } from './run-store';
import { archiveOnly, pollAndArchive, runFfmpegPlan, runTelaPlan, type RunContext, type RunHooks, type StepDeps } from './run-steps';
import type { SettingsStore } from './settings';
import type { Engine } from './engine';
import { validTaskId, type HistoryEntry, type TelaClient } from './tela-client';

export interface RunnerDeps {
  settings: SettingsStore;
  engine: Engine;
  clientFactory: () => TelaClient;
  /** the project runs belong to right now (null when no project is open) */
  context: () => RunContext | null;
  emit: (event: HostEvent) => void;
  /** test seams */
  sleep?: (ms: number) => Promise<void>;
  pollSeconds?: () => number;
  unreachableLimitMs?: number;
  /** test seam: the ffmpeg/ffprobe binaries */
  tools?: () => ReturnType<typeof resolveTools>;
}

export const DEFAULT_UNREACHABLE_LIMIT_MS = 60_000;
const SHUTDOWN_WAIT_MS = 1_500;

export class Runner implements RunHooks {
  private readonly deps: RunnerDeps;
  private readonly queue: string[] = [];
  private busy = false;
  private child: ChildProcess | null = null;
  stopping = false;

  constructor(deps: RunnerDeps) {
    this.deps = deps;
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  hasActive(): boolean {
    const ctx = this.deps.context();
    return !!ctx && ctx.runs.list().some((r) => r.state === 'queued' || r.state === 'running');
  }

  /** Reason the open project may not be switched, or null. */
  switchBlocker(): string | null {
    return this.hasActive() ? '还有任务在生成或排队，等它结束再切换工程' : null;
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  submit(planRaw: unknown): RunRecord {
    const parsed = parsePlan(planRaw);
    if (!parsed.ok) throw badRequest(`生成方案格式不对：${parsed.error}`);
    const ctx = this.needContext();
    const plan = parsed.plan;
    const activeNode = ctx.runs.list().find((r) => r.nodeId === plan.nodeId && (r.state === 'queued' || r.state === 'running'));
    if (activeNode) throw conflict('这个节点已经在队列里了');
    const now = nowIso();
    const run: RunRecord = {
      id: newRunId(),
      nodeId: plan.nodeId,
      nodeType: plan.nodeType,
      title: plan.title,
      state: 'queued',
      stage: 'waiting',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
      plan,
      message: '排队中',
      progressText: null,
      taskIds: [],
      versions: [],
      error: null,
      dispatchedAt: null,
      elapsedSec: null,
      pendingOutputs: [],
    };
    ctx.runs.save(run);
    this.emitRun(run);
    this.enqueue(run.id);
    return cloneRun(run);
  }

  /** Only for `archive_failed`: pick up at the download step. Never uploads or submits again. */
  retryArchive(runId: string): RunRecord {
    const ctx = this.needContext();
    const run = this.needRun(ctx, runId);
    if (run.state !== 'archive_failed') throw conflict('这个任务不需要重试保存');
    if (!this.queue.includes(run.id)) this.enqueue(run.id);
    return cloneRun(run);
  }

  /** Bind an `unknown` run to a Studio task id the user verified, then keep polling. */
  async linkTask(runId: string, taskId: string): Promise<RunRecord> {
    const ctx = this.needContext();
    const run = this.needRun(ctx, runId);
    if (run.state !== 'unknown') throw conflict('只有「结果未知」的任务才需要关联任务编号');
    const id = String(taskId ?? '').trim();
    if (!validTaskId(id)) throw badRequest('任务编号格式不对');
    let entry: HistoryEntry;
    try {
      entry = await this.deps.clientFactory().history(id);
    } catch (err) {
      throw unavailable(`连不上引擎：${err instanceof Error ? err.message : String(err)}`);
    }
    if (!entry.found) throw notFound('引擎里找不到这个任务编号，请核对后重试');
    run.taskIds = [id];
    run.dispatchedAt ??= nowIso();
    run.error = null;
    run.finishedAt = null;
    if (entry.status === 'failed' || entry.status === 'canceled') {
      this.fail(ctx, run, 'engine_failed', entry.status === 'canceled' ? '任务在引擎里被取消了' : entry.error ? `引擎生成失败：${entry.error}` : '引擎生成失败');
      return cloneRun(run);
    }
    this.touch(ctx, run, { state: 'running', stage: 'generating', message: '已关联任务，正在查询结果…' });
    this.enqueue(run.id);
    return cloneRun(run);
  }

  /** Forget a run record. Only records that are not in flight; Studio is never touched. */
  discard(runId: string): void {
    const ctx = this.needContext();
    const run = this.needRun(ctx, runId);
    if (run.state === 'queued' || run.state === 'running') throw conflict('这个任务还在进行中，不能丢弃');
    const at = this.queue.indexOf(run.id);
    if (at >= 0) this.queue.splice(at, 1);
    ctx.runs.remove(run.id);
  }

  /** Called after a project opens: classify unfinished runs and continue what can be continued. */
  resume(): void {
    const ctx = this.deps.context();
    if (!ctx) return;
    // list() is newest first; re-queue in the order the runs were created
    for (const run of [...ctx.runs.list()].reverse()) {
      if (run.state !== 'queued' && run.state !== 'running') continue;
      if (!run.taskIds.length && !run.dispatchedAt) {
        // nothing was ever sent: back to the queue
        this.touch(ctx, run, { state: 'queued', stage: 'waiting', message: '排队中（恢复）', startedAt: null, error: null });
        this.enqueue(run.id);
      } else if (run.dispatchedAt && !run.taskIds.length) {
        // we may have sent it; never resend
        this.settleUnknown(ctx, run, '上次提交在拿到任务编号前中断了，结果未知：请到引擎里核对，确认没有这个任务再重试');
      } else if (run.taskIds.length) {
        this.touch(ctx, run, { state: 'running', stage: 'generating', message: '正在查询任务结果…', startedAt: run.startedAt ?? nowIso() });
        this.enqueue(run.id);
      }
    }
  }

  /** Stop taking new work, kill our own FFmpeg child if any, and let the current step settle. */
  async shutdown(): Promise<void> {
    this.stopping = true;
    this.queue.length = 0;
    this.child?.kill();
    const deadline = Date.now() + SHUTDOWN_WAIT_MS;
    while (this.busy && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  }

  // -------------------------------------------------------------------------
  // Queue
  // -------------------------------------------------------------------------

  private enqueue(runId: string): void {
    this.queue.push(runId);
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && !this.stopping) {
        const id = this.queue.shift()!;
        const ctx = this.deps.context();
        const run = ctx ? ctx.runs.get(id) : null;
        if (!ctx || !run) continue;
        try {
          await this.execute(ctx, run);
        } catch (err) {
          logError('runner', `run ${run.id} crashed`, err);
          if (!this.stopping) this.fail(ctx, run, 'internal', '处理这个任务时出了点问题', err instanceof Error ? err.message : String(err));
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async execute(ctx: RunContext, run: RunRecord): Promise<void> {
    const steps = this.stepDeps();
    logInfo('runner', `run ${run.id} start (${run.plan.kind})`);
    if (run.state === 'archive_failed') return archiveOnly(ctx, run, steps, this);
    if (run.taskIds.length && run.dispatchedAt) return pollAndArchive(ctx, run, steps, this);
    if (run.plan.kind === 'av') {
      const { runAV } = await import('./av');
      return runAV(ctx,run,steps,this,this.deps.settings.current.studioDir);
    }
    if (run.plan.kind === 'ffmpeg') return runFfmpegPlan(ctx, run, steps, this);
    return runTelaPlan(ctx, run, steps, this);
  }

  private stepDeps(): StepDeps {
    return {
      engine: this.deps.engine,
      client: () => this.deps.clientFactory(),
      tools: this.deps.tools ?? (() => resolveTools(this.deps.settings.current.ffmpegPath)),
      pollSeconds: this.deps.pollSeconds ?? (() => this.deps.settings.current.pollSeconds),
      unreachableLimitMs: this.deps.unreachableLimitMs ?? DEFAULT_UNREACHABLE_LIMIT_MS,
      onChild: (child) => {
        this.child = child;
      },
    };
  }

  // -------------------------------------------------------------------------
  // RunHooks: persistence + events
  // -------------------------------------------------------------------------

  private needContext(): RunContext {
    const ctx = this.deps.context();
    if (!ctx) throw badRequest('还没有打开工程，先新建或打开一个');
    return ctx;
  }

  private needRun(ctx: RunContext, runId: unknown): RunRecord {
    if (typeof runId !== 'string') throw badRequest('缺少「runId」');
    const run = ctx.runs.get(runId);
    if (!run) throw notFound('找不到这个任务记录');
    return run;
  }

  private emitRun(run: RunRecord): void {
    this.deps.emit({ event: 'run.updated', data: { run: cloneRun(run) } });
  }

  touch(ctx: RunContext, run: RunRecord, patch: Partial<RunRecord>): void {
    Object.assign(run, patch, { updatedAt: nowIso() });
    ctx.runs.save(run);
    this.emitRun(run);
  }

  fail(ctx: RunContext, run: RunRecord, code: string, message: string, detail?: string): void {
    const now = nowIso();
    this.touch(ctx, run, {
      state: 'failed',
      stage: 'finished',
      message,
      error: { code, message, ...(detail ? { detail } : {}) },
      finishedAt: now,
      elapsedSec: elapsedSec(run.startedAt, now),
      progressText: null,
    });
    logInfo('runner', `run ${run.id} failed (${code})`);
  }

  settleUnknown(ctx: RunContext, run: RunRecord, message: string, detail?: string): void {
    const now = nowIso();
    this.touch(ctx, run, {
      state: 'unknown',
      stage: 'finished',
      message,
      error: { code: 'unknown', message, ...(detail ? { detail } : {}) },
      finishedAt: now,
      elapsedSec: elapsedSec(run.startedAt, now),
      progressText: null,
    });
    logInfo('runner', `run ${run.id} unknown`);
  }

  settleArchiveFailed(ctx: RunContext, run: RunRecord, reason: string): void {
    const now = nowIso();
    this.touch(ctx, run, {
      state: 'archive_failed',
      stage: 'finished',
      message: '结果已经生成，但保存到工程失败：可以只重试保存',
      error: { code: 'archive_failed', message: reason },
      finishedAt: now,
      elapsedSec: elapsedSec(run.startedAt, now),
      progressText: null,
    });
    logInfo('runner', `run ${run.id} archive_failed`);
  }

  settleDone(ctx: RunContext, run: RunRecord): void {
    const now = nowIso();
    const seconds = elapsedSec(run.startedAt, now) ?? 0;
    this.touch(ctx, run, {
      state: 'done',
      stage: 'finished',
      message: `完成 · 用时 ${seconds} 秒`,
      error: null,
      finishedAt: now,
      elapsedSec: seconds,
      pendingOutputs: [],
      progressText: null,
    });
    logInfo('runner', `run ${run.id} done`);
  }

  async sleep(ms: number): Promise<void> {
    return (this.deps.sleep ?? ((m: number) => new Promise<void>((r) => setTimeout(r, m))))(ms);
  }
}

function elapsedSec(startedAt: string | null, now: string): number | null {
  if (!startedAt) return null;
  const ms = Date.parse(now) - Date.parse(startedAt);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 100) / 10 : null;
}
