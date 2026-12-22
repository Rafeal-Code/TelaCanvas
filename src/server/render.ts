// Round 11 先用假 Studio 跑通一镜: durable per-project render ledger + candidate take archive.
// Jobs and takes live beside project.json in `<project>/.storydesk/` and `<project>/takes/` — their
// bookkeeping NEVER writes project.json and never auto-selects a candidate. The real adapter talks
// to Tela Studio's loopback HTTP API (upload → preview-cmd → generate/video → history → archive);
// the same functions back the dev fake Studio and the unit tests.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Asset } from '../core/types';
import { isActiveRenderStage, renderElapsedMs, renderInputView } from '../core/render';
import type { RenderInputStored, RenderInputView, RenderJobView, RenderStage, RenderTakeView } from '../core/render';
import { ensureDir, readJson, writeJsonAtomic } from './env';
import { probeVideoMeta } from './assets';
import { describeFetchError, parseLoopbackUrl } from './studioEnv';

export const RENDER_PREPARE_TTL_MS = 10 * 60 * 1000;
const RENDER_DIR = '.storydesk';
const TAKES_DIR = 'takes';
const RENDER_FETCH_TIMEOUT_MS = 15_000;
const RENDER_UPLOAD_TIMEOUT_MS = 30_000;
const RENDER_DOWNLOAD_TIMEOUT_MS = 120_000;

export interface StoredRenderJob {
  id: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  displayNo: string;
  prepareId: string;
  stage: RenderStage;
  taskId: string | null;
  taskIds: string[];
  seed: number | null;
  takeId: string | null;
  input: RenderInputStored;
  error: string | null;
  studioBaseUrl: string;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  finishedAt: string | null;
  archivedAt: string | null;
}

export interface StoredRenderTake {
  id: string;
  jobId: string;
  taskId: string | null;
  shotId: string;
  projectId: string;
  file: string;
  bytes: number;
  width?: number;
  height?: number;
  duration?: number;
  seed: number | null;
  modelLabel: string;
  input: RenderInputStored;
  createdAt: string;
  archivedAt: string;
}

export function renderJobsFile(projectDir: string): string {
  return join(projectDir, RENDER_DIR, 'render-jobs.json');
}

export function renderTakesFile(projectDir: string): string {
  return join(projectDir, RENDER_DIR, 'takes.json');
}

export function takesDir(projectDir: string): string {
  return join(projectDir, TAKES_DIR);
}

export function newRenderJobId(): string {
  return `job_${randomBytes(8).toString('hex')}`;
}

export function newRenderPrepareId(): string {
  return `prep_${randomBytes(12).toString('hex')}`;
}

// ---------------------------------------------------------------------------
// Per-project async lock (round 12 hardens this across processes; one server owns a project here)
// ---------------------------------------------------------------------------

const locks = new Map<string, Promise<unknown>>();

export async function withRenderLock<T>(projectDir: string, fn: () => T | Promise<T>): Promise<T> {
  const key = resolve(projectDir).toLowerCase();
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  const tail = prev.then(() => gate);
  locks.set(key, tail);
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === tail) locks.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Ledger storage
// ---------------------------------------------------------------------------

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function loadRenderJobs(projectDir: string): StoredRenderJob[] {
  const data = readJson<{ jobs?: unknown }>(renderJobsFile(projectDir));
  if (!data || !Array.isArray(data.jobs)) return [];
  const out: StoredRenderJob[] = [];
  for (const raw of data.jobs) {
    if (!raw || typeof raw !== 'object') continue;
    const j = raw as Record<string, unknown>;
    if (typeof j.id !== 'string' || typeof j.shotId !== 'string' || typeof j.input !== 'object' || !j.input) continue;
    const stage = str(j.stage) as RenderStage;
    if (!['checking', 'queued', 'generating', 'saving', 'ready', 'failed'].includes(stage)) continue;
    const input = j.input as RenderInputStored;
    out.push({
      id: j.id,
      projectId: str(j.projectId, input.projectId),
      episodeId: str(j.episodeId, input.episodeId),
      sceneId: str(j.sceneId, input.sceneId),
      shotId: j.shotId,
      displayNo: str(j.displayNo, input.displayNo),
      prepareId: str(j.prepareId),
      stage,
      taskId: typeof j.taskId === 'string' ? j.taskId : null,
      taskIds: Array.isArray(j.taskIds) ? j.taskIds.filter((x): x is string => typeof x === 'string') : [],
      seed: numOrNull(j.seed),
      takeId: typeof j.takeId === 'string' ? j.takeId : null,
      input,
      error: typeof j.error === 'string' ? j.error : null,
      studioBaseUrl: str(j.studioBaseUrl),
      createdAt: str(j.createdAt, new Date().toISOString()),
      updatedAt: str(j.updatedAt, str(j.createdAt, new Date().toISOString())),
      submittedAt: typeof j.submittedAt === 'string' ? j.submittedAt : null,
      finishedAt: typeof j.finishedAt === 'string' ? j.finishedAt : null,
      archivedAt: typeof j.archivedAt === 'string' ? j.archivedAt : null,
    });
  }
  return out;
}

