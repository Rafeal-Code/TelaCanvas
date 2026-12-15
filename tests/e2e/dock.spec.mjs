import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const sizes = [
  [1536, 864], [1280, 720], [1024, 660], [768, 580],
  [420, 740], [360, 640], [320, 550],
];

// A toolbar's own rect can fit while the last buttons spill out, or the zoom
// controls below it can be visible through the glass but impossible to click.
function blockedControls(menu) {
  const issues = [];
  const nav = document.querySelector("nav");
  const footer = document.querySelector("footer");
  const positions = document.querySelector("#positions");
  const inspect = (box, selector) => {
    const frame = box.getBoundingClientRect();
    const buttons = [...box.querySelectorAll(selector)];
    for (const button of buttons) {
      const name = button.title || button.ariaLabel || button.dataset.action || button.textContent;
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.top < -0.5 || rect.left < -0.5 ||
          rect.bottom > innerHeight + 0.5 || rect.right > innerWidth + 0.5) {
        issues.push(name + " 未完整显示");
      }
      if (rect.top < frame.top - 0.5 || rect.bottom > frame.bottom + 0.5 ||
          rect.left < frame.left - 0.5 || rect.right > frame.right + 0.5) {
        issues.push(name + " 超出 " + box.tagName);
      }
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (!button.contains(hit)) {
        issues.push(name + " 被 " + (hit?.closest("aside, nav, footer")?.tagName || hit?.tagName || "视口边界") + " 遮挡");
      }
    }
    return buttons.length;
  };
  if (menu) {
    if (inspect(positions, "button[data-side]") !== 4) issues.push("换边菜单缺少方向");
  } else {
    if (inspect(nav, ":scope > button") !== 8) issues.push("工具栏按钮缺失");
    if (inspect(footer, "button") !== 4) issues.push("缩放按钮缺失");
    const a = nav.getBoundingClientRect();
    const b = footer.getBoundingClientRect();
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) issues.push("工具栏与缩放条相交");
  }
  return issues;
}

export async function runDockSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (value, expected, message) => {
    counts.assertions++;
    assert.deepEqual(value, expected, message);
  };
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", deviceScaleFactor: 1.25, colorScheme: "dark" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route((url) => url.origin !== base, (route) => route.abort());
    await page.route(base + "/lib/roots", (route) => route.fulfill({ json: [] }));
    await page.goto(base);
    await page.waitForFunction(() => window.telaCanvas);
    await page.evaluate(() => {
      const app = window.telaCanvas;
      Object.assign(app.getBoard(), { x: 100, y: 120, z: 0.8 });
      app.setNodes([{ ...app.createNode("video", 0, 0), id: "video" }]);
      app.draw();
    });
    const dock = page.locator("#dock");
    const shot = (name) => page.screenshot({
      path: artifactPath("screenshots/dock-" + name + ".png"), scale: "css", animations: "disabled",
    });
    for (const side of ["bottom", "top", "left", "right"]) {
      const before = counts.assertions;
      await page.setViewportSize({ width: 1280, height: 720 });
      await dock.click();
      await page.locator('#positions [data-side="' + side + '"]').click();
      eq(await page.locator("nav").getAttribute("data-side"), side, "工具栏换边");
      for (const [width, height] of sizes) {
        const label = side + "-" + width;
        await page.setViewportSize({ width, height });
        if (width === 320 || width === 1280) await shot(label);
        eq(await page.evaluate(blockedControls, false), [], label + " 工具与缩放均可用");
        await dock.click();
        eq(await page.evaluate(blockedControls, true), [], label + " 换边菜单可用");
        await page.keyboard.press("Escape");
        eq(await page.evaluate(() => [document.activeElement.id, document.querySelector("#positions").hidden]),
          ["dock", true], label + " 关闭换边菜单后焦点归位");

        if (width >= 1024) {
          await page.locator("#video [data-action=details]").click();
          await page.locator("aside.editor").waitFor();
          if (width === 1024) await shot(label + "-editor");
          eq(await page.evaluate(blockedControls, false), [], label + " 参数侧栏未遮挡工具");
          await page.locator("aside.editor [data-action=close-panel]").click();
          await page.locator("aside.editor").waitFor({ state: "hidden" });
        }
        if (width >= 1024 || side === "bottom") {
          await page.locator("header [data-action=open-lib]").click();
          await page.locator("#vault").waitFor();
          if (width === 1024 || width === 420) await shot(label + "-library");
          eq(await page.evaluate(blockedControls, false), [], label + " 素材库未遮挡工具");
          await page.locator("#vault [data-action=close-vault]").click();
        }
      }
      eq(errors, [], "无页面异常");
      counts.cases++;
      console.log("PASS 工具栏 " + side + " 与侧栏、素材库及换边菜单 · " + (counts.assertions - before) + " assertions");
    }
    return counts;
  } finally {
    await browser.close();
  }
}
