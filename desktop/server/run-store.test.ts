import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRecord } from '../core/contract';
import { RunStore, newRunId, sanitizeRun } from './run-store';
import { fl2vaPlan, removeDir, tempDir } from './testing';

let tmp: string;
let projectDir: string;

beforeEach(() => {
  tmp = tempDir('tc-runs');
  projectDir = join(tmp, 'project');
  mkdirSync(projectDir, { recursive: true });
});

afterEach(() => removeDir(tmp));

function sampleRun(overrides: Partial<RunRecord> = {}): RunRecord {
  const now = new Date().toISOString();
  return {
    id: newRunId(),
    nodeId: 'n_1',
    nodeType: 'video.gen',
    title: '镜头',
    state: 'queued',
    stage: 'waiting',
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
    plan: fl2vaPlan('n_1', 'E:\\a\\first.png', 'E:\\a\\last.png'),
    message: '排队中',
    progressText: null,
    taskIds: [],
    versions: [],
    error: null,
    dispatchedAt: null,
    elapsedSec: null,
    pendingOutputs: [],
    ...overrides,
  };
}

describe('RunStore', () => {
  it('saves one pretty JSON file per run and reads it back in a new store', () => {
    const store = new RunStore(projectDir);
    expect(store.list()).toEqual([]);
    const run = sampleRun({ taskIds: ['task_0001'], dispatchedAt: '2026-12-26T00:00:00.000Z', state: 'running', stage: 'generating' });
    store.save(run);
    const file = join(projectDir, 'runs', `${run.id}.json`);
    expect(readdirSync(join(projectDir, 'runs'))).toEqual([`${run.id}.json`]);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('\n  "id": "run_');
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(run);

    const reopened = new RunStore(projectDir);
    const got = reopened.get(run.id);
    expect(got?.taskIds).toEqual(['task_0001']);
    expect(got?.plan).toEqual(run.plan);
    expect(reopened.list().map((r) => r.id)).toEqual([run.id]);
    // copies, not the stored objects
    got && (got.state = 'done');
    expect(reopened.get(run.id)?.state).toBe('running');
  });

  it('lists newest first and refuses odd ids', () => {
    const store = new RunStore(projectDir);
    const older = sampleRun({ id: 'run_old', createdAt: '2026-01-01T00:00:00.000Z' });
    const newer = sampleRun({ id: 'run_new', createdAt: '2026-02-01T00:00:00.000Z' });
    store.save(older);
    store.save(newer);
    expect(store.list().map((r) => r.id)).toEqual(['run_new', 'run_old']);
    expect(store.get('../canvas.json')).toBeNull();
    expect(store.get('')).toBeNull();
    expect(() => store.save(sampleRun({ id: '../evil' }))).toThrow();
  });

  it('removes only its own record file', () => {
    const store = new RunStore(projectDir);
    const run = sampleRun();
    store.save(run);
    expect(store.remove(run.id)).toBe(true);
    expect(store.remove(run.id)).toBe(false);
    expect(store.list()).toEqual([]);
    expect(readdirSync(join(projectDir, 'runs'))).toEqual([]);
  });

  it('skips damaged or foreign files on load and leaves them on disk', () => {
    const dir = join(projectDir, 'runs');
    mkdirSync(dir, { recursive: true });
    const good = sampleRun({ id: 'run_good' });
    writeFileSync(join(dir, 'run_good.json'), JSON.stringify(good));
    writeFileSync(join(dir, 'run_broken.json'), '{ nope');
    writeFileSync(join(dir, 'run_badplan.json'), JSON.stringify({ ...good, id: 'run_badplan', plan: { kind: 'tela' } }));
    writeFileSync(join(dir, 'notes.txt'), 'keep me');
    writeFileSync(join(dir, 'run_notes.json.json'), '[]');
    const store = new RunStore(projectDir);
    expect(store.list().map((r) => r.id)).toEqual(['run_good']);
    expect(readdirSync(dir).sort()).toEqual(['notes.txt', 'run_badplan.json', 'run_broken.json', 'run_good.json', 'run_notes.json.json']);
  });

  it('fills in defaults for older records that lack optional fields', () => {
    const run = sanitizeRun({ id: 'run_x', nodeId: 'n', state: 'queued', stage: 'waiting', plan: { kind: 'ffmpeg', op: 'concat', nodeId: 'n', nodeType: 'edit', title: '', inputSig: '', inputs: ['a.mp4'], normalizeAudio: false } });
    expect(run).toMatchObject({ id: 'run_x', nodeType: 'edit', taskIds: [], versions: [], pendingOutputs: [], error: null, dispatchedAt: null, progressText: null, title: '' });
    expect(sanitizeRun({ id: 'run_y', nodeId: 'n', state: 'bogus', stage: 'waiting', plan: {} })).toBeNull();
    expect(sanitizeRun(null)).toBeNull();
  });
});
