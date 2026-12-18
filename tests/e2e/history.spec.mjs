import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

export async function runHistorySuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const errors = [];
  const eq = (a, b, msg) => {
    assert.deepEqual(a, b, msg);
    counts.assertions++;
  };
  const pass = name => {
    counts.cases++;
    console.log("PASS " + name);
  };
  const open = async (width, height, colorScheme, extra = []) => {
    const p = await browser.newPage({ viewport: { width, height }, colorScheme });
    p.setDefaultTimeout(7000);
    p.on("pageerror", e => errors.push(e.message));
    await p.route(u => u.origin !== base, r => r.abort());
    await p.addInitScript(extra => {
      const board = { title: "片头设计", x: 30, y: 120, z: 1, nodes: [
        { id: "v", k: "text", x: 0, y: 0, p: {}, links: [], text: "雨后，山谷升起薄雾。" },
      ] };
      localStorage.telaBoards = JSON.stringify({ index: 0, boards: [board, ...extra] });
    }, extra);
    return p;
  };
  const shot = (p, name) => p.screenshot({ path: artifactPath("screenshots/history-" + name + ".png") });
  const output = name => ({ items: [{ id: name, kind: "video", result_url: "/movie.mp4", title: name,
    result: { path: "D:/renders/" + name + ".mp4" }, prompt: "prompt-" + name }] });
  const studio = u => u.origin === base && u.pathname === "/t/api/history";
  const btn = 'header [data-action="history-panel"]';
  const reload = '[data-action="reload-history"]';
  const issue = ".historyNotice span";
  const offline = { status: 502, json: { detail: "internal" } };
  try {
    const p = await open(390, 730, "dark");
    let mode = "offline";
    const trash = [];
    const leave = Promise.withResolvers();
    const restore = Promise.withResolvers();
    const moves = [];
    await p.route(base + "/t/api/status", r => r.fulfill(offline));
    await p.route(studio, r => r.fulfill(mode === "offline" ? offline :
      { json: mode === "empty" ? { items: [] } : output("雾中列车") }));
    await p.route(base + "/m/api/sessions", r => r.fulfill(mode === "offline" ? offline : {
      json: mode === "partial" ? [{ id: "lost" }] : [],
    }));
    await p.route(base + "/m/api/sessions/lost", r => r.fulfill({ status: 500, json: {} }));
    await p.route(base + "/prod/catalog", r => r.fulfill(mode === "catalog" ? offline : { json: { items: [], trash } }));
    await p.route(base + "/prod/trash", async r => {
      const data = r.request().postDataJSON();
      moves.push(data);
      await (data.restore ? restore : leave).promise;
      if (data.restore) trash.pop();
      else trash.push({ id: "A", path: data.path });
      return r.fulfill({ json: {} });
    });
    await p.goto(base);
    await p.locator(btn).click();
    eq(await p.locator(issue).innerText(), "Tela Studio 未连接", "未用空结果覆盖离线");
    eq(await p.locator("aside.historyView").evaluate(el => el.scrollWidth <= el.clientWidth), true, "窄屏无横向滚动");
    await shot(p, "offline");
    mode = "partial";
    await p.locator(reload).click();
    await p.locator(".take small").waitFor();
    eq(await p.locator(issue).innerText(), "已读取 1 条结果", "已停用的来源不会干扰历史");
    eq(await p.locator(".take small").getAttribute("title"), "雾中列车", "保留可读来源");
    eq(await p.locator(".historyUnavailable").innerText(), "无法预览，请检查素材和服务连接后刷新", "预览失败仍可读取内容");
    eq(await p.locator(".takeTools button").evaluateAll(buttons =>
      buttons.length > 0 && buttons.every(b => parseFloat(getComputedStyle(b).fontSize) >= 13 &&
        b.offsetHeight >= 32 && b.scrollWidth <= b.clientWidth)), true, "历史操作可读且按钮不裁字");
    await shot(p, "partial");
    mode = "catalog";
    await p.locator(reload).click();
    eq(await p.locator(issue).innerText(), "本机成片与回收区 未连接", "单独提示本机目录离线");
    eq(await p.locator('[data-action="drop-asset"]').isDisabled(), true, "无法核实回收区时禁止删除");
    mode = "empty";
    await p.locator(reload).click();
    eq(await p.locator(issue).innerText(), "还没有生成结果", "服务恢复后正常空态");
    pass("历史离线、重试、部分可用、真实空列表");
    mode = "ready";
    await p.locator(reload).click();
    await p.locator('[data-change="history-mode"]').selectOption("grid");
    eq(await p.locator("aside.historyView").evaluate(el => el.scrollWidth <= el.clientWidth), true, "矩阵窄屏无横向滚动");
    await p.locator(".historyUnavailable").waitFor();
    await shot(p, "grid");
    p.on("dialog", d => d.accept());
    const drop = p.locator('[data-action="drop-asset"]');
    const reuse = p.locator('[data-action="reuse-record"]');
    const moving = p.waitForRequest(base + "/prod/trash");
    await drop.click();
    await moving;
    await p.locator('[data-change="history-mode"]').selectOption("flow");
    eq(await drop.isDisabled(), true, "切换布局不能重复回收");
    eq(await reuse.isDisabled(), true, "回收中禁止复用文件");
    eq(await p.locator('[data-action="restore-take"]').isDisabled(), true, "回收中禁止复原为新画布");
    eq(await p.locator(".historyActivity").innerText(), "正在移入回收区…", "提示未完成的回收操作");
    eq(await p.locator('[data-action="reuse-prompt"]').isEnabled(), true, "仍可使用文字提示词");
    await p.locator(reload).click();
    eq(await drop.isDisabled(), true, "刷新记录仍按路径识别回收中的文件");
    await drop.dispatchEvent("click");
    await reuse.dispatchEvent("click");
    eq(await p.evaluate(() => window.telaCanvas.getBoard().nodes.length), 1, "待回收文件未写入画布");
    await shot(p, "moving");
    leave.resolve();
    await p.getByRole("button", { name: "回收区 1" }).click();
    await p.locator(".trashItem").waitFor();
    eq((await p.locator(".trashItem p").textContent()).trim(), "雾中列车.mp4", "回收的是所选文件");
    const undo = p.locator('[data-action="restore-asset"]');
    const restoring = p.waitForRequest(base + "/prod/trash");
    await undo.click();
    await restoring;
    await p.getByRole("button", { name: "记录", exact: true }).click();
    await p.getByRole("button", { name: "回收区 1" }).click();
    eq(await undo.isDisabled(), true, "重新进入回收区不重复恢复");
    await undo.dispatchEvent("click");
    restore.resolve();
    await p.getByText("回收区为空").waitFor();
    eq(moves, [{ path: "D:/renders/雾中列车.mp4" }, { restore: "A" }], "仅发生模拟移动与恢复");
    await p.getByRole("button", { name: "记录", exact: true }).click();
    eq(await p.locator(".take").count(), 1, "恢复后重新可见");
    let task = { id: "另一个任务", params: { prompt: "其他内容" } };
    await p.route(base + "/t/api/history/*", r => r.fulfill({ json: { task } }));
    await p.locator('[data-action="restore-take"]').click();
    await p.locator("#toast").filter({ hasText: "任务编号与所选记录不符" }).waitFor();
    task = { id: "雾中列车", params: { ref_items: "错误格式" } };
    await p.locator('[data-action="restore-take"]').click();
    await p.locator("#toast").filter({ hasText: "任务参数不完整" }).waitFor();
    eq(await p.evaluate(() => window.telaCanvas.getBoard().title), "片头设计", "拒绝错配或损坏的复原请求");
    await p.keyboard.press("Escape");
    eq(await p.locator(btn).evaluate(el => el === document.activeElement), true, "Esc 返回历史按钮");
    await p.close();
    pass("历史矩阵与回收区恢复");
    const race = await open(1366, 768, "light");
    const started = race.waitForRequest(request => studio(new URL(request.url())));
    const release = Promise.withResolvers();
    const returned = Promise.withResolvers();
    let n = 0;
    await race.route(studio, async r => {
      if (++n === 1) {
        await release.promise;
        await r.fulfill({ json: output("旧") });
        returned.resolve();
      } else await r.fulfill({ json: output("新") });
    });
    await race.route(base + "/m/api/sessions", r => r.fulfill({ json: [] }));
    await race.route(base + "/prod/catalog", r => r.fulfill({ json: { items: [], trash: [] } }));
    await race.goto(base);
    await race.locator(btn).click();
    await started;
    await race.locator(btn).click();
    eq(await race.locator(".take small").getAttribute("title"), "新", "新请求先完成");
    release.resolve();
    await returned.promise;
    await race.locator('[data-action="reuse-prompt"]').click();
    eq(await race.evaluate(() => window.telaCanvas.getBoard().nodes.at(-1).text), "prompt-新", "索引与屏幕一致");
    eq(await race.locator(".take small").getAttribute("title"), "新", "旧响应不能重绘");
    await race.evaluate(() => {
      window.telaCanvas.getBoard().nodes[0].workflowTakes = { image: { takes: [{ path: "d:/RENDERS/新.mp4" }] } };
    });
    let confirmations = 0;
    race.on("dialog", d => { confirmations++; return d.dismiss(); });
    await race.locator('[data-action="drop-asset"]').click();
    await race.getByText(/画布仍在使用此文件/).waitFor();
    eq(confirmations, 0, "旧工作流版本仍受保护");
    await race.close();
    pass("重复打开历史，旧响应不能覆盖记录或按钮索引");
    const q = await open(1280, 720, "light", [{ title: "月台", x: 0, y: 0, z: 1, nodes: [
      { id: "v", k: "video", p: {}, x: 30, y: 70, links: [], job: "live", queued: true, msg: "排队中" },
    ] }]);
    let running = false;
    await q.route(base + "/t/api/history/live", r => r.fulfill({ json: { task: running
      ? { id: "live", status: "running", progress_text: "采样 2 / 8" }
      : { id: "live", status: "queued" } } }));
    await q.route(studio, r => r.fulfill({ json: { items: [] } }));
    await q.route(base + "/m/api/sessions", r => r.fulfill({ json: [] }));
    await q.route(base + "/prod/catalog", r => r.fulfill({ json: { items: [], trash: [] } }));
    await q.goto(base);
    await q.locator(btn).click();
    await q.locator(reload).waitFor();
    eq(await q.locator(".historyJobs strong").innerText(), "排队中", "跨板队列");
    running = true;
    await q.locator(".historyJobs strong", { hasText: "生成中" }).waitFor();
    eq(await q.locator(".historyJobs button span").innerText(), "月台 · Tela 视频", "同 ID 不串画布");
    eq(await q.locator(issue).innerText(), "任务结束后可刷新查看结果", "排队时不误报空历史");
    await shot(q, "queue");
    await q.locator('[data-action="jump-job"]').click();
    eq(await q.locator("#boards").innerText(), "月台", "定位任务所属画布");
    await q.close();
    eq(errors, [], "没有未处理异常");
    pass("跨画布队列进度与跳转");
    const bulk = await open(1280, 760, "dark");
    const bulkMoves = [];
    const deletes = [];
    const purged = [];
    let archive = [];
    const clip = name => ({ id: "t" + name, kind: "video", result_url: "/" + name + ".mp4",
      title: name, result: { path: "D:/renders/" + name + ".mp4" }, prompt: name });
    await bulk.route(studio, r => r.fulfill({ json: { items: [clip("a"), clip("b")] } }));
    await bulk.route(base + "/m/api/sessions", r => r.fulfill({ json: [] }));
    await bulk.route(base + "/prod/catalog", r => r.fulfill({ json: { items: [], trash: archive, purged } }));
    await bulk.route(base + "/prod/trash", async r => {
      const data = r.request().postDataJSON();
      bulkMoves.push(data);
      if (data.items) {
        for (const item of data.items) {
          archive.push({ id: "A" + archive.length, name: item.path.split("/").pop(), path: item.path,
            url: "/prod/trashfile/a.mp4", source: item.source, taskId: item.taskId });
        }
      } else if (data.restore) {
        archive = archive.filter(item => !data.restore.includes(item.id));
      } else if (data.purge) {
        const rows = archive.filter(item => data.purge.includes(item.id));
        purged.push(...rows.map(row => row.path));
        archive = archive.filter(item => !data.purge.includes(item.id));
        return r.fulfill({ json: { purged: rows } });
      }
      return r.fulfill({ json: {} });
    });
    bulk.on("request", request => {
      if (request.method() === "DELETE") deletes.push(new URL(request.url()).pathname);
    });
    await bulk.goto(base);
    await bulk.locator(btn).click();
    const picks = bulk.locator(".historyItems .historyPick input");
    await picks.first().waitFor();
    eq(await picks.count(), 2, "两条记录都可选");
    await picks.nth(0).check();
    await picks.nth(1).check();
    eq((await bulk.locator(".histBulk span").innerText()).trim(), "已选 2 项", "批量栏显示选择数");
    await bulk.locator('[data-action="trash-selected"]').click();
    await bulk.getByRole("button", { name: "回收区 2" }).waitFor();
    eq(bulkMoves.length, 1, "一次提交批量回收");
    eq(bulkMoves[0].items.map(item => item.taskId).sort(), ["ta", "tb"], "带上 Studio 任务编号");
    eq(await bulk.locator(".histBulk").isHidden(), true, "完成后清空选择");
    eq(await bulk.locator(issue).innerText(), "还没有生成结果", "回收的记录不再出现");
    await bulk.getByRole("button", { name: "回收区 2" }).click();
    eq(await bulk.locator(".trashItem").count(), 2, "回收区列出两项");
    eq((await bulk.locator(".trashItem p").first().textContent()).trim(), "a.mp4", "显示原文件名");
    await bulk.locator(".trashItem").nth(1).locator(".historyPick input").check();
    eq((await bulk.locator(".histBulk span").innerText()).trim(), "已选 1 项", "回收区选择计数");
    bulk.on("dialog", dialog => dialog.accept());
    await bulk.locator('[data-action="purge-selected"]').click();
    await bulk.waitForFunction(() => document.querySelectorAll(".trashItem").length === 1);
    eq(bulkMoves.at(-1).purge, ["A1"], "永久删除所选项");
    eq(deletes, ["/t/api/history/tb"], "同时删掉 Studio 的历史行");
    eq((await bulk.locator(".trashItem p").textContent()).trim(), "a.mp4", "其余文件仍在回收区");
    await bulk.getByRole("button", { name: "记录", exact: true }).click();
    await bulk.getByRole("button", { name: "回收区 1" }).waitFor();
    eq(await bulk.locator(issue).innerText(), "还没有生成结果", "已删除与已回收的记录都不出现");
    await bulk.getByRole("button", { name: "回收区 1" }).click();
    await bulk.locator(".trashItem .historyPick input").check();
    await bulk.locator('[data-action="restore-selected"]').click();
    await bulk.getByText("回收区为空").waitFor();
    eq(bulkMoves.at(-1).restore, ["A0"], "恢复所选项");
    await bulk.getByRole("button", { name: "记录", exact: true }).click();
    eq(await bulk.locator(".take").count(), 1, "恢复后记录重新可见");
    eq((await bulk.locator(".take small").textContent()).includes("a"), true, "恢复的是被回收的那条");
    await bulk.close();
    pass("回收区批量移入、永久删除与恢复");
    return counts;
  } finally {
    await browser.close();
  }
}
