// The steps a single run goes through. The Runner owns the queue, the persistence and the
// events; this file only performs the work and reports back through `RunHooks`.
//
// Tela order, never changed: check -> upload -> preview gate -> persist dispatchedAt -> generate.
// Once dispatchedAt is on disk the request may have reached Studio, so an unclear outcome ends
// in `unknown` and is never retried automatically. Nothing here cancels a Studio task.

import { basename, dirname, join } from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import type { Json, RunRecord } from '../core/contract';
import { randomId } from '../core/ids';
import type { MediaRef } from '../core/media';
import { mediaKindFromPath } from '../core/media';
import { fileExists, nowIso, safeBasename } from './fsx';
import { blurArgs, extractFrameArgs, ffmpegVersion, planConcat, probeFile, runFfmpeg, stderrTail, trimArgs, type FfmpegTools } from './ffmpeg';
import { buildMediaRef, outputFolder, type MediaAllowlist } from './media';
import type { RunStore } from './run-store';
import type { Engine } from './engine';
import { type HistoryEntry, type QueueSnapshot, type TelaClient } from './tela-client';

export interface RunContext {
  projectDir: string;
  runs: RunStore;
  allowlist: MediaAllowlist;
}

export interface RunHooks {
  readonly stopping: boolean;
  /** Merge `patch` into the run, persist it and tell the UI. */
  touch(ctx: RunContext, run: RunRecord, patch: Partial<RunRecord>): void;
  fail(ctx: RunContext, run: RunRecord, code: string, message: string, detail?: string): void;
  settleUnknown(ctx: RunContext, run: RunRecord, message: string, detail?: string): void;
  settleArchiveFailed(ctx: RunContext, run: RunRecord, reason: string): void;
  settleDone(ctx: RunContext, run: RunRecord): void;
  sleep(ms: number): Promise<void>;
}

export interface StepDeps {
  engine: Engine;
  client: () => TelaClient;
  tools: () => FfmpegTools;
  pollSeconds: () => number;
  /** how long Studio may be unreachable while polling before the run becomes `unknown` */
  unreachableLimitMs: number;
  onChild?: (child: ChildProcess | null) => void;
}

export const UNKNOWN_SUBMIT_MESSAGE = '提交结果未知：请先在引擎里核对，确认没有这个任务再重试';
export const NOT_FOUND_POLLS = 5;

const msg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

interface CollectedResult {
  url: string;
  name: string;
  seed: number | null;
  taskId: string;
}

interface Collection {
  results: CollectedResult[];
  /** a task that finished as failed / canceled */
  failure: HistoryEntry | null;
  notFound: number;
  stillRunning: number;
}

/** Read every task of the run from Studio history and list the outputs worth saving. */
export async function collectResults(client: TelaClient, run: RunRecord): Promise<Collection> {
  const out: Collection = { results: [], failure: null, notFound: 0, stillRunning: 0 };
  for (const taskId of run.taskIds) {
    const entry = await client.history(taskId);
    if (!entry.found) {
      out.notFound++;
      continue;
    }
    if (entry.status === 'queued' || entry.status === 'running') {
      out.stillRunning++;
      continue;
    }
    if (entry.status === 'failed' || entry.status === 'canceled') {
      if (!out.failure) out.failure = entry;
      continue;
    }
    if (entry.status !== 'done') continue;
    // A storyboard with split export yields one clip per shot; otherwise the task's single result.
    if (entry.splitClips.length) {
      for (const clip of entry.splitClips) out.results.push({ url: clip.url, name: clip.name, seed: entry.seed, taskId });
    } else if (entry.result?.url) {
      out.results.push({ url: entry.result.url, name: entry.result.name, seed: entry.seed, taskId });
    }
  }
  return out;
}

