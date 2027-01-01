// One-click tidy: layer nodes left-to-right along their wiring (longest path),
// order within each column by barycenter to cut crossings, and space by real size.

import type { Vec2 } from '../../core/graph';

export interface LayoutNode {
  id: string;
  position: Vec2;
}

export interface LayoutEdge {
  source: string;
  target: string;
}

export interface LayoutOptions {
  gapX?: number;
  gapY?: number;
}

/**
 * Compute new positions for `nodes` so wires flow left → right in tidy columns.
 * Columns are stacked by measured size and the whole graph keeps its original centre.
 */
export function tidyPositions(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  sizeOf: (id: string) => { width: number; height: number },
  opts: LayoutOptions = {},
): Map<string, Vec2> {
  const result = new Map<string, Vec2>();
  if (!nodes.length) return result;

  const gapX = opts.gapX ?? 120;
  const gapY = opts.gapY ?? 48;
  const ids = new Set(nodes.map((n) => n.id));
  const out = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const inn = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue;
    out.get(e.source)!.push(e.target);
    inn.get(e.target)!.push(e.source);
  }

  // Longest-path layering via Kahn's topological sort (cycle-safe).
  const indeg = new Map<string, number>(nodes.map((n) => [n.id, inn.get(n.id)!.length]));
  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const n of nodes) {
    if ((indeg.get(n.id) ?? 0) === 0) {
      layer.set(n.id, 0);
      queue.push(n.id);
    }
  }
  while (queue.length) {
    const u = queue.shift()!;
    const nextLayer = (layer.get(u) ?? 0) + 1;
    for (const v of out.get(u) ?? []) {
      layer.set(v, Math.max(layer.get(v) ?? 0, nextLayer));
      const left = (indeg.get(v) ?? 1) - 1;
      indeg.set(v, left);
      if (left === 0) queue.push(v);
    }
  }
  // Any node left in a cycle still gets a place, after the deepest resolved layer.
  const maxResolved = Math.max(0, ...layer.values());
  for (const n of nodes) if (!layer.has(n.id)) layer.set(n.id, maxResolved + 1);

  const numLayers = Math.max(...layer.values()) + 1;
  const cols: string[][] = Array.from({ length: numLayers }, () => []);
  for (const n of nodes) cols[layer.get(n.id)!].push(n.id);

  const posYOf = new Map(nodes.map((n) => [n.id, n.position.y]));
  const avg = (arr: number[], fallback: number) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : fallback);

  // Initial order within columns by existing vertical position, then barycenter sweeps.
  for (const col of cols) col.sort((a, b) => (posYOf.get(a) ?? 0) - (posYOf.get(b) ?? 0));
  for (let pass = 0; pass < 3; pass++) {
    for (let l = 1; l < numLayers; l++) {
      const prev = cols[l - 1];
      const order = new Map(prev.map((id, i) => [id, i]));
      cols[l] = cols[l]
        .map((id, i) => ({ id, key: avg(inn.get(id)!.filter((p) => order.has(p)).map((p) => order.get(p)!), i) }))
        .sort((a, b) => a.key - b.key || nodes.findIndex((n) => n.id === a.id) - nodes.findIndex((n) => n.id === b.id))
        .map((x) => x.id);
    }
    for (let l = numLayers - 2; l >= 0; l--) {
      const next = cols[l + 1];
      const order = new Map(next.map((id, i) => [id, i]));
      cols[l] = cols[l]
        .map((id, i) => ({ id, key: avg(out.get(id)!.filter((s) => order.has(s)).map((s) => order.get(s)!), i) }))
        .sort((a, b) => a.key - b.key || nodes.findIndex((n) => n.id === a.id) - nodes.findIndex((n) => n.id === b.id))
        .map((x) => x.id);
    }
  }

  const sizes = new Map<string, { width: number; height: number }>();
  for (const n of nodes) {
    const s = sizeOf(n.id);
    sizes.set(n.id, { width: Math.max(40, s.width || 280), height: Math.max(40, s.height || 260) });
  }

  // Column X positions and column heights.
  let cursorX = 0;
  const colX: number[] = [];
  const colHeights: number[] = [];
  for (let l = 0; l < numLayers; l++) {
    const col = cols[l];
    colX.push(cursorX);
    const w = col.reduce((m, id) => Math.max(m, sizes.get(id)!.width), 0);
    const h = col.reduce((sum, id, i) => sum + sizes.get(id)!.height + (i > 0 ? gapY : 0), 0);
    colHeights.push(h);
    cursorX += w + gapX;
  }
  const totalW = Math.max(0, cursorX - gapX);
  const maxH = Math.max(...colHeights, 0);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const s = sizes.get(n.id)!;
    minX = Math.min(minX, n.position.x);
    maxX = Math.max(maxX, n.position.x + s.width);
    minY = Math.min(minY, n.position.y);
    maxY = Math.max(maxY, n.position.y + s.height);
  }
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const originX = centerX - totalW / 2;
  const originY = centerY - maxH / 2;

  for (let l = 0; l < numLayers; l++) {
    let y = originY + (maxH - colHeights[l]) / 2;
    for (const id of cols[l]) {
      result.set(id, { x: Math.round(originX + colX[l]), y: Math.round(y) });
      y += sizes.get(id)!.height + gapY;
    }
  }
  return result;
}
