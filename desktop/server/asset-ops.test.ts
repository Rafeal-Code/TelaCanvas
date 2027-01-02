import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunRecord } from '../core/contract';
import { RunStore } from './run-store';
import { deleteRunAsset } from './asset-ops';
import { PNG_1X1, removeDir, tempDir } from './testing';

function makeRun(dir: string, versions: Array<{ id: string; path: string }>, state: RunRecord['state'] = 'done'): { store: RunStore; run: RunRecord } {
  const store = new RunStore(dir);
  const now = '2027-01-01T00:00:00.000Z';
  const run: RunRecord = {
    id: 'run_test01',
    nodeId: 'n1',
    nodeType: 'image.gen',
    title: '生图 1',
    state,
    stage: 'finished',
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    finishedAt: now,
    plan: {
      kind: 'ffmpeg',
      op: 'extractFrame',
      input: 'in.mp4',
      position: 'last',
      at: 0,
      nodeId: 'n1',
      nodeType: 'image.gen',
      title: '生图 1',
      inputSig: 'sig',
      prompt: '',
    },
    message: '完成',
    progressText: null,
    taskIds: [],
    versions: versions.map((v, i) => ({
      id: v.id,
      runId: 'run_test01',
      index: i,
      createdAt: now,
      media: { path: v.path, kind: 'image' },
      source: 'generated',
    })),
    error: null,
    dispatchedAt: now,
    elapsedSec: 1,
    pendingOutputs: [],
  };
  store.save(run);
  return { store, run };
}

