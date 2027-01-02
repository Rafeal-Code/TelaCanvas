import { describe, expect, it } from 'vitest';
import type { CanvasDocument, CanvasNode } from './graph';
import { activeVersion, connect, createDocument, createNode, downstreamIds, isStale, landingHandle, parseDocument, resolveInputs, upstreamIds } from './graph';
import { compileNode, resolveVideoMode } from './recipes';
import { scriptToShots } from './scriptShots';
import { MIN_SECONDS, MAX_SECONDS, parseCustomSeconds, snappedFrames } from './options';
import type { VideoGenData } from './graph';

const IMG = (name: string) => ({ path: `E:/p/${name}.png`, kind: 'image' as const });
const VID = (name: string) => ({ path: `E:/p/${name}.mp4`, kind: 'video' as const });

function docWith(nodes: CanvasNode[], edges: Array<[string, string, string]>): CanvasDocument {
  const doc = createDocument('test');
  doc.nodes = nodes;
  doc.edges = edges.map(([s, t, h], i) => ({ id: `e${i}`, source: s, sourceHandle: 'out', target: t, targetHandle: h }));
  return doc;
}

function withSource(node: CanvasNode, source: ReturnType<typeof IMG | typeof VID>): CanvasNode {
  return { ...node, data: { ...node.data, source } } as CanvasNode;
}

function withVersion(node: CanvasNode, media: ReturnType<typeof IMG | typeof VID>, id: string): CanvasNode {
  const v = { id, runId: `r_${id}`, index: 0, createdAt: 'now', media, source: 'generated' as const };
  return { ...node, data: { ...node.data, versions: [v], activeVersionId: id } } as CanvasNode;
}

