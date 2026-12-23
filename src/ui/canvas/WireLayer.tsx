// The svg wire layer of the canvas. Its own component so a drag re-renders only the paths, not
// every card; the geometry comes from geometry.ts, the live pointer state from viewport.ts.
import type { Episode, Project } from '../../core/types';
import { S } from '../state/store';
import { computeWires } from './geometry';
import { dragLive, gesture, hoveredNode, rendered, resizeLive } from './viewport';

export function WireLayer({ project, ep }: { project: Project; ep: Episode }) {
  // the wires of the selected cards are lit; with a selection on the canvas every other wire steps back
  const focus = S.selection.value;
  const hover = hoveredNode.value;
  // wires anchor to the painted card (compact at far zoom); layout / fit use the stable expanded sizes
  const wires = computeWires(project, ep, { gesture: gesture.value, live: dragLive.value, resize: resizeLive.value, measured: rendered.value, focus });
  // 默认只画「场次↔场次」「场次→分镜」；人物/地点/素材引用线仅在关联节点被悬停或选中时画出
  const visible = wires.filter((w) => {
    if (w.cls !== 'is-ref') return true;
    if (w.lit) return true;
    return hover != null && (w.from === hover || w.to === hover);
  });
  return (
    <svg class="wires">
      {visible.map((w) => {
        const hoverOnly = w.cls === 'is-ref' && !w.lit;
        return (
          <path
            key={w.key}
            class={`wire ${w.cls}${w.lit ? ' is-lit' : ''}${hoverOnly ? ' is-hover' : ''}${focus.length && !w.lit && !hoverOnly ? ' is-dim' : ''}`}
            d={w.d}
          />
        );
      })}
    </svg>
  );
}
