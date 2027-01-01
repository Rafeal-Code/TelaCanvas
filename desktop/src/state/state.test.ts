// State-layer behaviour that is easy to get subtly wrong: selection overlay on wires,
// attaching finished runs exactly once, undo grouping, and "add a node already wired".

import { beforeEach, describe, expect, it } from 'vitest';
import type { RunRecord } from '../../core/contract';
import type { CanvasDocument, CanvasNode, NodeDataOf, NodeType, Version } from '../../core/graph';
import { connect, createDocument, createNode } from '../../core/graph';
import { rememberNodeSize, toFlowEdges, toFlowNodes } from '../canvas/types';
import { runSummary } from '../lib/format';
import { decideExternalChange, useGraph } from './graph';
import { useRuns } from './runs';
import { reconcileRuns } from './sync';

function withData<T extends NodeType>(type: T, data: Partial<NodeDataOf<T>>, x = 0, y = 0): CanvasNode {
  return { ...createNode(type, { x, y }), data: { ...createNode(type, { x, y }).data, ...data } } as CanvasNode;
}

function imageNode(path: string, x = 0, y = 0): CanvasNode {
  return withData('image', { source: { path, kind: 'image', width: 64, height: 64 } }, x, y);
}

function version(id: string, runId: string, createdAt: string): Version {
  return { id, runId, index: 0, createdAt, media: { path: `out/${id}.mp4`, kind: 'video' }, source: 'generated', seed: 7 };
}

function run(id: string, nodeId: string, createdAt: string, versions: Version[], state: RunRecord['state'] = 'done'): RunRecord {
  return {
    id,
    nodeId,
    nodeType: 'video.gen',
    title: '镜头 1',
    state,
    stage: state === 'done' ? 'finished' : 'generating',
    createdAt,
    updatedAt: createdAt,
    startedAt: createdAt,
    finishedAt: state === 'done' ? createdAt : null,
    plan: { kind: 'ffmpeg', op: 'extractFrame', input: 'a.mp4', position: 'last', at: 0, nodeId, nodeType: 'video.gen', title: '镜头 1', inputSig: `sig:${id}`, prompt: '' },
    message: '',
    progressText: null,
    taskIds: [],
    versions,
    error: null,
    dispatchedAt: createdAt,
    elapsedSec: 1,
    pendingOutputs: [],
  };
}

function open(nodes: CanvasNode[], edges: CanvasDocument['edges'] = []): void {
  useGraph.getState().load({ ...createDocument('测试画布', 'p_test'), nodes, edges }, 1);
  useRuns.getState().load([]);
}

beforeEach(() => {
  open([]);
});

