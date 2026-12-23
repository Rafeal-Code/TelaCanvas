// Round 11/12: durable per-project render ledger + candidate take archive.
// Jobs and takes live beside project.json in `<project>/.storydesk/` and `<project>/takes/` — their
// bookkeeping NEVER writes project.json and never auto-selects a candidate. The ledger is the
// durable receipt: it persists the input snapshot and the dispatch intent before any Studio call,
// is shared across processes under a file lock, and distinguishes three problem states:
//   - unknown: the generate request was sent but no task id came back → reconcile only, never resend
//   - failed: Studio definitely rejected / the task failed / preview failed → 生成失败
//   - archive_failed: the video exists in Studio but saving it failed → retry archive only
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Asset, Project } from '../core/types';
import { isActiveRenderStage, renderElapsedMs, renderInputView } from '../core/render';
import { deriveModelLabel, renderDeriveView, upscalerOption } from '../core/render';
import type {
  RenderDeriveStored,
  RenderInputStored,
  RenderInputView,
  RenderJobView,
  RenderQueueTaskView,
  RenderQueueView,
  RenderStage,
  RenderTakeView,
  UpscalerChoice,
} from '../core/render';
import { ApiError, ensureDir, readJson, writeJsonAtomic } from './env';
import { withFileLock } from './fileLock';
import { probeVideoMeta } from './assets';
import { describeFetchError, parseLoopbackUrl } from './studioEnv';

export const RENDER_PREPARE_TTL_MS = 10 * 60 * 1000;
const RENDER_DIR = '.storydesk';
const TAKES_DIR = 'takes';
const RENDER_FETCH_TIMEOUT_MS = 15_000;
const RENDER_UPLOAD_TIMEOUT_MS = 30_000;
const RENDER_DOWNLOAD_TIMEOUT_MS = 120_000;
/** a dispatch intent older than this without a task id is treated as 发送结果未知 after a crash */
export const DISPATCH_GRACE_MS = 30_000;

export type RenderSubmissionState = 'none' | 'dispatching' | 'unknown' | 'accepted' | 'rejected' | 'linked';

export interface StoredRenderJob {
  id: string;
  submissionId: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  displayNo: string;
  prepareId: string;
  stage: RenderStage;
  /** durable receipt of what happened at the Studio order step (never auto-retried) */
  submissionState: RenderSubmissionState;
  dispatchedAt: string | null;
  taskId: string | null;
  taskIds: string[];
  seed: number | null;
  takeId: string | null;
  input: RenderInputStored;
  error: string | null;
  /** last reconcile lookup of the task id (not_found/unreachable never turns into failed) */
  lookupState: 'ok' | 'not_found' | 'unreachable' | null;
  lookupNote: string | null;
  lookupAt: string | null;
  /** Studio output address kept so an archive retry never re-renders */
  resultUrl: string | null;
  outputRel: string | null;
  archiveAttempts: number;
  needsReview: boolean;
  reviewNote: string | null;
  studioBaseUrl: string;
  /** verified Tela Studio version recorded with the frozen request (Round 13) */
  studioVersion: string | null;
  /** Round 21: 'upscale' orders go to /api/generate/upscale; absent = video */
  taskKind?: 'video' | 'upscale';
  /** Round 21: set when this job derives a new take from an archived take (配音 / 放大) */
  derive?: RenderDeriveStored;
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
  /** verified Tela Studio version that produced this take + its output file name in Studio */
  studioVersion: string | null;
  outputRel: string | null;
  input: RenderInputStored;
  needsReview: boolean;
  reviewNote: string | null;
  /** Round 21: this take is an enhanced derivative of another archived take (配音 / 放大) */
  derive?: RenderDeriveStored;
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

export function newSubmissionId(): string {
  return `sub_${randomBytes(8).toString('hex')}`;
}

// ---------------------------------------------------------------------------
// Per-project lock: in-process queue + cross-process directory lock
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
    const lockDir = join(projectDir, RENDER_DIR, 'render.lock');
    ensureDir(join(projectDir, RENDER_DIR));
    return await withFileLock(lockDir, fn);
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
const bool = (v: unknown): boolean => v === true;
const SUBMISSION_STATES: RenderSubmissionState[] = ['none', 'dispatching', 'unknown', 'accepted', 'rejected', 'linked'];

/** Round 21: strict whitelist for a stored dub/upscale derivation (corrupt rows are dropped). */
function sanitizeDerive(raw: unknown): RenderDeriveStored | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const kind = o.kind === 'dub' || o.kind === 'upscale' ? o.kind : null;
  const sourceTakeId = str(o.sourceTakeId).trim();
  const sourceFile = str(o.sourceFile).trim();
  if (!kind || !sourceTakeId || !sourceFile) return undefined;
  let upscaler: UpscalerChoice | undefined;
  let scale: number | undefined;
  if (kind === 'upscale') {
    const opt = upscalerOption(str(o.upscaler).trim());
    if (!opt) return undefined;
    upscaler = opt.id;
    const sc = numOrNull(o.scale);
    scale = sc && sc > 0 ? sc : opt.scale;
  }
  const width = numOrNull(o.sourceWidth);
  const height = numOrNull(o.sourceHeight);
  const duration = numOrNull(o.sourceDuration);
  const version = numOrNull(o.sourceVersion);
  return {
    kind,
    sourceTakeId,
    sourceFile,
    sourceSha256: str(o.sourceSha256),
    sourceBytes: Math.max(0, Math.round(numOrNull(o.sourceBytes) ?? 0)),
    ...(width != null && width > 0 ? { sourceWidth: width } : {}),
    ...(height != null && height > 0 ? { sourceHeight: height } : {}),
    ...(duration != null && duration > 0 ? { sourceDuration: duration } : {}),
    ...(version != null && version > 0 ? { sourceVersion: version } : {}),
    ...(kind === 'dub' ? { prompt: str(o.prompt) } : {}),
    ...(kind === 'upscale' ? { upscaler, scale } : {}),
  };
}

