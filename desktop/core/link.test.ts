// A wire dropped on a node (not on one of its rings) goes to the input that fits.

import { describe, expect, it } from 'vitest';
import type { CanvasDocument, CanvasNode } from './graph';
import { choosePort, connect, connectToNode, createDocument, createNode } from './graph';

function node(type: CanvasNode['type'], id: string): CanvasNode {
  return { ...createNode(type, { x: 0, y: 0 }), id };
}

function docOf(...nodes: CanvasNode[]): CanvasDocument {
  return { ...createDocument('t', 'p_t'), nodes };
}

const wire = (d: CanvasDocument, source: string, target: string, portId: string, handle: string | null = null) => {
  const r = connect(d, source, target, portId, handle);
  if (!r.ok) throw new Error(r.reason);
  d.edges.push(r.edge);
};

describe('choosePort', () => {
  it('an image dropped on a video node becomes its first frame, then its last frame, then a reference', () => {
    const d = docOf(node('image', 'a'), node('image', 'b'), node('image', 'c'), node('video.gen', 'v'));
    expect(choosePort(d, 'a', 'v')).toEqual({ ok: true, portId: 'first', replaced: false });
    wire(d, 'a', 'v', 'first');
    expect(choosePort(d, 'b', 'v')).toEqual({ ok: true, portId: 'last', replaced: false });
    wire(d, 'b', 'v', 'last');
    expect(choosePort(d, 'c', 'v')).toEqual({ ok: true, portId: 'ref', replaced: false });
    wire(d, 'c', 'v', 'ref');
    // the node already carries this source: adding it to another input changes nothing
    expect(choosePort(d, 'a', 'v')).toEqual({ ok: false, reason: '已经连着了', alreadyLinked: true });
  });

  it('only replaces an existing wire once every fitting input is taken, and never a full multi-input', () => {
    const d = docOf(node('image', 'a'), node('image', 'b'), node('video.gen', 'v'), ...Array.from({ length: 8 }, (_, i) => node('image', `p${i}`)));
    wire(d, 'a', 'v', 'first');
    wire(d, 'a', 'v', 'last');
    expect(choosePort(d, 'b', 'v')).toEqual({ ok: true, portId: 'ref', replaced: false });
    wire(d, 'b', 'v', 'ref');
    for (let i = 0; i < 8; i++) wire(d, `p${i}`, 'v', 'ref');
    expect(choosePort(d, 'b', 'v')).toEqual({ ok: false, reason: '已经连着了', alreadyLinked: true });
    const other = node('image', 'z');
    d.nodes.push(other);
    expect(choosePort(d, 'z', 'v')).toEqual({ ok: true, portId: 'first', replaced: true });
  });

  it('picks by type: text to the prompt, video to the clip, anything to a loose "media" input', () => {
    const d = docOf(node('text', 't'), node('image', 'i'), node('video', 'v'), node('video.gen', 'vg'), node('upscale', 'up'), node('frame', 'fr'), node('image.gen', 'ig'));
    expect(choosePort(d, 't', 'vg')).toMatchObject({ ok: true, portId: 'prompt' });
    expect(choosePort(d, 'v', 'up')).toMatchObject({ ok: true, portId: 'clip' });
    expect(choosePort(d, 'i', 'up')).toMatchObject({ ok: true, portId: 'clip' });
    expect(choosePort(d, 'v', 'fr')).toMatchObject({ ok: true, portId: 'clip' });
    expect(choosePort(d, 'i', 'ig')).toMatchObject({ ok: true, portId: 'ref' });
  });

  it('required inputs come first in the order they are listed', () => {
    const d = docOf(node('image', 'i'), node('image', 'm'), node('inpaint', 'ip'), node('swap', 'sw'));
    expect(choosePort(d, 'i', 'ip')).toMatchObject({ ok: true, portId: 'canvas' });
    wire(d, 'i', 'ip', 'canvas');
    expect(choosePort(d, 'm', 'ip')).toMatchObject({ ok: true, portId: 'mask' });
    expect(choosePort(d, 'i', 'sw')).toMatchObject({ ok: true, portId: 'role' });
  });

  it('says why it cannot: wrong type, itself, a loop, a node that takes no input', () => {
    const d = docOf(node('text', 't'), node('video', 'v'), node('image', 'i'), node('frame', 'fr'), node('video.gen', 'vg'));
    expect(choosePort(d, 't', 'fr')).toEqual({ ok: false, reason: '「文本」接不到「抽帧」，它要的是原视频', alreadyLinked: false });
    expect(choosePort(d, 'v', 'vg')).toMatchObject({ ok: false, reason: '「视频」接不到「视频」，它要的是提示词、首帧、尾帧、参考' });
    expect(choosePort(d, 'i', 'i')).toEqual({ ok: false, reason: '不能连到自己', alreadyLinked: false });
    expect(choosePort(d, 'v', 'i')).toEqual({ ok: false, reason: '「图片」不接受输入', alreadyLinked: false });
    // a clip feeding the frame node that makes its own first frame would be a loop
    const loop = docOf(node('video.gen', 'vg'), node('frame', 'fr'));
    wire(loop, 'fr', 'vg', 'first');
    expect(choosePort(loop, 'vg', 'fr')).toEqual({ ok: false, reason: '这样连会绕成一个圈', alreadyLinked: false });
  });
});

describe('connectToNode', () => {
  it('makes the edge the chosen input calls for, including the free slot of a multi-input', () => {
    const d = docOf(node('image', 'a'), node('image', 'b'), node('image.gen', 'g'));
    const first = connectToNode(d, 'a', 'g');
    expect(first).toMatchObject({ ok: true, portId: 'ref' });
    if (!first.ok || !first.edge) throw new Error('expected an edge');
    expect(first.edge).toMatchObject({ source: 'a', target: 'g', targetHandle: 'in:ref:0' });
    d.edges.push(first.edge);
    const second = connectToNode(d, 'b', 'g');
    expect(second).toMatchObject({ ok: true, portId: 'ref' });
    if (!second.ok || !second.edge) throw new Error('expected an edge');
    expect(second.edge).toMatchObject({ source: 'b', target: 'g', targetHandle: 'in:ref:1' });
  });

  it('reports the wire it is about to replace', () => {
    const d = docOf(node('image', 'a'), node('image', 'b'), node('video.gen', 'v'));
    wire(d, 'a', 'v', 'first');
    wire(d, 'a', 'v', 'last');
    for (let i = 0; i < 9; i++) wire(d, 'a', 'v', 'ref');
    const r = connectToNode(d, 'b', 'v');
    expect(r).toMatchObject({ ok: true, portId: 'first', replaced: true });
    expect(r.ok && r.replacedEdge).toMatchObject({ source: 'a', target: 'v', targetHandle: 'in:first' });
  });
});
