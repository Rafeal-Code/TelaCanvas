// Round 17 首帧生成: per-shot image generation through Studio's /api/generate/image.
// Jobs and archived candidates live in `.storydesk/frame-gen.json` and `frames/fc_*.png`,
// completely separate from project.json and video takes. Candidates never auto-bind: only an
// explicit "用这版作首帧" materializes the file into assets/ and commits shot.firstFrame.
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Asset, Project } from '../core/types';
import { buildFrameStudioParams, frameModelLabel, isActiveFrameStage } from '../core/frameGen';
import type { FrameCandidateView, FrameInputStored, FrameInputView, FrameJobView, FrameJobsResult, FrameStage } from '../core/frameGen';
import { ensureDir, readJson, writeJsonAtomic } from './env';
import { probeImageSize } from './assets';
import { fetchStudioRenderTask, isValidStudioOutputUrl, requestStudioGenerate, withRenderLock, type RenderWriteFile } from './render';
import { parseLoopbackUrl } from './studioEnv';
import type { MediaRun } from './media';

const FRAME_DIR = '.storydesk';
const FRAME_FILE = 'frame-gen.json';
const FRAMES_DIR = 'frames';
const FRAME_READ_MAX = 24 * 1024 * 1024;
const FRAME_DOWNLOAD_TIMEOUT_MS = 60_000;

type FrameSubmission = 'dispatching' | 'accepted' | 'rejected' | 'unknown';

interface StoredFrameJob {
  id: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  displayNo: string;
  input: FrameInputStored;
  modelLabel: string;
  checkpoint: string | null;
  lora: string | null;
  studioVersion: string | null;
  studioBaseUrl: string;
  stage: FrameStage;
  submission: FrameSubmission;
  taskId: string | null;
  seed: number | null;
  candidateId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  archivedAt: string | null;
}

interface StoredFrameCandidate {
  id: string;
  jobId: string;
  taskId: string | null;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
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
  seed: number | null;
  width?: number;
  height?: number;
  bytes: number;
  file: string;
  createdAt: string;
  archivedAt: string;
}

interface FrameStore {
  version: 1;
  jobs: StoredFrameJob[];
  candidates: StoredFrameCandidate[];
}

export class FrameGenError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function frameStoreFile(projectDir: string): string {
  return join(projectDir, FRAME_DIR, FRAME_FILE);
}

function framesDir(projectDir: string): string {
  return join(projectDir, FRAMES_DIR);
}

function loadFrameStore(projectDir: string): FrameStore {
  const raw = readJson<Partial<FrameStore>>(frameStoreFile(projectDir));
  if (!raw || typeof raw !== 'object') return { version: 1, jobs: [], candidates: [] };
  return {
    version: 1,
    jobs: Array.isArray(raw.jobs) ? (raw.jobs.filter((j) => j && typeof j === 'object') as StoredFrameJob[]) : [],
    candidates: Array.isArray(raw.candidates) ? (raw.candidates.filter((c) => c && typeof c === 'object') as StoredFrameCandidate[]) : [],
  };
}

function saveFrameStore(projectDir: string, store: FrameStore): void {
  ensureDir(join(projectDir, FRAME_DIR));
  writeJsonAtomic(frameStoreFile(projectDir), store);
}

function frameInputView(input: FrameInputStored): FrameInputView {
  return { prompt: input.prompt, promptNeg: input.promptNeg, aspect: input.aspect, megapixels: input.megapixels, size: input.size ?? null };
}

function resolveFrameSource(projectDir: string, candidate: StoredFrameCandidate): string | null {
  const root = resolve(projectDir);
  const framesRoot = resolve(root, FRAMES_DIR);
  const abs = resolve(root, candidate.file);
  if (abs !== root && !abs.startsWith(root + sep)) return null;
  if (!abs.startsWith(framesRoot + sep)) return null;
  return abs;
}

