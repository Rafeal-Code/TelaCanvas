import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const viewports = [
  [2560, 1600],
  [1920, 1080],
  [1574, 900],
  [1536, 864],
  [1441, 900],
  [1440, 900],
  [1366, 768],
  [1280, 720],
  [1024, 768],
  [768, 640],
  [640, 560],
  [420, 740],
  [360, 640],
  [320, 580],
];

export async function runShellUiSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, message);
  };
  try {
    for (const scale of [1, 1.25, 1.5]) {
      const errors = [];
      const page = await browser.newPage({ deviceScaleFactor: scale, colorScheme: "light" });
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route(
        (url) => url.origin !== base,
        (route) => route.abort(),
      );
      await page.addInitScript(() => {
        localStorage.telaBoards = JSON.stringify({
          index: 0,
          boards: [
            {
              title: "晚班列车 · 站台的最后一个镜头和最终剪辑".repeat(3),
              x: 32,
              y: 32,
              z: 0.9,
              nodes: [
                {
                  id: "p",
                  k: "text",
                  x: 16,
                  y: 76,
                  links: [],
                  p: {},
                  text: "雨后的小站，晚班列车缓缓进站。暖光扫过站台，撑伞的旅客回过头。",
                },
                {
                  id: "v",
                  k: "video",
                  x: 446,
                  y: 16,
                  links: ["p"],
                  p: { seconds: 5, aspect: "16:9", mp: "0.5" },
                },
              ],
            },
          ],
        });
      });
      await page.goto(base);
      await page.locator("#v .pressure summary").waitFor();
      for (const [width, height] of viewports) {
        await page.setViewportSize({ width, height });
        const overlap = await page.evaluate(() => {
          const faults = [];
          const entries = [
            ...document.querySelectorAll("nav, footer, #hint, header > button, header .logo, #backendHint"),
          ]
            .filter((n) => n.offsetWidth && getComputedStyle(n).visibility === "visible")
            .map((n) => [n.id || n.dataset.action || n.tagName, n.getBoundingClientRect()]);
          for (const [i, [name, b]] of entries.entries()) {
            if (b.left < -0.5 || b.top < -0.5 || b.right > innerWidth + 0.5 || b.bottom > innerHeight + 0.5)
              faults.push(name + " 超出视口");
            for (const [other, r] of entries.slice(i + 1)) {
              if (
                Math.min(b.right, r.right) - Math.max(b.left, r.left) > 0.5 &&
                Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top) > 0.5
              )
                faults.push(name + " 与 " + other + " 重叠");
            }
          }
          for (const item of document.querySelectorAll("header button, nav > button, footer button")) {
            const b = item.getBoundingClientRect();
            if (!b.width) continue;
            const top = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
            if (!item.contains(top)) faults.push(item.dataset.action + " 点击被拦截");
          }
          return faults;
        });
        if (width === 1280) {
          eq(await page.locator("#saved").isVisible(), true, "1280 宽度保留保存状态");
          eq(await page.locator("#stats b").textContent(), "显存暂不可用", "监控离线时不显示缺少单位的占位");
        }
        eq(overlap, [], width + " 宽度 × " + scale + " 工具区无重叠");
        if ([1536, 1024].includes(width)) {
          await page.screenshot({
            path: artifactPath("screenshots/workspace-" + width + "-" + scale + ".png"),
            scale: "css",
          });
        }
      }
      eq(await page.evaluate(() => {
        // The final viewport is 320px wide. Preserve the warning and its recovery action.
        const saved = document.querySelector("#saved");
        saved.dataset.state = "blocked";
        saved.textContent = "保护模式 · 未写入";
        document.querySelector("#stats").textContent = "正在读取设备…";
        const header = document.querySelector("header");
        // 总览按钮只在当前画布有创作台时显示；隐藏的条件入口不算可操作入口。
        const buttons = [...header.querySelectorAll("button")].filter(button => button.offsetWidth > 0);
        return header.scrollWidth <= header.clientWidth && saved.scrollHeight <= saved.clientHeight &&
          buttons.every(button => {
            const box = button.getBoundingClientRect();
            return box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
              button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          });
      }), true, "最窄视口中的未保存警告和全部入口均可操作");
      eq(await page.evaluate(() => devicePixelRatio), scale, "Chrome 像素比");
      eq(errors, [], "页面无异常");
      counts.cases++;
      console.log("PASS 工作区布局 × " + scale);
      await page.close();
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route(
      (url) => url.origin !== base,
      (route) => route.abort(),
    );
    await page.goto(base);
    await page.waitForFunction(() => window.telaCanvas);
    await page.evaluate(() => {
      const app = window.telaCanvas;
      const node = app.createNode("video", 20, 16);
      node.id = "generation";
      Object.assign(app.getBoard(), { x: 40, y: 30, z: 1 });
      app.setNodes([node]);
      app.draw();
    });
    await page.locator("#generation .pressure summary").waitFor();
    await page.locator("#generation .title").click({ position: { x: 55, y: 10 } });
    const run = page.locator("#generation.current .run");
    const ratio = () =>
      run.evaluate(async (button) => {
        const { paintContrast } = await import("/js/board-graph.js");
        const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        function luminance(value) {
          ctx.fillStyle = value;
          ctx.fillRect(0, 0, 1, 1);
          const data = ctx.getImageData(0, 0, 1, 1).data;
          if (data[3] !== 255) throw Error("主按钮没有填充背景");
          return paintContrast(
            "#" + [...data.slice(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join(""),
          );
        }
        const css = getComputedStyle(button);
        const q = luminance(css.color) / luminance(css.backgroundColor);
        return Math.max(q, 1 / q);
      });
    const results = [];
    for (const palette of await page.evaluate(() => Object.keys(window.telaCanvas.palettes))) {
      for (const theme of ["dark", "light"]) {
        await page.mouse.move(0, 0);
        await page.evaluate(
          ({ palette, theme }) => {
            window.telaCanvas.applyPalette(palette);
            window.telaCanvas.setTheme(theme);
          },
          { palette, theme },
        );
        const normal = await ratio();
        await run.hover();
        const hover = await ratio();
        eq(
          await run.evaluate((button) => {
            const probe = document.createElement("i");
            probe.style.backgroundColor = "var(--action-hover)";
            document.body.append(probe);
            const same = getComputedStyle(button).backgroundColor === getComputedStyle(probe).backgroundColor;
            probe.remove();
            return same;
          }),
          true,
          "悬停沿用当前主题主色 " + palette + " " + theme,
        );
        results.push([palette, theme, normal.toFixed(2), hover.toFixed(2)]);
        eq(Math.min(normal, hover) >= 4.5, true, JSON.stringify(results.at(-1)));
        if (palette === "graphite") {
          await page.screenshot({ path: artifactPath("screenshots/selected-" + theme + ".png") });
        }
      }
    }
    console.log("PASS 主操作对比度", JSON.stringify(results));
    for (const [width, height, theme] of [
      [1440, 900, "light"],
      [1024, 768, "dark"],
      [420, 720, "light"],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((theme) => {
        const app = window.telaCanvas;
        app.applyPalette("graphite");
        app.setTheme(theme);
        const b = app.getBoard();
        Object.assign(b, { x: 12, y: 20, z: 0.8 });
        app.draw();
      }, theme);
      await page.locator("#generation [data-action=details]").click();
      const sidebar = page.locator("aside.editor");
      await page.keyboard.press("Escape");
      eq(await sidebar.isVisible(), false, "打开侧栏后可立即退出");
      await page.keyboard.press("Enter");
      eq(await sidebar.isVisible(), true, "键盘可从原节点重新打开侧栏");
      const geometry = await sidebar.evaluate((s) => {
        const fields = s.querySelector("#fields");
        const first = s.querySelector("#fields section");
        return [
          fields.clientHeight - first.offsetHeight,
          s.getBoundingClientRect().bottom <= document.querySelector("footer").getBoundingClientRect().top,
          s.scrollWidth <= s.clientWidth,
        ];
      });
      eq(
        geometry[0] <= 4 && geometry[1] && geometry[2],
        true,
        "参数侧栏按内容收拢 " + width + " " + geometry,
      );
      await page.screenshot({ path: artifactPath("screenshots/params-" + width + ".png") });
      const search = sidebar.locator(".parambar input");
      await search.fill("找不到该参数");
      eq(await page.locator("#noFields").isVisible(), true, "参数搜索为空有反馈");
      await search.fill("SECONDS");
      eq(await page.locator("#fields [data-find]:visible").count(), 1, "搜索不区分大小写");
      await search.fill("");
      await page.keyboard.press("Escape");
      eq(
        await page.evaluate(() => document.activeElement.dataset.action),
        "details",
        "关闭参数面板焦点返回节点",
      );
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    counts.cases++;
    console.log("PASS 参数侧栏高度、搜索和键盘操作");
    counts.cases++;
    await page.evaluate(() => {
      const app = window.telaCanvas;
      app.applyPalette("graphite");
      app.setTheme("dark");
      app.setNodes([
        app.getNode("generation"),
        ...Array.from({ length: 19 }, (_, i) => app.createNode("text", 800, i * 350)),
      ]);
      app.draw();
    });
    await page.locator('[data-action="layout"]').click();
    eq(
      await page.evaluate(() => window.telaCanvas.getBoard().z >= 0.75),
      true,
      "整理 20 个节点后保留可读比例",
    );
    await page.locator('[data-action="fit"]').click();
    eq(await page.evaluate(() => window.telaCanvas.getBoard().z < 0.75), true, "手工适应仍可缩小");
    await page.locator("#scale").click();
    eq(await page.evaluate(() => window.telaCanvas.getBoard().z), 1, "一键实际大小");
    const position = () => page.evaluate(() => window.telaCanvas.getNode("generation").x);
    await page.locator('nav [data-action="undo"]').click();
    eq(await position(), 20, "工具栏撤销");
    await page.locator('nav [data-action="redo"]').click();
    eq(await position(), 0, "工具栏重做");
    for (const side of ["right", "left", "top", "bottom"]) {
      await page.locator("#dock").click();
      await page.locator('#positions [data-side="' + side + '"]').click();
      eq(await page.evaluate(() => document.activeElement.id), "dock", "换边后焦点回到可操作元素");
      const box = await page.locator("nav").boundingBox();
      eq(
        box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280 && box.y + box.height <= 720,
        true,
        "工具栏在视口内 " + side,
      );
    }
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    eq(
      await page.evaluate(() => [document.activeElement.id, document.querySelector("#positions").hidden]),
      ["dock", true],
      "关闭位置菜单后焦点归位",
    );
    eq(
      await page
        .locator("nav button")
        .first()
        .evaluate((b) => getComputedStyle(b).transitionDuration),
      "0s",
      "减少动效",
    );
    eq(errors, [], "操作无异常");
    counts.cases++;
    console.log("PASS 整理、缩放、撤销重做、键盘和减少动效");
    return counts;
  } finally {
    await browser.close();
  }
}
