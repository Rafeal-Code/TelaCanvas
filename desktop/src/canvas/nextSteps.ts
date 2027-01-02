// "What can I do with this next?" — the shortcuts offered on a wire drop and on a node's toolbar.

import type { NodeType, NodeDataOf, Vec2 } from '../../core/graph';
import type { PortType } from '../../core/node-types';
import { outPort } from '../../core/node-types';
import { connect, type CanvasNode } from '../../core/graph';
import { useGraph } from '../state/graph';
import { useHost } from '../state/host';

export interface NextStep {
  id: string;
  label: string;
  type: NodeType | 'chain-next';
  port: string;
}

export const NEXT_STEPS: Record<'image' | 'video' | 'text' | 'media' | 'audio', NextStep[]> = {
  image: [
    { id: 'latent', label: '潜空间首镜', type: 'latent', port: 'first' },
    { id: 'vfirst', label: '当首帧，生成视频', type: 'video.gen', port: 'first' },
    { id: 'vref', label: '当参考，生成视频', type: 'video.gen', port: 'ref' },
    { id: 'igen', label: '参考它再生一张图', type: 'image.gen', port: 'ref' },
    { id: 'inpaint', label: '局部重绘', type: 'inpaint', port: 'canvas' },
    { id: 'upscale', label: '高清放大', type: 'upscale', port: 'clip' },
    { id: 'swap', label: '当角色图，去替换人物', type: 'swap', port: 'role' },
    { id: 'swapbg', label: '当背景图，换掉视频的背景', type: 'swap', port: 'bg' },
  ],
  video: [
    { id: 'decodeAV', label: '连续解码', type: 'decodeAV', port: 'clip' },
    { id: 'continueAV', label: '无损续拍', type: 'continueAV', port: 'clip' },
    { id: 'chain', label: '抽出尾帧，接着生成下一镜', type: 'chain-next', port: 'clip' },
    { id: 'trim', label: '截取其中一段', type: 'trim', port: 'clip' },
    { id: 'frame', label: '抽一帧出来', type: 'frame', port: 'clip' },
    { id: 'extend', label: '延长这段视频', type: 'extend', port: 'clip' },
    { id: 'dub', label: '给视频配音', type: 'dub', port: 'clip' },
    { id: 'upscale', label: '高清放大', type: 'upscale', port: 'clip' },
    { id: 'swap', label: '替换视频里的人物', type: 'swap', port: 'guide' },
    { id: 'edit', label: '加入拼接成片', type: 'edit', port: 'clip' },
  ],
  text: [
    { id: 'igen', label: '按这段文字生图', type: 'image.gen', port: 'prompt' },
    { id: 'vgen', label: '按这段文字生成视频', type: 'video.gen', port: 'prompt' },
    { id: 'dub', label: '给视频配这段台词', type: 'dub', port: 'prompt' },
    { id: 'extend', label: '按这段文字延长视频', type: 'extend', port: 'prompt' },
  ],
  media: [
    { id: 'vfirst', label: '当首帧，生成视频', type: 'video.gen', port: 'first' },
    { id: 'chain', label: '抽出尾帧，接着生成下一镜', type: 'chain-next', port: 'clip' },
    { id: 'trim', label: '截取其中一段', type: 'trim', port: 'clip' },
    { id: 'frame', label: '抽一帧出来', type: 'frame', port: 'clip' },
    { id: 'upscale', label: '再放大一次', type: 'upscale', port: 'clip' },
    { id: 'edit', label: '加入拼接成片', type: 'edit', port: 'clip' },
  ],
  audio: [],
};

export function outputTypeOf(type: NodeType): PortType {
  return outPort(type).type;
}

export function stepsFor(sourceType: NodeType): NextStep[] {
  const steps = NEXT_STEPS[outputTypeOf(sourceType)] ?? [];
  if (sourceType === 'continueAV') return steps.map(s => s.type === 'decodeAV'
    ? { ...s, id: 'decodeChain', label: '从首镜到这里，连续解码' } : s);
  if (sourceType === 'latent') return steps;
  return steps.filter(s => s.type !== 'continueAV' && s.type !== 'decodeAV');
}

