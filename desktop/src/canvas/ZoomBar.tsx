// Bottom-centre pill: zoom, fit, undo/redo (Updream's zoom bar).

import { useReactFlow, useViewport } from '@xyflow/react';
import { Map, Maximize2, Redo2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { IconButton } from '../components/ui';
import { useGraph } from '../state/graph';
import { fitToNodes } from './fit';

export function ZoomBar({ map, toggleMap }: { map: boolean; toggleMap: () => void }) {
  const { zoom } = useViewport();
  const rf = useReactFlow();
  const canUndo = useGraph((s) => s.past.length > 0);
  const canRedo = useGraph((s) => s.future.length > 0);
  const zoomTo = (next: number) => rf.zoomTo(Math.min(2.5, Math.max(0.08, next)), { duration: 150 });
  return (
    <div className="absolute bottom-4 left-1/2 z-30 flex h-[46px] -translate-x-1/2 items-center gap-0.5 rounded-full bg-ink-1 px-1.5 text-fg-2 shadow-panel ring-1 ring-white/5" data-testid="zoom-bar">
      <IconButton label="缩小" onClick={() => zoomTo(zoom / 1.2)}>
        <ZoomOut size={17} />
      </IconButton>
      <button type="button" onClick={() => void rf.zoomTo(1, { duration: 150 })} className="h-8 w-14 rounded-full text-[12px] tabular-nums hover:bg-ink-4" title="回到 100%">
        {Math.round(zoom * 100)}%
      </button>
      <IconButton label="放大" onClick={() => zoomTo(zoom * 1.2)}>
        <ZoomIn size={17} />
      </IconButton>
      <span className="mx-1 h-5 w-px bg-white/10" />
      <IconButton label="适应屏幕 (F)" onClick={() => void fitToNodes(rf)}>
        <Maximize2 size={17} />
      </IconButton>
      <span className="mx-1 h-5 w-px bg-white/10" />
      <IconButton label={map ? '隐藏小地图' : '显示小地图'} onClick={toggleMap}>
        <Map size={17} className={map ? 'text-amber' : ''} />
      </IconButton>
      <IconButton label="撤销 (Ctrl+Z)" onClick={() => useGraph.getState().undo()} disabled={!canUndo}>
        <Undo2 size={17} />
      </IconButton>
      <IconButton label="重做 (Ctrl+Shift+Z)" onClick={() => useGraph.getState().redo()} disabled={!canRedo}>
        <Redo2 size={17} />
      </IconButton>
    </div>
  );
}