export function saveRenderJobs(projectDir: string, jobs: StoredRenderJob[]): void {
  ensureDir(join(projectDir, RENDER_DIR));
  writeJsonAtomic(renderJobsFile(projectDir), { version: 1, jobs });
}

export function loadRenderTakes(projectDir: string): StoredRenderTake[] {
  const data = readJson<{ takes?: unknown }>(renderTakesFile(projectDir));
  if (!data || !Array.isArray(data.takes)) return [];
  const out: StoredRenderTake[] = [];
  for (const raw of data.takes) {
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Record<string, unknown>;
    if (typeof t.id !== 'string' || typeof t.jobId !== 'string' || typeof t.shotId !== 'string' || typeof t.file !== 'string') continue;
    if (typeof t.input !== 'object' || !t.input) continue;
    const input = t.input as RenderInputStored;
    out.push({
      id: t.id,
      jobId: t.jobId,
      taskId: typeof t.taskId === 'string' ? t.taskId : null,
      shotId: t.shotId,
      projectId: str(t.projectId, input.projectId),
      file: t.file,
      bytes: Math.max(0, Math.round(typeof t.bytes === 'number' ? t.bytes : 0)),
      ...(typeof t.width === 'number' ? { width: t.width } : {}),
      ...(typeof t.height === 'number' ? { height: t.height } : {}),
      ...(typeof t.duration === 'number' ? { duration: t.duration } : {}),
      seed: numOrNull(t.seed),
      modelLabel: str(t.modelLabel, input.model?.label || 'Studio 默认模型'),
      input,
      createdAt: str(t.createdAt, str(t.archivedAt, new Date().toISOString())),
      archivedAt: str(t.archivedAt, new Date().toISOString()),
    });
  }
  return out;
}

export function saveRenderTakes(projectDir: string, takes: StoredRenderTake[]): void {
  ensureDir(join(projectDir, RENDER_DIR));
  writeJsonAtomic(renderTakesFile(projectDir), { version: 1, takes });
}

/** Run a mutation against the project's job + take ledgers under the render lock. */
export async function updateRenderLedger<T>(
  projectDir: string,
  fn: (jobs: StoredRenderJob[], takes: StoredRenderTake[]) => T | Promise<T>,
): Promise<{ result: T; jobs: StoredRenderJob[]; takes: StoredRenderTake[] }> {
  return withRenderLock(projectDir, async () => {
    const jobs = loadRenderJobs(projectDir);
    const takes = loadRenderTakes(projectDir);
    const beforeJobs = JSON.stringify(jobs);
    const beforeTakes = JSON.stringify(takes);
    const result = await fn(jobs, takes);
    if (JSON.stringify(takes) !== beforeTakes) saveRenderTakes(projectDir, takes);
    if (JSON.stringify(jobs) !== beforeJobs) saveRenderJobs(projectDir, jobs);
    return { result, jobs, takes };
  });
}

/** Read back a candidate record and map it to an Asset-like media source (never leaves takes/). */
export function findRenderTake(projectDir: string, takeId: string): StoredRenderTake | null {
  const id = takeId.trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
  return loadRenderTakes(projectDir).find((t) => t.id === id) ?? null;
}

