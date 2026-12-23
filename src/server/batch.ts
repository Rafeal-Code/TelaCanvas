// Round 20: durable per-project batch ledger (`.storydesk/batches.json`). One latest batch per
// scene; it records only what was chosen/attempted and links to render jobs by id. The batch
// runner itself lives in api.ts so every shot goes through the exact same prepare/submit path as
// a single-shot order (preflight, frozen input, Studio version check, idempotent submit, archive).
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  BATCH_ITEM_STATUS_LABEL,
  BATCH_STATUS_LABEL,
} from '../core/batch';
import type {
  BatchItemStatus,
  BatchItemStored,
  BatchItemView,
  BatchSkippedStored,
  BatchSkippedView,
  BatchStatus,
  BatchView,
  StoredBatch,
} from '../core/batch';
import type { RenderStage } from '../core/render';
import { shotSummary } from '../core/selectors';
import type { Project, Scene, Shot } from '../core/types';
import { ensureDir, readJson, writeJsonAtomic } from './env';
import { withFileLock } from './fileLock';

const BATCH_DIR = '.storydesk';
const BATCH_FILE = 'batches.json';
const BATCH_LOCK = 'batch.lock';

const ITEM_STATUSES: BatchItemStatus[] = ['pending', 'dispatching', 'running', 'done', 'failed', 'needs_attention', 'skipped'];
const BATCH_STATUSES: BatchStatus[] = ['running', 'paused', 'done'];

export function newBatchId(): string {
  return `bt_${randomBytes(6).toString('hex')}`;
}

export function batchesFile(projectDir: string): string {
  return join(projectDir, BATCH_DIR, BATCH_FILE);
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function normalizeItem(raw: unknown): BatchItemStored | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const shotId = str(r.shotId).trim();
  const status = str(r.status) as BatchItemStatus;
  if (!shotId || !ITEM_STATUSES.includes(status)) return null;
  return {
    shotId,
    status,
    jobId: strOrNull(r.jobId),
    takeId: strOrNull(r.takeId),
    error: strOrNull(r.error),
    reason: strOrNull(r.reason),
    startedAt: strOrNull(r.startedAt),
    finishedAt: strOrNull(r.finishedAt),
  };
}

function normalizeBatch(raw: unknown, sceneIdKey: string): StoredBatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const sceneId = str(r.sceneId, sceneIdKey).trim() || sceneIdKey;
  const status = str(r.status) as BatchStatus;
  if (!sceneId || !BATCH_STATUSES.includes(status)) return null;
  const items = Array.isArray(r.items) ? r.items.map(normalizeItem).filter((x): x is BatchItemStored => !!x) : [];
  const skipped: BatchSkippedStored[] = [];
  if (Array.isArray(r.skipped)) {
    for (const s of r.skipped) {
      if (!s || typeof s !== 'object') continue;
      const o = s as Record<string, unknown>;
      const shotId = str(o.shotId).trim();
      if (!shotId) continue;
      skipped.push({ shotId, reason: str(o.reason, '已跳过') });
    }
  }
  const now = new Date().toISOString();
  return {
    id: str(r.id, newBatchId()),
    projectId: str(r.projectId),
    episodeId: str(r.episodeId),
    sceneId,
    sceneTitle: str(r.sceneTitle),
    status,
    items,
    skipped,
    createdAt: str(r.createdAt, now),
    updatedAt: str(r.updatedAt, str(r.createdAt, now)),
    finishedAt: strOrNull(r.finishedAt),
  };
}

export function loadStoredBatches(projectDir: string): Record<string, StoredBatch> {
  const data = readJson<{ batches?: unknown }>(batchesFile(projectDir));
  const out: Record<string, StoredBatch> = {};
  if (!data || !data.batches || typeof data.batches !== 'object') return out;
  for (const [sceneId, raw] of Object.entries(data.batches as Record<string, unknown>)) {
    const batch = normalizeBatch(raw, sceneId);
    if (batch) out[batch.sceneId] = batch;
  }
  return out;
}

export function saveStoredBatches(projectDir: string, map: Record<string, StoredBatch>): void {
  ensureDir(join(projectDir, BATCH_DIR));
  writeJsonAtomic(batchesFile(projectDir), { version: 1, batches: map });
}

