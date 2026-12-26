// Wires: thin neutral beziers; amber and subtly animated while the target is generating.
// Hovering a wire puts a small cross under the pointer; one click takes the connection apart.
// A selected wire keeps its cross, at the wire's middle.

import { BaseEdge, EdgeLabelRenderer, getBezierPath, Position } from '@xyflow/react';
import type { EdgeProps } from '@xyflow/react';
import { X } from 'lucide-react';
import { useMemo } from 'react';
import { create } from 'zustand';
import { useRuns } from '../state/runs';
import { useGraph } from '../state/graph';
import { isStale } from '../../core/graph';

export type WireEdgeData = Record<string, never>;
export type FlowPoint = { x: number; y: number };

/** The wire under the pointer, where (flow coordinates), and the canvas zoom; driven from the canvas. */
const useEdgeHover = create<{ id: string | null; at: FlowPoint | null; zoom: number }>(() => ({ id: null, at: null, zoom: 1 }));

let leaveTimer: ReturnType<typeof setTimeout> | null = null;

/** The pointer arrived on wire `id`, at `at` when known: show the cross there. */
export function hoverEdge(id: string, at?: FlowPoint | null, zoom?: number): void {
  if (leaveTimer) clearTimeout(leaveTimer);
  leaveTimer = null;
  const now = useEdgeHover.getState();
  const next = { id, at: at === undefined ? now.at : at, zoom: zoom ?? now.zoom };
  if (now.id !== next.id || now.at !== next.at || now.zoom !== next.zoom) useEdgeHover.setState(next);
}

/** The canvas moved or zoomed: the cross is scaled to stay the same size on screen. */
export function setEdgeZoom(zoom: number): void {
  const now = useEdgeHover.getState();
  if (now.id !== null && now.zoom !== zoom) useEdgeHover.setState({ zoom });
}

/**
 * The pointer left wire `id`: hide its cross unless it arrives back within a moment. The cross sits
 * under the pointer, so stepping from the wire's line onto the cross is no step at all.
 */
export function unhoverEdge(id: string): void {
  if (leaveTimer) clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => {
    leaveTimer = null;
    if (useEdgeHover.getState().id === id) useEdgeHover.setState({ id: null, at: null });
  }, 220);
}

export function WireEdge({ id, target, sourceX, sourceY, targetX, targetY, selected }: EdgeProps) {
  const [path, midX, midY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition: Position.Right, targetPosition: Position.Left, curvature: 0.42 });
  const runId = useRuns((s) => s.nodeRun[target]);
  const runState = useRuns((s) => (runId ? (s.runs[runId]?.state ?? null) : null));
  const stale = useGraph((s) => {
    const doc = s.doc;
    const node = doc?.nodes.find((n) => n.id === target);
    return doc && node ? isStale(doc, node) : false;
  });
  // undefined while this wire is not the hovered one; the point (or null) while it is.
  const hoverAt = useEdgeHover((s) => (s.id === id ? s.at : undefined));
  const zoom = useEdgeHover((s) => s.zoom);
  const live = runState === 'running' || runState === 'queued';

  const style = useMemo(
    () => ({
      stroke: selected ? '#f2f2f2' : hoverAt !== undefined ? '#bdbdbd' : live ? '#f59e0b' : stale ? '#6f6248' : '#555555',
      strokeWidth: selected ? 2 : live ? 1.8 : 1.5,
      strokeDasharray: live ? '6 5' : undefined,
      animation: live ? 'tc-dash 0.9s linear infinite' : undefined,
    }),
    [selected, hoverAt !== undefined, live, stale],
  );

  const cut: FlowPoint | null = hoverAt !== undefined ? (hoverAt ?? { x: midX, y: midY }) : selected ? { x: midX, y: midY } : null;

  return (
    <>
      <BaseEdge id={id} path={path} style={style} />
      {live && (
        <circle r={3.5} fill="#f59e0b">
          <animateMotion dur="2.4s" repeatCount="indefinite" path={path} />
        </circle>
      )}
      {cut && (
        <EdgeLabelRenderer>
          <button
            type="button"
            data-testid="wire-cut"
            aria-label="断开这条连线"
            title="断开这条连线"
            className="nodrag nopan pointer-events-auto absolute grid h-6 w-6 place-items-center rounded-full bg-ink-1 text-fg-2 shadow-panel ring-1 ring-line hover:bg-ink-4 hover:text-fg"
            style={{ transform: `translate(${cut.x}px, ${cut.y}px) translate(-50%, -50%) scale(${1 / (zoom || 1)})` }}
            onMouseEnter={() => hoverEdge(id)}
            onMouseLeave={() => unhoverEdge(id)}
            onClick={() => useGraph.getState().removeEdges([id])}
          >
            <X size={13} strokeWidth={2.2} />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
