// Wires: colour-coded by what flows through them (prompt / image / video / audio),
// amber and animated while the target is generating. Hovering a wire lights its label;
// unrelated wires and nodes are dimmed by FlowCanvas. Deleting stays as before (select or right-click).

import { BaseEdge, EdgeLabelRenderer, getBezierPath, Position } from '@xyflow/react';
import type { EdgeProps } from '@xyflow/react';
import { useMemo } from 'react';
import { useRuns } from '../state/runs';
import { useGraph } from '../state/graph';
import { useLinkDrag } from '../state/linkDrag';
import { useWireHover } from '../state/wireHover';
import { isStale } from '../../core/graph';
import type { PortType } from '../../core/node-types';
import { wireColorVar } from './handles';

export function WireEdge({ id, target, sourceX, sourceY, targetX, targetY, selected, data }: EdgeProps) {
  const pointerOnWire = useWireHover((s) => s.id === id);
  const wiring = useLinkDrag((s) => Boolean(s.drag));
  const hovered = pointerOnWire && !wiring;
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition: Position.Right, targetPosition: Position.Left, curvature: 0.42 });
  const runId = useRuns((s) => s.nodeRun[target]);
  const runState = useRuns((s) => (runId ? (s.runs[runId]?.state ?? null) : null));
  const stale = useGraph((s) => {
    const doc = s.doc;
    const node = doc?.nodes.find((n) => n.id === target);
    return doc && node ? isStale(doc, node) : false;
  });
  const live = runState === 'running' || runState === 'queued';
  const meta = (data ?? {}) as { portType?: PortType; portLabel?: string };
  const portType = meta.portType ?? 'media';
  const label = meta.portLabel ?? '';

  const color = useMemo(() => {
    if (live) return '#f59e0b';
    if (stale) return 'var(--color-wire)';
    return wireColorVar(portType);
  }, [live, stale, portType]);

  const strokeStyle = useMemo(
    () => ({
      stroke: color,
      strokeWidth: selected ? 2.5 : live ? 2.1 : hovered ? 2.3 : 1.8,
      strokeOpacity: selected || live || hovered ? 1 : 0.88,
      strokeDasharray: live ? '6 5' : undefined,
      animation: live ? 'tc-dash 0.9s linear infinite' : undefined,
    }),
    [color, selected, live, hovered],
  );

  return (
    <>
      <g>
        <BaseEdge id={id} path={path} style={strokeStyle} interactionWidth={20} />
      </g>
      {live && (
        <circle pointerEvents="none" r={3.5} fill="#f59e0b">
          <animateMotion dur="2.4s" repeatCount="indefinite" path={path} />
        </circle>
      )}
      {(hovered || selected) && label && (
        <EdgeLabelRenderer>
          <div className="tc-wire-label pointer-events-none nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}>
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
