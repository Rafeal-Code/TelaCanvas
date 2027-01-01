import type { Edge, Node, NodeProps } from '@xyflow/react';
import type { CanvasEdge, CanvasNode, NodeDataOf, NodeType } from '../../core/graph';
import { isMultiPort, parseInHandle, portById } from '../../core/node-types';
import type { PortType } from '../../core/node-types';

/** React Flow's default props for custom nodes (data is `Record<string, unknown>`; cast with `nodeData`). */
export type FlowNodeProps = NodeProps;
export type FlowNode = Node;
export type FlowEdge = Edge;

// React Flow keeps its own bookkeeping on the objects it is given (selection, sizes).
// The variants are cached so a node that did not change keeps its object identity and is not re-rendered.
const nodeVariants = new WeakMap<CanvasNode, { on: FlowNode; off: FlowNode }>();

// React Flow hides a node until it has measured it. An edited node is a new object, so the size
// React Flow last reported for it travels along: otherwise the node blinks hidden for a moment on
// every keystroke, and a key that lands in that moment is dropped (the browser will not type into
// a hidden field, focused or not).
const nodeSizes = new Map<string, { width: number; height: number }>();

/** React Flow reports a node's size among its changes; it is kept for the node's next object. */
export function rememberNodeSize(id: string, size: { width: number; height: number } | null | undefined): void {
  if (size) nodeSizes.set(id, size);
  else nodeSizes.delete(id);
}

function flowNodeOf(node: CanvasNode, selected: boolean): FlowNode {
  let pair = nodeVariants.get(node);
  if (!pair) {
    const measured = nodeSizes.get(node.id);
    const base = (measured ? { ...node, measured } : node) as FlowNode;
    pair = { on: { ...base, selected: true }, off: { ...base, selected: false } };
    nodeVariants.set(node, pair);
  }
  return selected ? pair.on : pair.off;
}

/** Document nodes as React Flow sees them, with the selection overlay applied. */
export function toFlowNodes(nodes: CanvasNode[], selectedIds: readonly string[] = []): FlowNode[] {
  if (!selectedIds.length) return nodes as unknown as FlowNode[];
  const picked = new Set(selectedIds);
  const shown = nodes.map((n) => flowNodeOf(n, picked.has(n.id)));
  // A size belongs to a node; one that is gone from the document takes it along.
  if (nodeSizes.size) {
    const live = new Set(nodes.map((n) => n.id));
    for (const id of nodeSizes.keys()) if (!live.has(id)) nodeSizes.delete(id);
  }
  return shown;
}

const edgeVariants = new WeakMap<CanvasEdge, { on: FlowEdge; off: FlowEdge }>();

/**
 * A multi-input port keeps its slot number in the document ("in:ref:2") but has a
 * single anchor on the node, so every wire into it is drawn to that anchor.
 */
function anchorOf(handle: string | null | undefined, target: CanvasNode | undefined): string | undefined {
  if (!handle) return undefined;
  const m = /^in:([a-z]+):\d+$/.exec(handle);
  return m && target && isMultiPort(target.type, m[1]) ? `in:${m[1]}` : handle;
}

function flowEdgeOf(edge: CanvasEdge, target: CanvasNode | undefined, selected: boolean): FlowEdge {
  let pair = edgeVariants.get(edge);
  if (!pair) {
    const parsed = edge.targetHandle ? parseInHandle(edge.targetHandle) : null;
    const spec = target && parsed ? portById(target.type, parsed.portId) : undefined;
    const portType: PortType = spec?.type ?? 'media';
    const base = {
      id: edge.id,
      type: 'wire',
      source: edge.source,
      sourceHandle: edge.sourceHandle ?? 'out',
      target: edge.target,
      targetHandle: anchorOf(edge.targetHandle, target),
      interactionWidth: 20,
      data: { portType, portLabel: spec?.label ?? '' },
    };
    pair = { on: { ...base, selected: true }, off: { ...base, selected: false } };
    edgeVariants.set(edge, pair);
  }
  return selected ? pair.on : pair.off;
}

/** Document wires as React Flow sees them, with the selection overlay applied. `nodes` supplies each target's type. */
export function toFlowEdges(edges: CanvasEdge[], nodes: readonly CanvasNode[], selectedIds: readonly string[] = []): FlowEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const picked = new Set(selectedIds);
  return edges.map((e) => flowEdgeOf(e, byId.get(e.target), picked.has(e.id)));
}

/** The node's data, typed for the node type it declares. */
export function nodeData<T extends NodeType>(data: Record<string, unknown>, _type: T): NodeDataOf<T> {
  return data as unknown as NodeDataOf<T>;
}

/** Drag payload for library items dragged onto the canvas. */
export const DRAG_MEDIA = 'application/x-telacanvas-media';
/** Its label, so the node made from it carries the name the library showed. */
export const DRAG_MEDIA_LABEL = 'application/x-telacanvas-media-label';