describe('wires as React Flow sees them', () => {
  it('draws every wire into a multi-input port to the port anchor, keeping the slot in the document', () => {
    const a = imageNode('a.png');
    const b = withData('video.gen', { prompt: 'x' }, 500);
    const doc = { nodes: [a, b], edges: [] };
    const first = connect(doc, a.id, b.id, 'ref');
    const second = connect({ nodes: doc.nodes, edges: [first.ok ? first.edge : doc.edges[0]] }, a.id, b.id, 'ref');
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect([first.edge.targetHandle, second.edge.targetHandle]).toEqual(['in:ref:0', 'in:ref:1']);
    const drawn = toFlowEdges([first.edge, second.edge], doc.nodes);
    expect(drawn.map((e) => e.targetHandle)).toEqual(['in:ref', 'in:ref']);
    expect(drawn.every((e) => e.type === 'wire' && e.sourceHandle === 'out')).toBe(true);
  });

  it('leaves single-input handles alone and marks the selected wire', () => {
    const a = imageNode('a.png');
    const b = withData('video.gen', { prompt: 'x' }, 500);
    const wired = connect({ nodes: [a, b], edges: [] }, a.id, b.id, 'first');
    expect(wired.ok).toBe(true);
    if (!wired.ok) return;
    expect(toFlowEdges([wired.edge], [a, b])[0].targetHandle).toBe('in:first');
    expect(toFlowEdges([wired.edge], [a, b], [wired.edge.id])[0].selected).toBe(true);
    expect(toFlowEdges([wired.edge], [a, b])[0].selected).toBe(false);
  });

  it('shows only the selected nodes as selected, without touching the document', () => {
    const a = imageNode('a.png');
    const b = imageNode('b.png', 400);
    const shown = toFlowNodes([a, b], [b.id]);
    expect(shown.map((n) => n.selected)).toEqual([false, true]);
    expect('selected' in a).toBe(false);
    // Unselected nodes keep their object identity, so React Flow does not re-create them.
    expect(toFlowNodes([a, b])[0]).toBe(a);
  });

  it("hands an edited node the size React Flow last reported, so it is not hidden between keystrokes", () => {
    const a = imageNode('a.png');
    const b = imageNode('b.png');
    rememberNodeSize(a.id, { width: 440, height: 320 });
    rememberNodeSize(b.id, { width: 250, height: 120 });
    expect(toFlowNodes([a, b], [a.id, b.id]).map((n) => n.measured)).toEqual([{ width: 440, height: 320 }, { width: 250, height: 120 }]);
    // A node React Flow has not measured yet has nothing to carry.
    const c = imageNode('c.png');
    expect(toFlowNodes([a, b, c], [a.id, b.id, c.id]).map((n) => n.measured)).toEqual([{ width: 440, height: 320 }, { width: 250, height: 120 }, undefined]);
    // Once a node is gone from the document, its size goes with it; the others keep theirs.
    toFlowNodes([b], [b.id]);
    expect(toFlowNodes([{ ...a }, { ...b }], [a.id, b.id]).map((n) => n.measured)).toEqual([undefined, { width: 250, height: 120 }]);
  });
});

describe('attaching finished runs', () => {
  it('keeps a newer completion over a delayed response and restores the previous run on removal', () => {
    const store = useRuns.getState();
    const previous = run('older', 'n1', '2026-01-01T00:00:00Z', []);
    const started = run('latest', 'n1', '2026-01-01T01:00:00Z', [], 'running');
    store.load([previous, started]);
    store.upsert({ ...started, state: 'done', updatedAt: '2026-01-01T01:01:00Z' });
    store.upsert(started);
    expect(useRuns.getState().runs.latest.state).toBe('done');
    store.remove('latest');
    expect(useRuns.getState().nodeRun.n1).toBe('older');
  });

  it('puts a finished result on its node when the canvas has not seen it, newest last and active', () => {
    const node = withData('video.gen', { prompt: 'x' });
    open([node]);
    useRuns.getState().load([run('r1', node.id, '2026-01-01T00:00:00.000Z', [version('v1', 'r1', '2026-01-01T00:00:05.000Z')])]);
    reconcileRuns();
    const after = useGraph.getState().doc?.nodes[0].data;
    expect(after?.versions.map((v) => v.id)).toEqual(['v1']);
    expect(after?.activeVersionId).toBe('v1');
    expect(after?.runId).toBe('r1');
    expect(after?.inputSig).toBe('sig:r1');

    useRuns.getState().load([useRuns.getState().runs.r1, run('r2', node.id, '2026-01-01T00:01:00.000Z', [version('v2', 'r2', '2026-01-01T00:01:05.000Z')])]);
    reconcileRuns();
    const latest = useGraph.getState().doc?.nodes[0].data;
    expect(latest?.versions.map((v) => v.id)).toEqual(['v1', 'v2']);
    expect(latest?.activeVersionId).toBe('v2');
  });

  it('attaches each run once, does not undo an undo, and leaves removed older results removed', () => {
    const node = withData('video.gen', { prompt: 'x' });
    open([node]);
    const r1 = run('r1', node.id, '2026-01-01T00:00:00.000Z', [version('v1', 'r1', '2026-01-01T00:00:05.000Z')]);
    const r2 = run('r2', node.id, '2026-01-01T00:01:00.000Z', [version('v2', 'r2', '2026-01-01T00:01:05.000Z')]);
    useRuns.getState().load([r1, r2]);
    reconcileRuns();
    const settled = useGraph.getState().doc;
    expect(settled?.nodes[0].data.versions.length).toBe(2);
    // Running again over the same list changes nothing (no save, no re-render).
    reconcileRuns();
    expect(useGraph.getState().doc).toBe(settled);

    // The user deletes the older result on purpose.
    useGraph.getState().updateNodeData(node.id, { versions: [version('v2', 'r2', '2026-01-01T00:01:05.000Z')] });
    reconcileRuns();
    expect(useGraph.getState().doc?.nodes[0].data.versions.map((v) => v.id)).toEqual(['v2']);

    // A result arriving is not a user edit: it takes no undo step.
    expect(useGraph.getState().past.length).toBe(1);
  });

  it('undoing a prompt edit must not discard a result delivered during editing', () => {
    const node = withData('video.gen', { prompt: 'before' });
    open([node]);
    const g = useGraph.getState();
    g.updateNodeData(node.id, { prompt: 'after' });
    g.applyRunVersions('r1', node.id, [version('v1', 'r1', '2026-01-01T00:00:05.000Z')], 'sig');
    g.undo();
    expect(useGraph.getState().doc?.nodes[0].data).toMatchObject({ prompt: 'before', activeVersionId: 'v1' });
    g.redo();
    expect(useGraph.getState().doc?.nodes[0].data).toMatchObject({ prompt: 'after', activeVersionId: 'v1' });
  });

  it('ignores runs that are still going or failed, and runs whose node is gone', () => {
    const node = withData('video.gen', { prompt: 'x' });
    open([node]);
    useRuns.getState().load([
      run('live', node.id, '2026-01-01T00:00:00.000Z', [], 'running'),
      run('dead', 'n_missing', '2026-01-01T00:00:01.000Z', [version('v9', 'dead', '2026-01-01T00:00:09.000Z')]),
      run('failed', node.id, '2026-01-01T00:00:02.000Z', [], 'failed'),
    ]);
    const before = useGraph.getState().doc;
    reconcileRuns();
    expect(useGraph.getState().doc).toBe(before);
  });
});

