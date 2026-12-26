// Wires: thin neutral beziers; amber and subtly animated while the target is generating.
// Pointer feedback is CSS-only. The canvas owns the wire context menu.

import { BaseEdge, getBezierPath, Position } from '@xyflow/react';
import type { EdgeProps } from '@xyflow/react';
import { useMemo } from 'react';
import { useRuns } from '../state/runs';
import { useGraph } from '../state/graph';
import { isStale } from '../../core/graph';

export function WireEdge({ id, target, sourceX, sourceY, targetX, targetY, selected }: EdgeProps) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition: Position.Right, targetPosition: Position.Left, curvature: 0.42 });
  const runId = useRuns((s) => s.nodeRun[target]);
  const runState = useRuns((s) => (runId ? (s.runs[runId]?.state ?? null) : null));
  const stale = useGraph((s) => {
    const doc = s.doc;
    const node = doc?.nodes.find((n) => n.id === target);
    return doc && node ? isStale(doc, node) : false;
  });
  const live = runState === 'running' || runState === 'queued';

  const style = useMemo(
    () => ({
      stroke: selected ? '#f2f2f2' : live ? '#f59e0b' : stale ? '#6f6248' : 'var(--color-wire)',
      strokeWidth: selected ? 2 : live ? 1.8 : 1.5,
      strokeDasharray: live ? '6 5' : undefined,
      animation: live ? 'tc-dash 0.9s linear infinite' : undefined,
    }),
    [selected, live, stale],
  );

  return (
    <>
      <BaseEdge id={id} path={path} style={style} />
      {live && (
        <circle pointerEvents="none" r={3.5} fill="#f59e0b">
          <animateMotion dur="2.4s" repeatCount="indefinite" path={path} />
        </circle>
      )}
    </>
  );
}
