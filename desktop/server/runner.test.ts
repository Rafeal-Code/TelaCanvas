// The run queue on its own: a fake Studio in memory, a temporary project, no engine, no port.
// What matters here is that one run is executed exactly once however often the project is
// re-opened (the agent reading it, a tab refresh) while the queue is busy.

import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunRecord } from '../core/contract';
import type { RunContext, RunHooks, StepDeps } from './run-steps';
import type { Engine } from './engine';
import { resolveTools } from './ffmpeg';
import { MediaAllowlist } from './media';
import { RunStore } from './run-store';
import { Runner } from './runner';
import { archiveResults } from './run-steps';
import { SettingsStore } from './settings';
import { removeDir, sleep, tempDir } from './testing';
import type { HistoryEntry, TelaClient } from './tela-client';

// A 1x1 PNG, so the archiver has a real file to describe.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

interface FakeTask {
  status: 'running' | 'done';
  url: string;
}

/** A Studio that accepts every task at once and has the result ready by the next look. */
function fakeStudio() {
  const calls = { generate: 0, download: 0, history: 0 };
  const tasks = new Map<string, FakeTask>();
  let seq = 0;
  const client: TelaClient = {
    upload: async (path: string) => ({ ok: true, path, name: basename(path), sha256: '0'.repeat(64) }),
    resolvePlaceholders: (params: Record<string, unknown>) => params,
    previewCmd: async () => ({ ready: true, reasons: [], cmdDisplay: null, hasErrors: false, conflicts: [], effective: null }),
    generate: async () => {
      calls.generate++;
      const id = `task_${++seq}`;
      tasks.set(id, { status: 'done', url: `http://fake.invalid/out_${seq}.png` });
      return { kind: 'accepted', taskIds: [id], seeds: [seq] };
    },
    queue: async () => ({ pendingIds: [], activeId: null, systemBusy: false }),
    history: async (taskId: string): Promise<HistoryEntry> => {
      calls.history++;
      const task = tasks.get(taskId);
      if (!task) return { found: false, status: '', error: '', seed: null, result: null, splitClips: [] };
      if (task.status !== 'done') return { found: true, status: 'running', error: '', seed: null, result: null, splitClips: [] };
      return { found: true, status: 'done', error: '', seed: 7, result: { url: task.url, path: '/x', name: `out_${taskId}.png`, rel: 'x' }, splitClips: [] };
    },
    downloadTo: async (_url: string, destFile: string) => {
      calls.download++;
      writeFileSync(destFile, PNG);
      return { ok: true, bytes: PNG.length };
    },
  } as unknown as TelaClient;
  return { client, calls, tasks };
}

const engine = {
  getStatus: async () => ({ state: 'connected', message: 'ok' }),
  light: async () => ({ active: false, pending: 0, systemBusy: false, progressText: null }),
} as unknown as Engine;

let tmp: string;
let projectDir: string;
let settings: SettingsStore;
let studio: ReturnType<typeof fakeStudio>;
let events: string[];
let ctx: RunContext;
let runner: Runner;

beforeEach(() => {
  tmp = tempDir('tc-runner');
  projectDir = join(tmp, 'project');
  settings = new SettingsStore({
    dataDir: join(tmp, 'data'),
    defaults: { projectsDir: join(tmp, 'projects'), studioBaseUrl: 'http://127.0.0.1:1', studioDir: null, ffmpegPath: null, libraryRoots: [], recentProjects: [], lastProjectDir: null, pollSeconds: 3, theme: 'dark', autoStartStudio: false, githubMirror: 'auto' },
  });
  studio = fakeStudio();
  events = [];
  ctx = { projectDir, runs: new RunStore(projectDir), allowlist: new MediaAllowlist() };
  runner = new Runner({
    settings,
    engine,
    clientFactory: () => studio.client,
    context: () => ctx,
    emit: (e) => events.push(e.event),
    sleep: async () => {},
    pollSeconds: () => 0.05,
    tools: () => resolveTools(null),
  });
});

afterEach(async () => {
  await runner.shutdown();
  removeDir(tmp);
});

const imagePlan = (nodeId: string) => ({
  kind: 'tela' as const,
  nodeId,
  nodeType: 'image.gen' as const,
  title: nodeId,
  inputSig: 'sig',
  prompt: 'a lighthouse',
  task: 'image' as const,
  uploads: [],
  params: { image_submode: 'standard' },
  versions: 1,
  outputs: 'images' as const,
});

async function settled(ids: string[], timeoutMs = 4000): Promise<RunRecord[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const runs = ids.map((id) => ctx.runs.get(id)!);
    if (runs.every((r) => r.state === 'done' || r.state === 'failed' || r.state === 'unknown' || r.state === 'archive_failed')) return runs;
    if (Date.now() > deadline) throw new Error(`runs did not settle: ${runs.map((r) => `${r.id}:${r.state}`).join(', ')}`);
    await sleep(10);
  }
}

function outputFiles(): string[] {
  return readdirSync(join(projectDir, 'outputs'), { recursive: true }).filter((n): n is string => typeof n === 'string' && n.endsWith('.png'));
}

