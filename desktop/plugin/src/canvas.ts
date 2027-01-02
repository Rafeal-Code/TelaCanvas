// Talking to the canvas host the way its own page does: POST /rpc with the token from host.json,
// and saves that never trample what somebody else wrote in the meantime.

import { readFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { runningHost, type HostRecord } from '../../server/instance';
import type { PreflightResult, ProjectOpened, RpcError, RpcParams, RpcResult, RunPlan, RunRecord } from '../../core/contract';
import type { CanvasDocument, CanvasEdge, CanvasNode } from '../../core/graph';

export interface CallOptions {
  /** test seam */
  fetchImpl?: typeof fetch;
  /** test seam: how long one call may take */
  timeoutMs?: number;
  /** test seam: which project the host process was started on (default: read from its command line) */
  projectDirOf?: (pid: number) => Promise<string | null>;
}

export class CanvasUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanvasUnavailable';
  }
}

/** The RPC layer refused the call (revision conflict, missing node, bad params...). */
export class CanvasRefused extends Error {
  constructor(
    readonly code: RpcError['code'],
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'CanvasRefused';
  }
}

/** POST one RPC to a live host. `record` must have been verified against /healthz first. */
export async function callRpc<K extends keyof RpcParams>(
  record: HostRecord,
  method: K,
  params: RpcParams[K],
  opts: CallOptions = {},
): Promise<RpcResult[K]> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`http://127.0.0.1:${record.port}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${record.token}` },
      body: JSON.stringify({ method, params }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      redirect: 'error',
    });
  } catch (err) {
    throw new CanvasUnavailable(`连不上画布服务（端口 ${record.port}）：${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) throw new CanvasUnavailable(`画布服务返回 ${res.status}`);
  const body = (await res.json()) as { ok: true; result: RpcResult[K] } | { ok: false; error: RpcError };
  if (!body.ok) throw new CanvasRefused(body.error.code, body.error.message, body.error.detail);
  return body.result;
}

/** The host that is running right now, or an error saying it is not. Never starts one. */
export async function liveHost(dataDir: string, opts: CallOptions = {}): Promise<HostRecord> {
  const record = await runningHost(dataDir, { fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs ?? 1500 });
  if (!record) throw new CanvasUnavailable('画布服务没有在运行。先打开画布（调用 open_canvas），再操作。');
  return record;
}

/**
 * The project directory out of a host's command line, or null when it has no --project.
 * The ZCode launcher quotes a whole argument when it has spaces and doubles the slashes
 * ("--project=E://small model\...\project"); a bare shell shows it unquoted. The quoted form
 * is tried first so a space inside the path ends the argument only at the closing quote.
 */
export function parseProjectDir(commandLine: string): string | null {
  const m = /"--project=([^"]+)"/.exec(commandLine) ?? /'--project=([^']+)'/.exec(commandLine) ?? /--project=(\S+)/.exec(commandLine);
  if (!m) return null;
  const dir = m[1].replace(/[\\/]+/g, '\\');
  return process.platform === 'win32' ? win32.resolve(dir) : dir;
}

/**
 * The project the host was started on (or last opened), read from the running process's own
 * command line. Null when that cannot be read; the caller then refuses instead of guessing.
 */
export async function currentProjectDir(pid: number): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  let out: string;
  try {
    ({ stdout: out } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { timeout: 8000, windowsHide: true }));
  } catch {
    return null;
  }
  return parseProjectDir(out.trim());
}

/** The open project as the host sees it right now. Re-opening the same dir is the host's own reload. */
export async function readProject(dataDir: string, opts: CallOptions = {}): Promise<ProjectOpened> {
  const record = await liveHost(dataDir, opts);
  const dir = await (opts.projectDirOf ?? currentProjectDir)(record.pid);
  if (!dir) throw new CanvasUnavailable(`读不到画布服务打开的是哪个工程（进程 ${record.pid}）。在画布里先打开一个工程。`);
  return callRpc(record, 'project.open', { dir }, opts);
}

/**
 * Change the open project and save it. `edit` works on a deep copy and returns whatever the
 * caller wants reported. The save carries the revision that was read, so a change made in the
 * page between read and write is refused instead of overwritten; that case is retried once
 * after re-reading, because the host itself bumps the revision when it archives a finished run.
 */
export async function editProject<T>(
  dataDir: string,
  edit: (doc: CanvasDocument, dir: string) => T,
  opts: CallOptions = {},
): Promise<{ result: T; revision: number; changed: boolean }> {
  const record = await liveHost(dataDir, opts);
  const attempt = async (): Promise<{ result: T; revision: number; changed: boolean }> => {
    const opened = await readProject(dataDir, opts);
    const before = JSON.stringify(opened.doc.nodes) + '\u0000' + JSON.stringify(opened.doc.edges);
    const copy = structuredClone(opened.doc);
    const result = edit(copy, opened.dir);
    const after = JSON.stringify(copy.nodes) + '\u0000' + JSON.stringify(copy.edges);
    if (after === before) return { result, revision: opened.revision, changed: false };
    const saved = await callRpc(record, 'project.save', { doc: copy, expectedRevision: opened.revision }, opts);
    return { result, revision: saved.revision, changed: true };
  };
  try {
    return await attempt();
  } catch (err) {
    if (err instanceof CanvasRefused && err.code === 'revision_conflict') return attempt();
    throw err;
  }
}

// -- node lookups the tools share -------------------------------------------------

export function nodeByRef(doc: CanvasDocument, ref: string): CanvasNode | undefined {
  const key = ref.trim().toLowerCase();
  return doc.nodes.find((n) => n.id === ref.trim()) ?? doc.nodes.find((n) => (n.data.title ?? '').trim().toLowerCase() === key);
}

export function edgesOf(doc: CanvasDocument, nodeId: string): CanvasEdge[] {
  return doc.edges.filter((e) => e.source === nodeId || e.target === nodeId);
}

/** First free `in:ref:N` handle on a node, so a new reference never lands on an occupied slot. */
export function freeRefHandle(doc: CanvasDocument, nodeId: string): string {
  const used = new Set(doc.edges.filter((e) => e.target === nodeId).map((e) => e.targetHandle));
  for (let i = 0; i < 64; i += 1) if (!used.has(`in:ref:${i}`)) return `in:ref:${i}`;
  throw new CanvasRefused('bad_request', '参考槽位已满');
}

export function preflight(record: HostRecord, plan: RunPlan, opts: CallOptions = {}): Promise<PreflightResult> {
  return callRpc(record, 'node.preflight', { plan }, opts);
}

/** Wait for a run to leave the active states; resolves with the last record seen. */
export async function waitRun(
  record: HostRecord,
  runId: string,
  opts: CallOptions & { timeoutMs?: number; pollMs?: number } = {},
): Promise<RunRecord> {
  const budget = opts.timeoutMs ?? 20 * 60_000;
  const deadline = Date.now() + budget;
  const pollMs = opts.pollMs ?? 2000;
  for (;;) {
    const { runs } = await callRpc(record, 'run.list', {}, opts);
    const run = runs.find((r) => r.id === runId);
    if (!run) throw new CanvasRefused('not_found', `找不到任务 ${runId}`);
    if (run.state === 'done' || run.state === 'failed' || run.state === 'unknown' || run.state === 'archive_failed') return run;
    if (Date.now() > deadline) throw new CanvasUnavailable(`等任务「${run.title}」超时（${Math.round(budget / 1000)} 秒），它仍在跑，稍后用 run_status 查看`);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/** The host.json on disk, verbatim — only for the "which canvas is this" question. */
export async function describeHost(dataDir: string): Promise<{ file: string; raw: string } | null> {
  try {
    const file = join(dataDir, 'host.json');
    return { file, raw: await readFile(file, 'utf8') };
  } catch {
    return null;
  }
}
