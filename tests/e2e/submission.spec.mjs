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
        if (location.protocol !== "http:") return;
        if (!localStorage.telaBoards) {
          localStorage.telaBoards = JSON.stringify({
            index: 0, boards: [{ title: "测试画布", x: 80, y: 0, z: 1, nodes: items }],
          });
        }
      }, seed);
      await context.route((url) => url.origin !== base, (route) => route.abort());
      const page = await context.newPage();
      const errors = [];
      context.on("page", (other) => other.on("pageerror", (error) => errors.push(String(error))));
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

    const seedJob = "11111111-2222-3333-4444-555555555555";
    const taskNodes = (kind) => {
      const seed = nodes();
      seed[1].k = kind;
      if (kind === "seedvr") {
        seed[0] = { id: "prompt", k: "file", x: 80, y: 110, links: [], path: "/tmp/test.mp4", p: {} };
        seed[1].job = seedJob;
        seed[1].p = { resolution: 1088, batch_size: 5, temporal_overlap: 1, seed: 42 };
      }
      return seed;
    };
    for (const kind of ["seedvr", "mie"]) {
      const title = kind === "seedvr" ? "副页不能取消 SeedVR2" : "副页不能创建 Mie 会话";
      await scenario(title, taskNodes(kind), async (page) => {
        await page.goto(base);
        await page.waitForFunction(() => window.telaCanvas);
        const other = await page.context().newPage();
        const writes = [];
        other.on("request", (req) => {
          if (req.method() !== "GET" && /\/(seed|m)\//.test(req.url())) writes.push(req.url());
        });
        await other.route("**/m/api/health", (route) => route.fulfill({ json: { ok: true } }));
        await other.goto(base);
        await other.locator("#archiveDialog[open]").waitFor();
        await other.keyboard.press("Escape");
        eq(await other.evaluate(() => window.telaCanvas.storage.status().paused), "occupied", "second tab");
        await other.locator("#render .run").click();
        await other.waitForFunction(() => document.querySelector("#toast").textContent.includes("原标签页"));
        eq(writes, [], "no session creation or cancellation");
      });
    }

    await scenario("Mie 预检期间存档变化，不能创建会话", taskNodes("mie"), async (page) => {
      let sessions = 0;
      await page.route("**/m/api/sessions", (route) => {
        sessions++;
        return route.fulfill({ json: { id: "s1" } });
      });
      await page.goto(base);
      await page.route("**/m/api/health", async (route) => {
        await page.evaluate(() => localStorage.setItem("telaBoards", "{broken"));
        await route.fulfill({ json: { ok: true } });
      });
      await page.locator("#render .run").click();
      await page.waitForFunction(() => window.telaCanvas.storage.status().paused === "stale");
      await page.waitForFunction(() => !window.telaCanvas.getNode("render").busy);
      eq(sessions, 0, "no orphan session");
      eq(await page.evaluate(() => localStorage.telaBoards), "{broken", "external data preserved");
    });

    const studio = nodes();
    studio[1].job = "active";
    await scenario("双击停止只取消当前 Studio 任务，保留下一个任务", studio, async (page) => {
      const workers = ["active", "next"];
      const stopped = [];
      const hold = Promise.withResolvers();
      let snapshots = 0;
      await page.route("**/t/api/history/active", route => route.fulfill({
        json: { task: { id: "active", status: stopped.length ? "cancelled" : "queued" } },
      }));
      await page.route("**/t/api/task", async route => {
        const active = { id: workers[0] };
        snapshots++;
        await hold.promise;
        await route.fulfill({ json: { queue: { active, pending: [] } } });
      });
      await page.route("**/t/api/task/cancel", route => {
        stopped.push(workers.shift());
        return route.fulfill({ json: { ok: true } });
      });
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas?.getNode("render")?.queued);
      try {
        const snapshot = page.waitForRequest("**/t/api/task");
        await page.locator("#render .run").dblclick();
        await snapshot;
      } finally {
        hold.resolve();
      }
      await page.waitForFunction(() => window.telaCanvas.getNode("render").cancelled);
      eq(snapshots, 1, "只查询一次活动队列");
      eq(stopped, ["active"], "只有一个取消请求");
      eq(workers, ["next"], "下一项任务保留");
      eq(await page.evaluate(() => window.telaCanvas.getNode("render").job), undefined, "确认取消后结束追踪");
    });

    await scenario("取消请求断线，提示并保留追踪", taskNodes("seedvr"), async (page) => {
      let attempts = 0;
      await page.route("**/seed/" + seedJob, (route) => {
        if (route.request().method() === "POST") {
          attempts++;
          return route.abort("connectionrefused");
        }
        return route.fulfill({ json: { status: "running", pct: 19 } });
      });
      await page.goto(base);
      await page.waitForFunction(() => window.telaCanvas.getNode("render").pct === 19);
      await page.locator("#render .run").click();
      await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("仍在追踪"));
      eq(attempts, 1, "no automatic cancellation retry");
      eq(await page.evaluate(() => window.telaCanvas.getNode("render").job), seedJob, "still tracking");
      eq(await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[0].nodes[1].job), seedJob, "stored");
      await page.screenshot({ path: artifactPath("screenshots/cancel-offline.png") });
      const retry = page.waitForEvent("requestfailed",
        request => request.method() === "POST" && request.url().endsWith("/seed/" + seedJob));
      await page.locator("#render .run").click();
      await retry;
      await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("仍在追踪"));
      eq(attempts, 2, "失败后可再次手动取消");
    });

    const countWrites = (page) => page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      window.jobWrites = [];
      Storage.prototype.setItem = function (key, value) {
        original.call(this, key, value);
        if (key !== "telaBoards") return;
        const node = JSON.parse(value).boards[0].nodes[1];
        window.jobWrites.push(node.completed ? "done" : node.syncUnknown ? "unknown" : node.pct);
      };
    });

    const mie = taskNodes("mie");
    mie[1].job = "job-mie";
    await scenario("Mie 连续四次未查到任务只写一次，恢复时再写入进度", mie, async (page) => {
      let polls = 0;
      await countWrites(page);
      await page.route("**/m/api/jobs", (route) => route.fulfill({
        json: ++polls <= 4 ? [] : [{ id: "job-mie", status: "running", progress: 0.45 }],
      }));
      await page.goto(base);
      await page.waitForFunction(() => window.jobWrites.includes(45));
      eq(await page.evaluate(() => window.jobWrites), ["unknown", 45], "stable unknown result not rewritten");
      eq(await page.evaluate(() => window.telaCanvas.getNode("render").job), "job-mie", "same job");
    });

    const plain = nodes();
    plain[1].job = "job-e2e";
    await scenario("无下游的任务完成只写一次", plain, async (page) => {
      await countWrites(page);
      await page.route("**/t/api/history/job-e2e", (route) => route.fulfill({
        json: { task: { id: "job-e2e", status: "done", result: { path: "/tmp/out.mp4" } } },
      }));
      await page.goto(base);
      await page.waitForFunction(() => window.jobWrites.includes("done"));
      eq(await page.evaluate(() => window.jobWrites), ["done"], "one terminal write");
      eq(await page.evaluate(() => JSON.parse(localStorage.telaBoards).boards[0].nodes[1].path),
        "/tmp/out.mp4", "durable output");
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
