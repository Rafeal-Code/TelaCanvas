// Fitting nodes into view while respecting the floating panels, so nothing important
// ends up hidden underneath them.

import type { ReactFlowInstance } from '@xyflow/react';
import type { Box } from './place';
import { useGraph } from '../state/graph';
import { useShell } from '../state/shell';

/** Height of the top bar and of the zoom bar plus a little air. */
export const SHELL_INSETS = { get top() { return typeof window !== 'undefined' && innerWidth < 640 ? 128 : 76; }, bottom: 76 };
const LEFT_RAIL = 84;
const LEFT_PANEL = 318 + 16;
const RIGHT_PANEL = 300 + 32;

/** Width the panels cover on each side right now. */
export function panelInsets(): { left: number; right: number } {
  const shell = useShell.getState();
  if (typeof window !== 'undefined' && innerWidth < 880) return { left: innerWidth < 640 ? 12 : LEFT_RAIL, right: 12 };
  const left = LEFT_RAIL + (shell.leftOpen ? (shell.leftTab==='assets' && typeof window!=='undefined' && innerWidth>=1200 ? 420 : LEFT_PANEL) : 0);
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

/** Until when a fit is playing (or waiting for nodes to get a size); a slide-into-view must not cut across it. */
let fittingUntil = 0;

export function isFitting(): boolean {
  return performance.now() < fittingUntil;
}

/** Fit the given nodes (or all of them) into the part of the window the panels leave free. */
export function fitToNodes(rf: ReactFlowInstance, ids?: string[], opts: FitOptions = {}): Promise<boolean> {
  const { left, right } = panelInsets();
  const air = opts.padding ?? (typeof window !== 'undefined' && innerWidth < 640 ? 8 : 24);
  const px = (n: number): `${number}px` => `${n + air}px`;
  fittingUntil = performance.now() + (opts.duration ?? 300) + 150;
  return rf.fitView({
    ...(ids ? { nodes: ids.map((id) => ({ id })) } : {}),
    padding: { top: px(SHELL_INSETS.top + (useGraph.getState().selectedIds.length === 1 ? 40 : 0)), bottom: px(SHELL_INSETS.bottom), left: px(left), right: px(right) },
    minZoom: 0.08,
    maxZoom: opts.maxZoom ?? 1,
    duration: opts.duration ?? 300,
  });
}

/**
 * Fit once the nodes have a size. A node reports its size a frame or two after it mounts, and
 * a fit that runs before that leaves it out, so this waits (briefly) for every node to be measured.
 * The nodes come from the document, not from React Flow: React Flow only learns of a node that
 * was just added a render later, and fitting that stale list left the new nodes off-screen.
 */
export function fitWhenMeasured(rf: ReactFlowInstance, ids?: string[], opts: FitOptions = {}): void {
  const project = useGraph.getState().doc?.id;
  const wanted = ids ?? useGraph.getState().doc?.nodes.map((n) => n.id) ?? [];
  if (!wanted.length) return;
  const duration = opts.duration ?? 300;
  fittingUntil = performance.now() + MEASURE_WAIT_MS + duration + 150;
  const startedAt = performance.now();
  const timer = setInterval(() => {
    if (useGraph.getState().doc?.id !== project) { clearInterval(timer); return; }
    const measured = wanted.every((id) => !!rf.getInternalNode(id)?.measured.width);
    if (!measured && performance.now() - startedAt <= MEASURE_WAIT_MS) return;
    clearInterval(timer);
    void fitToNodes(rf, wanted, opts);
  }, 40);
}

/** How long to wait for nodes to report a size before fitting anyway. */
const MEASURE_WAIT_MS = 2000;

/** The part of the canvas that is on screen right now, clear of the panels, in flow coordinates. */
export function visibleArea(rf: ReactFlowInstance): Box | null {
  const el = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.react-flow');
  const vp = rf.getViewport();
  if (!el || !vp.zoom) return null;
  const r = el.getBoundingClientRect();
  const { left, right } = panelInsets();
  return {
    x: (left - vp.x) / vp.zoom,
    y: (SHELL_INSETS.top - vp.y) / vp.zoom,
    w: (r.width - left - right) / vp.zoom,
    h: (r.height - SHELL_INSETS.top - SHELL_INSETS.bottom) / vp.zoom,
  };
}
