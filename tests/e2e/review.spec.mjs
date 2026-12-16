// 全片审片面（/prod/check 的只读消费）：评分卡、缺陷定位、空/错误/加载态。
// 后端由 page.route 伪造，只验证前端契约与非写回行为。

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const CUT_PATH = "/tmp/tela-projects/outputs/edits/cut_abc.mp4";

function board({ path = CUT_PATH, end = 4, url = "/media/cut_abc.mp4" } = {}) {
  return {
    title: "第三场 · 审片",
    x: 40,
    y: 40,
    z: 1,
    nodes: [
      { id: "shot1", k: "video", x: 0, y: 0, links: [], p: { seconds: 4 }, path: "take1.mp4", url: "/media/take1.mp4" },
      { id: "shot2", k: "video", x: 0, y: 320, links: [], p: { seconds: 5 }, path: "take2.mp4", url: "/media/take2.mp4" },
      {
        id: "cut",
        k: "cut",
        x: 560,
        y: 40,
        links: ["shot1", "shot2"],
        trims: { shot1: { start: 0, end: 3 }, shot2: { start: 0, end } },
        p: {},
        path,
        url,
      },
    ],
  };
}

function report(overrides = {}) {
  return {
    path: CUT_PATH,
    version: "check-v1",
    elapsed: 1.86,
    probe: { duration: 7, video_duration: 7, audio_duration: 7.034, width: 640, height: 360, fps: 24, has_audio: true },
    frames: 168,
    defects: [
      { code: "freeze", start: 4.5, end: 6, severity: "error", detail: "冻帧 1.500 s" },
      { code: "silence", start: 2.95, end: 3.45, severity: "info", detail: "接缝处静音 0.500 s" },
    ],
    checks: {
      black: { ok: true, count: 0, elapsed: 0.2 },
      freeze: { ok: false, count: 1, suppressed: 1, elapsed: 0.2 },
      silence: { ok: true, count: 1, elapsed: 0.2 },
      loudness: { ok: null, i: -21.8, lra: 6.2, true_peak: -3.1, target: null, detail: "响度口径未决策，仅报告" },
      sync: { ok: true, delta_ms: 34, limit_ms: 40 },
      frames: { ok: true, got: 168, want: 168 },
      hash: { ok: null, sampled: 14, min_mad: 0.4, duplicate_pairs: 2, detail: "代理指标，仅交叉校验" },
    },
    expect: { cuts_checked: 1, cuts_missing: [], cuts_extra: [] },
    ...overrides,
  };
}

const CLEAN = report({
  defects: [],
  checks: {
    black: { ok: true, count: 0 },
    freeze: { ok: true, count: 0, suppressed: 1 },
    silence: { ok: true, count: 0 },
    loudness: { ok: null, i: -18.2, lra: 5.1, true_peak: -2.4, target: null, detail: "响度口径未决策，仅报告" },
    sync: { ok: true, delta_ms: 12, limit_ms: 40 },
    frames: { ok: true, got: 168, want: 168 },
    hash: { ok: null, sampled: 14, min_mad: 0.4, duplicate_pairs: 0, detail: "代理指标，仅交叉校验" },
  },
});

function tinyVideo() {
  const file = "/tmp/tela-review-e2e.mp4";
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-f", "lavfi", "-i", "color=c=#31435c:s=320x180:d=2:r=24", "-pix_fmt", "yuv420p", file],
      { stdio: "ignore" },
    );
    return readFileSync(file);
  } catch {
    return null;
  }
}

async function openBoard(browser, base, options, errors) {
  const context = await browser.newContext({
    viewport: options.viewport || { width: 1440, height: 1000 },
    colorScheme: options.theme || "light",
    locale: "zh-CN",
  });
  await context.addInitScript((seed) => {
    localStorage.telaBoards = JSON.stringify({ index: 0, boards: [seed] });
  }, board(options.board));
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => Boolean(window.telaCanvas));
  await page.locator("#cut .reviewPanel").waitFor();
  return { context, page };
}

