import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runInspectorSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (value, expected, message) => {
    counts.assertions++;
    assert.deepEqual(value, expected, message);
  };
  try {
    for (const [width, height, theme] of [[1280, 800, "light"], [1024, 768, "dark"], [360, 680, "light"]]) {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme, deviceScaleFactor: 1.25 });
      const errors = [];
      let submissions = 0;
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(6000);
      await page.route(u => u.origin !== base, r => r.abort());
      await page.route("**/t/api/status", r => r.fulfill({ status: 502, json: {} }));
      await page.route("**/t/api/generate/**", r => { submissions++; return r.abort(); });
      await page.route("**/inspector/*.png", r => {
        if (r.request().url().endsWith("/0.png")) return r.fulfill({ status: 404 });
        const x = r.request().url().endsWith("/1.png") ? 70 : 190;
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">' +
            '<rect width="320" height="180" fill="#b590af"/><circle cx="' + x +
            '" cy="65" r="24" fill="#fffbdc"/><path d="M0 115L88 68 224 130 320 110V180H0Z" fill="#36446c"/></svg>',
        });
      });
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas);
      await page.evaluate(({ theme, width }) => {
        const app = window.telaCanvas;
        app.setTheme(theme);
        const takes = [0, 1, 2].map(i => ({
          path: "frame-" + i + ".png", url: "/inspector/" + i + ".png", params: { steps: i + 4 },
        }));
        const n = {
          ...app.createNode("image", 0, 0), id: "shot", takes, take: 2, path: takes[2].path, url: takes[2].url,
          p: { aspect: "16:9", megapixels: "4mp", steps: 9, seed: 17, cfg: 4, sampler: "auto", checkpoint: "auto",
            shift: 3, audio_mode: "auto", vram_budget: 8, batch_size: 4, first_frame_mode: "none", out_name: "" },
        };
        Object.assign(app.getBoard(), { x: width > 600 ? width - 390 : 12, y: 88, z: width > 600 ? 0.9 : 0.72 });
        app.setNodes([n]);
        app.draw();
      }, { theme, width });
      const side = page.locator("aside.editor");
      const opener = page.locator("#shot [data-action=details]");
      const preview = side.locator("[data-action=select-take]");
      const compare = side.locator("[data-action=compare-takes]");
      const take = () => page.evaluate(() => window.telaCanvas.getNode("shot").take);
      const shot = name => page.screenshot({ path: artifactPath("screenshots/inspector-" + name + "-" + width + ".png"), scale: "css" });
      eq(await side.isVisible(), false, "打开画布不占侧栏");
      await opener.focus();
      await page.keyboard.press("Enter");
      await side.waitFor();
      eq(await page.locator("#shot.current").count(), 1, "键盘选中编辑目标");
      if (width > 600) {
        eq(await side.evaluate(s => document.querySelector("#shot").getBoundingClientRect().right < s.getBoundingClientRect().left),
          true, "打开属性后保留目标节点及其操作");
      }
      eq(await side.evaluate(s => s.clientWidth >= s.scrollWidth), true, "面板无横向溢出");
      eq(await side.locator('[data-action="close-panel"]').evaluate(button => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }), true, "离线提示不遮挡收起操作");
      eq(await preview.count(), 2, "仅加载相邻两个预览");
      await shot("open");
      const search = side.locator("input[type=search]");
      await search.fill("SEED");
      const expand = side.locator("[data-action=expand-params]");
      await expand.click();
      eq(await search.inputValue(), "SEED", "展开保留搜索");
      await search.fill("");
      eq(await side.evaluate(s => {
        const groups = [...s.querySelectorAll("#fields section")].map(n => n.getBoundingClientRect());
        return groups.length > 4 && groups.every((a, i) => groups.slice(i + 1).every(b =>
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
      }), true, "展开后各参数组不相互遮挡");
      await shot("expanded");
      await expand.click();
      await side.locator('[data-key="megapixels"]').selectOption("8mp");
      eq(await page.locator('#shot [data-field-key="megapixels"]').inputValue(), "8mp", "离线设置与卡片同步");
      await side.getByRole("button", { name: "上一版" }).click();
      await preview.first().getByText("无法预览").waitFor();
      eq(await take(), 2, "翻页和预览失败不改当前版本");
      await page.evaluate(() => { window.telaCanvas.getNode("shot").busy = true; });
      await preview.nth(1).click();
      eq(await take(), 2, "任务进行中禁止切换");
      eq(await side.locator(".takeFeedback").textContent(), "任务进行中，结束后可切换版本或复用参数", "任务锁定原因可见");
      await page.evaluate(() => { delete window.telaCanvas.getNode("shot").busy; });
      await preview.nth(1).click();
      eq(await take(), 1, "点击缩略图切换版本");
      eq(await side.locator(".takeFeedback").textContent(), "已切换到第 2 版 · 可撤销", "切换反馈留在侧栏内");
      eq(await side.evaluate(s => {
        const box = s.getBoundingClientRect();
        const compare = s.querySelector("[data-action=compare-takes]").getBoundingClientRect();
        const message = s.querySelector(".takeFeedback").getBoundingClientRect();
        return message.bottom <= box.bottom + 1 && compare.bottom <= message.top;
      }), true, "切换反馈与比较入口同时可见");
      await shot("take");
      eq(await preview.nth(1).getAttribute("aria-pressed"), "true", "缩略图选中状态同步");
      await compare.click();
      await page.locator("dialog.takeCompare section").nth(1).getByText("复用参数").click();
      eq(await side.locator('[data-key="steps"]').inputValue(), "4", "复用参数后侧栏更新");
      eq(await compare.evaluate(b => b === document.activeElement), true, "比较结束焦点返回侧栏");
      await page.keyboard.press("Escape");
      eq(await side.isVisible(), false, "收起属性");
      eq(await opener.evaluate(b => b === document.activeElement), true, "收起后焦点返回细节按钮");
      eq(submissions, 0, "离线编辑与选片不提交任务");
      eq(errors, [], "无脚本异常");
      counts.cases++;
      console.log("PASS 生成属性 / 版本 / 键盘 / 离线 · " + width + " " + theme);
      await page.close();
    }
    const page = await browser.newPage({ viewport: { width: 1536, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    let submissions = 0;
    page.setDefaultTimeout(6000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route(url => url.origin !== base, route => route.abort());
    await page.route(base + "/t/api/generate/**", route => { submissions++; return route.abort(); });
    await page.route(base + "/preview/*.png", route => route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#537786"/></svg>',
    }));
    await page.goto(base);
    await page.waitForFunction(() => window.telaCanvas);
    await page.evaluate(() => {
      const app = window.telaCanvas;
      const image = (id, x) => {
        const takes = [0, 1].map(i => ({
          path: id + i + ".png",
          url: id === "second" && i === 0 ? "" : "/preview/" + id + i + ".png",
        }));
        return {
          ...app.createNode("image", x, 0), id, takes, take: 1, ...takes[1],
          p: { aspect: "16:9", megapixels: "4mp", steps: 9 },
        };
      };
      Object.assign(app.getBoard(), { x: 84, y: 104, z: 0.9 });
      app.setNodes([image("first", 0), image("second", 550), { ...app.createNode("text", 0, 490), id: "note" }]);
      app.draw();
    });
    const panel = page.locator("aside.editor");
    const target = () => panel.evaluate(s => [
      document.querySelector("article.current")?.id || null, s.hidden ? null : s.dataset.node,
    ]);
    const open = id => page.locator("#" + id + " [data-action=details]").click();
    const title = id => page.locator("#" + id + " .title").first();
    const position = { x: 76, y: 14 };
    const original = panel.locator(".nodeTools a");
    const preview = panel.locator("[data-action=select-take]");
    const search = panel.locator("#paramSearch");
    await open("first");
    await search.fill("steps");
    await preview.first().click();
    eq(await original.getAttribute("href"), "/preview/first0.png", "切版后原文件链接随预览更新");
    eq(await search.inputValue(), "steps", "切版保留参数搜索");
    await page.locator("nav [data-action=undo]").click();
    eq(await target(), [null, null], "撤销后收起旧节点的属性");
    await open("first");
    eq(await original.getAttribute("href"), "/preview/first1.png", "撤销恢复原文件地址");
    await title("second").click({ position, modifiers: ["Control"] });
    eq(await target(), [null, null], "多选不保留单节点编辑入口");
    eq(await page.locator("#cards article.focus").count(), 2, "多选仍生效");
    await open("second");
    await preview.first().click();
    eq(await original.count(), 0, "只有本地路径的版本不能打开上一版的文件");
    await preview.last().click();
    eq(await original.getAttribute("href"), "/preview/second1.png", "重新选择带地址的版本恢复链接");
    await page.locator("#note textarea").first().click();
    await page.keyboard.insertText("继续输入");
    eq(await target(), ["note", null], "选择文本收起生成属性");
    eq(await page.locator("#note textarea").first().inputValue(), "继续输入", "收起时不抢输入焦点");
    await open("first");
    await title("second").click({ position });
    await title("first").click({ position });
    await title("second").click({ position });
    eq(await target(), ["second", "second"], "快速切换后跟随最后一次选择");
    const panStart = await page.evaluate(() => window.telaCanvas.getBoard().x);
    await page.mouse.move(982, 665);
    await page.mouse.down();
    await page.mouse.move(1022, 685);
    await page.mouse.up();
    eq(await target(), ["second", "second"], "平移期间保留当前节点及面板");
    eq(await page.evaluate(() => window.telaCanvas.getBoard().x), panStart + 40, "平移只移动拖动的距离");
    await page.mouse.click(982, 665);
    eq(await target(), [null, null], "单击空白退出选择");
    await open("second");
    await title("second").click({ button: "right", position });
    await page.locator("#choices [data-action=duplicate-node]").click();
    const copy = await page.locator("article.current").getAttribute("id");
    eq(!!copy && !["first", "second", "note"].includes(copy), true, "复制后选中副本");
    eq(await target(), [copy, copy], "副本与面板同步");
    await panel.locator('[data-key="megapixels"]').selectOption("8mp");
    eq(await page.evaluate(id => ["second", id].map(k => window.telaCanvas.getNode(k).p.megapixels), copy),
      ["4mp", "8mp"], "侧栏参数只更改副本");
    await page.screenshot({ path: artifactPath("screenshots/inspector-copy.png") });
    await panel.locator(".nodeTools > summary").click();
    await panel.locator("[data-action=remove]").click();
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.map(n => n.id)),
      ["first", "second", "note"], "删除只移除当前副本");
    await page.locator("nav [data-action=undo]").click();
    eq(await page.evaluate(id => window.telaCanvas.getNode(id).p.megapixels, copy), "8mp", "撤销恢复副本");
    counts.cases++;
    console.log("PASS 选中目标 / 复制删除 / 多选 / 撤销 / 版本文件");
    await page.route(base + "/t/api/history/inspector-case", route => route.fulfill({ json: { task: {
      id: "inspector-case", status: "done", result_url: "/preview/complete.png", result: { path: "complete.png" },
    } } }));
    await open("first");
    await search.fill("steps");
    await page.evaluate(() => { window.telaCanvas.getNode("first").job = "inspector-case"; });
    await page.waitForFunction(() => window.telaCanvas.getNode("first").path === "complete.png");
    eq((await original.getAttribute("href")).endsWith("/preview/complete.png"), true, "新文件地址可达");
    eq(await original.getAttribute("href"), await page.evaluate(() => window.telaCanvas.getNode("first").url),
      "后台任务完成更新当前版本原文件");
    eq(await panel.locator(".trayTitle span").textContent(), "3 / 3", "后台任务完成更新版本序号");
    eq(await search.inputValue(), "steps", "任务完成保留筛选条件");
    eq(submissions, 0, "面板操作未触发提交");
    eq(errors, [], "选中和任务切换无异常");
    counts.cases++;
    console.log("PASS 后台任务完成时同步文件链接与版本");
    await page.close();
    return counts;
  } finally {
    await browser.close();
  }
}
