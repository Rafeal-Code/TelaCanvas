// The canvas's mutable view-state and viewport commands: the vp signal, the live gesture offsets,
// measured card sizes, the debounced viewport save, and the placement / reveal helpers used by the
// stage, the add menu, the dock and other views (revealOnCanvas, fitView, zoomBy, openAddAtCenter).
import { signal } from '@preact/signals';
import { NODE_H, NODE_W, consoleNode, freeSpot, nextNumber, nodeKind, noteNode, sceneNode } from '../../core/layout';
import { newId } from '../../core/ids';
import type { Episode, NodeBox, Viewport } from '../../core/types';
import { commit, episode, setLayout, S } from '../state/store';
import { nw } from './geometry';
import type { Gesture } from './geometry';

export const vp = signal<Viewport>({ x: 60, y: 40, zoom: 1 });
export const gesture = signal<Gesture | null>(null);
/** live offsets while dragging / resizing (keeps re-renders to the moved cards) */
export const dragLive = signal<{ ids: string[]; dx: number; dy: number } | null>(null);
export const resizeLive = signal<{ id: string; w: number; h: number | null } | null>(null);
export const measured = signal<Record<string, { w: number; h: number }>>({});
export const addMenu = signal<{ x: number; y: number } | null>(null);

let viewportTimer = 0;

export const nh = (box: NodeBox | undefined, id: string) => box?.h ?? measured.value[id]?.h ?? NODE_H[nodeKind(id) ?? 'scene'] ?? 240;

export function scheduleViewportSave() {
  clearTimeout(viewportTimer);
  // capture both: the episode may be switched, and `vp` reloaded, before the timer fires
  const epId = episode.value?.id;
  const viewport = vp.value;
  viewportTimer = window.setTimeout(() => {
    if (epId) setLayout(epId, {}, viewport);
  }, 700);
}

export function fitView(el: HTMLElement | null, layout: { nodes: Record<string, NodeBox> }) {
  const ids = Object.keys(layout.nodes);
  if (!el) return;
  if (!ids.length) {
    vp.value = { x: 60, y: 40, zoom: 1 };
    return;
  }
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const id of ids) {
    const box = layout.nodes[id];
    x1 = Math.min(x1, box.x);
    y1 = Math.min(y1, box.y);
    x2 = Math.max(x2, box.x + nw(box, id));
    y2 = Math.max(y2, box.y + nh(box, id));
  }
  const r = el.getBoundingClientRect();
  const zoom = Math.max(0.2, Math.min(1, (r.width - 80) / Math.max(1, x2 - x1), (r.height - 110) / Math.max(1, y2 - y1)));
  vp.value = { zoom, x: (r.width - (x2 - x1) * zoom) / 2 - x1 * zoom, y: (r.height - (y2 - y1) * zoom) / 2 - y1 * zoom };
  scheduleViewportSave();
}

export function zoomBy(factor: number, el: HTMLElement | null) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const v = vp.value;
  const zoom = Math.min(2.5, Math.max(0.2, v.zoom * factor));
  const cx = r.width / 2;
  const cy = r.height / 2;
  vp.value = { zoom, x: cx - ((cx - v.x) * zoom) / v.zoom, y: cy - ((cy - v.y) * zoom) / v.zoom };
  scheduleViewportSave();
}

/** Box for a new card at the intended point, nudged to the nearest free rectangle when it is taken. */
export function freeBox(ep: Episode, nodeId: string, world: { x: number; y: number }, w?: number): NodeBox {
  const kind = nodeKind(nodeId) ?? 'scene';
  const width = Math.round(w ?? NODE_W[kind]);
  const spot = freeSpot(structuredClone(ep.layout), world.x, world.y, width, NODE_H[kind], nodeId);
  return { ...spot, w: width };
}

/**
 * Pan (zooming out just enough when the card is wider than the panel, never below 0.5) so a card
 * that was just added — or moved by a command — is fully visible. Skipped when it already sits
 * inside the viewport, so ordinary drags by the user never yank the view around.
 */
export function revealNode(el: HTMLElement | null, nodeId: string, box: NodeBox) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const w = nw(box, nodeId);
  const h = nh(box, nodeId);
  const padX = 24;
  const padTop = 16;
  const padBottom = 130; // dock and zoom pill live at the bottom edge
  const cur = vp.value;
  const sx = cur.x + box.x * cur.zoom;
  const sy = cur.y + box.y * cur.zoom;
  if (sx >= padX && sy >= padTop && sx + w * cur.zoom <= r.width - padX && sy + h * cur.zoom <= r.height - padBottom) return;
  const usableW = Math.max(120, r.width - padX * 2);
  const zoom = w * cur.zoom > usableW ? Math.max(0.5, usableW / w) : cur.zoom;
  const x = w * zoom > usableW ? padX - box.x * zoom : r.width / 2 - (box.x + w / 2) * zoom;
  const y = padTop - box.y * zoom + Math.max(0, (r.height - padTop - padBottom) / 2 - (h * zoom) / 2);
  vp.value = { zoom, x, y };
  scheduleViewportSave();
}

/** Reveal a card from anywhere (add menu, scene card menu, libraries) — the canvas element is a singleton. */
export function revealOnCanvas(nodeId: string, box: NodeBox) {
  revealNode(document.querySelector('.canvas'), nodeId, box);
}

export function addSceneAt(world: { x: number; y: number }) {
  const ep = episode.value;
  if (!ep) return;
  const id = newId('scene');
  const box = freeBox(ep, sceneNode(id), world);
  commit([
    { op: 'add_scene', episodeId: ep.id, scene: { id, blocks: [{}] } },
    { op: 'set_layout', episodeId: ep.id, nodes: { [sceneNode(id)]: box } },
  ]);
  revealOnCanvas(sceneNode(id), box);
  S.selection.value = [sceneNode(id)];
  S.focus.value = { episodeId: ep.id, sceneId: id, nonce: Date.now() };
}

export function addSimple(kind: 'console' | 'note', world: { x: number; y: number }) {
  const ep = episode.value;
  if (!ep) return;
  const id = kind === 'console' ? consoleNode(nextNumber(ep.layout, 'console')) : noteNode(nextNumber(ep.layout, 'note'));
  const box = freeBox(ep, id, world);
  commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [id]: box } }]);
  revealOnCanvas(id, box);
  S.selection.value = [id];
}

/** Opens the add menu in the middle of the visible canvas (used by the dock button). */
export function openAddAtCenter() {
  addMenu.value = { x: Math.max(12, window.innerWidth / 2 - 125), y: Math.max(70, window.innerHeight / 2 - 200) };
}
