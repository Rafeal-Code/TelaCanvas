// Bottom-centre glass pill: zoom, fit, tidy, marquee/pan, snap-to-grid, map, undo/redo.

import { useEffect, useState } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { BoxSelect, Grid3X3, Hand, LayoutGrid, Map, Maximize2, Redo2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { IconButton } from '../components/ui';
import { useGraph } from '../state/graph';
import { useShell } from '../state/shell';
import { fitToNodes } from './fit';

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return narrow;
}

export function ZoomBar({
  map,
  toggleMap,
  snap,
  onToggleSnap,
  onTidy,
}: {
  map: boolean;
  toggleMap: () => void;
  snap: boolean;
  onToggleSnap: () => void;
  onTidy: () => void;
}) {
  const { zoom } = useViewport();
  const rf = useReactFlow();
  const narrow = useNarrow();
  const panMode = useShell((s) => s.panMode);
  const canUndo = useGraph((s) => s.past.length > 0);
  const canRedo = useGraph((s) => s.future.length > 0);
  const zoomTo = (next: number) => rf.zoomTo(Math.min(2.5, Math.max(0.08, next)), { duration: 150 });
  return (
    <div
      className="tc-panel absolute bottom-4 left-1/2 z-30 flex h-[46px] -translate-x-1/2 items-center gap-0.5 rounded-full px-1.5 text-fg-2"
      data-testid="zoom-bar"
    >
      <IconButton label="缩小" onClick={() => zoomTo(zoom / 1.2)}>
        <ZoomOut size={17} />
      </IconButton>
      <button type="button" onClick={() => void rf.zoomTo(1, { duration: 150 })} className="h-8 w-13 shrink-0 rounded-full text-[12px] tabular-nums hover:bg-ink-4" title="回到 100%">
        {Math.round(zoom * 100)}%
      </button>
      <IconButton label="放大" onClick={() => zoomTo(zoom * 1.2)}>
        <ZoomIn size={17} />
      </IconButton>
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      <IconButton label="适应屏幕 (F)" onClick={() => void fitToNodes(rf)}>
        <Maximize2 size={17} />
      </IconButton>
      <IconButton label="一键整理画布" onClick={onTidy}>
        <LayoutGrid size={17} />
      </IconButton>
      <IconButton
        label={panMode === 'marquee' ? '当前：左键框选（点击切换为平移）' : '当前：左键平移（点击切换为框选）'}
        active={panMode === 'marquee'}
        onClick={() => useShell.getState().set({ panMode: panMode === 'marquee' ? 'pan' : 'marquee' })}
      >
        {panMode === 'marquee' ? <BoxSelect size={17} className="text-amber" /> : <Hand size={17} />}
      </IconButton>
      {!narrow && (
        <IconButton label={snap ? '对齐网格：已开启（按住 Alt 临时关闭）' : '对齐网格：已关闭（点击开启）'} active={snap} onClick={onToggleSnap}>
          <Grid3X3 size={17} className={snap ? 'text-amber' : ''} />
        </IconButton>
      )}
      {!narrow && <span className="mx-1 h-5 w-px shrink-0 bg-line" />}
      {!narrow && (
        <IconButton label={map ? '隐藏小地图' : '显示小地图'} onClick={toggleMap}>
          <Map size={17} className={map ? 'text-amber' : ''} />
        </IconButton>
      )}
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      <IconButton label="撤销 (Ctrl+Z)" onClick={() => useGraph.getState().undo()} disabled={!canUndo}>
        <Undo2 size={17} />
      </IconButton>
      <IconButton label="重做 (Ctrl+Shift+Z)" onClick={() => useGraph.getState().redo()} disabled={!canRedo}>
        <Redo2 size={17} />
      </IconButton>
    </div>
  );
}