function nodeWidth(node: CanvasNode | undefined, fallback: number): number {
  const w = (node as { width?: number } | undefined)?.width;
  return w && w > 0 ? w : fallback;
}

/**
 * Create a node wired to `sourceId`'s output. `at` overrides the default
 * "just to the right of the source" position.
 */
export function addConnected(sourceId: string, type: NodeType, portId: string, at?: Vec2 | null, group?: string): CanvasNode | null {
  const g = useGraph.getState();
  const source = g.doc?.nodes.find((n) => n.id === sourceId);
  if (!source) return null;
  const fallback = source.type === 'text' ? 250 : source.type === 'image' || source.type === 'video' ? 320 : 440;
  const position = at ?? { x: source.position.x + nodeWidth(source, fallback) + 96, y: source.position.y };
  const created = g.addConnected(type, position, sourceId, portId, group);
  if (!created.ok) {
    useHost.getState().toast(created.reason, 'error');
    return null;
  }
  g.setSelected(created.node.id);
  return created.node;
}

/** Rough widths of the node kinds, used to place a new node so that it clears a drop point. */
const NODE_WIDTH: Partial<Record<NodeType, number>> = { text: 250, image: 320, video: 320 };

export function nodeWidthGuess(type: NodeType): number {
  return NODE_WIDTH[type] ?? 440;
}

/**
 * Create a node whose output feeds `targetId`'s input `portId` (the wire was pulled from that
 * input ring and let go on empty canvas). `at` is the new node's top-left corner.
 */
export function addFeeding(targetId: string, portId: string, handleId: string | null, type: NodeType, at: Vec2, init?: Partial<NodeDataOf<NodeType>>): CanvasNode | null {
  const g = useGraph.getState();
  const created = g.addFeeding(type, at, targetId, portId, handleId, init);
  if (!created.ok) {
    useHost.getState().toast(created.reason, 'error');
    return null;
  }
  g.setSelected(created.node.id);
  return created.node;
}

/** "镜头 3" following "镜头 2"; anything else keeps the plain type label. */
function nextTitle(title: string): string {
  const m = /^(.*?)(\d+)$/.exec(title.trim());
  return m ? `${m[1]}${Number(m[2]) + 1}` : '';
}

/** Run a shortcut; returns the last node it created. Both pieces of a two-node shortcut undo together. */
export function applyNextStep(sourceId: string, step: NextStep, at?: Vec2 | null): CanvasNode | null {
  if (step.id === 'decodeChain') {
    const g = useGraph.getState();
    const doc = g.doc;
    if (!doc) return null;
    const chain = [sourceId];
    while (doc.nodes.find(n => n.id === chain[0])?.type === 'continueAV') {
      const prev = doc.edges.find(e => e.target === chain[0] && e.targetHandle === 'in:clip')?.source;
      if (!prev || chain.includes(prev)) break;
      chain.unshift(prev);
    }
    if (chain.length > 20) {
      useHost.getState().toast('连续解码一次最多 20 段','error');
      return null;
    }
    const group = 'decode:'+Date.now();
    const src = doc.nodes.find(n => n.id === sourceId);
    const decoder = addConnected(chain[0], 'decodeAV', 'clip', at ?? {x:(src?.position.x ?? 0)+536,y:src?.position.y ?? 0}, group);
    if (!decoder) return null;
    g.mutate(graph => {
      const edges = [...graph.edges];
      for (const id of chain.slice(1)) {
        const result = connect({...doc,nodes:graph.nodes,edges},id,decoder.id,'clip');
        if (result.ok) edges.push(result.edge);
      }
      return {nodes:graph.nodes,edges};
    },{group});
    return decoder;
  }
  if (step.type !== 'chain-next') return addConnected(sourceId, step.type, step.port, at);
  const source = useGraph.getState().doc?.nodes.find((n) => n.id === sourceId);
  const group = `next:${sourceId}:${Date.now()}`;
  const frame = addConnected(sourceId, 'frame', 'clip', at, group);
  if (!frame) return null;
  const next = addConnected(frame.id, 'video.gen', 'first', null, group);
  if (next) {
    useGraph.getState().updateNodeData(next.id, { title: nextTitle(source?.data.title ?? '') }, { history: false });
    return next;
  }
  return frame;
}