describe('asset-ops', () => {
  let dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs) removeDir(d);
    dirs = [];
  });

  const trackDir = (d: string) => {
    dirs.push(d);
    return d;
  };

  it('deletes unreferenced files inside project outputs and updates favorites + persisted run', () => {
    const projectDir = trackDir(tempDir('tc-asset'));
    const outputs = join(projectDir, 'outputs', 'images');
    mkdirSync(outputs, { recursive: true });
    const f1 = join(outputs, 'run_test01_0_a.png');
    const f2 = join(outputs, 'run_test01_1_b.png');
    writeFileSync(f1, PNG_1X1);
    writeFileSync(f2, PNG_1X1);

    const { store } = makeRun(projectDir, [{ id: 'v1', path: f1 }, { id: 'v2', path: f2 }]);
    let favs = [{ path: f1, label: 'a', group: '未分类' }];
    const res = deleteRunAsset(
      {
        projectDir,
        runs: store,
        docPaths: [f2],
        favorites: favs,
        patchFavorites: (next) => {
          favs = next;
        },
      },
      'run_test01',
      'v1',
    );

    expect(res.fileDeleted).toBe(true);
    expect(res.removedFavorite).toBe(true);
    expect(res.fileKeptReason).toBeNull();
    expect(existsSync(f1)).toBe(false);
    expect(existsSync(f2)).toBe(true);
    expect(favs).toEqual([]);
    expect(res.run.versions.map((v) => v.id)).toEqual(['v2']);
    // Persisted on disk, and updatedAt bumped so the UI store accepts it.
    expect(res.run.updatedAt).not.toBe('2027-01-01T00:00:00.000Z');
    const persisted = JSON.parse(readFileSync(join(projectDir, 'runs', 'run_test01.json'), 'utf8')) as RunRecord;
    expect(persisted.versions.map((v) => v.id)).toEqual(['v2']);
  });

  it('never deletes files outside outputs or files still referenced by nodes/other runs', () => {
    const projectDir = trackDir(tempDir('tc-asset'));
    const external = join(projectDir, 'user-original.png');
    writeFileSync(external, PNG_1X1);

    const { store } = makeRun(projectDir, [{ id: 'ext', path: external }]);
    const r1 = deleteRunAsset({ projectDir, runs: store, docPaths: [], favorites: [], patchFavorites: () => {} }, 'run_test01', 'ext');
    expect(r1.fileDeleted).toBe(false);
    expect(r1.fileKeptReason).toContain('outputs');
    expect(existsSync(external)).toBe(true);

    // Separate project: an output file still referenced by a node on canvas is kept on disk.
    const projectDir2 = trackDir(tempDir('tc-asset-ref'));
    const fOut = join(projectDir2, 'outputs', 'images', 'keep.png');
    mkdirSync(join(projectDir2, 'outputs', 'images'), { recursive: true });
    writeFileSync(fOut, PNG_1X1);
    const { store: store2 } = makeRun(projectDir2, [{ id: 'used', path: fOut }]);
    const r2 = deleteRunAsset({ projectDir: projectDir2, runs: store2, docPaths: [fOut], favorites: [], patchFavorites: () => {} }, 'run_test01', 'used');
    expect(r2.fileDeleted).toBe(false);
    expect(r2.fileKeptReason).toContain('在用它');
    expect(existsSync(fOut)).toBe(true);
  });

  it('refuses to delete an asset from a running task', () => {
    const projectDir = trackDir(tempDir('tc-asset'));
    const f1 = join(projectDir, 'outputs', 'a.png');
    mkdirSync(join(projectDir, 'outputs'), { recursive: true });
    writeFileSync(f1, PNG_1X1);
    const { store } = makeRun(projectDir, [{ id: 'v1', path: f1 }], 'running');
    expect(() => deleteRunAsset({ projectDir, runs: store, docPaths: [], favorites: [], patchFavorites: () => {} }, 'run_test01', 'v1')).toThrow('进行中');
    expect(existsSync(f1)).toBe(true);
  });

  it('never deletes a file referenced by a run older than the 200-item history list cap', () => {
    const projectDir = trackDir(tempDir('tc-asset-200'));
    const shared = join(projectDir, 'outputs', 'images', 'shared.png');
    mkdirSync(join(projectDir, 'outputs', 'images'), { recursive: true });
    writeFileSync(shared, PNG_1X1);

    const store = new RunStore(projectDir);
    const baseMs = Date.UTC(2027, 0, 1, 0, 0, 0);
    // Rank 1 (newest): the run we delete from. Ranks 2..201: 200 filler runs. Rank 202 (oldest): still references `shared`.
    const makeAt = (index: number, versions: Array<{ id: string; path: string }>): RunRecord => {
      const iso = new Date(baseMs - index * 1000).toISOString();
      return {
        id: index === 0 ? 'run_test01' : `run_fill${String(index).padStart(3, '0')}`,
        nodeId: 'n1',
        nodeType: 'image.gen',
        title: `run ${index}`,
        state: 'done',
        stage: 'finished',
        createdAt: iso,
        updatedAt: iso,
        startedAt: iso,
        finishedAt: iso,
        plan: { kind: 'ffmpeg', op: 'extractFrame', input: 'in.mp4', position: 'last', at: 0, nodeId: 'n1', nodeType: 'image.gen', title: 't', inputSig: 's', prompt: '' },
        message: '完成',
        progressText: null,
        taskIds: [],
        versions: versions.map((v, i) => ({ id: v.id, runId: 'r', index: i, createdAt: iso, media: { path: v.path, kind: 'image' }, source: 'generated' })),
        error: null,
        dispatchedAt: iso,
        elapsedSec: 1,
        pendingOutputs: [],
      };
    };
    store.save(makeAt(0, [{ id: 'v1', path: shared }]));
    for (let i = 1; i <= 200; i++) store.save(makeAt(i, []));
    store.save(makeAt(201, [{ id: 'old_v', path: shared }]));

    expect(store.list()).toHaveLength(200);
    expect(store.listAll()).toHaveLength(202);

    const res = deleteRunAsset({ projectDir, runs: store, docPaths: [], favorites: [], patchFavorites: () => {} }, 'run_test01', 'v1');
    expect(res.fileDeleted).toBe(false);
    expect(res.fileKeptReason).toContain('在用它');
    expect(existsSync(shared)).toBe(true);
    // The reference was removed from the newest run, while the old run keeps its own record intact.
    expect(res.run.versions).toEqual([]);
  });
});