/** A run record as it would be left on disk by an earlier session. */
function runOnDisk(id: string, state: RunRecord['state'], createdAt: string, extra: Partial<RunRecord> = {}): void {
  const run: RunRecord = {
    id,
    nodeId: `n_${id}`,
    nodeType: 'image.gen',
    title: id,
    state,
    stage: state === 'queued' ? 'waiting' : 'generating',
    createdAt,
    updatedAt: createdAt,
    startedAt: null,
    finishedAt: null,
    plan: imagePlan(`n_${id}`),
    message: '',
    progressText: null,
    taskIds: [],
    versions: [],
    error: null,
    dispatchedAt: null,
    elapsedSec: null,
    pendingOutputs: [],
    ...extra,
  };
  mkdirSync(join(projectDir, 'runs'), { recursive: true });
  writeFileSync(join(projectDir, 'runs', `${id}.json`), JSON.stringify(run));
}

describe('queue bookkeeping', () => {
  it('one run, project re-opened three times while it waits: generated, saved and archived once', async () => {
    const run = runner.submit(imagePlan('a'));
    // What afterOpen() does on every project.open: resume(). The run is already queued.
    runner.resume();
    runner.resume();
    runner.resume();
    const [done] = await settled([run.id]);
    expect(done.state).toBe('done');
    expect(studio.calls.generate).toBe(1);
    expect(done.versions).toHaveLength(1);
    expect(outputFiles()).toHaveLength(1);
    await sleep(30);
    expect(studio.calls.download).toBe(1);
  });

  it('three runs queued, three re-opens during the queue: one generate call, one version and one file each', async () => {
    const runs = [runner.submit(imagePlan('a')), runner.submit(imagePlan('b')), runner.submit(imagePlan('c'))];
    runner.resume();
    runner.resume();
    runner.resume();
    const done = await settled(runs.map((r) => r.id));
    expect(studio.calls.generate).toBe(3);
    expect(done.map((r) => r.versions.length)).toEqual([1, 1, 1]);
    expect(outputFiles()).toHaveLength(3);
    expect(new Set(done.map((r) => r.taskIds[0])).size).toBe(3);
  });

  it('resume() after a restart picks up an unfinished run once and leaves finished ones alone', async () => {
    runOnDisk('run_old', 'queued', '2026-01-01T00:00:00.000Z');
    runOnDisk('run_done', 'done', '2026-01-01T00:00:01.000Z', { taskIds: ['task_old'], dispatchedAt: '2026-01-01T00:00:01.000Z' });
    ctx = { projectDir, runs: new RunStore(projectDir), allowlist: new MediaAllowlist() };
    expect(runner.hasActive()).toBe(true);
    runner.resume();
    runner.resume();
    const [old] = await settled(['run_old']);
    expect(old.state).toBe('done');
    expect(studio.calls.generate).toBe(1);
    expect(outputFiles()).toHaveLength(1);
    // Nothing is left unfinished: switching the project would be allowed.
    expect(runner.switchBlocker()).toBeNull();
  });

  it('sees an unfinished run even when 200 newer ones exist (the history panel only lists 200)', async () => {
    for (let i = 0; i < 205; i++) runOnDisk(`run_${String(i).padStart(3, '0')}`, 'done', `2026-02-01T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`);
    runOnDisk('run_oldest', 'queued', '2026-01-01T00:00:00.000Z');
    ctx = { projectDir, runs: new RunStore(projectDir), allowlist: new MediaAllowlist() };
    expect(ctx.runs.list().some((r) => r.id === 'run_oldest')).toBe(false);
    expect(runner.hasActive()).toBe(true);
    runner.resume();
    const [old] = await settled(['run_oldest']);
    expect(old.state).toBe('done');
    expect(studio.calls.generate).toBe(1);
  });

  it('a run that finished is never archived again; a save failure is only retried on request', async () => {
    const run = runner.submit(imagePlan('a'));
    const [done] = await settled([run.id]);
    expect(done.state).toBe('done');
    // Re-opening the project after the fact changes nothing.
    runner.resume();
    runner.resume();
    await sleep(30);
    expect(studio.calls.download).toBe(1);
    expect(() => runner.retryArchive(run.id)).toThrow(/不需要重试保存/);
    expect(outputFiles()).toHaveLength(1);
    expect(ctx.runs.get(run.id)?.versions).toHaveLength(1);
  });
});

describe('archiveResults', () => {
  it('leaves alone every Studio task that already has a version', async () => {
    const plan = imagePlan('a');
    const run = runner.submit(plan);
    const [done] = await settled([run.id]);
    const before = studio.calls.download;
    const hooks: RunHooks = {
      stopping: false,
      touch: () => {
        throw new Error('a finished run must not be touched');
      },
      fail: () => {
        throw new Error('must not fail');
      },
      settleUnknown: () => {
        throw new Error('must not settle');
      },
      settleArchiveFailed: () => {
        throw new Error('must not settle');
      },
      settleDone: () => {
        throw new Error('must not settle');
      },
      sleep: async () => {},
    };
    const deps = { engine, client: () => studio.client, tools: () => resolveTools(null), pollSeconds: () => 0.05, unreachableLimitMs: 1000 } as StepDeps;
    const results = done.taskIds.map((taskId) => ({ url: `http://fake.invalid/out_${taskId}.png`, name: 'out.png', seed: 7, taskId }));
    await archiveResults(ctx, done, deps, hooks, results);
    expect(studio.calls.download).toBe(before);
    expect(done.versions).toHaveLength(1);
    expect(done.state).toBe('done');
    expect(outputFiles()).toHaveLength(1);
  });
});