describe('document parsing', () => {
  it('fills defaults and drops broken wires', () => {
    const res = parseDocument({
      schema: 1,
      id: 'p1',
      createdAt: 'now',
      updatedAt: 'now',
      nodes: [
        { id: 'a', type: 'video.gen', position: { x: 0, y: 0 }, data: { type: 'video.gen', prompt: 'hi' } },
        { id: 'b', type: 'text', position: { x: 0, y: 0 }, data: { type: 'text' } },
      ],
      edges: [
        { id: 'e1', source: 'b', target: 'a', targetHandle: 'in:prompt' },
        { id: 'e2', source: 'b', target: 'zzz', targetHandle: 'in:prompt' },
        { id: 'e3', source: 'b', target: 'a', targetHandle: 'in:nope' },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.doc.nodes[0]?.data).toMatchObject({ aspect: '16:9', mp: '0.5', seconds: 5, count: 1, seed: -1, audio: true, versions: [] });
    expect(res.doc.edges).toHaveLength(1);
  });

  it('rejects garbage', () => {
    expect(parseDocument({ foo: 1 }).ok).toBe(false);
  });
});

describe('connecting', () => {
  const image = createNode('image', { x: 0, y: 0 });
  const video = createNode('video', { x: 0, y: 0 });
  const gen = createNode('video.gen', { x: 300, y: 0 });
  const frame = createNode('frame', { x: 300, y: 300 });
  const text = createNode('text', { x: 0, y: 300 });
  const doc = docWith([image, video, gen, frame, text], []);

  it('image -> first frame, video -> extract frame, text -> prompt', () => {
    expect(connect(doc, image.id, gen.id, 'first').ok).toBe(true);
    expect(connect(doc, video.id, frame.id, 'clip').ok).toBe(true);
    expect(connect(doc, text.id, gen.id, 'prompt').ok).toBe(true);
  });

  it('rejects mismatched types', () => {
    const r = connect(doc, video.id, gen.id, 'first');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('接不到');
    expect(connect(doc, image.id, frame.id, 'clip').ok).toBe(false);
    expect(connect(doc, text.id, frame.id, 'clip').ok).toBe(false);
  });

  it('a single input holds one wire and the new one replaces the old', () => {
    const other = createNode('image', { x: 0, y: 0 });
    const d1 = { ...doc, nodes: [...doc.nodes, other] };
    const a = connect(d1, image.id, gen.id, 'first');
    const d2 = { ...d1, edges: [...d1.edges, a.ok ? a.edge : d1.edges[0]] };
    const b = connect(d2, other.id, gen.id, 'first');
    expect(b.ok).toBe(true);
    if (b.ok) expect(b.replaced?.id).toBe(a.ok ? a.edge.id : '');
  });

  it('multi inputs take free slots in order', () => {
    const imgs = [createNode('image', { x: 0, y: 0 }), createNode('image', { x: 0, y: 0 }), createNode('image', { x: 0, y: 0 })];
    const d = docWith([...imgs, gen], []);
    expect(landingHandle(d, gen.id, 'video.gen', 'ref')).toBe('in:ref:0');
    const e1 = connect(d, imgs[0].id, gen.id, 'ref');
    if (e1.ok) d.edges.push(e1.edge);
    expect(landingHandle(d, gen.id, 'video.gen', 'ref')).toBe('in:ref:1');
    const e2 = connect(d, imgs[1].id, gen.id, 'ref');
    if (e2.ok) d.edges.push(e2.edge);
    expect(e2.ok && e2.edge.targetHandle).toBe('in:ref:1');
    expect(landingHandle(d, gen.id, 'video.gen', 'ref', 'in:ref:5')).toBe('in:ref:5');
  });

  it('refuses cycles and self wires', () => {
    const d = docWith([gen, frame], [[gen.id, frame.id, 'in:clip']]);
    expect(connect(d, frame.id, gen.id, 'first').ok).toBe(false);
    expect(connect(d, gen.id, gen.id, 'prompt').ok).toBe(false);
    expect(upstreamIds(d, gen.id)).toEqual([]);
    expect(downstreamIds(d, gen.id)).toEqual([frame.id]);
  });
});

describe('reading inputs', () => {
  it('orders multi refs by slot and resolves the active version', () => {
    const a = withVersion(createNode('image.gen', { x: 0, y: 0 }), IMG('a_out'), 'v_a');
    const b = withSource(createNode('image', { x: 0, y: 0 }), IMG('b_src'));
    const gen = createNode('video.gen', { x: 0, y: 0 });
    const doc = docWith([a, b, gen], [
      [b.id, gen.id, 'in:ref:1'],
      [a.id, gen.id, 'in:ref:0'],
    ]);
    const inputs = resolveInputs(doc, gen.id);
    expect(inputs.media.ref?.map((m) => m.media.path)).toEqual(['E:/p/a_out.png', 'E:/p/b_src.png']);
    expect(inputs.media.ref?.[0]?.versionId).toBe('v_a');
  });

  it('marks a node stale when an upstream output changes', () => {
    const img = withSource(createNode('image', { x: 0, y: 0 }), IMG('one'));
    const gen = withVersion(createNode('image.gen', { x: 0, y: 0 }), IMG('gen_out'), 'v1');
    (gen.data as { prompt: string }).prompt = '画一张夜景';
    let doc = docWith([img, gen], [[img.id, gen.id, 'in:ref:0']]);
    const sig = compileNode(doc, gen.id);
    expect(sig.ok).toBe(true);
    const made = { ...gen, data: { ...gen.data, inputSig: sig.ok ? sig.plan.inputSig : '' } } as CanvasNode;
    doc = { ...doc, nodes: [img, made] };
    expect(isStale(doc, made)).toBe(false);
    const other = withSource(img, IMG('two'));
    expect(isStale({ ...doc, nodes: [other, made] }, made)).toBe(true);
    expect(activeVersion(made)?.id).toBe('v1');
  });
});

describe('video mode', () => {
  const data = createNode('video.gen', { x: 0, y: 0 }).data as VideoGenData;
  const empty = { media: {}, text: {} };
  const wire = (portId: string, n = 1) => ({ media: { [portId]: Array.from({ length: n }, (_, i) => ({ nodeId: `s${i}`, portId, slot: i, media: IMG(portId + i), versionId: null })) }, text: {} });

  it('auto picks the workflow from what is wired', () => {
    expect(resolveVideoMode(data, empty).mode).toBe('text');
    expect(resolveVideoMode(data, wire('first')).mode).toBe('first');
    expect(resolveVideoMode(data, { media: { ...wire('first').media, ...wire('last').media }, text: {} }).mode).toBe('firstlast');
    expect(resolveVideoMode(data, wire('ref', 3)).submode).toBe('multiref');
  });

  it('explicit modes explain what is missing', () => {
    expect(resolveVideoMode({ ...data, mode: 'first' }, empty).issue?.message).toContain('首帧');
    expect(resolveVideoMode({ ...data, mode: 'firstlast' }, wire('first')).issue?.message).toContain('尾帧');
    expect(resolveVideoMode({ ...data, mode: 'refs' }, empty).issue?.message).toContain('参考');
  });
});

describe('recipes', () => {
  it('first + last frame -> fl2va with upload placeholders', () => {
    const first = withSource(createNode('image', { x: 0, y: 0 }), IMG('first'));
    const last = withSource(createNode('image', { x: 0, y: 0 }), IMG('尾帧'));
    const gen = createNode('video.gen', { x: 0, y: 0 });
    (gen.data as { prompt: string }).prompt = '她转过身';
    const doc = docWith([first, last, gen], [
      [first.id, gen.id, 'in:first'],
      [last.id, gen.id, 'in:last'],
    ]);
    const res = compileNode(doc, gen.id);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.plan.kind).toBe('tela');
    if (res.plan.kind !== 'tela') return;
    expect(res.plan.params.video_submode).toBe('fl2va');
    expect(res.plan.params.first_frame).toBe('@@first@@');
    expect(res.plan.params.last_frame).toBe('@@last@@');
    expect(res.plan.uploads.map((u) => u.key)).toEqual(['first', 'last']);
    expect(res.plan.params.seconds).toBe(5);
    expect(res.plan.params.batch_count).toBe(1);
  });

  it('multi reference -> multiref with ordered items and dedup of repeated files', () => {
    const a = withSource(createNode('image', { x: 0, y: 0 }), IMG('char'));
    const b = withSource(createNode('image', { x: 0, y: 0 }), IMG('scene'));
    const gen = createNode('video.gen', { x: 0, y: 0 });
    const doc = docWith([a, b, gen], [
      [b.id, gen.id, 'in:ref:0'],
      [a.id, gen.id, 'in:ref:1'],
      [a.id, gen.id, 'in:ref:2'],
    ]);
    const res = compileNode(doc, gen.id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.issues[0]?.message).toContain('提示词');
    (gen.data as { prompt: string }).prompt = '走过去';
    const res2 = compileNode(doc, gen.id);
    expect(res2.ok).toBe(true);
    if (!res2.ok || res2.plan.kind !== 'tela') return;
    expect(res2.plan.params.video_submode).toBe('multiref');
    expect(res2.plan.params.ref_items).toEqual(['@@ref0@@', '@@ref1@@']);
    expect(res2.plan.uploads).toHaveLength(2);
  });

  it('swap, upscale, extend and dub send the right routes', () => {
    const role = withSource(createNode('image', { x: 0, y: 0 }), IMG('role'));
    const guide = withSource(createNode('video', { x: 0, y: 0 }), VID('guide'));
    const mk = <T extends CanvasNode>(node: T, handle: string) => {
      const doc = docWith([role, guide, node], [
        [guide.id, node.id, `in:${handle}`],
        [role.id, node.id, 'in:role'],
      ]);
      return compileNode(doc, node.id);
    };
    const swap = mk(createNode('swap', { x: 0, y: 0 }), 'guide');
    expect(swap.ok && swap.plan.kind === 'tela' && [swap.plan.task, swap.plan.outputs]).toEqual(['swap', 'swaps']);
    const ext = mk(createNode('extend', { x: 0, y: 0 }), 'clip');
    expect(ext.ok && ext.plan.kind === 'tela' && ext.plan.params.video_submode).toBe('extend');
    const dub = mk(createNode('dub', { x: 0, y: 0 }), 'clip');
    expect(dub.ok && dub.plan.kind === 'tela' && dub.plan.params.video_submode).toBe('dub');
    const up = mk(createNode('upscale', { x: 0, y: 0 }), 'clip');
    expect(up.ok && up.plan.kind === 'tela' && up.plan.task).toBe('upscale');
  });

  it('a background picture on a swap leads the extra references and is the only one marked as background', () => {
    const role = withSource(createNode('image', { x: 0, y: 0 }), IMG('role'));
    const bg = withSource(createNode('image', { x: 0, y: 0 }), IMG('bg'));
    const extra = withSource(createNode('image', { x: 0, y: 0 }), IMG('extra'));
    const guide = withSource(createNode('video', { x: 0, y: 0 }), VID('guide'));
    const swap = createNode('swap', { x: 0, y: 0 });
    const wired = (nodes: CanvasNode[], edges: Array<[string, string, string]>) => compileNode(docWith(nodes, edges), swap.id);
    const both = wired([role, bg, extra, guide, swap], [[guide.id, swap.id, 'in:guide'], [role.id, swap.id, 'in:role'], [extra.id, swap.id, 'in:ref:0'], [bg.id, swap.id, 'in:bg']]);
    expect(both.ok && both.plan.kind === 'tela' && both.plan.params).toMatchObject({ extra_ref_images: ['@@bg@@', '@@ref0@@'], extra_ref_roles: ['bg', ''], blur_mode: 'full_body' });
    expect(both.ok && both.plan.kind === 'tela' && both.plan.uploads.map((u) => u.key).sort()).toEqual(['bg', 'guide', 'ref0', 'role']);
    const plain = wired([role, extra, guide, swap], [[guide.id, swap.id, 'in:guide'], [role.id, swap.id, 'in:role'], [extra.id, swap.id, 'in:ref:0']]);
    expect(plain.ok && plain.plan.kind === 'tela' && plain.plan.params).toMatchObject({ extra_ref_images: ['@@ref0@@'], extra_ref_roles: [''] });
    const same = wired([role, bg, guide, swap], [[guide.id, swap.id, 'in:guide'], [role.id, swap.id, 'in:role'], [bg.id, swap.id, 'in:bg'], [bg.id, swap.id, 'in:ref:0']]);
    expect(same.ok && same.plan.kind === 'tela' && same.plan.params).toMatchObject({ extra_ref_images: ['@@bg@@'], extra_ref_roles: ['bg'] });
    swap.data = { ...swap.data, blur: 'whole' } as typeof swap.data;
    const whole = wired([role, guide, swap], [[guide.id, swap.id, 'in:guide'], [role.id, swap.id, 'in:role']]);
    expect(whole.ok && whole.plan.kind === 'tela' && whole.plan.params.blur_mode).toBe('whole');
  });

  it('frame and edit are local FFmpeg jobs', () => {
    const v = withSource(createNode('video', { x: 0, y: 0 }), VID('a'));
    const frame = createNode('frame', { x: 0, y: 0 });
    const fr = compileNode(docWith([v, frame], [[v.id, frame.id, 'in:clip']]), frame.id);
    expect(fr.ok && fr.plan.kind === 'ffmpeg' && fr.plan.op).toBe('extractFrame');
    const edit = createNode('edit', { x: 0, y: 0 });
    const v2 = withSource(createNode('video', { x: 0, y: 0 }), VID('b'));
    const ed = compileNode(docWith([v, v2, edit], [
      [v.id, edit.id, 'in:clip:1'],
      [v2.id, edit.id, 'in:clip:0'],
    ]), edit.id);
    expect(ed.ok && ed.plan.kind === 'ffmpeg' && ed.plan.op === 'concat' && ed.plan.inputs).toEqual(['E:/p/b.mp4', 'E:/p/a.mp4']);
    const one = compileNode(docWith([v, edit], [[v.id, edit.id, 'in:clip:0']]), edit.id);
    expect(one.ok).toBe(false);
  });

  it('trim is a local FFmpeg job between two seconds', () => {
    const v = withSource(createNode('video', { x: 0, y: 0 }), VID('a'));
    const trim = createNode('trim', { x: 0, y: 0 });
    trim.data = { ...trim.data, start: 3.7, end: 8.57, cropTop: 44, cropBottom: 84 } as typeof trim.data;
    const cut = compileNode(docWith([v, trim], [[v.id, trim.id, 'in:clip']]), trim.id);
    expect(cut.ok && cut.plan.kind === 'ffmpeg' && cut.plan.op === 'trim' && cut.plan).toMatchObject({ input: 'E:/p/a.mp4', start: 3.7, end: 8.57, cropTop: 44, cropBottom: 84 });
    const tail = createNode('trim', { x: 0, y: 0 });
    tail.data = { ...tail.data, start: 8.57 } as typeof tail.data;
    const toEnd = compileNode(docWith([v, tail], [[v.id, tail.id, 'in:clip']]), tail.id);
    expect(toEnd.ok && toEnd.plan.kind === 'ffmpeg' && toEnd.plan.op === 'trim' && toEnd.plan.end).toBe(0);
    trim.data = { ...trim.data, end: 3.7 } as typeof trim.data;
    expect(compileNode(docWith([v, trim], [[v.id, trim.id, 'in:clip']]), trim.id).ok).toBe(false);
    expect(compileNode(docWith([trim], []), trim.id).ok).toBe(false);
  });

  it('image generation and shots', () => {
    const gen = createNode('image.gen', { x: 0, y: 0 });
    (gen.data as { prompt: string }).prompt = '夜港';
    const res = compileNode(docWith([gen], []), gen.id);
    expect(res.ok && res.plan.kind === 'tela' && res.plan.task).toBe('image');
    const shots = createNode('shots', { x: 0, y: 0 });
    expect(compileNode(docWith([shots], []), shots.id).ok).toBe(false);
    (shots.data as { shots: Array<{ id: string; prompt: string; seconds: number; chain: boolean }> }).shots = [
      { id: 's1', prompt: '镜头一', seconds: 5, chain: true },
      { id: 's2', prompt: '镜头二', seconds: 3, chain: true },
    ];
    const r2 = compileNode(docWith([shots], []), shots.id);
    expect(r2.ok && r2.plan.kind === 'tela' && r2.plan.versions).toBe(2);
  });
});

describe('script to shots', () => {
  it('splits paragraphs, drops headings and reads durations', () => {
    const shots = scriptToShots(`第1场 夜港栈桥 · 外 · 夜
1. 远景，栈桥亮着路灯。
2. 中景，少女提灯走来。（3秒）
镜头一转，灯塔的光扫过海面。`);
    expect(shots).toHaveLength(3);
    expect(shots[0]?.prompt).toBe('远景，栈桥亮着路灯。');
    expect(shots[1]?.seconds).toBe(3);
    expect(shots[2]?.prompt).toContain('灯塔');
    expect(scriptToShots('')).toEqual([]);
  });

  it('snaps lengths to the Tela frame grid', () => {
    expect(snappedFrames(5)).toBe(124);
    expect(snappedFrames(6.58)).toBe(158);
    expect(snappedFrames(15)).toBe(362);
  });
});

describe('parseCustomSeconds', () => {
  it('only parses complete text on commit, clamps into range, and rejects blank/garbage for revert', () => {
    expect(parseCustomSeconds('33')).toBe(33);
    expect(parseCustomSeconds('')).toBeNull();
    expect(parseCustomSeconds('   ')).toBeNull();
    expect(parseCustomSeconds('abc')).toBeNull();
    expect(parseCustomSeconds('0.2')).toBe(MIN_SECONDS);
    expect(parseCustomSeconds('999')).toBe(MAX_SECONDS);
  });
});