/** Cross-process locked read-modify-write for the batch ledger. Never held across Studio calls. */
export async function updateStoredBatches<T>(projectDir: string, fn: (map: Record<string, StoredBatch>) => T | Promise<T>): Promise<T> {
  ensureDir(join(projectDir, BATCH_DIR));
  return withFileLock(join(projectDir, BATCH_DIR, BATCH_LOCK), async () => {
    const map = loadStoredBatches(projectDir);
    const before = JSON.stringify(map);
    const result = await fn(map);
    if (JSON.stringify(map) !== before) saveStoredBatches(projectDir, map);
    return result;
  });
}

export interface RawRenderJobLite {
  id: string;
  stage: RenderStage;
}

function shotNumbers(project: Project): Map<string, string> {
  const out = new Map<string, string>();
  for (const ep of project.episodes) {
    ep.scenes.forEach((sceneId, si) => {
      const scene = project.scenes[sceneId];
      if (!scene) return;
      scene.shots.forEach((id, i) => out.set(id, `${si + 1}-${i + 1}`));
    });
  }
  return out;
}

export function sceneDisplayNo(project: Project, sceneId: string): string {
  for (const ep of project.episodes) {
    const i = ep.scenes.indexOf(sceneId);
    if (i >= 0) return String(i + 1);
  }
  return '?';
}

export function shotDuration(shot: Shot | undefined): number {
  return shot ? Math.max(0, shot.duration || 0) : 0;
}

export function batchView(batch: StoredBatch, project: Project, jobs: RawRenderJobLite[] = []): BatchView {
  const numbers = shotNumbers(project);
  const jobStage = new Map(jobs.map((j) => [j.id, j.stage]));
  const items: BatchItemView[] = batch.items.map((it) => {
    const shot = project.shots[it.shotId];
    const orphan = !shot;
    return {
      shotId: it.shotId,
      displayNo: numbers.get(it.shotId) ?? (orphan ? '已删除' : '—'),
      summary: orphan ? '镜头已删除' : shotSummary(shot!),
      duration: shotDuration(shot),
      status: it.status,
      jobId: it.jobId,
      jobStage: it.jobId ? jobStage.get(it.jobId) ?? null : null,
      takeId: it.takeId,
      error: it.error,
      reason: it.reason,
      startedAt: it.startedAt,
      finishedAt: it.finishedAt,
      orphan,
    };
  });
  const skipped: BatchSkippedView[] = batch.skipped.map((s) => {
    const shot = project.shots[s.shotId];
    return {
      shotId: s.shotId,
      displayNo: numbers.get(s.shotId) ?? '—',
      summary: shot ? shotSummary(shot) : '镜头已删除',
      reason: s.reason,
    };
  });
  const counts = {
    total: items.length,
    pending: 0,
    running: 0,
    done: 0,
    failed: 0,
    needsAttention: 0,
    skipped: skipped.length,
  };
  let totalSeconds = 0;
  let doneSeconds = 0;
  for (const it of items) {
    totalSeconds += it.duration;
    if (it.status === 'done') {
      counts.done++;
      doneSeconds += it.duration;
    } else if (it.status === 'failed') counts.failed++;
    else if (it.status === 'needs_attention') counts.needsAttention++;
    else if (it.status === 'skipped') counts.skipped++;
    else if (it.status === 'pending') counts.pending++;
    else counts.running++;
  }
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    id: batch.id,
    sceneId: batch.sceneId,
    sceneTitle: batch.sceneTitle || project.scenes[batch.sceneId]?.title || '',
    status: batch.status,
    items,
    skipped,
    counts,
    retryableFailed: counts.failed,
    needsAttention: counts.needsAttention,
    active: batch.status === 'running' || counts.running > 0,
    totalSeconds: round1(totalSeconds),
    doneSeconds: round1(doneSeconds),
    pendingSeconds: round1(Math.max(0, totalSeconds - doneSeconds)),
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
    finishedAt: batch.finishedAt,
  };
}

export function describeBatchStatus(batch: StoredBatch): string {
  return BATCH_STATUS_LABEL[batch.status];
}

export function describeItemStatus(status: BatchItemStatus): string {
  return BATCH_ITEM_STATUS_LABEL[status];
}

export function sceneShotList(project: Project, scene: Scene): Shot[] {
  return scene.shots.map((id) => project.shots[id]).filter((s): s is Shot => !!s);
}
