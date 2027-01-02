// The page's side of "somebody else touched the open project": the agent saving through the
// host, the host switching to another project, a save that arrives too late. None of this may
// wipe the user's undo history or selection, and nothing may ever be written into the wrong project.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RpcClient } from '../bridge';
import { RpcFailure, setClientForTests } from '../bridge';
import type { ProjectOpened } from '../../core/contract';
import type { CanvasDocument } from '../../core/graph';
import { createDocument, createNode } from '../../core/graph';
import { registerHostDirReader, registerProjectAdopter, useGraph } from './graph';

const DIR = 'D:\\canvas\\Project A';
const B_DIR = 'D:\\canvas\\Project B';

let calls: Array<{ method: string; params: Record<string, unknown> }>;
let held: { dir: string; doc: CanvasDocument; revision: number };
let saveError: RpcFailure | null;
let client: RpcClient;
let adopted: string[];

function nodePrompt(id: string, prompt: string) {
  const made = createNode('image.gen', { x: 40, y: 40 });
  return { ...made, id, data: { ...made.data, title: id, prompt } };
}

/** The prompt of the i-th node, whatever the node type says. */
function promptOf(doc: CanvasDocument, i = 0): string | undefined {
  return (doc.nodes[i]?.data as { prompt?: string } | undefined)?.prompt;
}

function opened(): ProjectOpened {
  return { dir: held.dir, title: held.doc.title, doc: structuredClone(held.doc), revision: held.revision, runs: [] };
}

beforeEach(async () => {
  calls = [];
  adopted = [];
  saveError = null;
  const nodes = [nodePrompt('n_image', 'a lighthouse'), nodePrompt('n_image_2', 'a pier')];
  held = { dir: DIR, doc: { ...createDocument('A', 'p_a'), nodes }, revision: 3 };
  client = {
    kind: 'http',
    call: (async (method: string, params: unknown) => {
      calls.push({ method, params: params as Record<string, unknown> });
      switch (method) {
        case 'project.current':
          return opened();
        case 'project.save': {
          if (saveError) throw saveError;
          const doc = (params as { doc: CanvasDocument }).doc;
          held = { ...held, doc: structuredClone(doc), revision: held.revision + 1 };
          return { revision: held.revision, savedAt: new Date().toISOString(), dir: held.dir, docId: doc.id };
        }
        default:
          throw new Error(`unexpected call ${method}`);
      }
    }) as RpcClient['call'],
    subscribe: () => () => {},
    onReconnect: null,
    mediaUrl: () => '',
    dispose: () => {},
  };
  setClientForTests(client);
  registerHostDirReader(() => held.dir === B_DIR && useGraph.getState().doc?.id === 'p_b' ? B_DIR : DIR);
  registerProjectAdopter(async (dir) => {
    adopted.push(dir);
    useGraph.getState().load(structuredClone(held.doc), held.revision);
  });
  useGraph.getState().load(structuredClone(held.doc), held.revision);
  useGraph.getState().setSelectedIds(['n_image']);
  useGraph.getState().updateNodeData('n_image', { prompt: 'first edit' }, { history: true });
  useGraph.getState().updateNodeData('n_image', { prompt: 'second edit' }, { history: true });
  useGraph.getState().undo();
  expect(promptOf(useGraph.getState().doc!)).toBe('first edit');
  // Saved once, so the page is clean with one undo step behind it (held.revision is 4 from here on).
  vi.stubGlobal('location', { href: 'http://127.0.0.1:1/', search: '', hash: '' });
  await useGraph.getState().saveNow();
  expect(useGraph.getState().dirty).toBe(false);
  expect(useGraph.getState().past).toHaveLength(1);
  calls = []; // from here on only what a test itself provokes
});

afterEach(() => {
  setClientForTests(null);
  vi.unstubAllGlobals();
});

