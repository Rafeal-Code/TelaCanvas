import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const takes = [0, 1, 2].map(i => ({
  path: "frame" + i + ".png", url: "/frames/" + i + ".png",
  params: { seed: i + 13, steps: i === 1 ? "8" : 6 + i, aspect: "16:9", megapixels: "4mp", token: "secret",
    ...(i === 1 ? { checkpoint: "", cfg: 0 } : {}) },
  verdict: ["构图完整", "山脊偏暗", "保留远景"][i],
}));
const frame = i => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">' +
  '<rect width="640" height="360" fill="' + ["#c3cce9", "#e8bd92", "#f3d6bd"][i] + '"/>' +
  '<circle cx="' + (430 - i * 70) + '" cy="' + (100 + i * 30) + '" r="51" fill="#fffbee"/>' +
  '<path d="M0 224 L180 112 L416 250 L520 142 L640 225 V360 H0Z" fill="#6c819a"/>' +
  '<path d="M0 244 Q200 330 380 254 T640 220 V360 H0Z" fill="#324761"/></svg>';

export async function runTakeCompareSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (a, b, msg) => { counts.assertions++; assert.deepEqual(a, b, msg); };
  try {
    for (const theme of ["light", "dark"]) {
      const narrow = theme === "dark";
      const viewport = narrow ? { width: 420, height: 780 } : { width: 1366, height: 800 };
      const page = await browser.newPage({ viewport, colorScheme: theme });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      let posts = 0;
      await page.route(u => u.origin !== base, r => r.abort());
      await page.route("**/frames/*.png", r => r.fulfill({
        contentType: "image/svg+xml", body: frame(Number(r.request().url().at(-5))),
      }));
      await page.route("**/t/api/generate/**", r => { posts++; return r.abort(); });
      await page.addInitScript(({ takes, theme }) => {
        localStorage.themeChoice = theme;
        localStorage.telaBoards ??= JSON.stringify({
          index: 0, boards: [{ title: "第四场 · 晨雾", x: 32, y: 32, z: 0.9, nodes: [
            { id: "shot", k: "image", x: 0, y: 0, links: [], shot: "第 4 镜 · 晨雾",
              path: takes[2].path, url: takes[2].url, take: 2, takes,
              p: { seed: 47, steps: 12, aspect: "16:9", megapixels: "4mp", ref_images: ["keep"] } },
          ] }],
        });
      }, { takes, theme });
      await page.goto(base);
      const opener = page.locator('#shot [data-action="compare-takes"]');
      const node = () => page.evaluate(() => window.telaCanvas.getNode("shot"));
      const shot = label => page.screenshot({ path: artifactPath("screenshots/takes-" + label + "-" + theme + ".png") });
      eq(await opener.textContent(), "版本 3/3", "显示当前和总版本数");
      await page.locator("#shot .pressure summary").waitFor();
      await shot("card");
      await opener.click();
      const dialog = page.locator("dialog.takeCompare");
      const pair = dialog.locator("section");
      const right = pair.nth(1);
      eq(await pair.count(), 2, "只加载所选两版");
      const b = right.locator("select");
      eq(await b.evaluate(el => el === document.activeElement), true, "打开后聚焦对照版本");
      eq(await dialog.locator("tr.changed th").allTextContents(), ["随机种子", "模型", "引导强度"],
        "数字与等值的数字文本不重复标为差异");
      eq(await dialog.locator("tr.changed td").allTextContents(), ["15", "14", "未记录", "空值", "未记录", "0"],
        "未记录、空值和零彼此区分");
      eq(await dialog.locator(".takeSummary").textContent(), "3 项参数不同", "计数与显示结果一致");
      eq(await dialog.getByRole("status").textContent(),
        "剪辑台未指定版本的片段会跟随切换，已指定的保持原版。复用参数不会启动生成。",
        "说明未指定版本时切换的影响");
      eq(await dialog.evaluate(d => d.querySelector('[role="status"]').getBoundingClientRect().bottom <=
        d.getBoundingClientRect().bottom), true, "长参数表前能看到切换影响");
      await shot("mixed-values");
      await page.keyboard.press("Space");
      await page.keyboard.press("Home");
      await page.keyboard.press("Enter");
      eq(await b.inputValue(), "0", "键盘切换对照画面");
      await right.locator("select").selectOption("0");
      await dialog.locator("img").evaluateAll(images => Promise.all(images.map(i => i.decode())));
      eq(await dialog.locator("img").evaluateAll(images => images.map(img => img.getAttribute("src"))),
        [takes[2].url, takes[0].url], "按索引切换对照画面");
      eq(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1), true, "对比面板无横向溢出");
      eq((await dialog.textContent()).includes("secret"), false, "不显示敏感字段");
      eq(await dialog.locator("tr.changed th").allTextContents(), ["随机种子", "步数"], "标出实际不同的参数");
      eq(await dialog.locator("tr.changed td").allTextContents(), ["15", "13", "8", "6"], "两列分别对应所选版本");
      eq(await dialog.locator(".takeSummary").textContent(), "2 项参数不同", "差异有文本提示");
      eq(await pair.evaluateAll(sections => sections.every(section =>
        section.querySelector(".takePreview").clientWidth === section.querySelector(".takeChoices").clientWidth)),
      true, "预览区与操作区左右对齐");
      await shot("compare");
      await b.focus();
      await page.keyboard.press("Tab");
      eq(await right.getByText("使用此版").evaluate(el => el === document.activeElement), true, "版本后可直接选择当前对照");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const filter = dialog.getByRole("button", { name: "仅看差异" });
      eq(await filter.evaluate(el => el === document.activeElement), true, "键盘可达差异筛选");
      await page.keyboard.press("Space");
      eq(await dialog.locator("tbody tr:visible th").allTextContents(), ["随机种子", "步数"], "筛选只显示差异");
      await shot("differences");
      await b.selectOption("2");
      eq(await dialog.locator(".takeSummary").textContent(), "已选择同一版", "同版有提示");
      eq(await filter.isVisible(), false, "同版不保留无效筛选");
      eq(await dialog.locator("tbody tr:visible").count(), 4, "重置筛选后所有参数可见");
      await b.selectOption("0");
      await right.getByText("复用参数").click();
      let n = await node();
      eq([n.take, n.p.seed, n.p.steps, n.p.ref_images, n.p.token], [2, 13, 6, ["keep"], undefined],
        "只复用参数，保留版本和素材");
      await page.locator('[data-action="undo"]').first().click();
      eq((await node()).p.seed, 47, "复用可撤销");
      await opener.click();
      await right.getByText("使用此版").click();
      n = await node();
      eq([n.take, n.path, n.url, n.p.seed, n.audit], [1, takes[1].path, takes[1].url, 47, takes[1].verdict],
        "版本、文件、预览和审片意见同步，参数不变");
      await page.reload();
      eq(await opener.textContent(), "版本 2/3", "刷新保留选择");
      await opener.click();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      eq(await opener.evaluate(b => document.activeElement === b), true, "Esc 释放预览并恢复焦点");
      await page.locator('#shot [data-action="details"]').click();
      // 属性栏的工作流下拉改用官方工作流令牌（group/workflow），不再按节点种类切换。
      const flow = page.locator('[data-change="workflow"]');
      await flow.selectOption("video/standard");
      eq(await opener.count(), 0, "切换工作流不混用版本");
      await flow.selectOption("image/standard");
      eq((await node()).path, takes[1].path, "切回原工作流保留选片");
      eq(posts, 0, "选片与复用均不提交任务");
      eq(errors, [], "无脚本异常");
      counts.cases++;
      console.log("PASS 多版本比较 / 复用 / 撤销 / 刷新 / 切换工作流 · " + theme);
      await page.close();
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 780 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route(u => u.origin !== base, r => r.abort());
    let complete;
    const pending = new Promise(resolve => { complete = resolve; });
    await page.route("**/t/api/history/video-job", async r => {
      await pending;
      await r.fulfill({ json: { task: { id: "video-job", status: "done", result: { path: "new.mp4" } } } });
    });
    await page.route("**/m/api/jobs", r => r.fulfill({ json: [
      { id: "mie-job", session_id: "session-2", status: "done", attempt_id: "a2" },
      { id: "hd-job", session_id: "session-2", status: "done", refine_id: "r2" },
    ] }));
    await page.route("**/m/api/sessions/session-2", r => r.fulfill({ json: {
      id: "session-2", attempts: [{ id: "a2", video_url: "/media/session-2/a2.mp4" }],
      refines: [{ id: "r2", video_url: "/media/session-2/r2.mp4" }],
    } }));
    await page.route("**/seed/seedvr-job", r => r.fulfill({ json: { status: "done", path: "upscaled.mp4" } }));
    await page.addInitScript(() => {
      const nodes = ["video", "mie", "hd", "seedvr"].map((k, i) => ({
        id: k + "Node", k, x: i * 425, y: 10, job: k + "-job", links: [], p: { seed: 100 + i },
        last: k === "mie" ? { params: { seed: 101 } } : { seed: 100 + i },
        ...(k === "video" ? { path: "old.mp4", takes: [{ path: "old.mp4", seed: 44 }] } : {}),
        ...(k === "hd" ? { links: ["mieNode"] } : {}),
        ...(k === "mie" ? { path: "old-mie.mp4", url: "/old-mie.mp4", result: { session_id: "session-1", attempt_id: "a1" } } : {}),
      }));
      localStorage.telaBoards = JSON.stringify({ index: 0, boards: [{ title: "版本存档", x: 30, y: 30, z: 0.8, nodes }] });
    });
    const request = page.waitForRequest("**/t/api/history/video-job");
    await page.goto(base);
    await request;
    const versions = id => page.locator("#" + id + ' [data-action="compare-takes"]');
    await versions("videoNode").click();
    eq(await page.getByText("复用参数", { exact: true }).isDisabled(), true, "运行中的任务禁用复用");
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      window.telaCanvas.getBoard().nodes.forEach((n, i) => window.telaCanvas.setVal(n.id, "seed", String(900 + i)));
    });
    complete();
    await page.waitForFunction(() => window.telaCanvas.getBoard().nodes.every(n => n.completed));
    eq(await page.evaluate(() => window.telaCanvas.getBoard().nodes.map(n => [n.p.seed, n.takes.at(-1).seed])),
      [[900, 100], [901, 101], [902, 102], [903, 103]], "各引擎完成时采用提交时的参数，保留新编辑");
    eq(await page.evaluate(() => window.telaCanvas.getNode("hdNode").takes[0].source),
      { session_id: "session-2", refine_id: "r2" }, "记录准确的高清重建编号");
    await versions("mieNode").click();
    await page.getByText("使用此版", { exact: true }).click();
    eq(await page.evaluate(() => window.telaCanvas.getNode("mieNode").result),
      { session_id: "session-1", attempt_id: "a1" }, "原预览切回原会话以供高清重建");
    await versions("mieNode").click();
    await page.getByText("使用此版", { exact: true }).click();
    eq(await page.evaluate(() => window.telaCanvas.getNode("mieNode").result),
      { session_id: "session-2", attempt_id: "a2" }, "新预览使用匹配会话");
    await versions("mieNode").click();
    await page.getByText("使用此版", { exact: true }).click();
    await page.route("**/m/api/health", r => r.fulfill({ json: { ok: true } }));
    await page.route("**/m/api/sessions/*/refine", r => r.fulfill({ json: {
      job: { id: "mock-refine", session_id: "session-1", refine_id: "r3" },
    } }));
    const sent = page.waitForRequest("**/m/api/sessions/*/refine");
    await page.locator("#hdNode .run").click();
    const refine = await sent;
    eq([new URL(refine.url()).pathname, refine.postDataJSON().attempt_id],
      ["/m/api/sessions/session-1/refine", "a1"], "模拟高清重建提交使用选定的旧版会话和编号");
    eq(errors, [], "四种任务完成无脚本异常");
    counts.cases++;
    console.log("PASS 四种任务参数快照与 Mie 会话切换");
    await page.close();
    return counts;
  } finally { await browser.close(); }
}
