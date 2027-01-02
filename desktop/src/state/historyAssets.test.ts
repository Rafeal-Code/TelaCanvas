// Deleting an asset from the history panel must never leave an undo entry pointing at a file
// that is already gone from disk, and must never delete a file while the canvas failed to save.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RpcClient } from '../bridge';
import { RpcFailure, setClientForTests } from '../bridge';
import { RPC } from '../../core/contract';
import type { RunRecord } from '../../core/contract';
import { createDocument, createNode } from '../../core/graph';
import type { CanvasNode, Version } from '../../core/graph';
import { registerHostDirReader, useGraph } from './graph';
import { useRuns } from './runs';
import { deleteHistoryAsset } from './historyAssets';

const DIR = 'D:\\canvas\\AssetDeleteProject';

const MEDIA_PATH = `${DIR}\\outputs\\images\\a.png`;

function makeVersion(id: string): Version {
  return { id, runId: 'run_1', index: 0, createdAt: '2027-01-02T00:00:00.000Z', media: { path: MEDIA_PATH, kind: 'image' }, source: 'generated' };
}

function makeRun(versions: Version[]): RunRecord {
  return {
    id: 'run_1',
    nodeId: 'n_1',
    nodeType: 'image.gen',
    title: '测试图',
    state: 'done',
    stage: 'finished',
    createdAt: '2027-01-02T00:00:00.000Z',
    updatedAt: '2027-01-02T00:00:00.000Z',
    startedAt: '2027-01-02T00:00:00.000Z',
    finishedAt: '2027-01-02T00:00:00.000Z',
    plan: {
      kind: 'tela',
      task: 'image',
      prompt: 'hello',
      negative: '',
      uploads: [],
      params: {},
      versions: 1,
      outputs: 'images',
      size: { width: 1024, height: 1024 },
      nodeId: 'n_1',
      nodeType: 'image.gen',
      title: '测试图',
      inputSig: 'sig',
      timeoutSec: 600,
    } as unknown as RunRecord['plan'],
    message: '完成',
    progressText: null,
    taskIds: ['t1'],
    versions,
    error: null,
    dispatchedAt: '2027-01-02T00:00:00.000Z',
    elapsedSec: 3,
    pendingOutputs: [],
  };
}

describe('deleteHistoryAsset', () => {
  let run: RunRecord;
  let failSave: boolean;
  let assetDeleteCalls: number;
  let savedDoc: CanvasNode[] | null;

  beforeEach(() => {
    vi.stubGlobal('location', { href: 'http://127.0.0.1:17880/' });
    failSave = false;
    assetDeleteCalls = 0;
    savedDoc = null;

    const base = createNode('image.gen', { x: 0, y: 0 });
    const node: CanvasNode = { ...base, id: 'n_1', data: { ...base.data, versions: [makeVersion('v_1')], activeVersionId: 'v_1', runId: 'run_1' } };
    const doc = { ...createDocument('A', 'doc_a'), nodes: [node] };
    useGraph.getState().load(doc, 1);

    run = makeRun([makeVersion('v_1')]);
    useRuns.setState({ runs: { run_1: run }, nodeRun: { n_1: 'run_1' } } as never);

    const client = {
      kind: 'http' as const,
      call: (async (method: string, params: unknown) => {
        if (method === RPC.projectSave) {
          if (failSave) throw new RpcFailure('revision_conflict', '版本冲突', DIR);
          savedDoc = (params as { doc: { nodes: CanvasNode[] } }).doc.nodes;
          return { revision: 2, savedAt: '2027-01-02T00:01:00.000Z', dir: DIR, docId: 'doc_a' };
        }
        if (method === RPC.runAssetDelete) {
          assetDeleteCalls += 1;
          run = { ...run, versions: [], updatedAt: '2027-01-02T00:02:00.000Z' };
          return { run, fileDeleted: true, fileKeptReason: null, removedFavorite: false };
        }
        throw new Error(`unexpected rpc ${method} ${JSON.stringify(params)}`);
      }) as RpcClient['call'],
      subscribe: () => () => {},
      onReconnect: null,
      mediaUrl: () => '',
      dispose: () => {},
    };
    setClientForTests(client);
    registerHostDirReader(() => DIR);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setClientForTests(null);
  });

  it('strips the version from current nodes AND undo/redo snapshots so Ctrl+Z cannot bring back a dead file', async () => {
    // Build up real undo history that still contains v_1 in older snapshots.
    useGraph.getState().updateNodeData('n_1', { prompt: 'edited after generation' });
    expect(useGraph.getState().past.length).toBeGreaterThan(0);

    const res = await deleteHistoryAsset('run_1', makeVersion('v_1'));
    expect(res.fileDeleted).toBe(true);
    expect(assetDeleteCalls).toBe(1);
    // Canvas save landed BEFORE the file delete RPC.
    expect(savedDoc?.[0].data.versions).toEqual([]);

    useGraph.getState().undo();
    expect(useGraph.getState().doc?.nodes[0].data.versions).toEqual([]);
    for (const snap of useGraph.getState().past) expect(snap.nodes[0].data.versions).toEqual([]);
    for (const snap of useGraph.getState().future) expect(snap.nodes[0].data.versions).toEqual([]);
  });

  it('refuses to delete the file when the canvas save hits a conflict', async () => {
    failSave = true;
    await expect(deleteHistoryAsset('run_1', makeVersion('v_1'))).rejects.toThrow('文件没有删除');
    expect(assetDeleteCalls).toBe(0);
  });

  it('refuses to delete an asset of a running task', async () => {
    useRuns.setState({ runs: { run_1: { ...run, state: 'running' } } } as never);
    await expect(deleteHistoryAsset('run_1', makeVersion('v_1'))).rejects.toThrow('进行中');
    expect(assetDeleteCalls).toBe(0);
  });
});