export async function runReviewSuite({ base, chromePath }) {
  const browser = await chromium.launch(
    chromePath ? { executablePath: chromePath, args: ["--no-sandbox"] } : { channel: "chrome" },
  );
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, message) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, message);
  };
  const ok = (value, message) => {
    counts.assertions++;
    assert.ok(value, message);
  };
  const pass = (label) => {
    counts.cases++;
    console.log("PASS " + label);
  };
  const video = tinyVideo();
  const requests = [];
  let mode = "fail";
  let delay = 0;
  const serve = async (page) => {
    page.on("request", (request) => {
      if (request.url().endsWith("/prod/check")) {
        try {
          requests.push(request.postDataJSON());
        } catch {
          requests.push(null);
        }
      }
    });
    await page.route("**/prod/check", async (route) => {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (mode === "error") return route.fulfill({ json: { detail: "文件不存在或已经移入回收区" }, status: 400 });
      return route.fulfill({ json: mode === "clean" ? CLEAN : report() });
    });
    await page.route("**/media/**", (route) =>
      video
        ? route.fulfill({ contentType: "video/mp4", body: video })
        : route.abort(),
    );
  };

  try {
    const errors = [];
    const { context, page } = await openBoard(browser, base, {}, errors);
    await serve(page);
    const panel = page.locator("#cut .reviewPanel");
    const run = panel.locator('[data-action="review-run"]');
    const status = panel.locator(".reviewStatus");

    eq(await panel.locator("summary").textContent(), "全片审片 · 未检查", "面板标题说明当前状态");
    eq(await panel.locator(".reviewBody").isVisible(), false, "未检查时默认收起，避免卡片过高");
    await panel.locator("summary").click();
    eq(await run.isEnabled(), true, "已导出成片时可以直接检查");
    eq(await status.isVisible(), false, "没有待办提示时不占高度");
    await page.screenshot({ path: artifactPath("screenshots/review-idle.png") });

    delay = 350;
    await run.focus();
    await page.keyboard.press("Enter");
    eq(await panel.locator(".reviewBody").getAttribute("aria-busy"), "true", "等待期间标记忙碌");
    eq(await run.isDisabled(), true, "检查中不能重复提交");
    ok((await status.textContent()).includes("正在检查成片"), "等待文案可见");
    await page.screenshot({ path: artifactPath("screenshots/review-loading.png") });
    await page.locator("#cut .reviewCard").waitFor();
    delay = 0;

    eq(
      requests.at(-1),
      { path: CUT_PATH, expect: { fps: 24, cuts: [3], duration: 7 } },
      "只提交路径、切点与帧率，不写回节点",
    );
    eq(await panel.locator("summary").textContent(), "全片审片 · 有硬缺陷 · 2 条", "标题跟随结论与问题数");
    eq(await panel.locator(".reviewHero b").textContent(), "有硬缺陷", "评分卡给出结论");
    eq(
      await panel.locator(".reviewHero small").textContent(),
      "4/5 项通过 · 硬缺陷 1 · 提示 1",
      "评分只统计可判定项，硬缺陷与提示分开计数",
    );
    eq(await panel.locator(".reviewRow").count(), 7, "七项检查逐条显示");
    eq(
      await panel.locator(".reviewRow.fail dt").allTextContents(),
      ["冻帧"],
      "只有失败项标红",
    );
    eq(await panel.locator(".reviewRow.note dd b").allTextContents(), ["仅报告", "仅报告"], "代理指标不冒充通过");
    eq(
      await panel.locator(".reviewSeam").textContent(),
      "接缝 · 对账 1 个切点 · 缺 0 / 多 0",
      "接缝对账来自服务端字段",
    );
    eq(
      await panel.locator(".reviewDefect b").allTextContents(),
      ["0:04.50–0:06.00", "0:02.95–0:03.45"],
      "硬缺陷排在提示之前，时间可读",
    );
    eq(
      await panel.locator(".reviewDefect").nth(0).textContent(),
      "0:04.50–0:06.00冻帧 1.500 s定位",
      "缺陷行带原因与定位入口，不重复缺陷名",
    );
    eq(await panel.locator('[data-action="review-locate"]').count(), 2, "每条缺陷都能定位");
    eq(
      await page.evaluate(() => {
        const node = window.telaCanvas.getNode("cut");
        return Object.keys(node).filter((key) => /review|check/i.test(key));
      }),
      [],
      "检查结果不写入画布节点",
    );
    eq(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, "面板无横向溢出");
    await page.screenshot({ path: artifactPath("screenshots/review-fail.png") });
    await panel.screenshot({ path: artifactPath("screenshots/review-fail-panel.png") });

    const locate = panel.locator('[data-action="review-locate"]').first();
    await locate.focus();
    await page.keyboard.press("Enter");
    eq(
      await status.textContent(),
      "已定位 · 0:04.50 · 片段 2 · 片段内 1.50 秒",
      "定位给出片段与片段内偏移",
    );
    eq(
      await page.evaluate(() => {
        const active = document.activeElement;
        return [active?.dataset.action, active?.dataset.arg];
      }),
      ["review-locate", "4.5"],
      "重绘后焦点回到对应缺陷的定位按钮",
    );
    ok(
      await page.evaluate(() => {
        const media = document.querySelector("#cut video");
        return media instanceof HTMLVideoElement && Math.abs(media.currentTime - 4.5) < 1.2;
      }),
      "成片预览跳到对应时间",
    );

    mode = "clean";
    await panel.locator('[data-action="review-run"]').click();
    await panel.locator(".reviewCard.pass").waitFor();
    eq(await panel.locator("summary").textContent(), "全片审片 · 通过", "重新检查后结论更新");
    eq(await panel.locator(".reviewDefect").count(), 0, "旧缺陷不残留");
    eq(await panel.locator(".reviewHint").textContent(), "未发现黑场、冻帧、帧数或音画异常。", "无缺陷时给出空态");
    eq(requests.length, 2, "重新检查会重新提交");
    await page.screenshot({ path: artifactPath("screenshots/review-pass.png") });
    await panel.screenshot({ path: artifactPath("screenshots/review-pass-panel.png") });

    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await page.screenshot({ path: artifactPath("screenshots/review-dark.png") });
    pass("检查 → 评分卡 → 定位 → 重新检查，结果不写回节点");
    eq(errors, [], "页面无脚本错误");
    await context.close();

    // 出错与空态：同一套组件必须自解释，不能留下空面板。
    const broken = await openBoard(browser, base, { board: { path: "", url: "" } }, []);
    await serve(broken.page);
    const emptyPanel = broken.page.locator("#cut .reviewPanel");
    await emptyPanel.locator("summary").click();
    eq(await emptyPanel.locator('[data-action="review-run"]').isDisabled(), true, "未导出时不能检查");
    eq(await emptyPanel.locator(".reviewStatus").textContent(), "先点「导出 MP4」，再检查成片。", "空态给出下一步");
    await broken.page.screenshot({ path: artifactPath("screenshots/review-empty.png") });
    await emptyPanel.screenshot({ path: artifactPath("screenshots/review-empty-panel.png") });
    await broken.context.close();

    const open = await openBoard(browser, base, { board: { end: "" } }, []);
    await serve(open.page);
    const openPanel = open.page.locator("#cut .reviewPanel");
    await openPanel.locator("summary").click();
    ok(
      (await openPanel.locator(".reviewStatus").textContent()).includes("第 2 段没有出点"),
      "出点缺失时说明为何不能对账",
    );
    eq(await openPanel.locator('[data-action="review-run"]').isEnabled(), true, "缺切点仍可检查画面与音轨");
    mode = "clean";
    await openPanel.locator('[data-action="review-run"]').click();
    await openPanel.locator(".reviewCard").waitFor();
    eq(
      Object.keys(requests.at(-1).expect),
      ["fps"],
      "切点不完整时不提交伪造的切点",
    );
    await open.context.close();

    const narrow = await openBoard(browser, base, { viewport: { width: 420, height: 860 }, theme: "dark" }, []);
    await serve(narrow.page);
    mode = "error";
    const badPanel = narrow.page.locator("#cut .reviewPanel");
    await badPanel.locator("summary").click();
    await badPanel.locator('[data-action="review-run"]').click();
    await narrow.page.waitForFunction(() =>
      document.querySelector("#cut .reviewStatus")?.textContent.includes("检查失败"),
    );
    eq(
      await badPanel.locator(".reviewStatus").textContent(),
      "检查失败 · 文件不存在或已经移入回收区",
      "错误原文直出，不吞掉服务端 detail",
    );
    eq(await badPanel.locator('[data-action="review-run"]').isEnabled(), true, "失败后可以重试");
    eq(await badPanel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, "窄卡不横向溢出");
    await narrow.page.screenshot({ path: artifactPath("screenshots/review-error-narrow.png") });
    await badPanel.screenshot({ path: artifactPath("screenshots/review-error-panel.png") });
    pass("空态、缺切点与错误态都可读且可重试");
    await narrow.context.close();
  } finally {
    await browser.close();
  }
  return counts;
}
