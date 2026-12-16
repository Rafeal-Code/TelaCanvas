import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const labels = {
  queued: "排队中", running: "生成中", failed: "生成失败", lost: "任务记录不存在",
  completed: "已完成", cancelled: "已取消", unknown: "状态未知", recovering: "正在重连",
};

function record(route) {
  const id = route.request().url().split("/").at(-1);
  if (id === "lost") return route.fulfill({ status: 404, json: { detail: "任务不存在" } });
  if (id === "recovering") return route.fulfill({ status: 503, json: { detail: "服务暂未连接" } });
  if (id === "unknown") return route.fulfill({ status: 404, json: { detail: "Not Found" } });
  const task = {
    queued: { status: "queued", phase: "排队中" },
    running: { status: "running", progress_text: "采样 4 / 10", elapsed_sec: 9 },
    failed: { status: "failed", error: "显存不足，参考素材过多。请降低分辨率或减少参考图片后重试。" },
    completed: { status: "done", result: { path: "out.mp4" }, elapsed_sec: 38 },
    cancelled: { status: "cancelled" },
  }[id];
  return route.fulfill({ json: { task: { id, ...task } } });
}

export async function runJobFeedbackSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, label) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, label);
  };
  try {
    for (const theme of ["light", "dark"]) {
      for (const narrow of [false, true]) {
        const before = counts.assertions;
        const viewport = narrow ? { width: 420, height: 840 } : { width: 1580, height: 1050 };
        const states = narrow ? [theme === "light" ? "failed" : "unknown", "recovering"] : Object.keys(labels);
        const nodes = states.map((job, i) => ({
          id: "gen" + i, k: "video", x: narrow ? 0 : i % 4 * 400, y: narrow ? i * 468 : Math.floor(i / 4) * 486,
          links: [], p: { aspect: "16:9", mp: "0.5", seconds: 5 }, job,
        }));
        const page = await browser.newPage({ viewport, deviceScaleFactor: narrow ? 1.25 : 1, colorScheme: theme });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.route((url) => url.origin !== base, (route) => route.abort());
        await page.addInitScript(({ nodes, theme, narrow }) => {
          if (location.protocol !== "http:") return;
          if (!narrow && theme === "dark") Object.defineProperty(document, "hidden", { value: true });
          localStorage.telaBoards = JSON.stringify({
            index: 0, boards: [{ title: "镜头预演", x: narrow ? 45 : 40, y: 20, z: narrow ? 0.85 : 0.95, nodes }],
          });
          localStorage.themeChoice = theme;
          localStorage.telaDock = "bottom";
        }, { nodes, theme, narrow });
        await page.route("**/t/api/history/**", record);
        await page.goto(base);
        await page.waitForFunction(() => window.telaCanvas?.getBoard().nodes.every((n) => n.msg));
        if (!narrow) {
          const notice = theme === "light" ? await page.locator("#toast").textContent() : await page.title();
          eq(notice.includes("已取消") && !notice.includes("失败"), true, "取消在提示及后台标题均非失败");
          eq(await page.evaluate(() => {
            const n = window.telaCanvas.getNode("gen5");
            return [n.cancelled, n.completed, n.failed, n.job];
          }), [true, false, undefined, undefined], "确认取消后结束追踪并保留正确终态");
          eq(await page.locator(".status progress").count(), 1, "仅运行中显示进度条");
          eq(await page.getByRole("progressbar", { name: "生成进度" }).evaluate((el) => el.value), 40, "进度条百分比");
          eq(await page.locator(".jobLine b:not(:empty)").allTextContents(), ["40%"], "显示相同百分比");
        }
        await page.locator("#toast").waitFor({ state: "hidden" });
        const lines = await page.locator("#cards .status").evaluateAll((boxes) => boxes.map((box) => {
          const rect = box.getBoundingClientRect();
          const marker = box.querySelector(".jobLine > svg");
          const label = box.querySelector('[role="status"]');
          return [
            box.dataset.state, label?.textContent, marker?.getBoundingClientRect().width > 0,
            parseFloat(getComputedStyle(label).fontSize) >= 12,
            box.scrollWidth <= box.clientWidth + 1 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
          ];
        }));
        eq(lines, states.map((state) => [state, labels[state], true, true, true]), "图标和可读状态文字完整可见");
        if (states.includes("unknown")) {
          eq(await page.locator(".status .syncActions button").allTextContents(), ["重新查询", "生成历史", "清除标记"], "保留核对入口");
        }
        if (states.includes("failed")) {
          eq((await page.locator('.status[data-state="failed"]').textContent()).includes("减少参考图片后重试。"), true, "保留完整失败原因");
        }
        await page.screenshot({ animations: "disabled", path: artifactPath("screenshots/jobs-" + theme + "-" + viewport.width + ".png") });
        if (!narrow && theme === "light") {
          page.once("dialog", (dialog) => dialog.accept());
          await page.locator('.status[data-state="unknown"] [data-action="clear-job"]').click();
          await page.waitForFunction(() => {
            const n = window.telaCanvas.getNode("gen6");
            return n && n.job === undefined && n.syncUnknown === undefined;
          });
          eq(await page.evaluate(() => {
            const n = window.telaCanvas.getNode("gen6");
            const stored = JSON.parse(localStorage.telaBoards).boards[0].nodes.find((x) => x.id === "gen6");
            return {
              mem: [n.job, n.submissionId, n.syncUnknown, n.miss, n.current],
              disk: [stored?.job, stored?.submissionId, stored?.syncUnknown, stored?.miss, stored?.current],
            };
          }), {
            mem: [undefined, undefined, undefined, undefined, undefined],
            disk: [undefined, undefined, undefined, undefined, undefined],
          }, "点击清除标记会彻底清理追踪字段并持久化");
        }
        eq(errors, [], "无页面异常");
        await page.close();
        counts.cases++;
        console.log("PASS 任务反馈 " + theme + " " + viewport.width + " · " + (counts.assertions - before) + " assertions");
      }
    }
    return counts;
  } finally {
    await browser.close();
  }
}
