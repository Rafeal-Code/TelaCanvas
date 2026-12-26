// Script lines -> a row of video nodes on the canvas.

import type { CanvasEdge, CanvasNode, NodeDataOf, NodeType, Vec2 } from '../../core/graph';
import { createNode } from '../../core/graph';
import type { ScriptShot } from '../../core/scriptShots';

const NODE_W = 440;
const GAP = 96;
/** Room for a video node with a finished result in it, so rows never grow into each other. */
const ROW_H = 720;

function withData<T extends NodeType>(node: CanvasNode, patch: Partial<NodeDataOf<T>>): CanvasNode {
  return { ...node, data: { ...node.data, ...patch } } as CanvasNode;
}

/**
 * One video node per shot, left to right, wrapping every `perRow` shots. With `chain`, a
 * "抽帧（尾帧）" node sits between consecutive shots so shot n+1 starts from the last frame of shot n.
 */
export function buildShotNodes(shots: ScriptShot[], origin: Vec2, chain: boolean, perRow = chain ? 2 : 3): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  const cell = NODE_W + GAP + (chain ? NODE_W + GAP : 0);
  let n = 0;
  const made = shots.map((shot, i) => {
    const x = origin.x + (i % perRow) * cell;
    const y = origin.y + Math.floor(i / perRow) * ROW_H;
    // "auto" follows the wiring: the first shot starts as text-to-video and turns into a
    // first-frame job as soon as a picture (or the previous shot's last frame) is connected.
    const video = withData<'video.gen'>(createNode('video.gen', { x, y }), {
      title: `镜头 ${i + 1}`,
      prompt: shot.prompt,
      seconds: shot.seconds,
      mode: 'auto',
    });
    nodes.push(video);
    let tail: CanvasNode | null = null;
    if (chain && i < shots.length - 1) {
      tail = withData<'frame'>(createNode('frame', { x: x + NODE_W + GAP, y }), { title: `镜头 ${i + 1} 尾帧`, position: 'last' });
      nodes.push(tail);
      edges.push({ id: `e_script_${n++}`, source: video.id, sourceHandle: 'out', target: tail.id, targetHandle: 'in:clip' });
    }
    return { video, tail };
  });
  for (let i = 1; i < made.length; i++) {
    const from = made[i - 1].tail ?? made[i - 1].video;
    edges.push({ id: `e_script_${n++}`, source: from.id, sourceHandle: 'out', target: made[i].video.id, targetHandle: 'in:first' });
  }
  return { nodes, edges };
}
