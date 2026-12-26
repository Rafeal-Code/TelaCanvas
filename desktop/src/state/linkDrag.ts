// While a wire is being dragged: which node is under the pointer, and where the wire would land
// if it were let go there. One tracker publishes it; only the node under the pointer listens.

import { create } from 'zustand';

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

interface LinkDragState {
  target: LinkTarget | null;
  set(target: LinkTarget | null): void;
}

const same = (a: LinkTarget | null, b: LinkTarget | null): boolean =>
  a === b || (!!a && !!b && a.nodeId === b.nodeId && a.portId === b.portId && a.replace === b.replace && a.ok === b.ok && a.reason === b.reason);

export const useLinkDrag = create<LinkDragState>((set) => ({
  target: null,
  set: (target) => set((s) => (same(s.target, target) ? s : { target })),
}));

/** What a dragged wire would do to node `id`; null while it is not the node under the pointer. */
export function useLinkTarget(id: string): LinkTarget | null {
  return useLinkDrag((s) => (s.target?.nodeId === id ? s.target : null));
}
