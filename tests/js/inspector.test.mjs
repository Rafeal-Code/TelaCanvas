import test from "node:test";
import assert from "node:assert/strict";
import { inspectorPan, overviewScale, takeTray, takeWindow } from "../../js/inspector.js";

test("参数侧栏只平移被遮住的节点，保留缩放并优先显示右侧操作", () => {
  assert.equal(inspectorPan({ width: 300, right: 750 }, 20, 900), 0);
  assert.equal(inspectorPan({ width: 300, right: 1024 }, 20, 900), -124);
  assert.equal(inspectorPan({ width: 300, right: 440 }, 400, 900), 260);
  assert.equal(inspectorPan({ width: 900, right: 650 }, 20, 600), -50);
  assert.equal(inspectorPan({ width: 300, right: 720 }, 20, 8), 0);
});

test("仅为本来完整显示、接近可用宽度的项目略微调小视图", () => {
  assert.equal(overviewScale(100, 1100, 20, 960, 1200), 0.94);
  assert.equal(overviewScale(100, 1100, 20, 770, 1200), 1);
  assert.equal(overviewScale(-1, 999, 20, 980, 1200), 1);
  assert.equal(overviewScale(30, 780, 20, 980, 1200), 1);
});

test("任意版本数量只加载当前版和邻近一版，旧版无预览也能选", () => {
  assert.deepEqual(takeWindow(0, -1), []);
  assert.deepEqual(takeWindow(1, 0), [0]);
  assert.deepEqual(takeWindow(5, 0), [0, 1]);
  assert.deepEqual(takeWindow(28, 20), [19, 20]);
  assert.deepEqual(takeWindow(28, 27), [26, 27]);
  const list = [{ path: "old.png" }, { url: "preview.mp4" }, { url: "new.png" }];
  const tray = takeTray({ id: "shot" }, list, 0, { esc: String, icon: String });
  assert.match(tray, /file-question/);
  assert.match(tray, /preload="metadata"/);
  assert.doesNotMatch(tray, /new.png/);
  assert.equal(tray.match(/data-action="select-take"/g).length, 2);
});
