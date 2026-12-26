// Fitting nodes into view while respecting the floating panels, so nothing important
// ends up hidden underneath them.

import type { ReactFlowInstance } from '@xyflow/react';
import { useGraph } from '../state/graph';
import { useShell } from '../state/shell';

/** Height of the top bar and of the zoom bar plus a little air. */
export const SHELL_INSETS = { top: 76, bottom: 76 };
const LEFT_RAIL = 84;
const LEFT_PANEL = 318 + 16;
const RIGHT_PANEL = 300 + 32;

/** Width the panels cover on each side right now. */
export function panelInsets(): { left: number; right: number } {
  const shell = useShell.getState();
  const left = LEFT_RAIL + (shell.leftOpen ? LEFT_PANEL : 0);
  // The parameter card only exists while a node is selected.
  const right = shell.inspectorOpen && useGraph.getState().selectedIds.length > 0 ? RIGHT_PANEL : 24;
  return { left, right };
}

export interface FitOptions {
  duration?: number;
  maxZoom?: number;
  /** Extra air around the nodes, in pixels. */
  padding?: number;
}

/** Fit the given nodes (or all of them) into the part of the window the panels leave free. */
export function fitToNodes(rf: ReactFlowInstance, ids?: string[], opts: FitOptions = {}): Promise<boolean> {
  const { left, right } = panelInsets();
  const air = opts.padding ?? 24;
  const px = (n: number): `${number}px` => `${n + air}px`;
  return rf.fitView({
    ...(ids ? { nodes: ids.map((id) => ({ id })) } : {}),
    padding: { top: px(SHELL_INSETS.top), bottom: px(SHELL_INSETS.bottom), left: px(left), right: px(right) },
    minZoom: 0.08,
    maxZoom: opts.maxZoom ?? 1,
    duration: opts.duration ?? 300,
  });
}

/**
 * Fit once the nodes have a size. A node reports its size a frame or two after it mounts, and
 * a fit that runs before that leaves it out, so this waits (briefly) for every node to be measured.
 */
export function fitWhenMeasured(rf: ReactFlowInstance, ids?: string[], opts: FitOptions = {}): void {
  const startedAt = performance.now();
  const timer = setInterval(() => {
    const wanted = ids ? rf.getNodes().filter((n) => ids.includes(n.id)) : rf.getNodes();
    const measured = wanted.every((n) => !!rf.getInternalNode(n.id)?.measured.width);
    if (!measured && performance.now() - startedAt <= 2000) return;
    clearInterval(timer);
    void fitToNodes(rf, ids, opts);
  }, 40);
}
