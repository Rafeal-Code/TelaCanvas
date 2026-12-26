// How big a source node (a picture or a clip on the canvas) is drawn, and where a new node lands
// so that it sits beside the node it was dropped on, not on top of anyone.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Breathing room between a newly placed node and the node it belongs to. */
export const PLACE_GAP = 48;

export const MEDIA_NODE_WIDTH = 320;
export const MEDIA_NODE_HEIGHT = 340;
/** The title row above a source node's picture. */
export const SOURCE_TITLE_ROW = 44;

/**
 * The picture area of a source node, in flow units, from the media's stored shape; a flat
 * placeholder until the shape is known. Landscape is capped by width, portrait by height, and
 * both sides are always pinned so the node is as tall on its first frame as it stays.
 */
export function mediaBox(w?: number, h?: number): { width: number; height: number } {
  if (!(w && h) || !(w > 0 && h > 0)) return { width: MEDIA_NODE_WIDTH, height: 200 };
  return w / h >= 1 ? { width: MEDIA_NODE_WIDTH, height: Math.max(120, Math.round((MEDIA_NODE_WIDTH * h) / w)) } : { width: Math.round((MEDIA_NODE_HEIGHT * w) / h), height: MEDIA_NODE_HEIGHT };
}

/** The whole source node for a picture or clip: its picture area plus the title row. */
export function mediaNodeSize(media: { width?: number; height?: number } | undefined): { w: number; h: number } {
  const box = mediaBox(media?.width, media?.height);
  return { w: box.width, h: box.height + SOURCE_TITLE_ROW };
}

const touches = (a: Box, b: Box, gap: number) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

/**
 * The best of the usual spots around `anchor` (a box in flow coordinates) for a box of `size`:
 * one that clears every box in `occupied` and lies inside `view` (the part of the canvas on
 * screen now, when given); failing that one that merely clears; failing that the first spot.
 * The spots run: to the left (top-aligned, then bottom-aligned), above, below, to the right —
 * upstream things belong on the left, which is where a wire's arrow starts.
 */
export function spotBeside(anchor: Box, size: { w: number; h: number }, occupied: Box[], view: Box | null = null): { x: number; y: number } {
  const spots = [
    { x: anchor.x - size.w - PLACE_GAP, y: anchor.y },
    { x: anchor.x - size.w - PLACE_GAP, y: anchor.y + anchor.h - size.h },
    { x: anchor.x, y: anchor.y - size.h - PLACE_GAP },
    { x: anchor.x, y: anchor.y + anchor.h + PLACE_GAP },
    { x: anchor.x + anchor.w + PLACE_GAP, y: anchor.y },
  ];
  const clear = (s: { x: number; y: number }) => !occupied.some((o) => touches({ ...s, ...size }, o, PLACE_GAP / 3));
  const inside = (s: { x: number; y: number }) =>
    !!view && s.x >= view.x && s.y >= view.y && s.x + size.w <= view.x + view.w && s.y + size.h <= view.y + view.h;
  return spots.find((s) => clear(s) && inside(s)) ?? spots.find(clear) ?? spots[0];
}
