// Pure math for the in-canvas image zoom layer: fit, point-anchored wheel
// zoom and pan. No DOM access so the interaction is unit-testable.

export const ZOOM_MIN = 0.05;
export const ZOOM_MAX = 8;

export function clampZoom(scale) {
  const value = Number(scale);
  if (!Number.isFinite(value)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

/** Scale that fits a natural image size into the viewport with padding. */
export function fitScale(width, height, viewWidth, viewHeight, padding = 32) {
  const w = Number(width);
  const h = Number(height);
  const vw = Number(viewWidth);
  const vh = Number(viewHeight);
  if (!(w > 0 && h > 0 && vw > 0 && vh > 0)) return 1;
  const usableW = Math.max(1, vw - padding * 2);
  const usableH = Math.max(1, vh - padding * 2);
  return clampZoom(Math.min(usableW / w, usableH / h));
}

/** Top-left offset that centres the scaled image in the viewport. */
export function centerPosition(scale, width, height, viewWidth, viewHeight) {
  return {
    x: (Number(viewWidth) - Number(width) * scale) / 2,
    y: (Number(viewHeight) - Number(height) * scale) / 2,
  };
}

/**
 * Wheel zoom around a viewport point: the image pixel under the cursor stays
 * under the cursor because translate follows the scale ratio.
 */
export function zoomAtPoint(view, factor, point) {
  const current = clampZoom(view.scale);
  const scale = clampZoom(current * factor);
  if (scale === current) return { scale: current, x: view.x, y: view.y };
  const ratio = scale / current;
  return {
    scale,
    x: point.x - (point.x - view.x) * ratio,
    y: point.y - (point.y - view.y) * ratio,
  };
}

export function panBy(view, dx, dy) {
  return { scale: view.scale, x: view.x + Number(dx || 0), y: view.y + Number(dy || 0) };
}

/** Wrap-around index for arrow-key navigation inside the same image group. */
export function stepIndex(index, length, step) {
  const size = Math.max(0, Number(length) || 0);
  if (!size) return 0;
  return (((Number(index) + Number(step)) % size) + size) % size;
}

export function formatZoom(scale) {
  return `${Math.round(clampZoom(scale) * 100)}%`;
}
