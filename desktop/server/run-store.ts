// Run records, one pretty JSON file per run inside `<project>/runs/`. The runner is the only
// writer; the store keeps an in-memory map so reads never touch the disk again.

import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parsePlan } from '../core/contract';
import type { RunRecord, RunState } from '../core/contract';
import { readJson, writeJsonAtomic } from './fsx';

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_LISTED = 200;
const STATES: RunState[] = ['queued', 'running', 'done', 'failed', 'unknown', 'archive_failed'];
const STAGES: RunRecord['stage'][] = ['waiting', 'checking', 'uploading', 'submitting', 'generating', 'saving', 'finished'];

export function runsDir(projectDir: string): string {
  return join(projectDir, 'runs');
}

export function newRunId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return `run_${out}`;
}

export function validRunId(id: string): boolean {
  return ID_RE.test(id);
}

/** Validate a record read from disk; a damaged file is skipped (and left alone), never deleted. */
export function sanitizeRun(raw: unknown): RunRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !validRunId(r.id) || typeof r.nodeId !== 'string') return null;
  const plan = parsePlan(r.plan);
  if (!plan.ok) return null;
  const state = STATES.includes(r.state as RunState) ? (r.state as RunState) : null;
  const stage = STAGES.includes(r.stage as RunRecord['stage']) ? (r.stage as RunRecord['stage']) : null;
  if (!state || !stage) return null;
  const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);
  const error =
    r.error && typeof r.error === 'object' && !Array.isArray(r.error) && typeof (r.error as Record<string, unknown>).message === 'string'
      ? {
          code: str((r.error as Record<string, unknown>).code, 'error'),
          message: str((r.error as Record<string, unknown>).message, ''),
          ...(typeof (r.error as Record<string, unknown>).detail === 'string' ? { detail: (r.error as Record<string, unknown>).detail as string } : {}),
        }
      : null;
  const versions = Array.isArray(r.versions) ? (r.versions.filter((v) => !!v && typeof v === 'object' && typeof (v as Record<string, unknown>).id === 'string') as RunRecord['versions']) : [];
  return {
    id: r.id,
    nodeId: r.nodeId,
    nodeType: plan.plan.nodeType,
    title: str(r.title, plan.plan.title),
    state,
    stage,
    createdAt: str(r.createdAt, new Date().toISOString()),
    updatedAt: str(r.updatedAt, str(r.createdAt, '')),
    startedAt: typeof r.startedAt === 'string' ? r.startedAt : null,
    finishedAt: typeof r.finishedAt === 'string' ? r.finishedAt : null,
    plan: plan.plan,
    message: str(r.message, ''),
    progressText: typeof r.progressText === 'string' ? r.progressText : null,
    taskIds: Array.isArray(r.taskIds) ? r.taskIds.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 32) : [],
    versions,
    error,
    dispatchedAt: typeof r.dispatchedAt === 'string' ? r.dispatchedAt : null,
    elapsedSec: typeof r.elapsedSec === 'number' && Number.isFinite(r.elapsedSec) ? r.elapsedSec : null,
    pendingOutputs: Array.isArray(r.pendingOutputs) ? r.pendingOutputs.filter((x): x is string => typeof x === 'string') : [],
  };
}

export class RunStore {
  readonly dir: string;
  private readonly runs = new Map<string, RunRecord>();

  constructor(readonly projectDir: string) {
    this.dir = runsDir(projectDir);
    this.loadAll();
  }

  private fileOf(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private loadAll(): void {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length);
      if (!validRunId(id)) continue;
      const run = sanitizeRun(readJson(this.fileOf(id)));
      if (run) this.runs.set(run.id, run);
    }
  }

  /** Newest first (what the queue/history panel shows), capped. Each call hands out copies. */
  list(): RunRecord[] {
    return this.listAll().slice(0, MAX_LISTED);
  }

  /** Every run on disk (newest first, never capped): file-reference checks and media allowlists must see all of them. */
  listAll(): RunRecord[] {
    return [...this.runs.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((run) => cloneRun(run));
  }

  /**
   * Every unfinished run (queued or running), newest first, never capped: the queue, the
   * resume after an open and the project-switch guard must see them all, however long the history is.
   */
  active(): RunRecord[] {
    return [...this.runs.values()]
      .filter((run) => run.state === 'queued' || run.state === 'running')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((run) => cloneRun(run));
  }

  get(id: string): RunRecord | null {
    const run = this.runs.get(id);
    return run ? cloneRun(run) : null;
  }

  /** Replace the in-memory record and persist it atomically. The id becomes a file name, so it must be plain. */
  save(run: RunRecord): void {
    if (!validRunId(run.id)) throw new Error(`不合法的任务编号：${run.id}`);
    this.runs.set(run.id, cloneRun(run));
    writeJsonAtomic(this.fileOf(run.id), this.runs.get(run.id));
  }

  remove(id: string): boolean {
    if (!this.runs.delete(id)) return false;
    try {
      rmSync(this.fileOf(id), { force: true });
    } catch {
      /* the record is already gone from memory; a stale file is skipped on the next load */
    }
    return true;
  }
}

export function cloneRun(run: RunRecord): RunRecord {
  return JSON.parse(JSON.stringify(run)) as RunRecord;
}
