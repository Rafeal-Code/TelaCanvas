// Use the same formatted pixel value as the editable field, without its size explanation.
export function quickValue(key, formatted) {
  if (formatted == null || formatted === "") return "默认";
  if (key === "seconds") return formatted + " 秒";
  if (key === "mp" || key === "megapixels") return String(formatted).split("（")[0];
  return String(formatted);
}

// Prefer a visible gap near the click. A connected node stays downstream of its source.
export function insertionPoint(area, size, pointer, occupied, gap, source) {
  const { width, height } = size;
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
  const visibleX = x => clamp(x, area.left, area.right - width);
  const visibleY = y => clamp(y, area.top, area.bottom - height);
  const x = source ? source.right + gap : visibleX(pointer.x - width / 2);
  const y = source ? source.top : visibleY(pointer.y - height / 2);
  const column = occupied.filter(r => x < r.right + gap && x + width + gap > r.left);
  // The nearest free vertical position is either the target or an edge of a blocked interval.
  const free = [y, ...column.flatMap(r => [r.top - height - gap, r.bottom + gap])]
    .filter(t => column.every(r => t >= r.bottom + gap || t <= r.top - height - gap));
  const score = t => Math.abs(t - y) + 2 * Math.abs(visibleY(t) - t);
  const top = free.reduce((a, b) => score(a) <= score(b) ? a : b);
  return { x, y: top, panX: visibleX(x) - x, panY: visibleY(top) - top };
}

// Keep the active node clear of the inspector without changing its world position or zoom.
export function inspectorPan(rect, left, right) {
  if (right <= left) return 0;
  // Oversized cards still need their right-hand controls within reach.
  const visibleWidth = Math.min(rect.width, right - left);
  return Math.max(left + visibleWidth - rect.right, Math.min(0, right - rect.right));
}

// If a small, fully visible graph would just miss the available width, keep
// its inputs in view. Never zoom out a large graph or reframe a zoomed-in detail.
export function overviewScale(start, end, left, right, viewport) {
  if (start < 0 || end > viewport || end <= start || right <= left) return 1;
  const ratio = (right - left) / (end - start);
  return ratio >= 0.9 && ratio < 1 ? ratio : 1;
}

// Only the visible pair mounts media, regardless of the length of the take stack.
export function takeWindow(count, current) {
  const start = Math.max(0, Math.min(count - 2, current - 1));
  return Array.from({ length: Math.min(2, count) }, (_, i) => start + i);
}

export function takeTray(node, list, current, { esc, icon }, first = current - 1) {
  if (!list.length) return "";
  const indexes = takeWindow(list.length, first + 1);
  const page = (delta, label, arrow, disabled) =>
    '<button data-action="page-takes" data-idx="' + (indexes[0] + delta) +
    '" aria-label="' + label + '"' + (disabled ? " disabled" : "") + ">" + icon(arrow) + "</button>";
  const pages = list.length <= 2 ? "" :
    page(-1, "上一版", "chevron-left", indexes[0] === 0) +
    page(1, "下一版", "chevron-right", indexes[1] === list.length - 1);
  const previews = indexes.map(i => {
    const url = list[i].url;
    const title = "第 " + (i + 1) + " 版";
    const media = !url ? icon("file-question") : /\.(mp4|webm|mov|mkv|avi)/i.test(url)
      ? '<video muted playsinline preload="metadata" src="' + esc(url) + '"></video>'
      : '<img alt="" src="' + esc(url) + '">';
    return '<button data-action="select-take" data-idx="' + i + '" aria-label="' + title +
      '" aria-pressed="' + (i === current) + '">' + media + "<span>" +
      String(i + 1).padStart(2, "0") + "</span></button>";
  });
  return '<div class="trayTitle"><strong>生成版本</strong><span>' + (current + 1) + " / " + list.length +
    "</span>" + pages + '</div><div class="trayPreviews">' + previews.join("") +
    '</div><button data-action="compare-takes" data-node="' + esc(node.id) + '">' +
    icon("layers") + (list.length > 1 ? "比较版本" : "查看版本参数") + "</button>";
}