export function loadRenderJobs(projectDir: string): StoredRenderJob[] {
  const data = readJson<{ jobs?: unknown }>(renderJobsFile(projectDir));
  if (!data || !Array.isArray(data.jobs)) return [];
  const out: StoredRenderJob[] = [];
  for (const raw of data.jobs) {
    if (!raw || typeof raw !== 'object') continue;
    const j = raw as Record<string, unknown>;
    if (typeof j.id !== 'string' || typeof j.shotId !== 'string' || typeof j.input !== 'object' || !j.input) continue;
    const stage = str(j.stage) as RenderStage;
    if (!['checking', 'queued', 'generating', 'saving', 'ready', 'failed', 'unknown', 'archive_failed'].includes(stage)) continue;
    const input = j.input as RenderInputStored;
    const rawSub = str(j.submissionState) as RenderSubmissionState;
    const submissionState: RenderSubmissionState = SUBMISSION_STATES.includes(rawSub)
      ? rawSub
      : typeof j.taskId === 'string'
        ? 'accepted'
        : stage === 'unknown'
          ? 'unknown'
          : 'none';
    const rawLookup = str(j.lookupState);
    const lookupState = rawLookup === 'ok' || rawLookup === 'not_found' || rawLookup === 'unreachable' ? rawLookup : null;
    const derive = sanitizeDerive(j.derive);
    out.push({
      id: j.id,
      submissionId: str(j.submissionId, j.id),
      projectId: str(j.projectId, input.projectId),
      episodeId: str(j.episodeId, input.episodeId),
      sceneId: str(j.sceneId, input.sceneId),
      shotId: j.shotId,
      displayNo: str(j.displayNo, input.displayNo),
      prepareId: str(j.prepareId),
      stage,
      submissionState,
      dispatchedAt: typeof j.dispatchedAt === 'string' ? j.dispatchedAt : null,
      taskId: typeof j.taskId === 'string' ? j.taskId : null,
      taskIds: Array.isArray(j.taskIds) ? j.taskIds.filter((x): x is string => typeof x === 'string') : [],
      seed: numOrNull(j.seed),
      takeId: typeof j.takeId === 'string' ? j.takeId : null,
      input,
      error: typeof j.error === 'string' ? j.error : null,
      lookupState,
      lookupNote: typeof j.lookupNote === 'string' ? j.lookupNote : null,
      lookupAt: typeof j.lookupAt === 'string' ? j.lookupAt : null,
      resultUrl: typeof j.resultUrl === 'string' ? j.resultUrl : null,
      outputRel: typeof j.outputRel === 'string' ? j.outputRel : null,
      archiveAttempts: Math.max(0, Math.round(typeof j.archiveAttempts === 'number' ? j.archiveAttempts : 0)),
      needsReview: bool(j.needsReview),
      reviewNote: typeof j.reviewNote === 'string' ? j.reviewNote : null,
      studioBaseUrl: str(j.studioBaseUrl),
      studioVersion: typeof j.studioVersion === 'string' ? j.studioVersion : null,
      ...(j.taskKind === 'upscale' ? { taskKind: 'upscale' as const } : {}),
      ...(derive ? { derive } : {}),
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
  writeJsonAtomic(renderJobsFile(projectDir), { version: 2, jobs });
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
    const derive = sanitizeDerive(t.derive);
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
      studioVersion: typeof t.studioVersion === 'string' ? t.studioVersion : null,
      outputRel: typeof t.outputRel === 'string' ? t.outputRel : null,
      input,
      needsReview: bool(t.needsReview),
      reviewNote: typeof t.reviewNote === 'string' ? t.reviewNote : null,
      ...(derive ? { derive } : {}),
      createdAt: str(t.createdAt, str(t.archivedAt, new Date().toISOString())),
      archivedAt: str(t.archivedAt, new Date().toISOString()),
    });
  }
  return out;
}