describe('project.changed from the host', () => {
  it('is ignored when it is only our own revision coming back', async () => {
    await useGraph.getState().onExternalChange({ dir: DIR, docId: 'p_a', revision: 4 });
    expect(calls).toEqual([]);
    expect(promptOf(useGraph.getState().doc!)).toBe('first edit');
  });

  it('shows what the agent saved, keeping the selection, the undo history and the camera', async () => {
    useGraph.getState().setViewport({ x: 300, y: 120, zoom: 0.8 });
    const before = useGraph.getState();
    expect(before.dirty).toBe(true); // only the view is unsaved
    held = { dir: DIR, doc: { ...held.doc, nodes: [nodePrompt('n_image', 'written by the agent'), held.doc.nodes[1]], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 5 };
    await useGraph.getState().onExternalChange({ dir: DIR, docId: 'p_a', revision: 5 });
    const after = useGraph.getState();
    expect(promptOf(after.doc!)).toBe('written by the agent');
    expect(after.revision).toBe(5);
    expect(after.selectedIds).toEqual(['n_image']);
    expect(after.selectedNodeId).toBe('n_image');
    expect(after.past).toHaveLength(1);
    expect(after.doc?.viewport).toEqual({ x: 300, y: 120, zoom: 0.8 });
    expect(after.conflict).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(['project.current']);
    // The camera the user moved is written back, as it always was.
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'project.save')).toBe(true));
    const save = calls.find((c) => c.method === 'project.save')!;
    expect(save.params.dir).toBe(DIR);
    expect(save.params.expectedRevision).toBe(5);
  });

  it('is a conflict while a real edit is unsaved, never silently read over', async () => {
    useGraph.getState().updateNodeData('n_image', { prompt: 'mine, unsaved' });
    held = { dir: DIR, doc: { ...held.doc, nodes: [nodePrompt('n_image', 'the agent'), held.doc.nodes[1]] }, revision: 5 };
    await useGraph.getState().onExternalChange({ dir: DIR, docId: 'p_a', revision: 5 });
    expect(useGraph.getState().conflict).toBe(true);
    expect(promptOf(useGraph.getState().doc!)).toBe('mine, unsaved');
    expect(calls).toEqual([]);
  });

  it('reads nothing while its own save is in flight', async () => {
    useGraph.getState().updateNodeData('n_image', { prompt: 'unsaved edit' });
    useGraph.setState({ saving: true });
    await useGraph.getState().onExternalChange({ dir: DIR, docId: 'p_a', revision: 4 });
    expect(calls).toEqual([]);
    expect(useGraph.getState().conflict).toBe(false);
  });
});

describe('the host switching to another project', () => {
  it('is followed at once when nothing is unsaved', async () => {
    // only the view is unsaved here, like a pan
    held = { dir: B_DIR, doc: { ...createDocument('B', 'p_b'), nodes: [nodePrompt('n_b', 'b')], viewport: { x: 9, y: 9, zoom: 1 } }, revision: 1 };
    await useGraph.getState().onHostOpened({ dir: B_DIR, docId: 'p_b', title: 'B', revision: 1 });
    expect(adopted).toEqual([B_DIR]);
    expect(useGraph.getState().elsewhere).toBeNull();
    expect(useGraph.getState().doc?.id).toBe('p_b');
    expect(useGraph.getState().selectedIds).toEqual([]);
  });

  it('asks instead of dropping an unsaved edit, and only leaves when told twice', async () => {
    useGraph.getState().updateNodeData('n_image', { prompt: 'unsaved, precious' });
    registerHostDirReader(() => DIR);
    held = { dir: B_DIR, doc: { ...createDocument('B', 'p_b'), nodes: [nodePrompt('n_b', 'b')] }, revision: 1 };
    await useGraph.getState().onHostOpened({ dir: B_DIR, docId: 'p_b', title: 'B', revision: 1 });
    expect(adopted).toEqual([]);
    expect(useGraph.getState().elsewhere).toEqual({ dir: B_DIR, title: 'B' });
    expect(useGraph.getState().doc?.id).toBe('p_a');
    expect(promptOf(useGraph.getState().doc!)).toBe('unsaved, precious');
    // nothing was written anywhere
    expect(calls.filter((c) => c.method === 'project.save')).toEqual([]);
    await useGraph.getState().leaveForElsewhere();
    expect(adopted).toEqual([B_DIR]);
    expect(useGraph.getState().elsewhere).toBeNull();
    expect(useGraph.getState().dirty).toBe(false);
    expect(useGraph.getState().doc?.id).toBe('p_b');
  });

  it('ignores the announcement for the project this page already shows', async () => {
    await useGraph.getState().onHostOpened({ dir: DIR, docId: 'p_a', title: 'A', revision: 3 });
    expect(adopted).toEqual([]);
    expect(useGraph.getState().elsewhere).toBeNull();
  });
});

describe('a save that arrives after the host moved on', () => {
  it('is refused, names the other project and does not retry', async () => {
    useGraph.getState().updateNodeData('n_image', { prompt: 'typed after the switch' });
    saveError = new RpcFailure('project_mismatch', '画布服务现在打开的是「B」', B_DIR);
    held = { dir: B_DIR, doc: { ...createDocument('B', 'p_b'), nodes: [nodePrompt('n_b', 'b')] }, revision: 1 };
    registerHostDirReader(() => DIR);
    await useGraph.getState().saveNow();
    await vi.waitFor(() => expect(useGraph.getState().elsewhere).toEqual({ dir: B_DIR, title: 'B' }));
    const saves = calls.filter((c) => c.method === 'project.save');
    expect(saves).toHaveLength(1);
    expect(saves[0].params).toMatchObject({ dir: DIR, expectedRevision: 4 });
    expect(promptOf(useGraph.getState().doc!)).toBe('typed after the switch');
    expect(useGraph.getState().dirty).toBe(true);
    expect(useGraph.getState().saving).toBe(false);
  });

  it('carries the project dir on every save', async () => {
    useGraph.getState().updateNodeData('n_image', { prompt: 'saved normally' });
    await useGraph.getState().saveNow();
    const save = calls.find((c) => c.method === 'project.save')!;
    expect(save.params.dir).toBe(DIR);
    expect(useGraph.getState().dirty).toBe(false);
    expect(useGraph.getState().revision).toBe(5);
  });
});
