import { create } from 'zustand';

/**
 * Single source of truth for which wire is under the pointer.
 * Updated by FlowCanvas's pointer-position tracker (never left stale by a missed mouseleave),
 * read by both WireEdge and FlowCanvas so stroke, label pill and other-wire fade always agree.
 */
export const useWireHover = create<{ id: string | null; set: (id: string | null) => void }>((set) => ({
  id: null,
  set: (id) => set((s) => (s.id === id ? s : { id })),
}));