/** A file name made of ASCII letters, digits and `._-` only (the engine has trouble with other characters in paths). */
export function asciiFileName(name: string, fallback: string): string {
  const cleaned = safeBasename(name, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned.slice(0, 120) : fallback;
}

function fileNameFor(result: CollectedResult, fallbackExt: string): string {
  const fromName = safeBasename(result.name, '');
  if (fromName && fromName.includes('.')) return asciiFileName(fromName, `output${fallbackExt}`);
  const fromUrl = safeBasename(decodeURIComponent(result.url.split('?')[0] ?? ''), '');
  return fromUrl && fromUrl.includes('.') ? asciiFileName(fromUrl, `output${fallbackExt}`) : `output${fallbackExt}`;
}

// ---------------------------------------------------------------------------
// Tela plans
// ---------------------------------------------------------------------------

export async function runTelaPlan(ctx: RunContext, run: RunRecord, deps: StepDeps, hooks: RunHooks): Promise<void> {
  if (run.plan.kind !== 'tela') return;
  const plan = run.plan;
  hooks.touch(ctx, run, { state: 'running', stage: 'checking', message: '正在检查环境…', startedAt: run.startedAt ?? nowIso(), error: null, progressText: null });
  // getStatus() confirms Studio with the cheap endpoint; the full status (which makes Studio
  // run an engine self-check) is only read when the last known one says Studio was down.
  const status = await deps.engine.getStatus();
  if (status.state !== 'connected') return hooks.fail(ctx, run, 'engine_not_ready', `引擎还没准备好：${status.message}`);
  const client = deps.client();
  const missing = plan.uploads.filter((u) => !fileExists(u.path));
  if (missing.length) {
    return hooks.fail(ctx, run, 'upload_failed', `素材文件找不到：${missing.map((m) => basename(m.path)).join('、')}`, missing.map((m) => m.path).join('\n'));
  }

  // "whole" is the canvas's own blur: Studio only knows how to blur the performer's box. The guide is
  // blurred here, once, and Studio is told not to blur again; the plan on disk keeps what the user chose.
  const blurWhole = plan.task === 'swap' && plan.params.blur_mode === 'whole';
  let uploads = plan.uploads;
  if (blurWhole) {
    const guide = plan.uploads.find((u) => u.key === 'guide');
    if (guide) {
      hooks.touch(ctx, run, { stage: 'checking', message: '正在把原片整幅模糊…' });
      const blurred = join(ctx.projectDir, '.cache', 'blurred', `${run.id}_guide.mp4`);
      mkdirSync(dirname(blurred), { recursive: true });
      const blurRun = await runFfmpeg(deps.tools(), blurArgs(guide.path, blurred), { timeoutMs: 30 * 60_000, onChild: deps.onChild });
      if (blurRun.unavailable || blurRun.code !== 0 || !fileExists(blurred)) return hooks.fail(ctx, run, 'ffmpeg_failed', '原片整幅模糊失败（原视频没有改动）', stderrTail(blurRun.stderr) || undefined);
      uploads = plan.uploads.map((u) => (u.key === 'guide' ? { key: u.key, path: blurred } : u));
    }
  }

  const uploaded = new Map<string, string>();
  for (let i = 0; i < uploads.length; i++) {
    if (hooks.stopping) return;
    hooks.touch(ctx, run, { stage: 'uploading', message: `正在上传素材（${i + 1}/${uploads.length}）…` });
    const result = await client.upload(uploads[i].path);
    if (!result.ok) return hooks.fail(ctx, run, 'upload_failed', `上传素材失败：${result.error}`);
    uploaded.set(uploads[i].key, result.path);
  }

  let params: Record<string, Json>;
  try {
    params = client.resolvePlaceholders(plan.params, uploaded);
    if (blurWhole) params = { ...params, blur_mode: 'none' };
  } catch (err) {
    return hooks.fail(ctx, run, 'preflight', msg(err));
  }
  let preview;
  try {
    preview = await client.previewCmd(plan.task, params);
  } catch (err) {
    return hooks.fail(ctx, run, 'preflight', `没能向引擎确认参数：${msg(err)}`);
  }
  if (!preview.ready) {
    return hooks.fail(ctx, run, 'preflight', `引擎检查没通过：${preview.reasons.join('；') || '原因未知'}`, preview.reasons.join('\n') || undefined);
  }

  // The receipt goes to disk BEFORE the request leaves: if we die after this line the run is
  // treated as "maybe sent" on the next start, never re-submitted.
  if (hooks.stopping) return;
  hooks.touch(ctx, run, { stage: 'submitting', message: '正在提交给引擎…', dispatchedAt: nowIso() });
  const sent = await client.generate(plan.task, params);
  if (sent.kind === 'rejected') return hooks.fail(ctx, run, 'rejected', '引擎拒绝了这次提交', sent.detail);
  if (sent.kind === 'ambiguous') return hooks.settleUnknown(ctx, run, UNKNOWN_SUBMIT_MESSAGE, sent.detail);
  hooks.touch(ctx, run, { state: 'running', stage: 'generating', message: '已提交，等待引擎…', taskIds: sent.taskIds, startedAt: run.startedAt ?? nowIso() });
  await pollAndArchive(ctx, run, deps, hooks);
}

/** Poll the Studio queue until our tasks leave it, then read history and archive. */
export async function pollAndArchive(ctx: RunContext, run: RunRecord, deps: StepDeps, hooks: RunHooks): Promise<void> {
  const client = deps.client();
  let notFoundPolls = 0;
  let unreachableSince: number | null = null;
  for (;;) {
    if (hooks.stopping) return;
    await hooks.sleep(Math.max(0.05, deps.pollSeconds()) * 1000);
    if (hooks.stopping) return;
    let queue: QueueSnapshot;
    let collected: Collection;
    try {
      queue = await client.queue();
      const inFlight = run.taskIds.some((id) => queue.activeId === id || queue.pendingIds.includes(id));
      if (inFlight) {
        unreachableSince = null;
        notFoundPolls = 0;
        // Progress comes from the light endpoint: the full status would start an engine self-check mid-run.
        const progress = await deps.engine.light();
        const next = { message: '正在生成…', progressText: progress.progressText };
        if (run.message !== next.message || run.progressText !== next.progressText) hooks.touch(ctx, run, next);
        continue;
      }
      collected = await collectResults(client, run);
    } catch (err) {
      const now = Date.now();
      unreachableSince ??= now;
      if (now - unreachableSince >= deps.unreachableLimitMs) return hooks.settleUnknown(ctx, run, '引擎长时间连不上，任务结果未知：请到引擎里核对任务状态', msg(err));
      if (run.message !== '暂时连不上引擎，继续重试…') hooks.touch(ctx, run, { message: '暂时连不上引擎，继续重试…' });
      continue;
    }
    unreachableSince = null;
    if (collected.notFound > 0) {
      notFoundPolls++;
      if (notFoundPolls >= NOT_FOUND_POLLS) {
        return hooks.settleUnknown(ctx, run, '引擎里找不到这个任务编号，结果未知：请到引擎的历史记录里核对', `任务编号：${run.taskIds.join('、')}`);
      }
      hooks.touch(ctx, run, { message: '正在等引擎写入任务记录…' });
      continue;
    }
    if (collected.failure) {
      const canceled = collected.failure.status === 'canceled';
      return hooks.fail(ctx, run, 'engine_failed', canceled ? '任务在引擎里被取消了' : collected.failure.error ? `引擎生成失败：${collected.failure.error}` : '引擎生成失败');
    }
    if (collected.stillRunning > 0) continue;
    if (collected.results.length) return archiveResults(ctx, run, deps, hooks, collected.results);
    if (run.message !== '引擎说任务结束了，正在读取结果…') hooks.touch(ctx, run, { message: '引擎说任务结束了，正在读取结果…' });
  }
}

// ---------------------------------------------------------------------------
// Archiving
// ---------------------------------------------------------------------------

/** Download finished outputs into the project (step 6). Only re-downloads; never re-submits. */
export async function archiveResults(ctx: RunContext, run: RunRecord, deps: StepDeps, hooks: RunHooks, results: CollectedResult[]): Promise<void> {
  // Archiving the same Studio task twice would only duplicate files. On a fresh attempt (nothing
  // pending) every task already in `versions` is left alone, so a run that reaches this step
  // again after it finished saves nothing more; a resumed attempt keeps working from `pendingOutputs`.
  const firstAttempt = run.pendingOutputs.length === 0;
  if (firstAttempt) {
    const archived = new Set(run.versions.map((v) => v.taskId).filter((id): id is string => !!id));
    results = results.filter((r) => !archived.has(r.taskId));
    run.pendingOutputs = results.map((r) => r.url);
    if (!results.length) return;
    hooks.touch(ctx, run, { state: 'running', stage: 'saving', message: '正在保存结果…', progressText: null });
  }
  const plan = run.plan.kind === 'tela' ? run.plan : null;
  const folder = outputFolder(ctx.projectDir, plan?.outputs ?? 'videos');
  const client = deps.client();
  let failure: string | null = null;
  for (const result of results) {
    if (hooks.stopping) return;
    if (!run.pendingOutputs.includes(result.url)) continue;
    const index = run.versions.length;
    const file = join(folder, `${run.id}_${index}_${fileNameFor(result, plan?.outputs === 'images' ? '.png' : '.mp4')}`);
    const downloaded = await client.downloadTo(result.url, file);
    if (!downloaded.ok) {
      failure = downloaded.error;
      break;
    }
    const media = (await buildMediaRef(file, deps.tools())) ?? ({ path: file, kind: mediaKindFromPath(file) ?? 'video' } as MediaRef);
    ctx.allowlist.add(file);
    run.versions.push({ id: randomId('v', 8), runId: run.id, index, createdAt: nowIso(), media, source: 'generated', ...(result.seed !== null ? { seed: result.seed } : {}), taskId: result.taskId });
    run.pendingOutputs = run.pendingOutputs.filter((url) => url !== result.url);
    hooks.touch(ctx, run, {});
  }
  if (run.pendingOutputs.length) return hooks.settleArchiveFailed(ctx, run, failure ?? '引擎里找不到要保存的输出文件');
  hooks.settleDone(ctx, run);
}

/** `run.retryArchive`: pick up at step 6 with the outputs that are still pending. */
export async function archiveOnly(ctx: RunContext, run: RunRecord, deps: StepDeps, hooks: RunHooks): Promise<void> {
  hooks.touch(ctx, run, { state: 'running', stage: 'saving', message: '正在重新保存结果…', error: null });
  if (!run.taskIds.length) return hooks.settleArchiveFailed(ctx, run, '这个任务没有任务编号，找不到输出文件');
  let collected: Collection;
  try {
    collected = await collectResults(deps.client(), run);
  } catch (err) {
    return hooks.settleArchiveFailed(ctx, run, `连不上引擎：${msg(err)}`);
  }
  if (!collected.results.length) return hooks.settleArchiveFailed(ctx, run, '引擎里找不到这个任务的输出文件');
  return archiveResults(ctx, run, deps, hooks, collected.results);
}

// ---------------------------------------------------------------------------
// FFmpeg plans (local, nothing is sent to Studio)
// ---------------------------------------------------------------------------

export async function runFfmpegPlan(ctx: RunContext, run: RunRecord, deps: StepDeps, hooks: RunHooks): Promise<void> {
  if (run.plan.kind !== 'ffmpeg') return;
  const plan = run.plan;
  const tools = deps.tools();
  hooks.touch(ctx, run, { state: 'running', stage: 'checking', message: '正在检查环境…', startedAt: run.startedAt ?? nowIso(), error: null, progressText: null });
  const version = await ffmpegVersion(tools);
  if (!version.ok) return hooks.fail(ctx, run, 'ffmpeg_failed', '这台电脑没有可用的 FFmpeg，无法处理视频');

  const finishWith = async (file: string, kind: 'image' | 'video'): Promise<void> => {
    const media = (await buildMediaRef(file, tools)) ?? ({ path: file, kind } as MediaRef);
    ctx.allowlist.add(file);
    run.versions.push({ id: randomId('v', 8), runId: run.id, index: 0, createdAt: nowIso(), media, source: 'generated' });
    hooks.settleDone(ctx, run);
  };

  if (plan.op === 'extractFrame') {
    if (!fileExists(plan.input)) return hooks.fail(ctx, run, 'ffmpeg_failed', `原视频文件找不到：${basename(plan.input)}`);
    const label = plan.position === 'first' ? '正在抽取首帧…' : plan.position === 'last' ? '正在抽取尾帧…' : `正在抽取第 ${plan.at} 秒的画面…`;
    hooks.touch(ctx, run, { stage: 'generating', message: label });
    const out = join(outputFolder(ctx.projectDir, 'images'), `${run.id}_0_frame.png`);
    const result = await runFfmpeg(tools, extractFrameArgs(plan.input, plan.position, plan.at, out), { timeoutMs: 120_000, onChild: deps.onChild });
    if (result.unavailable) return hooks.fail(ctx, run, 'ffmpeg_failed', '找不到 FFmpeg，无法抽帧');
    if (result.code !== 0 || !fileExists(out)) return hooks.fail(ctx, run, 'ffmpeg_failed', '抽帧失败（原视频没有改动）', stderrTail(result.stderr) || undefined);
    return finishWith(out, 'image');
  }

  if (plan.op === 'trim') {
    if (!fileExists(plan.input)) return hooks.fail(ctx, run, 'ffmpeg_failed', `原视频文件找不到：${basename(plan.input)}`);
    const shaved = plan.cropTop + plan.cropBottom;
    if (shaved > 0) {
      const probe = await probeFile(plan.input, tools);
      if (probe.ok && probe.height && shaved >= probe.height - 16) return hooks.fail(ctx, run, 'ffmpeg_failed', `画面上下一共裁掉 ${shaved} 像素，超过了画面高度（${probe.height} 像素）`);
    }
    const span = plan.end > 0 ? `第 ${plan.start} 秒到第 ${plan.end} 秒` : `第 ${plan.start} 秒到结尾`;
    hooks.touch(ctx, run, { stage: 'generating', message: `正在截取${span}${shaved > 0 ? '（并裁掉画面上下两条）' : ''}…` });
    const out = join(outputFolder(ctx.projectDir, 'videos'), `${run.id}_0_trim.mp4`);
    const result = await runFfmpeg(tools, trimArgs(plan.input, plan.start, plan.end, out, plan.cropTop, plan.cropBottom), { timeoutMs: 30 * 60_000, onChild: deps.onChild });
    if (result.unavailable) return hooks.fail(ctx, run, 'ffmpeg_failed', '找不到 FFmpeg，无法裁剪');
    if (result.code !== 0 || !fileExists(out)) return hooks.fail(ctx, run, 'ffmpeg_failed', '裁剪失败（原视频没有改动）', stderrTail(result.stderr) || undefined);
    return finishWith(out, 'video');
  }

  const missing = plan.inputs.filter((p) => !fileExists(p));
  if (missing.length) return hooks.fail(ctx, run, 'ffmpeg_failed', `视频文件找不到：${missing.map((p) => basename(p)).join('、')}`);
  const probes = await Promise.all(plan.inputs.map(async (path) => ({ path, probe: await probeFile(path, tools) })));
  const out = join(outputFolder(ctx.projectDir, 'videos'), `${run.id}_0_concat.mp4`);
  const concat = await planConcat(probes, plan.normalizeAudio, out);
  if (!concat) return hooks.fail(ctx, run, 'ffmpeg_failed', '有一段视频读不到参数（尺寸 / 帧率），没法拼接');
  hooks.touch(ctx, run, { stage: 'generating', message: concat.mode === 'copy' ? `正在无损拼接 ${plan.inputs.length} 段视频…` : `正在统一格式并拼接 ${plan.inputs.length} 段视频…` });
  const result = await runFfmpeg(tools, concat.args, { timeoutMs: 30 * 60_000, onChild: deps.onChild });
  if (concat.listFile) rmSync(concat.listFile, { force: true });
  if (result.unavailable) return hooks.fail(ctx, run, 'ffmpeg_failed', '找不到 FFmpeg，无法拼接');
  if (result.code !== 0 || !fileExists(out)) return hooks.fail(ctx, run, 'ffmpeg_failed', '拼接失败（原片没有改动）', stderrTail(result.stderr) || undefined);
  return finishWith(out, 'video');
}
