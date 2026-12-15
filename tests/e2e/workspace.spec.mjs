import assert from "node:assert/strict";
import { chromium } from "playwright-core";

export async function runWorkspaceSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (value, expected, message) => {
    counts.assertions++;
    assert.deepEqual(value, expected, message);
  };
  try {
    for (const narrow of [false, true]) {
      const page = await browser.newPage({
        viewport: narrow ? { width: 415, height: 900 } : { width: 1440, height: 960 },
        colorScheme: narrow ? "dark" : "light",
        deviceScaleFactor: narrow ? 2 : 1,
      });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.route(url => url.origin !== base, route => route.abort());
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas);
      await page.evaluate(compact => {
        const app = window.telaCanvas;
        app.setTheme(compact ? "dark" : "light");
        Object.assign(app.getBoard(), { x: 20, y: 24, z: compact ? 0.9 : 1 });
        const videos = [0, 1, 2, 3].map(i => ({
          ...app.createNode("video", -1500, i * 500), id: "source" + i,
          path: i === 3 ? "" : "original.mp4",
          takes: i === 1 || i === 2 ? [{ path: "a.mp4", verdict: i === 2 ? "通过" : "" }, { path: "b.mp4" }] : [],
        }));
        const cut = { ...app.createNode("cut", 0, 0, videos.map(v => v.id)), id: "edit", width: compact ? 336 : undefined };
        app.setNodes([...videos, cut]);
        app.draw();
      }, narrow);
      const rows = page.locator("#edit .clipList .shotRow");
      eq(await rows.count(), 4, "单版、多版、有审片结果和未生成的片段");
      const metrics = await rows.evaluateAll(items => items.map(row => {
        const move = row.querySelector('[data-action="move-clip"]');
        const remove = row.querySelector('[data-action="remove-clip"]');
        const input = row.querySelector("input");
        return [row.offsetHeight, move.offsetTop, remove.offsetTop, input.offsetTop, row.scrollWidth - row.clientWidth];
      }));
      eq(new Set(metrics.map(m => m[0])).size, 1, "片段行高对齐");
      eq(metrics.every(([, move, remove, input, overflow]) => move === remove && move === input && overflow === 0),
        true, "操作按钮与入点对齐，没有横向溢出");
      eq(await page.getByRole("button", { name: "上移片段 1" }).isDisabled(), true, "首片段不可上移");
      await page.getByRole("combobox", { name: "片段 2版本" }).selectOption("1");
      const start = page.getByRole("spinbutton", { name: "片段 2入点（秒）" });
      await start.fill("1.5");
      await start.blur();
      await page.getByRole("button", { name: "上移片段 2" }).press("Enter");
      eq(await page.evaluate(() => {
        const clip = window.telaCanvas.getNode("edit");
        const id = clip.links[0];
        return [id, clip.trims[id].start, clip.takeRefs[id]];
      }), ["source1", 1.5, 1], "键盘上移时保留入点与版本");
      await page.getByRole("button", { name: "移除片段 1" }).press("Enter");
      eq(await rows.count(), 3, "键盘移除仅作用于当前片段");
      await page.evaluate(() => window.telaCanvas.undo());
      eq(await rows.count(), 4, "可撤销移除");
      eq(errors, [], "无浏览器异常");
      counts.cases++;
      console.log("PASS 剪辑台可调整版本和片段顺序 · " + (narrow ? "窄卡深色 2x" : "标准浅色"));
      await page.close();
    }
    return counts;
  } finally {
    await browser.close();
  }
}
