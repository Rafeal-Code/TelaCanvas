// The svg wire layer of the canvas. Its own component so a drag re-renders only the paths, not
// every card; the geometry comes from geometry.ts, the live pointer state from viewport.ts.
import type { Episode, Project } from '../../core/types';
import { computeWires } from './geometry';
import { dragLive, gesture, measured, resizeLive } from './viewport';

export function WireLayer({ project, ep }: { project: Project; ep: Episode }) {
  const wires = computeWires(project, ep, { gesture: gesture.value, live: dragLive.value, resize: resizeLive.value, measured: measured.value });
  return (
    <svg class="wires">
      {wires.map((w) => (
        <path key={w.key} class={`wire ${w.cls}`} d={w.d} stroke={w.color} />
      ))}
    </svg>
  );
}
