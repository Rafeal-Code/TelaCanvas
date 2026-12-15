import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runCreationSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, message);
  };
  const errors = [];
  const open = async (boards, width = 1366, height = 800, colorScheme = "light") => {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme });
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.route(u => u.origin !== base, r => r.abort());
    await page.addInitScript(boards => {
      localStorage.telaBoards ??= JSON.stringify({ index: 0, boards });
    }, boards);
    return page;
  };
  try {
    const boards = Array.from({ length: 15 }, (_, i) =>
      ({ title: "风吹过站台 · " + i, x: 0, y: 0, z: 1, nodes: [] }));
    const page = await open(boards, 390, 680, "dark");
    await page.goto(base);
    const menu = page.locator("#boards");
    const blank = page.locator('[data-action="create-board"][data-arg="blank"]');
    const entries = page.locator('[data-action="change-board"]');
    await menu.click();
    eq(await blank.evaluate(b => b === document.activeElement), true, "键盘焦点进入新建项目");
    eq(await entries.count(), 15, "旧画布完整可达");
    await page.keyboard.press("Escape");
    eq(await menu.evaluate(b => b === document.activeElement), true, "Esc 返回入口");
    await menu.click();
    await entries.nth(12).click();
    await menu.click();
    await blank.click();
    await page.locator("#emptyGuide").waitFor();
    eq(await menu.textContent(), "未命名项目", "空项目可直接开始");
    await menu.click();
    await blank.click();
    eq(await menu.textContent(), "未命名项目 2", "名称不冲突");
    await page.reload();
    await menu.click();
    eq(await entries.evaluateAll(items => items.slice(0, 4).map(b => b.dataset.arg)),
      ["16", "15", "12", "0"], "刷新保留访问顺序");
    eq(await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[12].title),
      boards[12].title, "原始顺序不变");
    eq(await page.locator(".projectStart").evaluate(el => el.getBoundingClientRect().bottom < innerHeight),
      true, "新建和常用模板无需滚动");
    await page.screenshot({ path: artifactPath("screenshots/projects-dark.png") });
    await page.close();
    counts.cases++;
    console.log("PASS 项目入口 / 最近画布 / 原顺序 / 键盘操作");
    const create = await open([{
      title: "站台 · 预演", x: 16, y: 58, z: 0.79,
      nodes: [
        { id: "s", k: "story", x: 0, y: 0, links: [], p: {}, idea: "初夏，站台。少女第一次独自出城。" },
        ...["v", "w"].map((id, i) => ({ id, k: "video", x: 925, y: i * 400, links: [], p: {} })),
      ],
    }]);
    let down = true;
    let writes = 0;
    await create.route(base + "/t/api/status", r => down ?
      r.fulfill({ status: 502, json: { detail: "离线" } }) : r.continue());
    await create.route(base + "/tools/config", r => r.fulfill({ json: {} }));
    await create.route(base + "/tools/write", r => { writes++; return r.abort(); });
    let previewOffline = true;
    await create.route(base + "/t/api/preview-cmd", r => previewOffline ?
      r.fulfill({ status: 502, json: { detail: "无法访问预检接口" } }) : r.fulfill({ json: {
      vram_plan: { level: "ok" }, readiness: { ready: false, reasons: ["缺少视频模型"] },
    } }));
    await create.goto(base);
    await create.getByText("尚未配置提示词模型").waitFor();
    await create.locator("#backendHint").waitFor();
    await create.waitForTimeout(800);
    eq(await create.locator(".pressure[data-level=error]").count(), 0, "未连接不误称参数错误");
    eq(await create.locator(".pressure").allTextContents(), ["", ""], "仅保留全局离线提示");
    await create.screenshot({ path: artifactPath("screenshots/creation-offline.png") });
    await create.locator(".modelHint button").click();
    await create.locator("#sourceType").waitFor();
    eq(await create.locator("#provider").isVisible(), true, "创作区直接进入模型设置");
    await create.keyboard.press("Escape");
    down = false;
    await create.locator('[data-action="retry-backend"]').click();
    await create.getByText(/参数预检暂不可用/).waitFor();
    eq(await create.locator(".pressure[data-level=error]").count(), 0, "仅预检服务中断不误报参数错误");
    previewOffline = false;
    await create.locator('[data-action="retry-backend"]').click();
    await create.locator("#v .pressure[data-level=error]").waitFor();
    eq(await create.locator("#v .pressure p").textContent(), "缺少视频模型", "恢复后展示真实错误");
    eq(writes, 0, "配置检查不调用推理");
    await create.close();
    counts.cases++;
    console.log("PASS 离线提示 / 创作配置入口 / 恢复后重新预检");
    const edit = await open([{
      title: "出发 · 剪辑", x: 16, y: 8, z: 1,
      nodes: [
        { id: "v", k: "video", x: -900, y: 0, links: [], p: {}, take: 0,
          takes: [{ path: "first.mp4" }, { path: "second.mp4" }] },
        { id: "c", k: "cut", x: 0, y: 0, width: 354, links: ["v"], p: {}, takeRefs: { v: 7 } },
      ],
    }], 400, 840, "dark");
    let budget, render, release;
    const wait = new Promise(resolve => { release = resolve; });
    let hold = false;
    await edit.route(base + "/prod/budget", async route => {
      budget = route.request().postDataJSON().clips;
      if (hold) await wait;
      await route.fulfill({ json: { duration: 4, clips: 1, required_bytes: 2 ** 30, disk_free_bytes: 2 ** 34 } });
    });
    await edit.route(base + "/prod/render", route => {
      render = route.request().postDataJSON().clips;
      return route.fulfill({ json: { path: "result.mp4" } });
    });
    await edit.goto(base);
    const check = edit.locator('[data-action="check-export"]');
    const report = edit.locator(".exportCheck");
    await check.click();
    await edit.getByText(/版本已失效/).waitFor();
    eq(budget, undefined, "失效版本不会静默改用当前视频");
    await edit.locator(".takePick").selectOption("1");
    await check.click();
    await edit.getByText(/预计时长 4 秒/).waitFor();
    eq(budget[0].path, "second.mp4", "检查应用指定版本");
    eq(render, undefined, "检查不触发导出");
    eq(await report.evaluate(el => el.scrollWidth <= el.clientWidth), true, "窄屏检查结果可读");
    await edit.screenshot({ path: artifactPath("screenshots/export-check-dark.png") });
    hold = true;
    await check.click();
    await edit.getByText(/正在检查片段/).waitFor();
    await edit.locator('[data-change="trim-clip"][data-prop="start"]').fill("1");
    await edit.keyboard.press("Tab");
    release();
    await edit.waitForFunction(() => !document.querySelector('[data-action="check-export"]').disabled);
    eq(await report.textContent(), "", "剪辑已改，忽略过期估算");
    hold = false;
    await check.click();
    await edit.getByText(/预计时长 4 秒/).waitFor();
    await edit.locator('[data-work="render"]').click();
    await edit.getByText(/已导出 · 24 fps/).waitFor();
    eq(render, budget, "导出与最新检查使用相同版本和裁切");
    eq(render[0].start, 1, "使用修改后的入点");
    let finish;
    const result = new Promise(resolve => { finish = resolve; });
    await edit.route(base + "/prod/render", async route => {
      await result;
      await route.fulfill({ json: { path: "old-timeline.mp4" } });
    });
    const pending = edit.waitForRequest(base + "/prod/render");
    await edit.locator('[data-work="render"]').click();
    await pending;
    await edit.locator('[data-change="trim-clip"][data-prop="start"]').fill("2");
    await edit.keyboard.press("Tab");
    finish();
    await edit.locator(".workNote").filter({ hasText: "old-timeline.mp4" }).waitFor();
    eq(await edit.evaluate(() => window.telaCanvas.getNode("c").path), "result.mp4", "过期成片不覆盖记录");
    await edit.close();
    counts.cases++;
    console.log("PASS 导出检查 / 忽略过期结果 / 指定版本和裁切");
    eq(errors, [], "浏览器无未处理异常");
    return counts;
  } finally {
    await browser.close();
  }
}