function candidateView(projectDir: string, c: StoredFrameCandidate): FrameCandidateView {
  const src = resolveFrameSource(projectDir, c);
  return {
    id: c.id,
    shotId: c.shotId,
    sceneId: c.sceneId,
    episodeId: c.episodeId,
    displayNo: c.displayNo,
    prompt: c.prompt,
    promptNeg: c.promptNeg,
    aspect: c.aspect,
    megapixels: c.megapixels,
    size: c.size ?? null,
    modelLabel: c.modelLabel,
    checkpoint: c.checkpoint,
    lora: c.lora,
    studioVersion: c.studioVersion,
    taskId: c.taskId,
    seed: c.seed,
    ...(c.width != null ? { width: c.width } : {}),
    ...(c.height != null ? { height: c.height } : {}),
    bytes: c.bytes,
    file: c.file,
    available: !!src && existsSync(src),
    createdAt: c.createdAt,
    archivedAt: c.archivedAt,
  };
}

function jobView(job: StoredFrameJob): FrameJobView {
  return {
    id: job.id,
    shotId: job.shotId,
    sceneId: job.sceneId,
    episodeId: job.episodeId,
    displayNo: job.displayNo,
    stage: job.stage,
    active: isActiveFrameStage(job.stage),
    input: frameInputView(job.input),
    modelLabel: job.modelLabel,
    studioVersion: job.studioVersion,
    taskId: job.taskId,
    candidateId: job.candidateId,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    archivedAt: job.archivedAt,
  };
}

function viewsOf(projectDir: string, store: FrameStore): FrameJobsResult {
  return {
    jobs: store.jobs.map(jobView),
    candidates: store.candidates.map((c) => candidateView(projectDir, c)),
  };
}

export function listFrameJobs(projectDir: string): FrameJobsResult {
  return viewsOf(projectDir, loadFrameStore(projectDir));
}

export function findFrameCandidate(projectDir: string, id: string): StoredFrameCandidate | null {
  const cid = id.trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(cid)) return null;
  return loadFrameStore(projectDir).candidates.find((c) => c.id === cid) ?? null;
}

function magicImage(bytes: Buffer): { ext: 'png' | 'jpg' | 'webp'; mime: string } | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { ext: 'png', mime: 'image/png' };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

async function downloadStudioImage(baseUrl: string, resultUrl: string, fetchImpl: typeof fetch): Promise<{ ok: true; bytes: Buffer } | { ok: false; error: string }> {
  if (!parseLoopbackUrl(baseUrl) || !isValidStudioOutputUrl(baseUrl, resultUrl)) {
    return { ok: false, error: 'Studio 没有返回可用的图片地址' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FRAME_DOWNLOAD_TIMEOUT_MS);
  try {
    const absolute = new URL(resultUrl, `${baseUrl.replace(/\/+$/, '')}/`).toString();
    const res = await fetchImpl(absolute, { method: 'GET', signal: controller.signal });
    if (res.status !== 200) return { ok: false, error: `下载图片失败（HTTP ${res.status}）` };
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length) return { ok: false, error: '下载到空的图片文件' };
    if (!magicImage(bytes)) return { ok: false, error: 'Studio 输出的文件不是可识别的图片（PNG / JPEG / WebP）' };
    return { ok: true, bytes };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `下载图片时连接 Studio 失败：${msg.slice(0, 120)}` };
  } finally {
    clearTimeout(timer);
  }
}

export interface FrameReconcileOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  writeFile?: RenderWriteFile;
}

function nowIso(nowFn: () => number): string {
  return new Date(nowFn()).toISOString();
}

/**
 * Poll active image jobs against Studio history and archive finished images idempotently.
 * Never resends a generate request; stages stay explicit (queued → generating → saving → ready).
 */
