import test from "node:test";
import assert from "node:assert/strict";
import { quickValue, insertionPoint, inspectorPan, overviewScale, takeTray, takeWindow } from "../../js/inspector.js";

test("卡片摘要保留画幅、秒数和自定义像素，空值不伪造时长", () => {
  assert.equal(quickValue("mp", "1.25 MP（自定 · 约 1.5K）"), "1.25 MP");
  assert.equal(quickValue("megapixels", "4 MP（约 2.7K）"), "4 MP");
  assert.equal(quickValue("aspect", "9:16"), "9:16");
  assert.equal(quickValue("seconds", 2.5), "2.5 秒");
  assert.equal(quickValue("seconds", ""), "默认");
  assert.equal(quickValue("seconds", 0), "0 秒");
});

test("就近添加避开卡片，连接时保持下游方向，超高节点优先露出标题", () => {
  const area = { left: 100, right: 1200, top: 80, bottom: 680 };
  const card = { width: 320, height: 240 };
  const target = { x: 0, y: 200 };
  const source = { left: 100, right: 980, top: 80, bottom: 320 };
  assert.deepEqual(insertionPoint(area, card, target, [], 20), { x: 100, y: 80, panX: 0, panY: 0 });
  assert.deepEqual(insertionPoint(area, card, target, [source], 20), { x: 100, y: 340, panX: 0, panY: 0 });
  assert.deepEqual(insertionPoint(area, card, target, [source], 20, source),
    { x: 1000, y: 80, panX: -120, panY: 0 });
  assert.equal(insertionPoint(area, { ...card, height: 900 }, target, [], 20).y, 80);
});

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
