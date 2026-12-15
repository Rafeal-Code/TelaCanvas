// Browser regression suite against tests/e2e/mock-host.mjs.
// Covers save failures, job recovery semantics, and duplicate-submit guards.
// Run: node tests/e2e/run.mjs  (after: npm install --no-save playwright-core)

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const seedBoard = (nodes) => ({
  index: 0,
  boards: [{ title: "测试画布", x: 0, y: 0, z: 1, nodes }],
});

const runningNode = () => ({
  id: "n1",
  k: "video",
  x: 80,
  y: 80,
  links: [],
  p: { aspect: "16:9", mp: "0.5", seconds: 5 },
  note: "",
  shot: "",
  job: "job-e2e",
  started: Date.now() - 4000,
  msg: "已提交",
});

const mieNode = () => ({
  id: "n1",
  k: "mie",
  x: 80,
  y: 80,
  links: [],
  p: { aspect: "16:9", frames: 107, mp: 0.5 },
  note: "",
  job: "job-mie",
  started: Date.now() - 3000,
  msg: "已提交",
});

const seedvrNode = () => ({
  id: "n1",
  k: "seedvr",
  x: 80,
  y: 80,
  links: [],
  p: { resolution: 1088, max_resolution: 0, batch_size: 5, temporal_overlap: 1, seed: 42 },
  note: "",
  job: "11111111-2222-3333-4444-555555555555",
  started: Date.now() - 3000,
  msg: "已提交",
});

const parentWithAutoChild = () => {
  const parent = runningNode();
  const child = {
    id: "c1",
    k: "seedvr",
    x: 560,
    y: 80,
    links: ["n1"],
    auto: true,
    p: { resolution: 1088, max_resolution: 0, batch_size: 5, temporal_overlap: 1, seed: 42 },
    note: "",
    msg: "",
  };
  return [parent, child];
};