export function saveRenderTakes(projectDir: string, takes: StoredRenderTake[]): void {
  ensureDir(join(projectDir, RENDER_DIR));
  writeJsonAtomic(renderTakesFile(projectDir), { version: 2, takes });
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

/** Round 12: splitting a shot leaves the first half's results in place but flags them for review. */
export async function markRenderSplitReview(projectDir: string, splits: Record<string, string>): Promise<void> {
  const ids = Object.keys(splits);
  if (!ids.length) return;
  await updateRenderLedger(projectDir, (jobs, takes) => {
    const note = '镜头已拆分：这版按拆分前的内容生成，需要复核（拆分出的后半镜不继承这版）。';
    for (const id of ids) {
      for (const job of jobs) {
        if (job.shotId === id) {
          job.needsReview = true;
          job.reviewNote = note;
          job.updatedAt = new Date().toISOString();
        }
      }
      for (const take of takes) {
        if (take.shotId === id) {
          take.needsReview = true;
          take.reviewNote = note;
        }
      }
    }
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

/** Round 14: selectedTakeId may only point to an archived take of the same shot whose original still exists. */
export interface TakeReferenceProblem {
  shotId: string;
  takeId: string;
  message: string;
}

export function checkSelectedTakeRefs(
  project: Project,
  projectDir: string,
  takes: StoredRenderTake[] = loadRenderTakes(projectDir),
): TakeReferenceProblem[] {
  const byId = new Map(takes.map((t) => [t.id, t]));
  const out: TakeReferenceProblem[] = [];
  for (const [shotId, shot] of Object.entries(project.shots)) {
    const takeId = (shot.selectedTakeId ?? '').trim();
    if (!takeId) continue;
    const take = byId.get(takeId);
    if (!take) {
      out.push({ shotId, takeId, message: `镜头 ${shotId} 选用的候选 ${takeId} 不在候选账本里` });
      continue;
    }
    if (take.shotId !== shotId) {
      out.push({ shotId, takeId, message: `镜头 ${shotId} 选用的候选 ${takeId} 属于另一个镜头` });
      continue;
    }
    if (take.projectId && project.id && take.projectId !== project.id) {
      out.push({ shotId, takeId, message: `镜头 ${shotId} 选用的候选 ${takeId} 属于另一个工程` });
      continue;
    }
    const src = resolveTakeSource(projectDir, take);
    if (!src || !existsSync(src)) {
      out.push({ shotId, takeId, message: `镜头 ${shotId} 选用的候选 ${takeId} 的原片文件已不在工程目录里` });
    }
  }
  return out;
}

/** Round 14: archived takes whose frozen input used this asset as its first frame. */
export function takesUsingAssetAsFirstFrame(takes: StoredRenderTake[], assetId: string): StoredRenderTake[] {
  return takes.filter((t) => !t.derive && t.input.firstFrame?.assetId === assetId);
}

/** Round 18: any archived take that froze this image asset as its first OR last frame. */
export function takesUsingAssetAsFrame(takes: StoredRenderTake[], assetId: string): StoredRenderTake[] {
  return takes.filter((t) => !t.derive && (t.input.firstFrame?.assetId === assetId || t.input.lastFrame?.assetId === assetId));
}

/** Round 19: archived takes that froze this asset as a frame or an ordinary reference image. */
export function takesUsingAsset(
  takes: StoredRenderTake[],
  assetId: string,
): { take: StoredRenderTake; roles: ('firstFrame' | 'lastFrame' | 'ref')[] }[] {
  const out: { take: StoredRenderTake; roles: ('firstFrame' | 'lastFrame' | 'ref')[] }[] = [];
  for (const take of takes) {
    if (take.derive) continue;
    const roles: ('firstFrame' | 'lastFrame' | 'ref')[] = [];
    if (take.input.firstFrame?.assetId === assetId) roles.push('firstFrame');
    if (take.input.lastFrame?.assetId === assetId) roles.push('lastFrame');
    if ((take.input.refs ?? []).some((r) => r.assetId === assetId)) roles.push('ref');
    if (roles.length) out.push({ take, roles });
  }
  return out;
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
  const problem =
    job.stage === 'unknown'
      ? 'submission_unknown'
      : job.lookupState === 'not_found'
        ? 'task_not_found'
        : job.lookupState === 'unreachable'
          ? 'studio_unreachable'
          : null;
  return {
    id: job.id,
    submissionId: job.submissionId,
    shotId: job.shotId,
    sceneId: job.sceneId,
    episodeId: job.episodeId,
    displayNo: job.displayNo,
    stage: job.stage,
    active,
    taskId: job.taskId,
    takeId: job.takeId,
    seed: job.seed,
    studioVersion: job.studioVersion,
    input: renderInputView(job.input),
    error: job.error,
    problem,
    problemNote: job.stage === 'unknown' ? job.error : job.lookupNote,
    inputStale: false,
    inputDiff: [],
    orphan: false,
    needsReview: job.needsReview,
    reviewNote: job.reviewNote,
    archiveAttempts: job.archiveAttempts,
    createdAt: job.createdAt,
    submittedAt: job.submittedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    archivedAt: job.archivedAt,
    elapsedMs: renderElapsedMs(base, now),
    ...(job.derive ? { derive: renderDeriveView(job.derive) } : {}),
  };
}

export function renderTakeView(take: StoredRenderTake, projectDir?: string): RenderTakeView {
  const src = projectDir ? resolveTakeSource(projectDir, take) : null;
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
    studioVersion: take.studioVersion,
    input: renderInputView(take.input),
    file: take.file,
    available: !projectDir || (!!src && existsSync(src)),
    inputStale: false,
    inputDiff: [],
    orphan: false,
    needsReview: take.needsReview,
    reviewNote: take.reviewNote,
    ...(take.derive ? { derive: renderDeriveView(take.derive) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Studio loopback HTTP (upload / generate / history / queue / output download)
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

/** Upload one frozen frame image (only the project's own asset bytes) to Studio. */
export async function uploadFrame(opts: {
  baseUrl: string;
  filePath: string;
  fileName: string;
  mime: string;
  fetchImpl?: typeof fetch;
  /** user-facing frame name used in errors: 首帧 (default) or 尾帧 */
  label?: string;
}): Promise<UploadResult> {
  const label = opts.label || '首帧';
  if (!parseLoopbackUrl(opts.baseUrl)) return { ok: false, error: 'Studio 地址必须是本机回环地址' };
  let bytes: Buffer;
  try {
    bytes = readFileSync(opts.filePath);
  } catch {
    return { ok: false, error: `${label}文件已不在工程目录里` };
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
      return { ok: false, error: `上传${label}失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}` };
    }
    return { ok: true, path: uploadPath };
  } catch (error) {
    return { ok: false, error: `上传${label}时连接 Studio 失败：${safeStudioMessage(describeFetchError(error))}` };
  }
}

export async function uploadFirstFrame(opts: {
  baseUrl: string;
  filePath: string;
  fileName: string;
  mime: string;
  fetchImpl?: typeof fetch;
}): Promise<UploadResult> {
  return uploadFrame(opts);
}

export interface StudioGenerateTask {
  id: string;
  seed: number | null;
  status: string;
}

export type StudioGenerateResult =
  | { ok: true; tasks: StudioGenerateTask[] }
  /** rejected = Studio definitely did not queue anything; ambiguous = the request may have created a task */
  | { ok: false; kind: 'rejected' | 'ambiguous'; error: string };

export async function requestStudioGenerate(
  baseUrl: string,
  params: Record<string, unknown>,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; task?: 'video' | 'image' | 'upscale' } = {},
): Promise<StudioGenerateResult> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, kind: 'rejected', error: 'Studio 地址必须是本机回环地址' };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const endpoint = opts.task === 'image' ? '/api/generate/image' : opts.task === 'upscale' ? '/api/generate/upscale' : '/api/generate/video';
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}${endpoint}`,
      { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(params) },
      opts.timeoutMs ?? RENDER_FETCH_TIMEOUT_MS,
    );
    const text = await res.text();
    let body: Record<string, unknown> = {};
    let parsed = false;
    try {
      body = objOf(JSON.parse(text));
      parsed = true;
    } catch {
      body = {};
    }
    if (res.status >= 400) {
      const detail = safeStudioMessage(body.detail ?? body.error ?? body.message);
      const why = `HTTP ${res.status}${detail ? `：${detail}` : ''}`;
      if (res.status >= 500) {
        return { ok: false, kind: 'ambiguous', error: `Studio 服务器出错（${why}）；请求可能已经被受理` };
      }
      return { ok: false, kind: 'rejected', error: `Studio 拒绝了这次提交（${why}）` };
    }
    if (!parsed) {
      return { ok: false, kind: 'ambiguous', error: 'Studio 的响应不是合法 JSON；不确定任务是否已经建立' };
    }
    if (body.ok === false) {
      const detail = safeStudioMessage(body.detail ?? body.error ?? body.message);
      return { ok: false, kind: 'rejected', error: `Studio 拒绝了这次提交${detail ? `：${detail}` : ''}` };
    }
    const tasks = (Array.isArray(body.tasks) ? body.tasks : [])
      .map((t) => objOf(t))
      .filter((t) => typeof t.id === 'string' && t.id.trim())
      .map((t) => ({ id: String(t.id), seed: numOrNull(t.seed), status: str(t.status) }));
    if (!tasks.length) {
      return { ok: false, kind: 'ambiguous', error: 'Studio 返回成功但没有给出任务编号；不确定任务是否已经建立' };
    }
    return { ok: true, tasks };
  } catch (error) {
    return { ok: false, kind: 'ambiguous', error: `提交时连接 Studio 失败：${safeStudioMessage(describeFetchError(error))}` };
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

export type StudioTaskFetchResult =
  | { ok: true; task: StudioRenderTask }
  | { ok: false; kind: 'not_found' | 'unreachable'; error: string };

export async function fetchStudioRenderTask(
  baseUrl: string,
  taskId: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<StudioTaskFetchResult> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, kind: 'unreachable', error: 'Studio 地址必须是本机回环地址' };
  if (!taskId || taskId.includes('/') || taskId.includes('..')) return { ok: false, kind: 'not_found', error: '任务编号无效' };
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
    if (res.status === 404) return { ok: false, kind: 'not_found', error: 'Studio 历史里找不到这个任务编号' };
    if (res.status !== 200 || !body.task) return { ok: false, kind: 'unreachable', error: `查询任务失败（HTTP ${res.status}）` };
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
    return { ok: false, kind: 'unreachable', error: `查询任务时连接 Studio 失败：${safeStudioMessage(describeFetchError(error))}` };
  }
}

/** Read-only Studio queue snapshot: ids, status and a prompt excerpt only (never paths/secrets). */
export async function fetchStudioQueue(baseUrl: string, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<RenderQueueView> {
  const empty = (message: string): RenderQueueView => ({ reachable: false, message, activeId: null, pendingCount: 0, tasks: [] });
  if (!parseLoopbackUrl(baseUrl)) return empty('Studio 地址必须是本机回环地址');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const readSnapshot = async (): Promise<Record<string, unknown> | null> => {
    for (const path of ['/api/queue', '/api/task']) {
      try {
        const res = await fetchWithTimeout(fetchImpl, `${baseUrl}${path}`, { method: 'GET', headers: { accept: 'application/json' } }, opts.timeoutMs ?? 6000);
        if (res.status !== 200) continue;
        const body = objOf(JSON.parse(await res.text()));
        const queue = path === '/api/queue' ? body : objOf(body.queue);
        if (queue && (Array.isArray(queue.pending) || queue.active)) return queue;
      } catch {
        continue;
      }
    }
    return null;
  };
  const queue = await readSnapshot();
  if (!queue) return empty('暂时读不到 Studio 队列（连接失败或 Studio 未响应）');
  const tasks: RenderQueueTaskView[] = [];
  const seen = new Set<string>();
  const pushTask = (raw: unknown, fallbackStatus: string) => {
    const t = objOf(raw);
    const id = str(t.id).trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    const prompt = safeStudioMessage(str(t.prompt) || str(objOf(t.params).prompt));
    tasks.push({
      id,
      status: str(t.status) || fallbackStatus,
      kind: str(t.kind, 'video'),
      title: safeStudioMessage(str(t.title)) || '未命名任务',
      promptExcerpt: prompt.length > 64 ? `${prompt.slice(0, 64)}…` : prompt,
      createdAt: typeof t.created_at === 'string' && t.created_at ? t.created_at : null,
    });
  };
  const active = objOf(queue.active);
  if (active.id) pushTask(active, 'running');
  for (const item of Array.isArray(queue.pending) ? queue.pending : []) pushTask(item, 'queued');
  return {
    reachable: true,
    message: null,
    activeId: active.id ? String(active.id) : null,
    pendingCount: Array.isArray(queue.pending) ? queue.pending.length : 0,
    tasks,
  };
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

export type RenderWriteFile = (path: string, bytes: Buffer) => void;

function archiveBytes(
  projectDir: string,
  takes: StoredRenderTake[],
  job: StoredRenderJob,
  bytes: Buffer,
  taskSeed: number | null,
  resultUrl: string,
  outputRel: string,
  writeFileImpl: RenderWriteFile,
  at: string,
): void {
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
  const suffix = job.id.replace(/^job_/, '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || randomBytes(4).toString('hex');
  const takeId = `tk_${suffix}`;
  const folder = takesDir(projectDir);
  const abs = join(folder, `${takeId}.mp4`);
  const temp = join(folder, `.tmp-${takeId}.mp4`);
  try {
    ensureDir(folder);
    if (!existsSync(abs)) {
      writeFileImpl(temp, bytes);
      renameSync(temp, abs);
    }
  } catch {
    try {
      rmSync(temp, { force: true });
    } catch {
      /* best effort */
    }
    job.resultUrl = resultUrl || job.resultUrl;
    job.outputRel = outputRel || job.outputRel;
    job.archiveAttempts += 1;
    job.error = '视频已生成，但归档失败：保存到工程目录时出错（可能是磁盘空间不足或写入被中断）；可以只重试归档';
    job.stage = 'archive_failed';
    job.updatedAt = at;
    return;
  }
  let bytesOnDisk = 0;
  try {
    bytesOnDisk = statSync(abs).size;
  } catch {
    bytesOnDisk = 0;
  }
  if (!bytesOnDisk) {
    job.resultUrl = resultUrl || job.resultUrl;
    job.outputRel = outputRel || job.outputRel;
    job.archiveAttempts += 1;
    job.error = '视频已生成，但归档失败：保存后的文件为空；可以只重试归档';
    job.stage = 'archive_failed';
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
    bytes: bytesOnDisk,
    ...(meta.width ? { width: meta.width } : {}),
    ...(meta.height ? { height: meta.height } : {}),
    duration: meta.duration ?? job.derive?.sourceDuration ?? job.input.duration,
    seed: taskSeed ?? job.seed ?? null,
    modelLabel: job.derive ? deriveModelLabel(job.derive) : job.input.model?.label || 'Studio 默认模型',
    studioVersion: job.studioVersion ?? null,
    outputRel: outputRel || job.outputRel || null,
    input: job.input,
    needsReview: job.needsReview,
    reviewNote: job.reviewNote,
    ...(job.derive ? { derive: job.derive } : {}),
    createdAt: job.createdAt,
    archivedAt: at,
  };
  takes.push(take);
  job.resultUrl = resultUrl || job.resultUrl;
  job.outputRel = outputRel || job.outputRel;
  job.takeId = take.id;
  job.stage = 'ready';
  job.error = null;
  job.lookupState = 'ok';
  job.lookupNote = null;
  job.archivedAt = take.archivedAt;
  job.finishedAt = job.finishedAt || take.archivedAt;
  job.updatedAt = at;
}

export interface ReconcileRenderOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** test seam: lets a test simulate a full disk / interrupted copy */
  writeFile?: RenderWriteFile;
}

const NOT_FOUND_NOTE =
  'Studio 历史里找不到这个任务编号（可能还没写入、被清理或 Studio 重启过）。这不代表失败：插件不会重发，仍按原编号继续查询，也可以去 Studio 历史核对。';

/**
 * Poll every active job that has a Studio task id. Stage transitions are persisted so the panel
 * sees 检查中 → 排队 → 生成 → 正在保存 → 待选用; archiving is idempotent by job/task id.
 * Round 12: network calls/downloads happen outside the lock; applying results re-reads the ledger
 * under the cross-process lock, so two processes never clobber or double-archive.
 */
export async function reconcileRenderJobs(
  projectDir: string,
  opts: ReconcileRenderOptions = {},
): Promise<{ jobs: StoredRenderJob[]; takes: StoredRenderTake[] }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowFn = opts.now ?? (() => Date.now());
  const writeFileImpl: RenderWriteFile = opts.writeFile ?? ((path, bytes) => writeFileSync(path, bytes));

  // phase 1: snapshot the active jobs and query Studio outside the lock
  const snapshot = await withRenderLock(projectDir, () => ({
    jobs: loadRenderJobs(projectDir).map((j) => ({ ...j })),
    takes: loadRenderTakes(projectDir).map((t) => ({ ...t })),
  }));

  interface Plan {
    jobId: string;
    taskId: string;
    at: string;
    result: StudioTaskFetchResult;
    download?: { ok: true; bytes: Buffer } | { ok: false; error: string };
    resultUrl: string;
    outputRel: string;
  }
  const plans: Plan[] = [];
  for (const job of snapshot.jobs) {
    if (!isActiveRenderStage(job.stage) || !job.taskId) continue;
    const baseUrl = job.studioBaseUrl || opts.baseUrl || '';
    const result = await fetchStudioRenderTask(baseUrl, job.taskId, { fetchImpl, timeoutMs: 6000 });
    let download: Plan['download'];
    let resultUrl = '';
    let outputRel = '';
    if (result.ok && result.task.status === 'done') {
      const folder = job.taskKind === 'upscale' ? 'upscales' : 'videos';
      resultUrl = result.task.resultUrl || (result.task.outputRel ? `/outputs/${folder}/${result.task.outputRel}` : '');
      outputRel = result.task.outputRel;
      const existing = snapshot.takes.find((t) => t.jobId === job.id || (job.taskId && t.taskId === job.taskId));
      // archive only on the poll after 正在保存 was persisted, and only if no take exists yet
      if (!existing && job.stage === 'saving') {
        download = resultUrl
          ? await downloadStudioOutput(baseUrl, resultUrl, fetchImpl)
          : { ok: false, error: 'Studio 没有返回可用的输出地址' };
      }
    }
    plans.push({ jobId: job.id, taskId: job.taskId, at: nowIso(nowFn), result, download, resultUrl, outputRel });
  }

  // phase 2: apply results under the lock against a fresh ledger read
  return withRenderLock(projectDir, () => {
    const jobs = loadRenderJobs(projectDir);
    const takes = loadRenderTakes(projectDir);
    const beforeJobs = JSON.stringify(jobs);
    const beforeTakes = JSON.stringify(takes);
    // a process that died after persisting the dispatch intent but before getting a task id:
    // never resend — turn the stale intent into 提交待核对 so the user can reconcile/link it
    const nowMs = nowFn();
    for (const job of jobs) {
      if (job.stage !== 'checking' || job.submissionState !== 'dispatching' || job.taskId) continue;
      const at = Date.parse(job.dispatchedAt || job.updatedAt || job.createdAt);
      if (Number.isFinite(at) && nowMs - at > DISPATCH_GRACE_MS) {
        job.stage = 'unknown';
        job.submissionState = 'unknown';
        job.error = '发送结果未知：上次提交在拿到任务编号前中断了。不会自动重发；请查看 Studio 队列并人工关联任务编号。';
        job.updatedAt = nowIso(nowFn);
      }
    }
    for (const plan of plans) {
      const job = jobs.find((j) => j.id === plan.jobId);
      if (!job || !isActiveRenderStage(job.stage) || job.taskId !== plan.taskId) continue;
      const at = plan.at;
      if (!plan.result.ok) {
        const note = plan.result.kind === 'not_found' ? NOT_FOUND_NOTE : `暂时连不上 Studio（${plan.result.error}）。任务保留，不判定失败，稍后自动重查。`;
        if (job.lookupState !== plan.result.kind || job.lookupNote !== note) {
          job.lookupState = plan.result.kind;
          job.lookupNote = note;
          job.lookupAt = at;
          job.updatedAt = at;
        }
        continue;
      }
      const task = plan.result.task;
      if (job.lookupState !== 'ok' || job.lookupNote !== null) {
        job.lookupState = 'ok';
        job.lookupNote = null;
        job.lookupAt = at;
        job.updatedAt = at;
      }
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
      if (task.status !== 'done') continue;
      const existing = takes.find((t) => t.jobId === job.id || (job.taskId && t.taskId === job.taskId));
      if (existing) {
        // a duplicate completion message / re-poll finds the archived take and never adds a copy
        job.takeId = existing.id;
        job.stage = 'ready';
        job.error = null;
        job.lookupState = 'ok';
        job.lookupNote = null;
        job.archivedAt = existing.archivedAt;
        job.finishedAt = job.finishedAt || existing.archivedAt;
        job.updatedAt = at;
        continue;
      }
      if (job.stage !== 'saving') {
        // first poll that sees done: persist 正在保存, archive on the next poll
        job.stage = 'saving';
        job.finishedAt = job.finishedAt || at;
        job.resultUrl = plan.resultUrl || job.resultUrl;
        job.outputRel = plan.outputRel || job.outputRel;
        job.updatedAt = at;
        continue;
      }
      job.resultUrl = plan.resultUrl || job.resultUrl;
      job.outputRel = plan.outputRel || job.outputRel;
      if (!plan.download || !plan.download.ok) {
        job.archiveAttempts += 1;
        job.error = `视频已生成，但归档失败：${plan.download?.error ?? '下载成片失败'}；可以只重试归档`;
        job.stage = 'archive_failed';
        job.finishedAt = job.finishedAt || at;
        job.updatedAt = at;
        continue;
      }
      archiveBytes(projectDir, takes, job, plan.download.bytes, task.seed, plan.resultUrl, plan.outputRel, writeFileImpl, at);
    }
    if (JSON.stringify(takes) !== beforeTakes) saveRenderTakes(projectDir, takes);
    if (JSON.stringify(jobs) !== beforeJobs) saveRenderJobs(projectDir, jobs);
    return { jobs, takes };
  });
}

/** Round 12: retry ONLY the archive step of an archive_failed job (never uploads/generates). */
export async function retryRenderArchive(
  projectDir: string,
  jobId: string,
  opts: ReconcileRenderOptions = {},
): Promise<{ jobs: StoredRenderJob[]; takes: StoredRenderTake[] }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowFn = opts.now ?? (() => Date.now());
  const writeFileImpl: RenderWriteFile = opts.writeFile ?? ((path, bytes) => writeFileSync(path, bytes));

  const snapshot = await withRenderLock(projectDir, () => ({
    job: loadRenderJobs(projectDir).find((j) => j.id === jobId) ?? null,
    takes: loadRenderTakes(projectDir).map((t) => ({ ...t })),
  }));
  const job = snapshot.job;
  if (!job) throw new ApiError('not_found', `找不到出片任务 ${jobId}`);
  const already = snapshot.takes.find((t) => t.jobId === job.id || (job.taskId && t.taskId === job.taskId));
  if (already) {
    return updateRenderLedger(projectDir, (jobs, takes) => {
      const j = jobs.find((x) => x.id === jobId);
      if (j && j.stage !== 'ready') {
        const t = takes.find((x) => x.id === already.id);
        j.takeId = already.id;
        j.stage = 'ready';
        j.error = null;
        j.archivedAt = t?.archivedAt ?? already.archivedAt;
        j.finishedAt = j.finishedAt || j.archivedAt;
        j.updatedAt = nowIso(nowFn);
      }
      return undefined;
    });
  }
  if (job.stage !== 'archive_failed') {
    throw new ApiError('params', '这个任务目前不需要重试归档（只有「视频已生成但归档失败」的任务可以只重存）');
  }
  const baseUrl = job.studioBaseUrl || opts.baseUrl || '';
  let resultUrl = job.resultUrl || '';
  let outputRel = job.outputRel || '';
  let taskSeed = job.seed;
  if (!resultUrl && job.taskId) {
    const fetched = await fetchStudioRenderTask(baseUrl, job.taskId, { fetchImpl, timeoutMs: 6000 });
    if (fetched.ok) {
      const folder = job.taskKind === 'upscale' ? 'upscales' : 'videos';
      resultUrl = fetched.task.resultUrl || (fetched.task.outputRel ? `/outputs/${folder}/${fetched.task.outputRel}` : '');
      outputRel = fetched.task.outputRel || outputRel;
      if (fetched.task.seed != null) taskSeed = fetched.task.seed;
    }
  }
  const download = resultUrl
    ? await downloadStudioOutput(baseUrl, resultUrl, fetchImpl)
    : ({ ok: false, error: 'Studio 没有返回可用的输出地址' } as const);
  return withRenderLock(projectDir, () => {
    const jobs = loadRenderJobs(projectDir);
    const takes = loadRenderTakes(projectDir);
    const j = jobs.find((x) => x.id === jobId);
    if (!j) throw new ApiError('not_found', `找不到出片任务 ${jobId}`);
    const at = nowIso(nowFn);
    if (download.ok) {
      archiveBytes(projectDir, takes, j, download.bytes, taskSeed, resultUrl, outputRel, writeFileImpl, at);
    } else {
      j.resultUrl = resultUrl || j.resultUrl;
      j.outputRel = outputRel || j.outputRel;
      j.archiveAttempts += 1;
      j.error = `视频已生成，但归档失败：${download.error}；可以只重试归档`;
      j.stage = 'archive_failed';
      j.finishedAt = j.finishedAt || at;
      j.updatedAt = at;
    }
    saveRenderTakes(projectDir, takes);
    saveRenderJobs(projectDir, jobs);
    return { jobs, takes };
  });
}

/** Round 12: manually bind an unknown-submission job to a task id the user picked from Studio's queue. */
export async function linkRenderJobToTask(
  projectDir: string,
  jobId: string,
  taskId: string,
  opts: { baseUrl?: string; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<{ jobs: StoredRenderJob[]; takes: StoredRenderTake[] }> {
  const id = taskId.trim();
  if (!id || id.includes('/') || id.includes('..') || id.length > 120) throw new ApiError('params', '任务编号无效');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowFn = opts.now ?? (() => Date.now());
  const snapshot = await withRenderLock(projectDir, () => ({
    job: loadRenderJobs(projectDir).find((j) => j.id === jobId) ?? null,
    takes: loadRenderTakes(projectDir),
  }));
  if (!snapshot.job) throw new ApiError('not_found', `找不到出片任务 ${jobId}`);
  if (snapshot.job.taskId === id) return { jobs: loadRenderJobs(projectDir), takes: snapshot.takes };
  if (snapshot.job.taskId) throw new ApiError('params', '这个任务已经有任务编号；不能改绑到另一个任务');
  if (snapshot.job.stage !== 'unknown') {
    throw new ApiError('params', '只有「提交待核对」的任务才需要人工关联任务编号');
  }
  const baseUrl = snapshot.job.studioBaseUrl || opts.baseUrl || '';
  const fetched = await fetchStudioRenderTask(baseUrl, id, { fetchImpl, timeoutMs: 6000 });
  if (!fetched.ok) throw new ApiError('not_found', 'Studio 里找不到这个任务编号；请确认编号后重试，或到 Studio 队列里核对');
  const task = fetched.task;
  const at = nowIso(nowFn);
  return updateRenderLedger(projectDir, (jobs) => {
    const j = jobs.find((x) => x.id === jobId);
    if (!j) throw new ApiError('not_found', `找不到出片任务 ${jobId}`);
    if (j.taskId && j.taskId !== id) throw new ApiError('params', '这个任务已经有任务编号；不能改绑到另一个任务');
    j.taskId = id;
    j.taskIds = [id];
    j.submissionState = 'linked';
    j.dispatchedAt = j.dispatchedAt || at;
    j.submittedAt = j.submittedAt || at;
    j.lookupState = 'ok';
    j.lookupNote = null;
    j.lookupAt = at;
    if (task.seed != null) j.seed = task.seed;
    if (task.status === 'failed' || task.status === 'canceled') {
      failJob(j, task.error || (task.status === 'canceled' ? '任务已取消' : '生成失败'), at);
    } else if (task.status === 'done') {
      j.stage = 'saving';
      j.error = null;
      j.finishedAt = j.finishedAt || at;
      j.updatedAt = at;
    } else {
      j.stage = task.status === 'running' ? 'generating' : 'queued';
      j.error = null;
      j.updatedAt = at;
    }
    return undefined;
  });
}

export type { RenderInputView };