describe('undo', () => {
  it('takes related steps made together as one, and separate steps apart', () => {
    const g = useGraph.getState();
    g.mutate((s) => ({ nodes: [...s.nodes, imageNode('a.png')], edges: s.edges }), { group: 'shortcut' });
    g.mutate((s) => ({ nodes: [...s.nodes, imageNode('b.png', 400)], edges: s.edges }), { group: 'shortcut' });
    g.mutate((s) => ({ nodes: [...s.nodes, imageNode('c.png', 800)], edges: s.edges }));
    expect(useGraph.getState().doc?.nodes.length).toBe(3);
    useGraph.getState().undo();
    expect(useGraph.getState().doc?.nodes.map((n) => n.data.title)).toEqual(['', '']);
    useGraph.getState().undo();
    expect(useGraph.getState().doc?.nodes.length).toBe(0);
  });
});

describe('adding a node that is already wired', () => {
  it('lands in the first free slot and is one undo step', () => {
    const a = imageNode('a.png');
    const b = imageNode('b.png', 0, 300);
    open([a, b]);
    const first = useGraph.getState().addConnected('video.gen', { x: 500, y: 0 }, a.id, 'ref');
    expect(first?.ok).toBe(true);
    if (!first?.ok) return;
    const second = useGraph.getState().connect(b.id, first.node.id, 'ref');
    expect(second.ok).toBe(true);
    expect(useGraph.getState().doc?.edges.map((e) => e.targetHandle)).toEqual(['in:ref:0', 'in:ref:1']);
    expect(useGraph.getState().past.length).toBe(2);
    // Selecting the new node is left to the caller, like with `addNode`.
    expect(useGraph.getState().selectedIds).toEqual([]);
  });

  it('refuses what the wiring rules refuse, and leaves nothing behind', () => {
    const a = imageNode('a.png');
    open([a]);
    const refused = useGraph.getState().addConnected('upscale', { x: 500, y: 0 }, a.id, 'no-such-port');
    expect(refused?.ok).toBe(false);
    // The same node cannot feed itself, and a wire back upstream would close a loop.
    const gen = useGraph.getState().addConnected('video.gen', { x: 500, y: 0 }, a.id, 'first');
    const loop = gen?.ok ? useGraph.getState().addConnected('upscale', { x: 900, y: 0 }, gen.node.id, 'clip') : null;
    expect(loop?.ok).toBe(true);
    if (!gen?.ok || !loop?.ok) return;
    const back = useGraph.getState().connect(loop.node.id, gen.node.id, 'first');
    expect(back.ok).toBe(false);
    expect(back.ok === false && back.reason).toBe('这样连会绕成一个圈');
    expect(useGraph.getState().doc?.nodes.length).toBe(3);
    expect(useGraph.getState().doc?.edges.length).toBe(2);
  });

  it('a two-node shortcut undoes as a whole', () => {
    const a = withData('video', { source: { path: 'clip.mp4', kind: 'video' } });
    open([a]);
    const group = 'next-step';
    const frame = useGraph.getState().addConnected('frame', { x: 500, y: 0 }, a.id, 'clip', group);
    const next = frame?.ok ? useGraph.getState().addConnected('video.gen', { x: 900, y: 0 }, frame.node.id, 'first', group) : undefined;
    expect(next?.ok).toBe(true);
    expect(useGraph.getState().doc?.nodes.length).toBe(3);
    useGraph.getState().undo();
    expect(useGraph.getState().doc?.nodes.length).toBe(1);
  });
});