export async function reconcileFrameJobs(projectDir: string, opts: FrameReconcileOptions = {}): Promise<FrameJobsResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowFn = opts.now ?? (() => Date.now());
  const writeFileImpl: RenderWriteFile = opts.writeFile ?? ((path, bytes) => writeFileSync(path, bytes));

  const snapshot = await withRenderLock(projectDir, () => loadFrameStore(projectDir));
  const active = snapshot.jobs.filter((j) => isActiveFrameStage(j.stage) && j.taskId && j.submission !== 'unknown');
  if (!active.length) return viewsOf(projectDir, snapshot);

  interface Update {
    jobId: string;
    stage?: FrameStage;
    error?: string | null;
    seed?: number | null;
    finishedAt?: string | null;
    bytes?: Buffer;
    resultUrl?: string;
  }
  const updates: Update[] = [];

  for (const job of active) {
    const baseUrl = job.studioBaseUrl;
    const taskId = job.taskId!;
    const fetched = await fetchStudioRenderTask(baseUrl, taskId, { fetchImpl, timeoutMs: 6000 });
    if (!fetched.ok) continue; // unreachable / not yet visible: keep the current stage, try again later
    const task = fetched.task;
    if (task.status === 'failed' || task.status === 'canceled') {
      updates.push({
        jobId: job.id,
        stage: 'failed',
        error: task.error || (task.status === 'canceled' ? 'Studio 任务已取消' : 'Studio 生图失败'),
        finishedAt: nowIso(nowFn),
      });
      continue;
    }
    if (task.status === 'queued' || task.status === 'running') {
      const nextStage: FrameStage = task.status === 'running' ? 'generating' : 'queued';
      if (job.stage !== nextStage || job.seed == null) {
        updates.push({ jobId: job.id, stage: nextStage, seed: task.seed ?? job.seed, error: null });
      }
      continue;
    }
    if (task.status !== 'done') continue;
    // show 正在保存 for one poll before downloading/archiving; the next poll saves idempotently
    if (job.stage !== 'saving') {
      updates.push({ jobId: job.id, stage: 'saving', error: null, seed: task.seed ?? job.seed });
      continue;
    }
    const resultUrl = task.resultUrl || (task.outputRel ? `/outputs/images/${task.outputRel}` : '');
    if (!resultUrl) {
      updates.push({ jobId: job.id, stage: 'saving', error: '图片已生成，但 Studio 没有返回输出地址；稍后会自动重试读取。', seed: task.seed ?? job.seed });
      continue;
    }
    const dl = await downloadStudioImage(baseUrl, resultUrl, fetchImpl);
    if (!dl.ok) {
      updates.push({ jobId: job.id, stage: 'saving', error: `图片已生成，但还没保存下来：${dl.error}`, seed: task.seed ?? job.seed, resultUrl });
      continue;
    }
    updates.push({ jobId: job.id, stage: 'saving', bytes: dl.bytes, resultUrl, seed: task.seed ?? job.seed, error: null });
  }
  if (!updates.length) return viewsOf(projectDir, snapshot);

  const next = await withRenderLock(projectDir, () => {
    const store = loadFrameStore(projectDir);
    const at = nowIso(nowFn);
    for (const up of updates) {
      const job = store.jobs.find((j) => j.id === up.jobId);
      if (!job) continue;
      if (up.seed !== undefined) job.seed = up.seed;
      if (up.stage === 'failed') {
        job.stage = 'failed';
        job.error = up.error ?? 'Studio 生图失败';
        job.finishedAt = job.finishedAt || at;
        job.updatedAt = at;
        continue;
      }
      if (up.stage === 'queued' || up.stage === 'generating') {
        job.stage = up.stage;
        job.error = null;
        job.updatedAt = at;
        continue;
      }
      if (up.stage === 'saving' && !up.bytes) {
        job.stage = 'saving';
        job.error = up.error ?? null;
        job.updatedAt = at;
        continue;
      }
      if (up.stage === 'saving' && up.bytes) {
        // already archived for this job/task: idempotent, just mark ready
        const existing = store.candidates.find((c) => c.jobId === job.id || (job.taskId && c.taskId === job.taskId));
        if (existing) {
          job.candidateId = existing.id;
          job.stage = 'ready';
          job.error = null;
          job.archivedAt = existing.archivedAt;
          job.finishedAt = job.finishedAt || existing.archivedAt;
          job.updatedAt = at;
          continue;
        }
        const kind = magicImage(up.bytes);
        if (!kind) {
          job.stage = 'failed';
          job.error = 'Studio 生成的图片无法识别（不是 PNG / JPEG / WebP）';
          job.finishedAt = job.finishedAt || at;
          job.updatedAt = at;
          continue;
        }
        const suffix = job.id.replace(/^fj_/, '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || randomBytes(4).toString('hex');
        const candidateId = `fc_${suffix}`;
        const folder = framesDir(projectDir);
        const abs = join(folder, `${candidateId}.${kind.ext}`);
        const temp = join(folder, `.tmp-${candidateId}.${kind.ext}`);
        try {
          ensureDir(folder);
          if (!existsSync(abs)) {
            writeFileImpl(temp, up.bytes);
            renameSync(temp, abs);
          }
        } catch {
          try {
            rmSync(temp, { force: true });
          } catch {
            /* best effort */
          }
          job.stage = 'saving';
          job.error = '图片已生成，但保存到工程目录失败（可能是磁盘空间不足）；稍后会自动重试保存。';
          job.updatedAt = at;
          continue;
        }
        let bytesOnDisk = 0;
        try {
          bytesOnDisk = statSync(abs).size;
        } catch {
          bytesOnDisk = 0;
        }
        if (!bytesOnDisk) {
          job.stage = 'saving';
          job.error = '图片已生成，但保存后的文件为空；稍后会自动重试保存。';
          job.updatedAt = at;
          continue;
        }
        const dims = probeImageSize(new Uint8Array(up.bytes));
        const candidate: StoredFrameCandidate = {
          id: candidateId,
          jobId: job.id,
          taskId: job.taskId,
          projectId: job.projectId,
          episodeId: job.episodeId,
          sceneId: job.sceneId,
          shotId: job.shotId,
          displayNo: job.displayNo,
          prompt: job.input.prompt,
          promptNeg: job.input.promptNeg,
          aspect: job.input.aspect,
          megapixels: job.input.megapixels,
          size: job.input.size ?? (dims ? `${dims.width}x${dims.height}` : null),
          modelLabel: job.modelLabel,
          checkpoint: job.checkpoint,
          lora: job.lora,
          studioVersion: job.studioVersion,
          seed: job.seed,
          ...(dims && dims.width > 0 ? { width: dims.width } : {}),
          ...(dims && dims.height > 0 ? { height: dims.height } : {}),
          bytes: bytesOnDisk,
          file: `${FRAMES_DIR}/${candidateId}.${kind.ext}`,
          createdAt: job.createdAt,
          archivedAt: at,
        };
        store.candidates.push(candidate);
        job.candidateId = candidate.id;
        job.stage = 'ready';
        job.error = null;
        job.archivedAt = at;
        job.finishedAt = job.finishedAt || at;
        job.updatedAt = at;
      }
    }
    saveFrameStore(projectDir, store);
    return store;
  });
  return viewsOf(projectDir, next);
}