export function resolveTakeSource(projectDir: string, take: StoredRenderTake): string | null {
  const root = resolve(projectDir);
  const takesRoot = resolve(root, TAKES_DIR);
  const abs = resolve(root, take.file);
  if (abs !== root && !abs.startsWith(root + sep)) return null;
  if (!abs.startsWith(takesRoot + sep)) return null;
  return abs;
}

/** Take as a synthetic video Asset so the round-10 media/player layer can play it unchanged. */
export function takeAsAsset(take: StoredRenderTake): Asset {
  return {
    id: take.id,
    file: take.file,
    name: `${take.id}.mp4`,
    kind: 'video',
    label: `候选 ${take.id.replace(/^tk_/, '')}`,
    tags: [],
    bytes: take.bytes,
    ...(take.width != null ? { width: take.width } : {}),
    ...(take.height != null ? { height: take.height } : {}),
    ...(take.duration != null ? { duration: take.duration } : {}),
  };
}

// ---------------------------------------------------------------------------
// Public views (whitelisted: no paths, hashes, Studio URLs or secrets)
// ---------------------------------------------------------------------------

export function renderJobView(job: StoredRenderJob, now = Date.now()): RenderJobView {
  const active = isActiveRenderStage(job.stage);
  const base = {
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    archivedAt: job.archivedAt,
    updatedAt: job.updatedAt,
    active,
  };
  return {
    id: job.id,
    shotId: job.shotId,
    sceneId: job.sceneId,
    episodeId: job.episodeId,
    displayNo: job.displayNo,
    stage: job.stage,
    active,
    taskId: job.taskId,
    takeId: job.takeId,
    input: renderInputView(job.input),
    error: job.error,
    createdAt: job.createdAt,
    submittedAt: job.submittedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    archivedAt: job.archivedAt,
    elapsedMs: renderElapsedMs(base, now),
  };
}

export function renderTakeView(take: StoredRenderTake): RenderTakeView {
  return {
    id: take.id,
    shotId: take.shotId,
    jobId: take.jobId,
    taskId: take.taskId,
    createdAt: take.createdAt,
    archivedAt: take.archivedAt,
    bytes: take.bytes,
    ...(take.width != null ? { width: take.width } : {}),
    ...(take.height != null ? { height: take.height } : {}),
    ...(take.duration != null ? { duration: take.duration } : {}),
    seed: take.seed,
    modelLabel: take.modelLabel,
    input: renderInputView(take.input),
    file: take.file,
  };
}

// ---------------------------------------------------------------------------
// Studio loopback HTTP (upload / generate / history / output download)
// ---------------------------------------------------------------------------

export function safeStudioMessage(raw: unknown): string {
  let s = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/[A-Za-z]:\\[^\s"'，。；]+/g, '[本机路径]');
  s = s.replace(/(?:^|[\s"'(])\/(?:[^\s"'，。；/]+\/)+[^\s"'，。；)]*/g, ' [本机路径]');
  s = s.replace(/\bsk-[A-Za-z0-9_-]+/g, '[密钥]');
  s = s.replace(/lan-secret[^\s]*/gi, '[密钥]');
  s = s.replace(/secret-command-line[^\s]*/gi, '[本机命令]');
  return s.slice(0, 160);
}

function objOf(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface UploadResult {
  ok: boolean;
  path?: string;
  error?: string;
}

/** Upload the frozen first-frame image (only the project's own asset bytes) to Studio. */
export async function uploadFirstFrame(opts: {
  baseUrl: string;
  filePath: string;
  fileName: string;
  mime: string;
  fetchImpl?: typeof fetch;
}): Promise<UploadResult> {
  if (!parseLoopbackUrl(opts.baseUrl)) return { ok: false, error: 'Studio 地址必须是本机回环地址' };
  let bytes: Buffer;
  try {
    bytes = readFileSync(opts.filePath);
  } catch {
    return { ok: false, error: '首帧文件已不在工程目录里' };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: opts.mime || 'application/octet-stream' }), opts.fileName || 'first_frame.png');
  try {
    const res = await fetchWithTimeout(fetchImpl, `${opts.baseUrl}/api/upload`, { method: 'POST', body: form }, RENDER_UPLOAD_TIMEOUT_MS);
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = objOf(JSON.parse(text));
    } catch {
      body = {};
    }
    const uploadPath = typeof body.path === 'string' ? body.path.trim() : '';
    if (res.status !== 200 || body.ok !== true || !uploadPath) {
      const detail = safeStudioMessage(body.detail ?? body.error);
      return { ok: false, error: `上传首帧失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}` };
    }
    return { ok: true, path: uploadPath };
  } catch (error) {
    return { ok: false, error: `上传首帧时连接 Studio 失败：${safeStudioMessage(describeFetchError(error))}` };
  }
}

