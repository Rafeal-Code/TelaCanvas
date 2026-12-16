import assert from "node:assert/strict";
import test from "node:test";

import {
  centerPosition,
  clampZoom,
  fitScale,
  formatZoom,
  panBy,
  stepIndex,
  ZOOM_MAX,
  ZOOM_MIN,
  zoomAtPoint,
} from "../../js/zoom-view.js";

test("适应窗口按比例缩放并留出边距", () => {
  assert.equal(fitScale(1600, 900, 1000, 600), 0.585);
  assert.ok(Math.abs(fitScale(400, 300, 1000, 600) - 536 / 300) < 1e-9);
  assert.equal(fitScale(0, 0, 1000, 600), 1);
  assert.equal(fitScale(100, 100, 0, 0), 1);
  assert.equal(fitScale(1, 1, 1000, 1000), ZOOM_MAX, "极小图不无限放大");
});

test("缩放钳制与百分比显示", () => {
  assert.equal(clampZoom(1.5), 1.5);
  assert.equal(clampZoom(0), ZOOM_MIN);
  assert.equal(clampZoom(1000), ZOOM_MAX);
  assert.equal(clampZoom(Number.NaN), 1);
  assert.equal(formatZoom(0.585), "59%");
  assert.equal(formatZoom(1), "100%");
  assert.equal(formatZoom(0), "5%");
});

test("以鼠标位置为中心缩放保持该点不动", () => {
  const view = { scale: 1, x: 100, y: 50 };
  const point = { x: 300, y: 200 };
  const next = zoomAtPoint(view, 2, point);
  assert.equal(next.scale, 2);
  const before = { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
  const after = { x: (point.x - next.x) / next.scale, y: (point.y - next.y) / next.scale };
  assert.deepEqual(after, before);
  assert.deepEqual(zoomAtPoint({ scale: ZOOM_MAX, x: 0, y: 0 }, 2, point), {
    scale: ZOOM_MAX,
    x: 0,
    y: 0,
  });
});

test("平移叠加、居中与同组图片循环切换", () => {
  assert.deepEqual(panBy({ scale: 2, x: 10, y: 20 }, 5, -8), { scale: 2, x: 15, y: 12 });
  assert.deepEqual(centerPosition(2, 400, 200, 1000, 600), { x: 100, y: 100 });
  assert.equal(stepIndex(0, 3, 1), 1);
  assert.equal(stepIndex(2, 3, 1), 0);
  assert.equal(stepIndex(0, 3, -1), 2);
  assert.equal(stepIndex(5, 0, 1), 0);
});
