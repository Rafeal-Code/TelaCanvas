import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { artifactPath } from "./artifacts.mjs";

const nodes = () => [
  { id: "prompt", k: "text", x: 80, y: 110, links: [], text: "雨后的街角，灯光落在路面上。", p: {} },
  { id: "render", k: "video", x: 560, y: 110, links: ["prompt"], p: { aspect: "16:9", mp: "0.5", seconds: 5 } },
];

export async function runSubmissionSuite({ base, chromePath }) {
  const browser = await chromium.launch(chromePath ? { executablePath: chromePath } : { channel: "chrome" });
  const counts = { cases: 0, assertions: 0 };
  const eq = (actual, expected, label) => {
    counts.assertions++;
    assert.deepEqual(actual, expected, label);
  };
  async function scenario(title, seed, run) {
    const before = counts.assertions;
    const context = await browser.newContext({ viewport: { width: 1366, height: 862 } });
    try {
      await context.addInitScript((items) => {
        if (!localStorage.telaBoards) {
          localStorage.telaBoards = JSON.stringify({
            index: 0, boards: [{ title: "测试画布", x: 80, y: 0, z: 1, nodes: items }],
          });
        }
      }, seed);
      await context.route("http://127.0.0.1:17860/**", (route) => route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await run(page);
      eq(errors, [], "no page errors");
      counts.cases++;
      console.log("PASS " + title + " · " + (counts.assertions - before) + " assertions");
    } finally {
      await context.close();
    }
  }
  try {
    await scenario("提交后响应丢失，刷新和核对只读回执", nodes(), async (page) => {
      let token;
      let calls = 0;
      let accepted = false;
      await page.route("**/t/api/generate/video", (route) => {
        token = route.request().headers()["x-tela-submission"];
        calls++;
        return route.abort();
      });
      await page.route("**/jobs/receipts/*", (route) =>
        route.fulfill({ json: accepted && route.request().url().endsWith("/" + token)
          ? { state: "accepted", job: { id: "job-e2e" } }
          : { state: "unknown" } }),
      );
      await page.goto(base);
      const run = page.locator("#render .run");
      await run.click();
      await page.waitForFunction(() => document.querySelector("#render .run")?.textContent === "核对提交结果");
      eq(typeof token, "string", "token was sent");
      eq(await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[0].nodes[1].submissionId), token, "token persisted");
      await page.reload();
      await page.waitForFunction(() => document.querySelector("#render .run")?.textContent === "核对提交结果");
      await page.screenshot({ path: artifactPath("screenshots/submission-unknown.png") });
      await run.click();
      eq(await page.evaluate(() => window.telaCanvas.getNode("render").submissionId), token, "unknown receipt stays pending");
      accepted = true;
      await run.click();
      await page.waitForFunction(() => window.telaCanvas.getNode("render").job === "job-e2e");
      eq(await page.evaluate(() => window.telaCanvas.getNode("render").submissionId), undefined, "receipt linked");
      eq(calls, 1, "no automatic or manual resubmission");
    });

    await scenario("提交中刷新，回执接管原任务", nodes(), async (page) => {
      let token;
      let calls = 0;
      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      await page.route("**/t/api/generate/video", async (route) => {
        token = route.request().headers()["x-tela-submission"];
        calls++;
        await hold;
        await route.abort();
      });
      await page.route("**/jobs/receipts/*", (route) => route.fulfill({
        json: route.request().url().endsWith("/" + token)
          ? { state: "accepted", job: { id: "job-e2e" } } : { state: "unknown" },
      }));
      await page.goto(base);
      try {
        const sent = page.waitForRequest("**/t/api/generate/video");
        await page.locator("#render .run").click();
        await sent;
        const stored = await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[0].nodes[1]);
        eq(stored.busy, true, "submission still in flight");
        eq(stored.submissionId, token, "marker already persisted before response");
        await page.reload();
        await page.waitForFunction(() => window.telaCanvas?.getNode("render").job === "job-e2e");
        eq(await page.evaluate(() => window.telaCanvas.getNode("render").busy), undefined, "transient flag cleared");
        eq(calls, 1, "reload did not regenerate");
      } finally {
        release();
      }
    });

    await scenario("存储失败时禁止发送生成请求", nodes(), async (page) => {
      let calls = 0;
      await page.route("**/t/api/generate/video", (route) => { calls++; return route.abort(); });
      await page.goto(base);
      await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === "telaBoards") throw new DOMException("quota", "QuotaExceededError");
          return set.call(this, key, value);
        };
      });
      await page.locator("#render .run").click();
      await page.waitForFunction(() => window.telaCanvas.getNode("render")?.msg?.includes("未提交"));
      eq(calls, 0, "zero generation POSTs");
      eq(await page.evaluate(() => window.telaCanvas.getNode("render").submissionId), undefined, "no orphan token");
    });

    const chain = nodes();
    chain[1].job = "job-e2e";
    chain.push({ id: "child", k: "seedvr", x: 1030, y: 80, links: ["render"], p: {}, auto: true, job: "running" });
    await scenario("自动下游不取消或替换正在运行的子任务", chain, async (page) => {
      let mutations = 0;
      await page.route("**/t/api/history/job-e2e", (route) => route.fulfill({
        json: { task: { id: "job-e2e", status: "done", result_url: "/out.mp4", result: { path: "/tmp/out.mp4" } } },
      }));
      await page.route("**/seed/*", (route) => {
        if (route.request().method() !== "GET") mutations++;
        return route.fulfill({ json: { status: "running", pct: 27 } });
      });
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas.getNode("child")?.pct === 27);
      const [parent, child] = await page.evaluate(() => ["render", "child"].map((id) => window.telaCanvas.getNode(id)));
      eq(parent.completed, true, "parent completed");
      eq(child.job, "running", "child unchanged");
      eq(child.review, undefined, "no conflicting review state");
      eq(mutations, 0, "no cancellation or submission");
    });
  } finally {
    await browser.close();
  }
  return counts;
}