export interface StudioGenerateTask {
  id: string;
  seed: number | null;
  status: string;
}

export type StudioGenerateResult = { ok: true; tasks: StudioGenerateTask[] } | { ok: false; error: string };

export async function requestStudioGenerate(
  baseUrl: string,
  params: Record<string, unknown>,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<StudioGenerateResult> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, error: 'Studio 地址必须是本机回环地址' };
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}/api/generate/video`,
      { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(params) },
      opts.timeoutMs ?? RENDER_FETCH_TIMEOUT_MS,
    );
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = objOf(JSON.parse(text));
    } catch {
      body = {};
    }
    if (res.status !== 200 || body.ok === false) {
      const detail = safeStudioMessage(body.detail ?? body.error ?? body.message);
      return { ok: false, error: `Studio 拒绝了这次提交（HTTP ${res.status}）${detail ? `：${detail}` : ''}` };
    }
    const tasks = (Array.isArray(body.tasks) ? body.tasks : [])
      .map((t) => objOf(t))
      .filter((t) => typeof t.id === 'string' && t.id.trim())
      .map((t) => ({ id: String(t.id), seed: numOrNull(t.seed), status: str(t.status) }));
    if (!tasks.length) return { ok: false, error: 'Studio 没有返回任务编号（没有启动新任务）' };
    return { ok: true, tasks };
  } catch (error) {
    return { ok: false, error: `提交时连接 Studio 失败：${safeStudioMessage(describeFetchError(error))}` };
  }
}

export type StudioTaskStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled' | 'unknown';

export interface StudioRenderTask {
  status: StudioTaskStatus;
  seed: number | null;
  resultUrl: string;
  outputRel: string;
  outputName: string;
  error: string;
  elapsedSec: number | null;
}

export async function fetchStudioRenderTask(
  baseUrl: string,
  taskId: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<{ ok: true; task: StudioRenderTask } | { ok: false; error: string }> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, error: 'Studio 地址必须是本机回环地址' };
  if (!taskId || taskId.includes('/') || taskId.includes('..')) return { ok: false, error: '任务编号无效' };
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}/api/history/${encodeURIComponent(taskId)}`,
      { method: 'GET', headers: { accept: 'application/json' } },
      opts.timeoutMs ?? RENDER_FETCH_TIMEOUT_MS,
    );
    const text = await res.text();
    let body: Record<string, unknown> = {};
    try {
      body = objOf(JSON.parse(text));
    } catch {
      body = {};
    }
    if (res.status !== 200 || !body.task) return { ok: false, error: `查询任务失败（HTTP ${res.status}）` };
    const task = objOf(body.task);
    const raw = str(task.status).toLowerCase();
    const status: StudioTaskStatus = raw === 'queued' || raw === 'running' || raw === 'done' || raw === 'failed' || raw === 'canceled' ? raw : 'unknown';
    return {
      ok: true,
      task: {
        status,
        seed: numOrNull(task.seed),
        resultUrl: str(task.result_url),
        outputRel: str(task.output_rel),
        outputName: str(task.output_name),
        error: safeStudioMessage(task.error),
        elapsedSec: numOrNull(task.elapsed_sec),
      },
    };
  } catch (error) {
    return { ok: false, error: `查询任务时连接 Studio 失败：${safeStudioMessage(describeFetchError(error))}` };
  }
}

function looksLikeMp4(bytes: Buffer): boolean {
  if (bytes.length < 512) return false;
  return bytes.subarray(0, 4096).includes(Buffer.from('ftyp'));
}

