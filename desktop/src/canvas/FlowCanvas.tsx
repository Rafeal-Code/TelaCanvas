// The infinite canvas: wires, drops, context menus, keyboard, zoom.

import { Background, BackgroundVariant, MiniMap, ReactFlow, ViewportPortal, useConnection, useReactFlow } from '@xyflow/react';
import { LeftRail } from '../panels/Chrome';
import { ClipboardPaste, Film, Image as ImageIcon, LayoutGrid, Maximize2 } from 'lucide-react';
import type { FinalConnectionState, OnConnectStartParams, OnEdgesChange, OnNodesChange } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { NodeType } from '../../core/graph';
import { toggleFavorite } from '../state/favorites';
import { activeVersion, NODE_LABEL } from '../../core/graph';
import { choosePort, landingHandle, wouldCycle } from '../../core/graph';
import { MENU_NODE_TYPES, NODE_META, NODE_MENU, parseInHandle, portById, typesCompatible } from '../../core/node-types';
import type { PortType } from '../../core/node-types';
import type { MediaRef } from '../../core/media';
import { fileName } from '../../core/media';
import { useGraph } from '../state/graph';
import { canPaste } from '../state/graph';
import { useHost } from '../state/host';
import { useLinkDrag } from '../state/linkDrag';
import { useWireHover } from '../state/wireHover';
import type { ActiveWireDrag } from '../state/linkDrag';
import { useShell } from '../state/shell';
import { rememberRefs } from '../state/media';
import { useRuns } from '../state/runs';
import { generate, generateChain } from '../state/actions';
import { cn } from '../lib/cn';
import { WireEdge } from './WireEdge';
import { GenNode } from './nodes/GenNode';
import { MediaSourceNode, TextNode, pickMedia, placeMedia } from './SimpleNodes';
import { DRAG_MEDIA, DRAG_MEDIA_LABEL, rememberNodeSize, toFlowEdges, toFlowNodes } from './types';
import type { CanvasNode } from '../../core/graph';
import type { FlowEdge, FlowNode } from './types';
import { ContextMenu } from './ContextMenu';
import { QuickAdd } from './QuickAdd';
import { nodeWidthGuess } from './nextSteps';
import { mediaNodeSize, spotBeside } from './place';
import { ZoomBar } from './ZoomBar';
import { nodeIcon } from './NodeParts';
import { fitToNodes, fitWhenMeasured, isFitting, panelInsets, visibleArea, SHELL_INSETS } from './fit';
import { tidyPositions } from './layout';
import type { MenuItem } from '../state/shell';

const nodeTypes = {
  text: TextNode,
  image: MediaSourceNode,
  video: MediaSourceNode,
  'image.gen': GenNode,
  'video.gen': GenNode,
  swap: GenNode,
  inpaint: GenNode,
  latent: GenNode,
  continueAV: GenNode,
  decodeAV: GenNode,
  extend: GenNode,
  dub: GenNode,
  upscale: GenNode,
  frame: GenNode,
  trim: GenNode,
  edit: GenNode,
  shots: GenNode,
};

const edgeTypes = { wire: WireEdge };

type ConnectionLike = { source: string; target: string; targetHandle?: string | null };

const RECENT_KEY = 'tc-recent-nodes';

function readRecentNodes(): NodeType[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((t): t is NodeType => typeof t === 'string' && (MENU_NODE_TYPES as string[]).includes(t)).slice(0, 4);
  } catch {
    return [];
  }
}

function rememberRecentNode(type: NodeType): void {
  try {
    const next = [type, ...readRecentNodes().filter((t) => t !== type)].slice(0, 4);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

/** Search aliases so pinyin initials, English names and nicknames all find a node. */
const NODE_KEYWORDS: Record<string, string> = {
  text: 'wenben text prompt wb 文本',
  image: 'tupian image pic tp 图片',
  video: 'shipin video sp 视频',
  'image.gen': 'shengtu imagegen t2i st huatu 生图 画图',
  'video.gen': 'shengshipin video gen i2v t2v scsp 生成视频',
  swap: 'tihuan swap huanren th 替换',
  inpaint: 'chonghui inpaint mask ch 局部重绘',
  latent: 'qian kongjian latent qj 潜空间',
  continueAV: 'xupai continue xc 续拍',
  decodeAV: 'jiema decode jm 解码',
  extend: 'yanchang extend yc 延长',
  dub: 'peiyin dub voice py 配音',
  upscale: 'fangda upscale fd 高清放大',
  frame: 'chouzhen frame cz 抽帧',
  edit: 'pinjie edit concat pj 拼接 剪辑',
  shots: 'duojingtou shots fengjing dj 多镜头 分镜',
};

function vpSizeKey(docId: string): string {
  return `tc-vp-size:${docId}`;
}

function readStoredSize(docId: string): { w: number; h: number } | null {
  try {
    const raw = sessionStorage.getItem(vpSizeKey(docId));
    if (!raw) return null;
    const [w, h] = raw.split('x').map(Number);
    return w > 0 && h > 0 ? { w, h } : null;
  } catch {
    return null;
  }
}

/** Read the active theme's CSS variables so canvas primitives (dots, minimap) follow dark/light. */
function readThemeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    dot: v('--tc-dot-color') || '#2c303b',
    mmBg: v('--tc-minimap-bg') || 'transparent',
    mmMask: v('--tc-minimap-mask') || 'rgba(245,158,11,0.1)',
    mmStroke: v('--tc-minimap-stroke') || '#f59e0b',
    mmNode: v('--tc-mm-node') || '#555c6b',
    mmVideo: v('--tc-mm-video') || '#7c6bb3',
    mmGen: v('--tc-mm-gen') || '#4f7cb3',
    amber: v('--color-amber') || '#f59e0b',
  };
}

