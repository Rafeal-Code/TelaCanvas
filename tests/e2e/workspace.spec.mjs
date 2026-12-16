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
      const end = page.getByRole("spinbutton", { name: "片段 2出点（秒）" });
      const weights = () => page.locator("#edit .timeline button").evaluateAll(buttons =>
        buttons.map(button => Number(getComputedStyle(button).flexGrow)));
      await start.fill("1.5");
      await page.keyboard.press("Tab");
      eq(await end.evaluate(field => document.activeElement === field), true, "入点 Tab 直接进入同片段出点");
      eq(await weights(), [5, 3.5, 5, 5], "入点提交后时间线即时更新");
      await end.fill("4");
      await page.keyboard.press("Shift+Tab");
      eq(await start.evaluate(field => document.activeElement === field), true, "出点 Shift+Tab 返回入点");
      eq(await weights(), [5, 2.5, 5, 5], "出点提交后时间线即时更新");
      await start.fill("2");
      await page.getByRole("button", { name: "上移片段 2" }).click();
      eq(await page.evaluate(() => window.telaCanvas.getNode("edit").links[0]), "source1", "入点仍聚焦时首次点击即可上移");
      eq(await weights(), [2, 5, 5, 5], "上移后时间线跟随片段");
      await page.evaluate(() => window.telaCanvas.undo());
      eq(await weights(), [5, 2, 5, 5], "撤销上移保留刚提交的入点");
      await page.evaluate(() => window.telaCanvas.undo());
      eq(await start.inputValue(), "1.5", "单独撤销入点");
      eq(await weights(), [5, 2.5, 5, 5], "撤销入点同步时间线");
      await end.fill("");
      await page.keyboard.press("Shift+Tab");
      eq(await weights(), [5, 3.5, 5, 5], "清空出点还原片尾");
      await start.fill("1.5");
      await start.blur();
      await page.getByRole("button", { name: "上移片段 2" }).press("Enter");
      eq(await page.evaluate(() => {
        const clip = window.telaCanvas.getNode("edit");
        const id = clip.links[0];
        return [id, clip.trims[id].start, clip.takeRefs[id]];
      }), ["source1", 1.5, 1], "键盘上移时保留入点与版本");
      eq(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")), "片段 1入点（秒）", "移至顶部后聚焦当前片段入点");
      await page.getByRole("button", { name: "移除片段 1" }).press("Enter");
      eq(await rows.count(), 3, "键盘移除仅作用于当前片段");
      eq(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")), "预览片段 1", "移除后焦点留在相邻片段");
      await page.evaluate(() => window.telaCanvas.undo());
      eq(await rows.count(), 4, "可撤销移除");
      eq(errors, [], "无浏览器异常");
      counts.cases++;
      console.log("PASS 剪辑台可调整版本和片段顺序 · " + (narrow ? "窄卡深色 2x" : "标准浅色"));

      await page.evaluate(compact => {
        const app = window.telaCanvas;
        const node = app.createNode("story", 0, 0);
        if (compact) node.width = 324;
        app.setNodes([node]);
        app.draw();
      }, narrow);
      const layout = await page.locator(".prepGrid").evaluate(grid => {
        const [left, right] = grid.children;
        const tabs = right.querySelector(".prepTabs");
        return {
          width: grid.closest("article").offsetWidth,
          sideBySide: left.offsetTop === right.offsetTop,
          overflow: [grid, left, right, tabs].some(el => el.scrollWidth > el.clientWidth),
          tabs: [...tabs.children].every(button => button.scrollWidth <= button.clientWidth),
        };
      });
      eq(layout, { width: narrow ? 324 : 880, sideBySide: !narrow, overflow: false, tabs: true },
        "默认创作节点保持双栏，旧宽度单栏无溢出");
      await page.locator('.prepTabs [data-tab="md"]').press("Enter");
      eq(await page.locator('.prepTabs [aria-pressed="true"]').getAttribute("data-tab"), "md", "键盘进入分镜");
      eq(await page.locator('.prepManuscript [data-prep="md"]').evaluate(el => {
        const note = el.querySelector(".shotNote");
        return { direction: getComputedStyle(el).flexDirection, wide: note.offsetWidth > el.clientWidth / 2 };
      }), { direction: "column", wide: true }, "分镜说明横排在表格下方，不挤成竖列");
      await page.locator(".shotMd summary").click();
      const script = page.locator(".shotMd textarea");
      await script.fill("镜头 1：站台上的钟。");
      await page.locator('.prepTabs [data-tab="script"]').press("Enter");
      await page.locator('.prepTabs [data-tab="md"]').press("Enter");
      eq(await script.inputValue(), "镜头 1：站台上的钟。", "切换工作区保留输入");
      await page.locator(".loadMD input").focus();
      eq(await page.locator(".loadMD").evaluate(el => el.matches(":focus-within")), true, "键盘可聚焦读入 MD");
      const storyId = await page.locator("article.workNode.story").getAttribute("id");
      await page.evaluate(id => {
        const app = window.telaCanvas, node = app.getNode(id);
        node.width = 520;
        node.height = 220;
        app.draw();
      }, storyId);
      eq(await page.locator("article.workNode.story").evaluate(card => {
        const body = card.querySelector(".workBody");
        return { height: card.offsetHeight, scrolls: body.scrollHeight > body.clientHeight,
          overflow: getComputedStyle(body).overflowY };
      }), { height: 220, scrolls: true, overflow: "auto" }, "AI 创作节点可缩到内容以下并在卡片内滚动");
      eq(await page.evaluate(id => {
        const app = window.telaCanvas, card = document.getElementById(id);
        card.querySelector(".workBody").scrollTop = 200;
        app.getNode(id).note = "重绘后保留滚动";
        app.draw();
        return document.getElementById(id).querySelector(".workBody").scrollTop;
      }, storyId), 200, "重绘节点后保留内容区滚动位置");
      eq(await page.evaluate(async id => {
        const app = window.telaCanvas, before = app.getBoard().z;
        const body = document.getElementById(id).querySelector(".workBody");
        const box = body.getBoundingClientRect();
        body.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true,
          clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
        return app.getBoard().z === before;
      }, storyId), true, "滚轮在缩小的节点内容区滚动，不缩放画布");
      eq(errors, [], "创作区无浏览器异常");
      counts.cases++;
      console.log("PASS 创作区布局与键盘操作 · " + (narrow ? "旧宽度深色 2x" : "默认浅色"));
      await page.close();
    }
    return counts;
  } finally {
    await browser.close();
  }
}