export function isValidStudioOutputUrl(baseUrl: string, resultUrl: string): boolean {
  try {
    const base = new URL(baseUrl);
    const url = new URL(resultUrl, `${baseUrl.replace(/\/+$/, '')}/`);
    if (url.origin !== base.origin) return false;
    if (!url.pathname.startsWith('/outputs/')) return false;
    if (url.pathname.includes('..') || url.pathname.includes('\\')) return false;
    return true;
  } catch {
    return false;
  }
}

async function downloadStudioOutput(
  baseUrl: string,
  resultUrl: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; error: string }> {
  if (!parseLoopbackUrl(baseUrl) || !isValidStudioOutputUrl(baseUrl, resultUrl)) {
    return { ok: false, error: 'Studio 没有返回可用的输出地址' };
  }
  try {
    const absolute = new URL(resultUrl, `${baseUrl.replace(/\/+$/, '')}/`).toString();
    const res = await fetchWithTimeout(fetchImpl, absolute, { method: 'GET' }, RENDER_DOWNLOAD_TIMEOUT_MS);
    if (res.status !== 200) return { ok: false, error: `下载成片失败（HTTP ${res.status}）` };
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length) return { ok: false, error: '下载到空的成片文件' };
    if (!looksLikeMp4(bytes)) return { ok: false, error: 'Studio 输出的文件不是可识别的 MP4 视频' };
    return { ok: true, bytes };
  } catch (error) {
    return { ok: false, error: `下载成片时连接 Studio 失败：${safeStudioMessage(describeFetchError(error))}` };
  }
}

// ---------------------------------------------------------------------------
// Reconcile active jobs against Studio + archive finished tasks (idempotent)
// ---------------------------------------------------------------------------

function nowIso(nowFn: () => number): string {
  return new Date(nowFn()).toISOString();
}

function failJob(job: StoredRenderJob, message: string, at: string): void {
  job.stage = 'failed';
  job.error = message;
  job.finishedAt = job.finishedAt || at;
  job.updatedAt = at;
}