export interface FrameJobStartInput {
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  projectId: string;
}

export interface FrameJobStartOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  studioVersion?: string | null;
  checkpoint?: string | null;
  lora?: string | null;
  effectiveSize?: string | null;
}

/** Persist the job receipt, then send exactly one /api/generate/image request; never auto-retries. */
export async function startFrameJob(
  projectDir: string,
  meta: FrameJobStartInput,
  input: FrameInputView,
  studioBaseUrl: string,
  opts: FrameJobStartOptions = {},
): Promise<FrameJobsResult> {
  const nowFn = opts.now ?? (() => Date.now());
  const fetchImpl = opts.fetchImpl ?? fetch;
  const at = nowIso(nowFn);
  const jobId = `fj_${randomBytes(8).toString('hex')}`;
  const storedInput: FrameInputStored = {
    ...input,
    shotId: meta.shotId,
    sceneId: meta.sceneId,
    episodeId: meta.episodeId,
    displayNo: meta.displayNo,
    projectId: meta.projectId,
  };
  const job: StoredFrameJob = {
    id: jobId,
    projectId: meta.projectId,
    episodeId: meta.episodeId,
    sceneId: meta.sceneId,
    shotId: meta.shotId,
    displayNo: meta.displayNo,
    input: storedInput,
    modelLabel: frameModelLabel(opts.checkpoint, opts.lora),
    checkpoint: opts.checkpoint ?? null,
    lora: opts.lora ?? null,
    studioVersion: opts.studioVersion ?? null,
    studioBaseUrl,
    stage: 'queued',
    submission: 'dispatching',
    taskId: null,
    seed: null,
    candidateId: null,
    error: null,
    createdAt: at,
    updatedAt: at,
    finishedAt: null,
    archivedAt: null,
  };
  await withRenderLock(projectDir, () => {
    const store = loadFrameStore(projectDir);
    store.jobs.push(job);
    saveFrameStore(projectDir, store);
  });

  const params = buildFrameStudioParams(input);
  const res = await requestStudioGenerate(studioBaseUrl, params as unknown as Record<string, unknown>, {
    fetchImpl,
    task: 'image',
    timeoutMs: 15_000,
  });
  const doneAt = nowIso(nowFn);
  const updated = await withRenderLock(projectDir, () => {
    const store = loadFrameStore(projectDir);
    const j = store.jobs.find((x) => x.id === jobId);
    if (j) {
      if (res.ok) {
        const task = res.tasks[0];
        j.taskId = task.id;
        j.seed = task.seed;
        j.submission = 'accepted';
        j.stage = 'queued';
        j.error = null;
        j.updatedAt = doneAt;
      } else if (res.kind === 'rejected') {
        j.submission = 'rejected';
        j.stage = 'failed';
        j.error = res.error;
        j.finishedAt = j.finishedAt || doneAt;
        j.updatedAt = doneAt;
      } else {
        j.submission = 'unknown';
        j.stage = 'unknown';
        j.error = res.error;
        j.updatedAt = doneAt;
      }
      saveFrameStore(projectDir, store);
    }
    return store;
  });
  if (!res.ok) throw new FrameGenError(res.kind === 'ambiguous' ? 'submission_unknown' : 'studio', res.error);
  return viewsOf(projectDir, updated);
}

