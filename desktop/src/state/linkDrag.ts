// While a wire is being dragged: which node is under the pointer, and where the wire would land
// if it were let go there; plus which input ports on other cards can take this wire.

import { create } from 'zustand';
import type { NodeType } from '../../core/graph';

export interface LinkTarget {
  nodeId: string;
  /** Input port that would take the wire; null when the node cannot take it. */
  portId: string | null;
  /** That input already has a wire from another node, which this one would replace. */
  replace: boolean;
  ok: boolean;
  /** Why not, in plain words, when `ok` is false. */
  reason: string | null;
}

export interface ActiveWireDrag {
  from: 'source' | 'target';
  /** Node the wire was pulled from. */
  nodeId: string;
  nodeType: NodeType;
  /** For a drag from an input ring, the input port being wired. */
  portId: string | null;
}

interface LinkDragState {
  target: LinkTarget | null;
  drag: ActiveWireDrag | null;
  set(target: LinkTarget | null): void;
  setDrag(drag: ActiveWireDrag | null): void;
}

const same = (a: LinkTarget | null, b: LinkTarget | null): boolean =>
  a === b || (!!a && !!b && a.nodeId === b.nodeId && a.portId === b.portId && a.replace === b.replace && a.ok === b.ok && a.reason === b.reason);

const sameDrag = (a: ActiveWireDrag | null, b: ActiveWireDrag | null): boolean =>
  a === b || (!!a && !!b && a.from === b.from && a.nodeId === b.nodeId && a.nodeType === b.nodeType && a.portId === b.portId);

export const useLinkDrag = create<LinkDragState>((set) => ({
  target: null,
  drag: null,
  set: (target) => set((s) => (same(s.target, target) ? s : { target })),
  setDrag: (drag) => set((s) => (sameDrag(s.drag, drag) ? s : { drag })),
}));

/** What a dragged wire would do to node `id`; null while it is not the node under the pointer. */
export function useLinkTarget(id: string): LinkTarget | null {
  return useLinkDrag((s) => (s.target?.nodeId === id ? s.target : null));
}