describe('a wire dropped on a node', () => {
  it('lands on the input that fits, as one undo step, without touching selection', () => {
    const a = imageNode('a.png');
    const t = withData('text', { text: '雨夜' });
    open([a, t]);
    useGraph.getState().setSelected(t.id);
    const made = useGraph.getState().addConnected('video.gen', { x: 500, y: 0 }, t.id, 'prompt');
    const toVideo = useGraph.getState().link(a.id, made?.ok ? made.node.id : '');
    expect(toVideo).toMatchObject({ ok: true, portId: 'first', replaced: false });
    expect(useGraph.getState().doc?.edges.map((e) => `${e.source}>${e.targetHandle}`)).toEqual([`${t.id}>in:prompt`, `${a.id}>in:first`]);
    // addConnected + link = two steps; undo takes back only the dropped wire
    useGraph.getState().undo();
    expect(useGraph.getState().doc?.edges.map((e) => e.targetHandle)).toEqual(['in:prompt']);
    expect(useGraph.getState().selectedIds).toEqual([t.id]);
  });

  it('tells the caller why nothing happened and changes nothing', () => {
    const t = withData('text', { text: '雨夜' });
    open([t]);
    const v = useGraph.getState().addNode('video', { x: 500, y: 0 });
    const refused = useGraph.getState().link(t.id, v!.id);
    expect(refused).toEqual({ ok: false, reason: '「视频」不接受输入', alreadyLinked: false });
    expect(useGraph.getState().doc?.edges).toEqual([]);
    expect(useGraph.getState().past).toHaveLength(1);
  });

  it('a new node made to feed an input ring arrives already wired, in one undo step', () => {
    const v = useGraph.getState().addConnected('video.gen', { x: 600, y: 0 }, useGraph.getState().addNode('text', { x: 0, y: 0 })!.id, 'prompt');
    expect(v?.ok).toBe(true);
    if (!v?.ok) return;
    const before = useGraph.getState().past.length;
    const fed = useGraph.getState().addFeeding('image', { x: 0, y: 300 }, v.node.id, 'first', 'in:first', { source: { path: 'a.png', kind: 'image' } });
    expect(fed?.ok).toBe(true);
    expect(fed?.ok && (fed.node.data as { source?: unknown }).source).toEqual({ path: 'a.png', kind: 'image' });
    expect(useGraph.getState().doc?.edges.map((e) => e.targetHandle).sort()).toEqual(['in:first', 'in:prompt']);
    expect(useGraph.getState().past.length).toBe(before + 1);
    useGraph.getState().undo();
    expect(useGraph.getState().doc?.nodes.length).toBe(2);
    // refused wiring leaves no stray node behind
    const bad = useGraph.getState().addFeeding('text', { x: 0, y: 300 }, v.node.id, 'first', 'in:first');
    expect(bad?.ok).toBe(false);
    expect(useGraph.getState().doc?.nodes.length).toBe(2);
  });
});