export async function runRecoverySuite({ base, chromePath }) {
  const browser = await chromium.launch(
    chromePath
      ? { executablePath: chromePath, headless: true, args: ["--no-sandbox"] }
      : { channel: "chrome", headless: true },
  );
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions += 1;
    assert.equal(actual, expected, message);
  };
  const ok = (value, message) => {
    counts.assertions += 1;
    assert.ok(value, message);
  };

  const reset = (query = "mode=normal") =>
    fetch(`${base}/__reset?${query}`).then((r) => r.json());
  const state = () => fetch(`${base}/__state`).then((r) => r.json());

  async function makeContext({ nodes, failSave = false, forcedHidden = false }) {
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1400, height: 900 },
    });
    // Generated media URLs target the native engine ports in production.
    // An isolated test must never contact those services.
    await context.route((url) => url.origin !== base, (route) => route.abort());
    await context.addInitScript(
      ({ seed, failSave, forcedHidden }) => {
        if (!localStorage.getItem("telaSeeded")) {
          localStorage.setItem("telaBoards", JSON.stringify(seed));
          localStorage.setItem("telaSeeded", "1");
        }
        localStorage.setItem("themeChoice", "light");
        localStorage.setItem("telaDock", "top");
        window.__failSave = failSave;
        window.__forceHidden = forcedHidden;
        Object.defineProperty(document, "hidden", {
          configurable: true,
          get: () => window.__forceHidden === true,
        });
        const raw = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === "telaBoards" && window.__failSave) {
            throw new DOMException("Quota exceeded", "QuotaExceededError");
          }
          return raw.call(this, key, value);
        };
      },
      { seed: seedBoard(nodes), failSave, forcedHidden },
    );
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    return { context, page, errors };
  }

  const readBoard = async (page) => {
    await page.waitForFunction(() => Boolean(window.telaCanvas));
    return page.evaluate(() => ({
      board: window.telaCanvas.getBoard(),
      stored: JSON.parse(localStorage.telaBoards || "null"),
    }));
  };

  const waitStatus = (page, text, timeout = 15000) =>
    page.waitForFunction(
      (needle) =>
        document
          .querySelector("#cards article .status")
          ?.textContent.includes(needle),
      text,
      { timeout },
    );

  async function scenario(name, fn) {
    const before = counts.assertions;
    await fn();
    counts.cases += 1;
    console.log(`PASS ${name} · ${counts.assertions - before} assertions`);
  }

  try {
    await scenario("保存失败仍完成轮询 / 未保存 / 重试 / 导出导入 / 刷新恢复", async () => {
      await reset("mode=normal");
      const { context, page, errors } = await makeContext({
        nodes: [runningNode()],
        failSave: true,
      });
      await page.goto(base, { waitUntil: "load" });
      await page.waitForFunction(
        () => document.querySelector("#saved")?.textContent.includes("未保存"),
        null,
        { timeout: 8000 },
      );
      await waitStatus(page, "已完成");
      const afterDone = await readBoard(page);
      eq(afterDone.board.nodes[0].job, undefined, "job cleared after completion");
      ok(afterDone.board.nodes[0].url.endsWith(".mp4"), "result url stored");
      eq(await page.locator("#saved").textContent(), "未保存 · 重试", "save label stays failed");
      ok(await page.locator(".resultActions button").isVisible(), "result entry visible");

      await page.evaluate(() => {
        window.__failSave = false;
      });
      await page.locator("#saved").click();
      await page.waitForFunction(
        () => document.querySelector("#saved")?.textContent.includes("已保存"),
        null,
        { timeout: 5000 },
      );

      await page.locator("#boards").click();
      const downloadPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: /导出画布 JSON/ }).click();
      const download = await downloadPromise;
      const backupPath = await download.path();
      const backup = JSON.parse(await readFile(backupPath, "utf8"));
      eq(backup.kind, "tela-canvas-backup", "backup kind");
      ok(backup.note.includes("不包含图片、视频、音频"), "backup excludes media");

      await page.locator("#boards").click();
      const chooserPromise = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: /导入画布 JSON/ }).click();
      const chooser = await chooserPromise;
      await chooser.setFiles(backupPath);
      await page.waitForFunction(
        () => JSON.parse(localStorage.telaBoards || "null")?.boards.length === 2,
        null,
        { timeout: 8000 },
      );
      ok((await readBoard(page)).board.title.includes("导入"), "imported board selected");

      await page.reload({ waitUntil: "load" });
      await waitStatus(page, "已完成", 8000);
      ok(await page.locator(".resultActions button").isVisible(), "result survives reload");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("断线保留任务 / 恢复完成 / 后台标题 / 无重复提交", async () => {
      await reset("mode=outage");
      const { context, page, errors } = await makeContext({ nodes: [runningNode()] });
      await page.goto(base, { waitUntil: "load" });
      await waitStatus(page, "服务暂时不可用", 8000);
      eq((await readBoard(page)).board.nodes[0].job, "job-e2e", "job survives outage");
      eq((await state()).generateCalls, 0, "no submit during outage");

      await page.evaluate(() => {
        window.__forceHidden = true;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitStatus(page, "已完成", 20000);
      ok((await page.title()).includes("已完成"), "background title updated");
      await page.evaluate(() => {
        window.__forceHidden = false;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      eq(await page.title(), "Tela Canvas · 创作画布", "title restored");
      eq((await state()).generateCalls, 0, "no duplicate submit");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("失败原因持久化 / 重开页面可见", async () => {
      await reset("mode=fail");
      const { context, page, errors } = await makeContext({ nodes: [runningNode()] });
      await page.goto(base, { waitUntil: "load" });
      await waitStatus(page, "失败", 12000);
      ok((await page.locator("#cards article .status").textContent()).includes("显存不足"), "failure reason");
      await page.reload({ waitUntil: "load" });
      await page.waitForTimeout(1200);
      ok((await page.locator("#cards article .status").textContent()).includes("显存不足"), "reason survives reload");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("刷新后找回运行中的任务 / 不重复提交", async () => {
      await reset("mode=normal");
      const { context, page, errors } = await makeContext({ nodes: [runningNode()] });
      await page.goto(base, { waitUntil: "load" });
      await waitStatus(page, "已用", 8000);
      await page.reload({ waitUntil: "load" });
      eq((await readBoard(page)).board.nodes[0].job, "job-e2e", "job survives reload");
      await waitStatus(page, "已完成", 20000);
      eq((await state()).generateCalls, 0, "reload does not resubmit");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("同源连接中断保留任务 / 恢复后完成", async () => {
      await reset("mode=normal");
      const { context, page, errors } = await makeContext({ nodes: [runningNode()] });
      let blocked = 0;
      await page.route("**/t/api/history/**", async (route) => {
        if (blocked < 2) {
          blocked += 1;
          return route.abort("connectionrefused");
        }
        return route.continue();
      });
      await page.goto(base, { waitUntil: "load" });
      await waitStatus(page, "服务暂时不可用", 8000);
      eq((await readBoard(page)).board.nodes[0].job, "job-e2e", "job kept on fetch failure");
      await waitStatus(page, "已完成", 20000);
      eq((await readBoard(page)).board.nodes[0].job, undefined, "job cleared after recovery");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("空画布引导 / 可关闭离线提示 / 不阻塞编辑", async () => {
      await reset("mode=normal&statusDown=1");
      const { context, page, errors } = await makeContext({ nodes: [] });
      await page.goto(base, { waitUntil: "load" });
      await page.waitForSelector("#emptyGuide:not([hidden])", { timeout: 8000 });
      ok(await page.locator("#guideSetup").isVisible(), "setup entry visible");
      await page.waitForSelector("#backendHint:not([hidden])", { timeout: 8000 });
      const hint = await page.locator("#backendHint").textContent();
      ok(hint.includes("去配置") && hint.includes("重试"), "offline hint actions");
      eq(await page.locator("dialog[open]").count(), 0, "offline state opens no dialog");

      await page.locator(".closeHint").click();
      await page.waitForSelector("#backendHint", { state: "hidden", timeout: 4000 });
      await reset("mode=normal&statusDown=0");
      await page.locator("#emptyGuide .guideBtns button").first().click();
      await page.waitForFunction(() => window.telaCanvas.getBoard().nodes.length === 1);
      await page.waitForSelector("#emptyGuide", { state: "hidden", timeout: 4000 });
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("Mie 列表裁剪：保留 job、标状态未知、可手动重查/查看历史", async () => {
      await reset("mode=mie-empty");
      const { context, page, errors } = await makeContext({ nodes: [mieNode()] });
      await page.goto(base, { waitUntil: "load" });
      await waitStatus(page, "状态未知", 8000);
      const board = await readBoard(page);
      eq(board.board.nodes[0].job, "job-mie", "Mie job id retained");
      ok(board.board.nodes[0].msg.includes("可能已被清理或服务重启"), "reason names pruning");
      eq(await page.locator(".syncActions button").count(), 3, "recheck/history/clear actions");
      eq(await page.locator("article .run").textContent(), "停止追踪", "no resubmit button");
      await page.locator(".syncActions button").first().click();
      await page.waitForTimeout(600);
      eq((await readBoard(page)).board.nodes[0].job, "job-mie", "recheck keeps unknown job");
      eq((await state()).generateCalls, 0, "no auto submit for unknown Mie job");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("SeedVR2 路由 404：保留 job、标状态未知、无历史入口", async () => {
      await reset("mode=seed404");
      const { context, page, errors } = await makeContext({ nodes: [seedvrNode()] });
      await page.goto(base, { waitUntil: "load" });
      await waitStatus(page, "状态未知", 8000);
      const node = (await readBoard(page)).board.nodes[0];
      eq(node.job, "11111111-2222-3333-4444-555555555555", "SeedVR2 job retained");
      ok(node.msg.includes("暂时无法查询 SeedVR2，任务可能仍在运行"), "route unavailable explained");
      ok(!node.msg.includes("失败"), "route 404 is not reported as failure");
      eq(await page.locator(".syncActions button").count(), 2, "no history entry for SeedVR2");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("Studio 通用 JSON 404：刷新仍保留追踪，恢复后只启动一次下游", async () => {
      await reset();
      const { context, page, errors } = await makeContext({ nodes: parentWithAutoChild() });
      await page.route("**/t/api/history/**", (route) =>
        route.fulfill({ status: 404, json: { detail: "Not Found" } }));
      await page.goto(base);
      await waitStatus(page, "状态未知");
      eq((await readBoard(page)).stored.boards[0].nodes[0].job, "job-e2e", "retained on disk");
      await page.reload();
      await waitStatus(page, "状态未知");
      eq((await readBoard(page)).board.nodes[0].job, "job-e2e", "still tracked on reload");
      eq((await state()).seedRuns, 0, "no downstream submit while unknown");
      await page.unroute("**/t/api/history/**");
      await waitStatus(page, "已完成");
      await page.waitForFunction(() => window.telaCanvas.getBoard().nodes[1].job);
      eq((await state()).seedRuns, 1, "only start downstream on confirmed completion");
      eq((await state()).generateCalls, 0, "no parent resubmission");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("SeedVR2 队列与历史空档：保留任务，输出就绪后恢复", async () => {
      await reset();
      const seed = seedvrNode();
      const { context, page, errors } = await makeContext({ nodes: [seed] });
      let completed = false;
      await page.route("**/seed/" + seed.job, (route) => route.fulfill({
        json: completed
          ? { status: "done", path: "/tmp/out.mp4", url: "/seed/output/out.mp4" }
          : { status: "unknown", reason: "SeedVR2 队列与历史中暂未查到此任务" },
      }));
      await page.goto(base);
      await waitStatus(page, "队列与历史中暂未查到");
      eq((await readBoard(page)).board.nodes[0].job, seed.job, "SeedVR2 id retained");
      eq(await page.locator("article .run").textContent(), "停止追踪", "no resubmit");
      completed = true;
      await waitStatus(page, "已完成");
      const node = (await readBoard(page)).board.nodes[0];
      eq(node.job, undefined, "job cleared only with output");
      eq(node.path, "/tmp/out.mp4", "output recovered");
      eq((await state()).seedRuns, 0, "no duplicate SeedVR2 submit");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("Mie 重启后任务列表为空：从匹配的会话找回预览", async () => {
      await reset("mode=mie-empty");
      const preview = mieNode();
      preview.current = { id: preview.job, session_id: "s1", attempt_id: "a1", status: "queued" };
      const { context, page, errors } = await makeContext({ nodes: [preview] });
      await page.route("**/m/api/sessions/s1", (route) => route.fulfill({
        json: { id: "s1", attempts: [
          { id: "a2", status: "done", video_url: "/media/s1/other.mp4" },
          { id: "a1", status: "done", video_url: "/media/s1/preview.mp4" },
        ] },
      }));
      await page.goto(base);
      await waitStatus(page, "已完成");
      const node = (await readBoard(page)).board.nodes[0];
      eq(node.job, undefined, "completed job cleared");
      eq(node.path, "/tmp/tela-projects/s1/preview.mp4", "matched original attempt");
      eq(node.result.attempt_id, "a1", "attempt retained for HD");
      eq(node.result.status, "done", "saved submission promoted to completed result");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("Studio 明确 404：确认任务不存在才清除 job", async () => {
      await reset("mode=studio404");
      const { context, page, errors } = await makeContext({ nodes: [runningNode()] });
      await page.goto(base, { waitUntil: "load" });
      await waitStatus(page, "不存在", 8000);
      const node = (await readBoard(page)).board.nodes[0];
      eq(node.job, undefined, "confirmed miss clears job");
      eq(node.jobLost, true, "jobLost marked");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("两个标签页同一画布：自动下游只提交一次", async () => {
      await reset("mode=slow");
      const { context, page, errors } = await makeContext({
        nodes: parentWithAutoChild(),
      });
      await page.goto(base, { waitUntil: "load" });
      const second = await context.newPage();
      second.on("pageerror", (e) => errors.push(String(e)));
      await second.goto(base, { waitUntil: "load" });
      await waitStatus(page, "已完成", 25000);
      await page.waitForTimeout(2500);
      eq((await state()).seedRuns, 1, "single auto-downstream submit across tabs");
      eq((await state()).generateCalls, 0, "no duplicate generate");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });

    await scenario("导入旧画布 JSON：同一任务不重复提交自动下游", async () => {
      await reset("mode=slow");
      const nodes = parentWithAutoChild();
      const { context, page, errors } = await makeContext({ nodes });
      await page.goto(base, { waitUntil: "load" });
      const backup = JSON.stringify({
        app: "TelaCanvas",
        kind: "tela-canvas-backup",
        version: 1,
        note: "旧备份",
        boards: [seedBoard(nodes).boards[0]],
        index: 0,
      });
      await page.setInputFiles("#backupPicker", {
        name: "old-canvas.json",
        mimeType: "application/json",
        buffer: Buffer.from(backup),
      });
      await page.waitForFunction(
        () => JSON.parse(localStorage.telaBoards || "null")?.boards.length === 2,
        null,
        { timeout: 8000 },
      );
      await waitStatus(page, "已完成", 25000);
      await page.waitForTimeout(2500);
      eq((await state()).seedRuns, 1, "single submit after importing old JSON");
      eq(errors.length, 0, "no page errors");
      await context.close();
    });
  } finally {
    await browser.close();
  }

  return counts;
}