/** Copy a chosen candidate into assets/<fc_*.ext> (idempotent) and return the Asset to commit. */
export function materializeFrameCandidate(projectDir: string, project: Project, shotId: string, candidateId: string): Asset {
  const candidate = findFrameCandidate(projectDir, candidateId);
  if (!candidate) throw new FrameGenError('not_found', `找不到首帧候选 ${candidateId}`);
  const shot = project.shots[shotId];
  if (!shot) throw new FrameGenError('not_found', `找不到镜头 ${shotId}`);
  if (candidate.shotId !== shotId) throw new FrameGenError('params', '这个首帧候选不属于当前镜头');
  if (candidate.projectId && candidate.projectId !== project.id) throw new FrameGenError('params', '这个首帧候选不属于当前工程');
  const src = resolveFrameSource(projectDir, candidate);
  if (!src || !existsSync(src)) throw new FrameGenError('source_missing', '这个首帧候选的图片文件已不在工程目录里');
  const ext = candidate.file.split('.').pop()?.toLowerCase() || 'png';
  const assetId = `a_${candidate.id}`;
  const assetFile = `assets/${candidate.id}.${ext}`;
  const assetsRoot = join(projectDir, 'assets');
  const dest = join(assetsRoot, `${candidate.id}.${ext}`);
  try {
    mkdirSync(assetsRoot, { recursive: true });
    if (!existsSync(dest)) copyFileSync(src, dest);
  } catch {
    throw new FrameGenError('io', '复制首帧候选到素材目录失败（可能是磁盘空间不足）；原候选没有改动。');
  }
  const bytes = statSync(dest).size;
  if (!bytes) throw new FrameGenError('io', '保存后的首帧素材文件为空；原候选没有改动。');
  return {
    id: assetId,
    file: assetFile,
    name: `${candidate.id}.${ext}`,
    kind: 'image',
    label: `首帧 ${candidate.displayNo} · ${candidate.id.replace(/^fc_/, '').slice(0, 6)}`,
    tags: ['首帧候选'],
    bytes,
    ...(candidate.width ? { width: candidate.width } : {}),
    ...(candidate.height ? { height: candidate.height } : {}),
  };
}

export function readFrameCandidateImage(projectDir: string, candidateId: string): { dataBase64: string; mime: string; bytes: number } {
  const candidate = findFrameCandidate(projectDir, candidateId);
  if (!candidate) throw new FrameGenError('not_found', `找不到首帧候选 ${candidateId}`);
  const src = resolveFrameSource(projectDir, candidate);
  if (!src || !existsSync(src)) throw new FrameGenError('source_missing', '这个首帧候选的图片文件已不在工程目录里');
  const size = statSync(src).size;
  if (size > FRAME_READ_MAX) throw new FrameGenError('too_large', '图片太大，无法在面板内预览；仍然可以把它设为首帧。');
  const bytes = readFileSync(src);
  const kind = magicImage(bytes);
  return { dataBase64: bytes.toString('base64'), mime: kind?.mime ?? 'image/png', bytes: size };
}

/** Test seam re-export so tests can keep using MediaRun-shaped stubs if needed. */
export type FrameMediaSeam = MediaRun;