describe('canvas editing regressions', () => {
  it('distinguishes host memory limits from GPU memory failures', () => {
    const fail = (message: string) => runSummary({state:'failed', message, error:null});
    expect(fail('needs 0.08 GiB host RAM, no headroom')).toContain('系统内存');
    expect(fail('CUDA out of memory')).toContain('显存');
    expect(fail('找不到首帧')).toBe('找不到首帧');
  });

  it('numbers generators without colliding after a deletion', () => {
    open([]);
    const g = useGraph.getState();
    const at = { x: 0, y: 0 };
    const a = g.addNode('image.gen', at)!;
    const b = g.addNode('image.gen', at)!;
    expect(a.data.title).not.toBe(b.data.title);
    g.removeNodes([a.id]);
    expect(g.addNode('image.gen', at)!.data.title).not.toBe(b.data.title);
  });

  it('anchors group paste at the pointer, selects the copies and clears stale selection on undo', () => {
    const a = imageNode('a', 340, 210);
    const b = imageNode('b', 210, 290);
    open([a, b]);
    const g = useGraph.getState();
    g.copy([a.id, b.id]);
    const copies = g.paste({ x: -90, y: 55 })!;
    expect(copies.map(n => n.position)).toEqual([{ x: 40, y: 55 }, { x: -90, y: 135 }]);
    expect(useGraph.getState().selectedIds).toEqual(copies.map(n => n.id));
    g.undo();
    expect(useGraph.getState().selectedIds).toEqual([]);
    g.redo();
    expect(useGraph.getState().doc?.nodes).toHaveLength(4);
  });
});

describe('the file changing underneath the page', () => {
  const decide = () => decideExternalChange(useGraph.getState());

  it('is read over when nothing is unsaved, or only the view', () => {
    const a = imageNode('a');
    open([a]);
    expect(decide()).toBe('reload');
    useGraph.getState().setViewport({ x: 120, y: -40, zoom: 0.6 });
    expect(useGraph.getState().dirty).toBe(true);
    expect(decide()).toBe('reload');
  });

  it('is a conflict when an edit, a new node or an arrived result is still unsaved', () => {
    const a = imageNode('a');
    const b = withData('image.gen', { prompt: '旧提示词' });
    open([a, b]);
    const g = useGraph.getState();
    g.updateNodeData(b.id, { prompt: '新提示词' });
    expect(decide()).toBe('conflict');
    open([a]);
    useGraph.getState().addNode('text', { x: 0, y: 0 });
    expect(decide()).toBe('conflict');
    const v = version('v1', 'r1', '2026-01-01T00:00:00.000Z');
    open([a]);
    useGraph.getState().applyRunVersions('r1', a.id, [v], 'sig');
    expect(decide()).toBe('conflict');
  });

  it('is read over again once the unsaved edit is only a pan on top of what was saved', () => {
    const b = withData('image.gen', { prompt: '旧提示词' });
    open([b]);
    useGraph.getState().updateNodeData(b.id, { prompt: '新提示词' });
    // What the page saved is the baseline again: re-reading the file gives the same canvas.
    open(useGraph.getState().doc!.nodes);
    useGraph.getState().setViewport({ x: 5, y: 5, zoom: 1 });
    expect(decide()).toBe('reload');
  });

  it('asks when there is no saved copy to compare with', () => {
    const a = imageNode('a');
    open([a]);
    useGraph.getState().unload();
    useGraph.setState({ doc: { ...createDocument('测试画布', 'p_test'), nodes: [a] }, dirty: true });
    expect(decide()).toBe('conflict');
  });
});

it('wires a whole latent chain into one decoder in order', async () => {
  const {applyNextStep,stepsFor} = await import('../canvas/nextSteps');
  const nodes = [withData('latent',{}),withData('continueAV',{}),withData('continueAV',{})];
  open(nodes);
  const g=useGraph.getState();
  g.connect(nodes[0].id,nodes[1].id,'clip');
  g.connect(nodes[1].id,nodes[2].id,'clip');
  const decoder=applyNextStep(nodes[2].id,stepsFor('continueAV').find(s=>s.id==='decodeChain')!);
  expect(useGraph.getState().doc?.edges.filter(e=>e.target===decoder?.id).map(e=>e.source)).toEqual(nodes.map(n=>n.id));
});