async function archiveFinishedTask(
  projectDir: string,
  takes: StoredRenderTake[],
  job: StoredRenderJob,
  task: StudioRenderTask,
  fetchImpl: typeof fetch,
  nowFn: () => number,
): Promise<void> {
  const at = nowIso(nowFn);
  const existing = takes.find((t) => t.jobId === job.id || (job.taskId && t.taskId === job.taskId));
  if (existing) {
    job.takeId = existing.id;
    job.stage = 'ready';
    job.error = null;
    job.archivedAt = existing.archivedAt;
    job.finishedAt = job.finishedAt || existing.archivedAt;
    job.updatedAt = at;
    return;
  }
  const resultUrl = task.resultUrl || (task.outputRel ? `/outputs/videos/${task.outputRel}` : '');
  if (!resultUrl) {
    job.error = '视频已生成，但归档失败：Studio 没有返回可用的输出地址';
    job.stage = 'failed';
    job.updatedAt = at;
    return;
  }
  const dl = await downloadStudioOutput(job.studioBaseUrl, resultUrl, fetchImpl);
  if (!dl.ok) {
    job.error = `视频已生成，但归档失败：${dl.error}`;
    job.stage = 'failed';
    job.updatedAt = at;
    return;
  }
  const suffix = job.id.replace(/^job_/, '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || randomBytes(4).toString('hex');
  const takeId = `tk_${suffix}`;
  const folder = takesDir(projectDir);
  const abs = join(folder, `${takeId}.mp4`);
  const temp = join(folder, `.tmp-${takeId}.mp4`);
  try {
    ensureDir(folder);
    if (!existsSync(abs)) {
      writeFileSync(temp, dl.bytes);
      renameSync(temp, abs);
    }
  } catch {
    try {
      rmSync(temp, { force: true });
    } catch {
      /* best effort */
    }
    job.error = '视频已生成，但归档失败：保存到工程目录时出错';
    job.stage = 'failed';
    job.updatedAt = at;
    return;
  }
  let bytes = 0;
  try {
    bytes = statSync(abs).size;
  } catch {
    bytes = 0;
  }
  if (!bytes) {
    job.error = '视频已生成，但归档失败：保存后的文件为空';
    job.stage = 'failed';
    job.updatedAt = at;
    return;
  }
  const meta = probeVideoMeta(abs); // best effort: missing ffprobe keeps input duration
  const take: StoredRenderTake = {
    id: takeId,
    jobId: job.id,
    taskId: job.taskId,
    shotId: job.shotId,
    projectId: job.projectId,
    file: `${TAKES_DIR}/${takeId}.mp4`,
    bytes,
    ...(meta.width ? { width: meta.width } : {}),
    ...(meta.height ? { height: meta.height } : {}),
    duration: meta.duration ?? job.input.duration,
    seed: task.seed ?? job.seed ?? null,
    modelLabel: job.input.model?.label || 'Studio 默认模型',
    input: job.input,
    createdAt: job.createdAt,
    archivedAt: at,
  };
  takes.push(take);
  job.takeId = take.id;
  job.stage = 'ready';
  job.error = null;
  job.archivedAt = take.archivedAt;
  job.finishedAt = job.finishedAt || take.archivedAt;
  job.updatedAt = at;
}

export interface ReconcileRenderOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/**
 * Poll every active job that has a Studio task id. Stage transitions are persisted so the panel
 * sees 检查中 → 排队 → 生成 → 正在保存 → 待选用; archiving is idempotent by job/task id.
 */
export async function reconcileRenderJobs(
  projectDir: string,
  opts: ReconcileRenderOptions = {},
): Promise<{ jobs: StoredRenderJob[]; takes: StoredRenderTake[] }> {
  return withRenderLock(projectDir, async () => {
    const jobs = loadRenderJobs(projectDir);
    const takes = loadRenderTakes(projectDir);
    const beforeJobs = JSON.stringify(jobs);
    const beforeTakes = JSON.stringify(takes);
    const fetchImpl = opts.fetchImpl ?? fetch;
    const nowFn = opts.now ?? (() => Date.now());
    for (const job of jobs) {
      if (!isActiveRenderStage(job.stage) || !job.taskId) continue;
      const baseUrl = job.studioBaseUrl || opts.baseUrl || '';
      const res = await fetchStudioRenderTask(baseUrl, job.taskId, { fetchImpl, timeoutMs: 6000 });
      if (!res.ok) continue;
      const task = res.task;
      const at = nowIso(nowFn);
      if (task.seed != null) job.seed = task.seed;
      if (task.status === 'queued') {
        if (job.stage !== 'queued') {
          job.stage = 'queued';
          job.updatedAt = at;
        }
        continue;
      }
      if (task.status === 'running') {
        if (job.stage !== 'generating') {
          job.stage = 'generating';
          job.updatedAt = at;
        }
        continue;
      }
      if (task.status === 'failed' || task.status === 'canceled') {
        failJob(job, task.error || (task.status === 'canceled' ? '任务已取消' : '生成失败'), at);
        continue;
      }
      if (task.status === 'done') {
        const existing = takes.find((t) => t.jobId === job.id || (job.taskId && t.taskId === job.taskId));
        if (existing) {
          // a duplicate completion message / re-poll finds the archived take and never adds a copy
          job.takeId = existing.id;
          job.stage = 'ready';
          job.error = null;
          job.archivedAt = existing.archivedAt;
          job.finishedAt = job.finishedAt || existing.archivedAt;
          job.updatedAt = at;
          continue;
        }
        if (job.stage !== 'saving') {
          // first poll that sees done: persist 正在保存, archive on the next poll
          job.stage = 'saving';
          job.finishedAt = job.finishedAt || at;
          job.updatedAt = at;
          continue;
        }
        await archiveFinishedTask(projectDir, takes, job, task, fetchImpl, nowFn);
        continue;
      }
    }
    if (JSON.stringify(takes) !== beforeTakes) saveRenderTakes(projectDir, takes);
    if (JSON.stringify(jobs) !== beforeJobs) saveRenderJobs(projectDir, jobs);
    return { jobs, takes };
  });
}

export type { RenderInputView };