function useThemeColors() {
  const [colors, setColors] = useState(readThemeColors);
  useEffect(() => {
    const update = () => setColors(readThemeColors());
    update();
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return colors;
}

/** The wire under a screen point, or null when a node, panel or blank pane is on top. */
function edgeAtPoint(x: number, y: number): string | null {
  if (typeof document.elementsFromPoint !== 'function') return null;
  const stack = document.elementsFromPoint(x, y);
  for (const el of stack) {
    const edgeEl = el.closest?.('.react-flow__edge');
    if (edgeEl) {
      // Ignore decorative label wrappers; only the wire's own SVG hit area counts.
      if (el.closest('.react-flow__edge-textwrapper')) return null;
      return edgeEl.getAttribute('data-id');
    }
    if (el.closest?.('.react-flow__node, .tc-panel, .tc-rail, .react-flow__minimap, [role="menu"], [role="dialog"], [role="listbox"]')) return null;
  }
  return null;
}

function stem(path: string): string {
  return fileName(path).replace(/\.[a-z]+$/i, '');
}

function pointerPoint(event: MouseEvent | TouchEvent): { x: number; y: number } {
  if ('clientX' in event) return { x: event.clientX, y: event.clientY };
  const touch = event.changedTouches[0] ?? event.touches[0];
  return { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
}

/** The canvas node under a screen point, by React Flow's own `data-id`; null over empty canvas. */
function nodeUnderPoint(point: { x: number; y: number }): string | null {
  const stack: Element[] = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(point.x, point.y) : [];
  for (const el of stack) {
    const node = el.closest('.react-flow__node');
    if (node) return node.getAttribute('data-id');
  }
  return null;
}

export function FlowCanvas() {
  const doc = useGraph((s) => s.doc);
  const selectedIds = useGraph((s) => s.selectedIds);
  const selectedEdgeIds = useGraph((s) => s.selectedEdgeIds);
  const projectDir = useHost((s) => s.projectDir);
  const rf = useReactFlow();
  const [map, setMap] = useState(() => localStorage.getItem('tc-map') === '1');
  const leftOpen = useShell((s) => s.leftOpen);
  const inspectorOpen = useShell((s) => s.inspectorOpen);
  const panMode = useShell((s) => s.panMode);
  const [spaceDown, setSpaceDown] = useState(false);
  const [altDown, setAltDown] = useState(false);
  const [snap, setSnap] = useState(() => {
    try {
      return localStorage.getItem('tc-snap-grid') !== '0';
    } catch {
      return true;
    }
  });
  const [guides, setGuides] = useState<{ v: number[]; h: number[]; y1: number; y2: number; x1: number; x2: number }>({ v: [], h: [], y1: 0, y2: 0, x1: 0, x2: 0 });
  const hoveredEdgeId = useWireHover((s) => s.id);
  const themeColors = useThemeColors();
  useEffect(() => {
    let previousWidth = innerWidth;
    const resize = () => {
      if (previousWidth === innerWidth) return;
      const shell = useShell.getState();
      // Compact layouts may temporarily hide panels. Don't overwrite the user's desktop choice.
      if (innerWidth < 880) {
        if (previousWidth >= 880) useShell.setState({ inspectorOpen: false, leftOpen: false });
      } else {
        useShell.setState({ inspectorOpen: shell.desktopInspector && (innerWidth >= 1200 || !shell.leftOpen) });
      }
      previousWidth = innerWidth;
      if (useGraph.getState().doc?.nodes.length) void fitToNodes(rf, undefined, { duration: 0 });
    };
    let timer: ReturnType<typeof setTimeout>;
    const defer = () => { clearTimeout(timer); timer = setTimeout(resize, 160); };
    window.addEventListener('resize', defer);
    return () => { window.removeEventListener('resize', defer); clearTimeout(timer); };
  }, [rf]);
  const dragStart = useRef<OnConnectStartParams | null>(null);
  const docId = doc?.id ?? null;

  const nodes = useMemo(() => (doc ? toFlowNodes(doc.nodes, selectedIds) : []), [doc, selectedIds]);
  const edges = useMemo(() => (doc ? toFlowEdges(doc.edges, doc.nodes, selectedEdgeIds) : []), [doc, selectedEdgeIds]);

  // Only brighten the wire actually under the pointer and softly fade other wires. Node cards are never
  // faded, and the state self-heals on pointer movement so a lost `mouseleave` can never leave a stuck fade.
  const focusEdgeId = hoveredEdgeId && selectedEdgeIds.length === 0 && doc?.edges.some((e) => e.id === hoveredEdgeId) ? hoveredEdgeId : null;
  const viewEdges = useMemo(
    () => (focusEdgeId ? edges.map((e) => ({ ...e, className: cn(e.className, e.id === focusEdgeId ? 'tc-lit' : 'tc-dim') })) : edges),
    [edges, focusEdgeId],
  );

  useEffect(() => {
    let raf = 0;
    let last: { x: number; y: number } | null = null;
    const clear = () => {
      last = null;
      useWireHover.getState().set(null);
    };
    const flush = () => {
      raf = 0;
      if (!last) return;
      if (useLinkDrag.getState().drag || document.querySelector('.react-flow__node.dragging')) {
        useWireHover.getState().set(null);
        return;
      }
      useWireHover.getState().set(edgeAtPoint(last.x, last.y));
    };
    const onMove = (e: PointerEvent) => {
      last = { x: e.clientX, y: e.clientY };
      if (!raf) raf = requestAnimationFrame(flush);
    };
    const onDocLeave = (e: MouseEvent) => {
      if (!e.relatedTarget) clear();
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('blur', clear);
    document.addEventListener('mouseleave', onDocLeave);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('blur', clear);
      document.removeEventListener('mouseleave', onDocLeave);
    };
  }, []);

  // A newly opened project brings its own viewport only if it was saved at a similar window size;
  // otherwise (saved in a narrow panel or another monitor) fit everything into the space we have now.
  useEffect(() => {
    const current = useGraph.getState().doc;
    if (!docId || !projectDir || !current) return;
    const vp = current.viewport;
    const untouched = vp.x === 0 && vp.y === 0 && vp.zoom === 1;
    if (current.nodes.length === 0) {
      void rf.setViewport(vp);
      return;
    }
    const savedSize = readStoredSize(docId);
    const sizeClose =
      !!savedSize &&
      Math.abs(savedSize.w - window.innerWidth) / window.innerWidth <= 0.15 &&
      Math.abs(savedSize.h - window.innerHeight) / window.innerHeight <= 0.15;
    if (!untouched && sizeClose) {
      void rf.setViewport(vp);
      return;
    }
    // Nodes report their size a frame or two after they mount; fit once they have.
    fitWhenMeasured(rf, undefined, { maxZoom: 0.95 });
  }, [docId, projectDir, rf]);

  // Selecting a node opens the parameter card; slide the canvas just enough that the node stays in view.
  const selectedOne = selectedIds.length === 1 ? selectedIds[0] : null;
  // A node changes size while it generates and when its result arrives; re-check the view then.
  const selectedRunState = useRuns((s) => {
    const runId = s.nodeRun[selectedOne ?? ''];
    return runId ? (s.runs[runId]?.state ?? '') : '';
  });
  useEffect(() => {
    if (!selectedOne) return;
    let cancelled = false;
    const startedAt = performance.now();
    // A node reports its size a frame or two after it mounts, so this may have to try again.
    const bringIntoView = (): boolean => {
      const node = useGraph.getState().doc?.nodes.find((n) => n.id === selectedOne);
      const size = rf.getInternalNode(selectedOne)?.measured;
      if (!node) return true;
      // A fit in progress brings every node into view already; sliding now would only cut it short.
      if (isFitting()) return performance.now() - startedAt > 3000;
      if (!size?.width || !size.height) return performance.now() - startedAt > 2000;
      const corner = rf.flowToScreenPosition(node.position);
      const { left, right } = panelInsets();
      const vp = rf.getViewport();
      const width = size.width * vp.zoom;
      const height = size.height * vp.zoom;
      const top = SHELL_INSETS.top + 46;
      if (window.innerWidth < 880 && width > window.innerWidth - left - right) {
        void fitToNodes(rf, [selectedOne], { duration: 180 });
        return true;
      }
      const shift = { x: 0, y: 0 };
      if (corner.x + width > window.innerWidth - right) shift.x = window.innerWidth - right - (corner.x + width);
      if (corner.x + shift.x < left) shift.x = left - corner.x;
      if (corner.y + height > window.innerHeight - SHELL_INSETS.bottom) shift.y = window.innerHeight - SHELL_INSETS.bottom - (corner.y + height);
      if (corner.y + shift.y < top) shift.y = top - corner.y;
      if (shift.x || shift.y) {
        void rf.setViewport({ x: vp.x + shift.x, y: vp.y + shift.y, zoom: vp.zoom }, { duration: 220 });
      }
      return true;
    };
    if (bringIntoView()) return;
    const timer = setInterval(() => {
      if (cancelled || bringIntoView()) clearInterval(timer);
    }, 40);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedOne, selectedRunState, leftOpen, inspectorOpen, rf]);

  // React Flow reports what it would change; the document only takes moves and selection from it.
  const onNodesChange: OnNodesChange<FlowNode> = useCallback((changes) => {
    const g = useGraph.getState();
    const current = g.doc;
    if (!current) return;
    let nodes = current.nodes;
    let where: Map<string, number> | null = null;
    const picked = new Set(g.selectedIds);
    let selectionChanged = false;
    for (const change of changes.toArray()) {
      if (change.type === 'position') {
        if (!change.position) continue;
        // Positions are looked up by node id; nothing is added or removed, so one index serves the batch.
        where ??= new Map(nodes.map((n, i) => [n.id, i] as const));
        const at = where.get(change.id);
        if (at === undefined) continue;
        if (nodes === current.nodes) nodes = nodes.slice();
        nodes[at] = { ...nodes[at], position: { x: change.position.x, y: change.position.y } };
      } else if (change.type === 'select') {
        if (change.selected ? !picked.has(change.id) : picked.has(change.id)) {
          if (change.selected) picked.add(change.id);
          else picked.delete(change.id);
          selectionChanged = true;
        }
      } else if (change.type === 'dimensions') {
        // Not part of the document either, but an edited node's next object must carry it along (see toFlowNodes).
        rememberNodeSize(change.id, change.dimensions);
      }
      // Sizes and React Flow's own bookkeeping are not part of the document.
    }
    if (nodes !== current.nodes) g.setNodes(nodes);
    if (selectionChanged) g.setSelectedIds([...picked]);
  }, []);

  const onEdgesChange: OnEdgesChange<FlowEdge> = useCallback((changes) => {
    const current = useGraph.getState().selectedEdgeIds;
    const picked = new Set(current);
    let changed = false;
    for (const change of changes.toArray()) {
      if (change.type !== 'select') continue;
      if (change.selected ? !picked.has(change.id) : picked.has(change.id)) {
        if (change.selected) picked.add(change.id);
        else picked.delete(change.id);
        changed = true;
      }
    }
    if (changed) useGraph.getState().setSelectedEdgeIds([...picked]);
  }, []);

  const onConnect = useCallback((c: ConnectionLike) => {
    const g = useGraph.getState();
    const parsed = c.targetHandle ? parseInHandle(c.targetHandle) : null;
    if (!parsed) return;
    const result = g.connect(c.source, c.target, parsed.portId, c.targetHandle ?? null);
    if (!result.ok) useHost.getState().toast(result.reason, 'error');
  }, []);

  const onConnectStart = useCallback((_e: unknown, params: OnConnectStartParams) => {
    dragStart.current = params;
  }, []);

  /**
   * The wire was let go without landing on one of the node's rings. Over a node, it goes to the
   * input that fits (an image dropped on a video node becomes its first frame, and so on); over
   * empty canvas it opens the "what next?" picker there.
   */
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      const started = dragStart.current;
      dragStart.current = null;
      useLinkDrag.getState().set(null);
      useLinkDrag.getState().setDrag(null);
      if (!started?.nodeId) return;
      // Landed on a ring: React Flow has made the connection already.
      if (state.isValid === true) return;
      const g = useGraph.getState();
      const doc = g.doc;
      if (!doc) return;
      const host = useHost.getState();
      const point = pointerPoint(event);
      const under = nodeUnderPoint(point);
      if (under === started.nodeId || event.type === 'touchcancel') return;
      const surface = document.elementFromPoint(point.x, point.y);
      if (!surface?.closest('.react-flow')) return;
      if (started.handleType === 'source') {
        if (!under) {
          const source = doc.nodes.find((n) => n.id === started.nodeId);
          if (!source) return;
          const world = rf.screenToFlowPosition(point);
          useShell.getState().set({
            quickAdd: {
              dir: 'out',
              x: point.x,
              y: point.y,
              sourceId: source.id,
              sourceType: source.type,
              outputType: NODE_META[source.type].ports.find((p) => p.dir === 'out')?.type ?? ('media' as PortType),
              // The new node hangs off the drop point: its left edge (where its inputs are) lands there.
              worldX: world.x,
              worldY: world.y - 60,
            },
          });
          return;
        }
        const result = g.link(started.nodeId, under);
        if (!result.ok) {
          host.toast(result.reason, result.alreadyLinked ? 'info' : 'error');
          return;
        }
        if (result.replaced) host.toast(`已把「${portById(doc.nodes.find((n) => n.id === under)?.type ?? 'video.gen', result.portId)?.label ?? '原来的连线'}」换成这一条`, 'info');
        return;
      }
      // Pulled from an input ring: letting go on a node wires that node into this input.
      const parsed = parseInHandle(started.handleId ?? '');
      if (!parsed) return;
      if (!under) {
        const target = doc.nodes.find((n) => n.id === started.nodeId);
        if (!target) return;
        const world = rf.screenToFlowPosition(point);
        useShell.getState().set({
          quickAdd: {
            dir: 'in',
            x: point.x,
            y: point.y,
            targetId: target.id,
            targetType: target.type,
            portId: parsed.portId,
            handleId: started.handleId ?? null,
            worldX: world.x,
            worldY: world.y,
          },
        });
        return;
      }
      const result = g.connect(under, started.nodeId, parsed.portId, started.handleId ?? null);
      if (!result.ok) host.toast(result.reason, 'error');
    },
    [rf],
  );

  const isValidConnection = useCallback((c: ConnectionLike) => {
    const doc = useGraph.getState().doc;
    if (!doc) return false;
    const source = doc.nodes.find((n) => n.id === c.source);
    const target = doc.nodes.find((n) => n.id === c.target);
    const parsed = c.targetHandle ? parseInHandle(c.targetHandle) : null;
    if (!source || !target || !parsed) return false;
    if (!typesCompatible(source.type, target.type, parsed.portId)) return false;
    if (wouldCycle(doc, source.id, target.id)) return false;
    return landingHandle(doc, target.id, target.type, parsed.portId, c.targetHandle ?? null) !== null;
  }, []);

  const onNodeContextMenu = useCallback((e: ReactMouseEvent, node: FlowNode) => {
    if ((e.target as Element).closest('textarea,input,[contenteditable=true]')) return;
    e.preventDefault();
    const g = useGraph.getState();
    const doc = g.doc;
    if (!doc) return;
    const current = g.selectedIds;
    const ids = current.includes(node.id) ? [...current] : [node.id];
    if (ids.length === 1) g.setSelected(node.id);
    const isSource = node.type === 'text' || node.type === 'image' || node.type === 'video';
    const actual = doc.nodes.find(n => n.id === node.id);
    const media = actual && ('source' in actual.data ? actual.data.source : activeVersion(actual)?.media);
    const starred = useHost.getState().settings?.favorites?.some(item=>item.path===media?.path);
    const items: MenuItem[] = [];
    if (isSource) {
      if (node.type !== 'text') {
        items.push({
          id: 'replace',
          label: node.type === 'video' ? '换一段视频' : '换一张图片',
          onSelect: () => void pickMedia([node.type === 'video' ? 'video' : 'image']).then((picked) => picked[0] && g.updateNodeData(node.id, { source: picked[0] } as never)),
        });
      }
    } else {
      items.push(
        { id: 'run', label: ids.length > 1 ? `生成这 ${ids.length} 个节点` : '生成', onSelect: () => ids.forEach((id) => void generate(id)) },
        { id: 'chain', label: '连同后面的一起生成', onSelect: () => void generateChain(node.id, true) },
      );
    }
    if (media && media.kind !== 'audio') {
      items.push({ id: 'star', label: starred ? '从素材库移除' : '存入素材库', onSelect: () => void toggleFavorite(media,actual?.data.title) });
    }
    items.push(
      { id: 'copy', label: '复制', onSelect: () => g.copy(ids) },
      { id: 'dup', label: '创建副本', onSelect: () => g.duplicate(ids) },
      { id: 'delete', label: ids.length > 1 ? `删除这 ${ids.length} 个节点` : '删除节点', danger: true, separatorAbove: true, onSelect: () => g.removeNodes(ids) },
    );
    useShell.getState().openContextMenu({ x: e.clientX, y: e.clientY, items });
  }, []);

  const onEdgeContextMenu = useCallback((e: ReactMouseEvent, edge: FlowEdge) => {
    e.preventDefault();
    e.stopPropagation();
    const g = useGraph.getState();
    const ids = [edge.id];
    g.setSelected(null);
    g.setSelectedEdgeIds(ids);
    useShell.getState().openContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [{ id: 'cut', label: '删除这条连线', danger: true, onSelect: () => g.removeEdges(ids) }],
    });
  }, []);

  /** Re-stack every node into left-to-right layers following the wires; one undo step. */
  const tidyGraph = useCallback(() => {
    const g = useGraph.getState();
    const current = g.doc;
    if (!current || current.nodes.length < 2) return;
    const sizeOf = (id: string) => {
      const m = rf.getInternalNode(id)?.measured;
      return { width: m?.width ?? 320, height: m?.height ?? 280 };
    };
    const positions = tidyPositions(current.nodes, current.edges, sizeOf);
    const next = current.nodes.map((n) => {
      const p = positions.get(n.id);
      return p ? { ...n, position: p } : n;
    });
    g.setNodes(next, { history: true });
    requestAnimationFrame(() => requestAnimationFrame(() => void fitToNodes(rf, undefined, { maxZoom: 1 })));
  }, [rf]);

  /** The "add something here" palette (search, recent, catalogue, tidy, paste) at a screen point. */
  const openPaneMenu = useCallback(
    (clientX: number, clientY: number, center = false) => {
      if (!useGraph.getState().doc) return;
      const g = useGraph.getState();
      const area = center && visibleArea(rf);
      const world = area ? { x: area.x + area.w / 2 - 210, y: area.y + area.h / 2 - 150 } : rf.screenToFlowPosition({ x: clientX, y: clientY });
      const add = (type: NodeType) => {
        rememberRecentNode(type);
        const created = g.addNode(type, world);
        if (created) g.setSelected(created.id);
      };
      const upload = (kind: 'image' | 'video') => void pickMedia([kind], true).then((items) => placeMedia(items, world, rf));
      const items: MenuItem[] = [];

      const nodeItem = (t: NodeType, idPrefix: string, group: string, label: string): MenuItem => {
        const Icon = nodeIcon(t);
        return {
          id: `${idPrefix}-${t}`,
          label,
          icon: (
            <span className="flex items-center justify-center" style={{ color: NODE_META[t].accent }}>
              <Icon size={15} />
            </span>
          ),
          group,
          keywords: `${NODE_KEYWORDS[t] ?? ''} ${t}`,
          onSelect: () => add(t),
        };
      };
      for (const t of readRecentNodes()) items.push(nodeItem(t, 'recent', '最近使用', NODE_META[t].label));
      for (const grp of NODE_MENU) for (const t of grp.types) items.push(nodeItem(t, 'add', grp.group, `${NODE_META[t].label}节点`));
      items.push(
        { id: 'upload-image', label: '上传图片…', icon: <ImageIcon size={15} />, group: '素材', keywords: 'upload image sc tp 上传图片', onSelect: () => upload('image') },
        { id: 'upload-video', label: '上传视频…', icon: <Film size={15} />, group: '素材', keywords: 'upload video sc sp 上传视频', onSelect: () => upload('video') },
        { id: 'tidy', label: '一键整理画布', icon: <LayoutGrid size={15} />, group: '画布', keywords: 'tidy layout arrange yz zhengli paiban 排版 整理', onSelect: tidyGraph },
        { id: 'fit', label: '适应屏幕', icon: <Maximize2 size={15} />, group: '画布', shortcut: 'F', keywords: 'fit screen shiying fs 缩放', onSelect: () => void fitToNodes(rf) },
        { id: 'paste', label: '粘贴', icon: <ClipboardPaste size={15} />, group: '画布', shortcut: 'Ctrl+V', keywords: 'paste zt 粘贴', disabled: !canPaste(), onSelect: () => void g.paste(world) },
      );
      useShell.getState().openContextMenu({ x: clientX, y: clientY, items, searchable: true });
    },
    [rf, tidyGraph],
  );

  const onPaneContextMenu = useCallback(
    (e: ReactMouseEvent | MouseEvent) => {
      e.preventDefault();
      const evt = 'nativeEvent' in e ? e.nativeEvent : e;
      openPaneMenu(evt.clientX, evt.clientY);
    },
    [openPaneMenu],
  );

  // Single click on empty canvas closes open menus. Double-click is handled on the wrapper via
  // native `dblclick`, because in marquee mode React Flow reports pane clicks on pointerup (no detail=2).
  const onPaneClick = useCallback((_e: ReactMouseEvent) => {
    useWireHover.getState().set(null);
    useShell.getState().set({ contextMenu: null, quickAdd: null });
  }, []);

  const onWrapperDoubleClick = useCallback(
    (e: ReactMouseEvent) => {
      if ((e.target as Element).classList.contains('react-flow__pane')) {
        e.preventDefault();
        openPaneMenu(e.clientX, e.clientY);
      }
    },
    [openPaneMenu],
  );

  const onDragOver = useCallback((e: DragEvent) => {
    // Library items carry our own payload; anything else that can be dragged may be a file from Explorer.
    if (e.dataTransfer.types.includes(DRAG_MEDIA) || e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  }, []);

  const onDrop = useCallback(
    (e: DragEvent) => {
      const raw = e.dataTransfer.getData(DRAG_MEDIA);
      const host = useHost.getState();
      const point = { x: e.clientX, y: e.clientY };
      if (!useGraph.getState().doc) { e.preventDefault(); host.toast('请先新建或打开画布'); return; }
      if (!raw) {
        // A page never learns where a dragged file lives on disk. Rather than copy it behind the
        // user's back, the native picker opens for the same kind of file: picking it there links
        // the original, as the upload button does.
        const files = [...(e.dataTransfer.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        const kinds = new Set<'image' | 'video'>();
        for (const f of files) {
          if (/\.(png|jpe?g|webp|bmp|avif)$/i.test(f.name)) kinds.add('image');
          else if (/\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name)) kinds.add('video');
        }
        if (!kinds.size) {
          host.toast('这里只收图片和视频', 'info');
          return;
        }
        const list = [...kinds];
        host.toast('浏览器拿不到拖进来的文件在哪：在弹出的窗口里再选一次同一个文件，画布就会直接读原文件', 'info');
        void pickMedia(list, true).then((items) => placeMedia(items, rf.screenToFlowPosition(point), rf));
        return;
      }
      e.preventDefault();
      try {
        const media = JSON.parse(raw) as MediaRef;
        // The library's own name for the item beats the file name on the node it becomes.
        const title = e.dataTransfer.getData(DRAG_MEDIA_LABEL).trim() || stem(media.path);
        const type = media.kind === 'video' ? 'video' : media.kind === 'image' ? 'image' : null;
        if (!type) return;
        rememberRefs([media]);
        const g = useGraph.getState();
        // Dropped on a generating node: the new source node goes beside it, on the side that is free, already wired in.
        const underId = nodeUnderPoint(point);
        const target = underId ? g.doc?.nodes.find((n) => n.id === underId) : undefined;
        const world = rf.screenToFlowPosition(point);
        if (target && target.type !== 'text' && target.type !== 'image' && target.type !== 'video') {
          // Each node's box in flow coordinates: where it sits, as wide and tall as it is drawn (a guess until measured).
          const boxOf = (n: CanvasNode) => {
            const m = rf.getInternalNode(n.id)?.measured;
            return { x: n.position.x, y: n.position.y, w: m?.width ?? nodeWidthGuess(n.type), h: m?.height ?? 320 };
          };
          const at = spotBeside(boxOf(target), mediaNodeSize(media), (g.doc?.nodes ?? []).filter((n) => n.id !== target.id).map(boxOf), visibleArea(rf));
          const created = g.addNode(type, at, { source: media, title } as never);
          if (!created) return;
          const linked = g.link(created.id, target.id);
          if (linked.ok) {
            host.toast(`已接到「${target.data.title.trim() || NODE_LABEL[target.type]}」的「${portById(target.type, linked.portId)?.label}」`, 'ok');
          } else {
            host.toast(linked.reason, 'info');
          }
          return;
        }
        const created = g.addNode(type, world, { source: media, title } as never);
        if (created) g.setSelected(created.id);
      } catch {
        /* not our payload */
      }
    },
    [rf],
  );

  // Keyboard: delete, undo/redo, copy/paste, generate. Ignored while typing in a field.
  // Snapshot overlays at capture time: a dialog/popover may close itself on bubble before this runs,
  // and its Escape must never also close the inspector or left panel underneath.
  const overlayWhenEscPressed = useRef(false);
  useEffect(() => {
    const onCapture = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      overlayWhenEscPressed.current =
        (e.target instanceof Element && !!e.target.closest('[role="dialog"],[role="menu"],[role="listbox"],[role="popover"],[data-radix-popper-content-wrapper]')) ||
        !!document.querySelector('[data-testid="engine-popover"]');
    };
    window.addEventListener('keydown', onCapture, true);
    return () => window.removeEventListener('keydown', onCapture, true);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const shell = useShell.getState();
      if (shell.preview && e.key === 'Escape') shell.set({ preview: null });
      if (shell.projectDialog || shell.settingsOpen || shell.preview || shell.contextMenu || shell.quickAdd || t?.closest('[role="dialog"],[role="listbox"],[role="menu"]')) return;
      if (e.key === 'Escape' && !typing) {
        if (overlayWhenEscPressed.current || e.defaultPrevented) return;
        if (shell.queueOpen) shell.set({ queueOpen: false });
        else if (shell.inspectorOpen) shell.set({ inspectorOpen: false });
        else if (shell.leftOpen) shell.set({ leftOpen: false });
        else { useGraph.getState().setSelected(null); useGraph.getState().setSelectedEdgeIds([]); }
        return;
      }
      const g = useGraph.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (typing) {
        // Text fields own their shortcuts, including prompt generation.
        return;
      }
      if (!mod && e.key === 'Tab' && g.doc) {
        e.preventDefault();
        const area = visibleArea(rf);
        const pt = area
          ? rf.flowToScreenPosition({ x: area.x + area.w / 2 - 150, y: area.y + area.h / 2 - 40 })
          : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
        openPaneMenu(pt.x, pt.y);
        return;
      }
      if (!g.doc) return;
      const selected = g.selectedIds;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) g.redo();
        else g.undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        g.redo();
      } else if (mod && key === 'c') {
        if (selected.length) g.copy(selected);
      } else if (mod && key === 'v') {
        const created = g.paste();
        if (!created) useHost.getState().toast('还没有复制过节点');
      } else if (mod && key === 'd') {
        e.preventDefault();
        if (selected.length) g.duplicate(selected);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected.length) g.removeNodes(selected);
      } else if (e.key === 'Enter' && mod && selected.length) {
        selected.forEach((sid) => void generate(sid));
      } else if (!mod && key === 'f') {
        void fitToNodes(rf);
      }
    };
    const onSave = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's' || !useGraph.getState().doc) return;
      e.preventDefault();
      if (!e.repeat && !e.isComposing) void useGraph.getState().saveNow();
    };
    window.addEventListener('keydown', onSave, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onSave, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [rf, openPaneMenu]);

  // Space temporarily switches left-drag to pan; Alt temporarily disables grid snap.
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (e.key === 'Alt') setAltDown(true);
      if (e.code === 'Space' && !typing && !t?.closest('button,[role="menu"]') && !useShell.getState().contextMenu && !useShell.getState().quickAdd) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltDown(false);
      if (e.code === 'Space') setSpaceDown(false);
    };
    const onBlur = () => {
      setSpaceDown(false);
      setAltDown(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const onMoveEnd = useCallback((_e: unknown, vp: { x: number; y: number; zoom: number }) => {
    useGraph.getState().setViewport(vp);
    const id = useGraph.getState().doc?.id;
    if (id) {
      try {
        sessionStorage.setItem(vpSizeKey(id), `${window.innerWidth}x${window.innerHeight}`);
      } catch {
        /* ignore */
      }
    }
  }, []);

  const dragGrabOffset = useRef<{ dx: number; dy: number } | null>(null);

  const onNodeDragStart = useCallback(
    (event: MouseEvent | TouchEvent, node: FlowNode) => {
      useGraph.getState().pushHistory();
      const world = rf.screenToFlowPosition(pointerPoint(event));
      dragGrabOffset.current = { dx: world.x - node.position.x, dy: world.y - node.position.y };
    },
    [rf],
  );

  // Alignment guides compare against the pointer's raw position so grid snapping never hides a guide.
  const onNodeDrag = useCallback(
    (event: MouseEvent | TouchEvent, node: FlowNode) => {
      const current = useGraph.getState().doc;
      if (!current || current.nodes.length < 2) return;
      const zoom = rf.getZoom() || 1;
      const tol = 8 / zoom;
      const others = current.nodes
        .filter((n) => n.id !== node.id)
        .map((n) => {
          const m = rf.getInternalNode(n.id)?.measured;
          const w = m?.width ?? 320;
          const h = m?.height ?? 280;
          const { x, y } = n.position;
          return { l: x, cx: x + w / 2, r: x + w, t: y, cy: y + h / 2, b: y + h };
        });
      const internal = rf.getInternalNode(node.id);
      const m = internal?.measured;
      const pointerWorld = rf.screenToFlowPosition(pointerPoint(event));
      const pos = dragGrabOffset.current
        ? { x: pointerWorld.x - dragGrabOffset.current.dx, y: pointerWorld.y - dragGrabOffset.current.dy }
        : (internal?.position ?? node.position);
      const w = m?.width ?? 320;
      const h = m?.height ?? 280;
      const me = { l: pos.x, cx: pos.x + w / 2, r: pos.x + w, t: pos.y, cy: pos.y + h / 2, b: pos.y + h };
      const v: number[] = [];
      const hLines: number[] = [];
      for (const a of [me.l, me.cx, me.r]) {
        for (const o of others) {
          for (const b of [o.l, o.cx, o.r]) if (Math.abs(a - b) <= tol && !v.includes(b)) v.push(b);
        }
      }
      for (const a of [me.t, me.cy, me.b]) {
        for (const o of others) {
          for (const b of [o.t, o.cy, o.b]) if (Math.abs(a - b) <= tol && !hLines.includes(b)) hLines.push(b);
        }
      }
      const xs = others.flatMap((o) => [o.l, o.r]).concat([me.l, me.r]);
      const ys = others.flatMap((o) => [o.t, o.b]).concat([me.t, me.b]);
      const next = { v, h: hLines, y1: Math.min(...ys) - 60, y2: Math.max(...ys) + 60, x1: Math.min(...xs) - 60, x2: Math.max(...xs) + 60 };
      setGuides((prev) => {
        const eq = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 0.5);
        return eq(prev.v, next.v) && eq(prev.h, next.h) && prev.y1 === next.y1 && prev.y2 === next.y2 ? prev : next;
      });
    },
    [rf],
  );

  const onNodeDragStop = useCallback(() => {
    dragGrabOffset.current = null;
    setGuides({ v: [], h: [], y1: 0, y2: 0, x1: 0, x2: 0 });
  }, []);


  const toggleSnap = useCallback(() => {
    setSnap((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('tc-snap-grid', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const effectivePan = spaceDown || panMode === 'pan';

  return (
    <div className={cn('relative h-full w-full', effectivePan ? 'tc-pan-mode' : 'tc-marquee-pan')} data-testid="canvas" onDoubleClick={onWrapperDoubleClick}>
      <ReactFlow
        nodes={nodes}
        edges={viewEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}
        onPaneContextMenu={onPaneContextMenu}
        onPaneClick={onPaneClick}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onMoveEnd={onMoveEnd}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        deleteKeyCode={null}
        multiSelectionKeyCode="Shift"
        selectionKeyCode="Control"
        selectionOnDrag={!effectivePan}
        panOnDrag={effectivePan ? [0, 1, 2] : [1, 2]}
        snapToGrid={snap && !altDown}
        snapGrid={[24, 24]}
        zoomOnDoubleClick={false}
        // Rings are small; let go near one and the wire snaps to it instead of falling on the node.
        connectionRadius={28}
        minZoom={0.08}
        maxZoom={2.5}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.4} color={themeColors.dot} />
        {map && nodes.length > 0 && <MiniMap pannable zoomable ariaLabel="画布小地图"
          className="tc-map" style={{right: inspectorOpen && selectedIds.length ? 332 : 16, bottom: 68, margin: 0, width: 184, height: 118}}
          bgColor="transparent" maskColor={themeColors.mmMask} maskStrokeColor={themeColors.mmStroke} maskStrokeWidth={1.5}
          nodeBorderRadius={6} nodeColor={n => n.selected ? themeColors.amber : n.type === 'video' || n.type === 'video.gen' ? themeColors.mmVideo : n.type === 'image.gen' ? themeColors.mmGen : themeColors.mmNode}
          onClick={(_,p) => void rf.setCenter(p.x,p.y,{zoom:rf.getZoom(),duration:180})} />}
        <ViewportPortal>
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1}>
            {guides.v.map((x) => (
              <line key={`v:${x}`} x1={x} x2={x} y1={guides.y1} y2={guides.y2} className="tc-guide-line" vectorEffect="non-scaling-stroke" />
            ))}
            {guides.h.map((y) => (
              <line key={`h:${y}`} x1={guides.x1} x2={guides.x2} y1={y} y2={y} className="tc-guide-line" vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
        </ViewportPortal>
        <LinkDragTracker />
      </ReactFlow>
      {/* Overlays sit beside the canvas, not inside it: React Flow pans and zooms its own children. */}
      {nodes.length === 0 && projectDir !== null && <EmptyCanvasHint />}
      {projectDir && <>
        <LeftRail onAdd={(x,y) => openPaneMenu(x,y,true)} />
        <ZoomBar map={map} toggleMap={() => { localStorage.setItem('tc-map',map?'0':'1'); setMap(!map); }} snap={snap} onToggleSnap={toggleSnap} onTidy={tidyGraph} />
      </>}
      <ContextMenu />
      <QuickAdd />
    </div>
  );
}

/**
 * Follows the pointer while a wire is dragged and publishes where the wire would land, so that
 * only the node under the pointer re-renders (and can light up the input it would take).
 */
function LinkDragTracker() {
  const connection = useConnection();
  useEffect(() => {
    const store = useLinkDrag.getState();
    if (!connection.inProgress || !connection.fromNode || !connection.fromHandle) {
      store.set(null);
      store.setDrag(null);
      return;
    }
    const doc = useGraph.getState().doc;
    if (!doc) return;
    const from = connection.fromNode.id;
    const fromDocNode = doc.nodes.find((n) => n.id === from);
    const fromPortParsed = connection.fromHandle.type === 'target' ? parseInHandle(connection.fromHandle.id ?? '') : null;
    const activeDrag: ActiveWireDrag | null = fromDocNode
      ? connection.fromHandle.type === 'source'
        ? { from: 'source', nodeId: from, nodeType: fromDocNode.type, portId: null }
        : { from: 'target', nodeId: from, nodeType: fromDocNode.type, portId: fromPortParsed?.portId ?? null }
      : null;
    store.setDrag(activeDrag);
    if (!connection.pointer) {
      store.set(null);
      return;
    }
    if (connection.isValid === true && connection.toHandle) {
      // Snapped to one of the rings: that is exactly where the wire will go.
      const parsed = parseInHandle(connection.toHandle.id ?? '');
      store.set(parsed && connection.fromHandle.type === 'source' ? { nodeId: connection.toHandle.nodeId, portId: parsed.portId, replace: false, ok: true, reason: null } : null);
      return;
    }
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!pane) return;
    const under = nodeUnderPoint({ x: connection.pointer.x + pane.left, y: connection.pointer.y + pane.top });
    if (!under || under === from) {
      store.set(null);
      return;
    }
    if (connection.fromHandle.type === 'source') {
      const choice = choosePort(doc, from, under);
      store.set(choice.ok ? { nodeId: under, portId: choice.portId, replace: choice.replaced, ok: true, reason: null } : { nodeId: under, portId: null, replace: false, ok: false, reason: choice.reason });
      return;
    }
    const parsed = parseInHandle(connection.fromHandle.id ?? '');
    const target = doc.nodes.find((n) => n.id === from);
    const source = doc.nodes.find((n) => n.id === under);
    const fits = !!parsed && !!target && !!source && typesCompatible(source.type, target.type, parsed.portId) && !wouldCycle(doc, under, from);
    store.set({ nodeId: under, portId: parsed?.portId ?? null, replace: false, ok: fits, reason: fits ? null : `接不到「${portById(target?.type ?? 'video.gen', parsed?.portId ?? '')?.label ?? '这个输入'}」` });
  }, [connection]);
  return null;
}

function EmptyCanvasHint() {
  const rf = useReactFlow();
  const leftOpen = useShell((s) => s.leftOpen);
  const add = (type: NodeType) => {
    const area = visibleArea(rf);
    if (!area) return;
    const g = useGraph.getState();
    const created = g.addNode(type, { x: area.x + area.w / 2 - 210, y: area.y + area.h / 2 - 150 });
    if (created) {
      g.setSelected(created.id);
      fitWhenMeasured(rf, [created.id], { duration: 180 });
    }
  };
  return (
    <div className="tc-start pointer-events-none absolute inset-y-0 right-0 grid place-items-center" style={{ left: leftOpen ? panelInsets().left : 84 }}>
      <div className="text-center">
        <div className="mb-5 text-[20px] font-medium tracking-wide">从这里开始创作</div>
        <div className="flex flex-wrap justify-center gap-2">
          {(['image.gen', 'video.gen', 'text'] as const).map((type, i) => {
            const Icon = nodeIcon(type);
            return <button key={type} onClick={() => add(type)} className="tc-panel pointer-events-auto flex h-11 items-center gap-2 px-4 text-[14px] transition-colors">
              <Icon size={17} />{['生成图片', '生成视频', '添加文本'][i]}
            </button>;
          })}
        </div>
        <p className="mt-5 text-[13px] text-fg-3">双击或右键添加节点，也可以拖入图片和视频</p>
      </div>
    </div>
  );
}
