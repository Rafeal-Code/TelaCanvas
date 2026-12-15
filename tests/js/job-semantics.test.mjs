// Backend support matrix for "task missing" decisions:
// - Studio: per-job history lookup. only an explicit history miss confirms absence.
// - Mie: pruned jobs require a matching completed session record.
// - SeedVR2: ComfyUI queue/history via CanvasHost. 404 = seed route missing, not task gone.

import test from "node:test";
import assert from "node:assert/strict";

import { api, ApiError } from "../../js/api.js";
import { createNode } from "../../js/board-graph.js";
import { mieAdapter, seedvrAdapter, studioAdapter } from "../../js/engines.js";

const notFound = (json) =>
  new ApiError("404: Not Found", { status: 404, json });

test("Studio only accepts explicit history misses and keeps ambiguous responses", async () => {
  const node = { k: "video", job: "job-1" };
  const poll = (body, status) => studioAdapter.poll(node, {
    api: (url) => api(url, undefined, undefined, async () =>
      new Response(JSON.stringify(body), { status })),
  });
  for (const detail of ["找不到指定任务记录", "任务不存在"]) {
    assert.deepEqual(await poll({ detail }, 404), { status: "missing", confirmed: true });
  }
  for (const body of [{ detail: "Not Found" }, { detail: "没有权限" }, "任务不存在", {}]) {
    assert.equal((await poll(body, 404)).status, "unknown");
  }
  const route = await studioAdapter.poll(node, { api: async () => { throw notFound(false); } });
  assert.equal(route.status, "unknown");
  assert.match(route.reason, /暂时无法查询 Studio 历史，任务可能仍在运行/);
  for (const body of [null, {}, { task: null }, { task: { id: "other", status: "failed" } }]) {
    assert.equal((await poll(body, 200)).status, "unknown");
  }
  assert.equal(node.job, "job-1");
});

test("all engines require known statuses and output evidence; zero progress is valid", async () => {
  for (const adapter of [studioAdapter, mieAdapter, seedvrAdapter]) {
    const poll = (data) => {
      const task = { id: "job", ...data };
      const response = adapter === studioAdapter ? { task } : adapter === mieAdapter ? [task] : task;
      return adapter.poll({ job: "job" }, { api: async () => response });
    };
    for (const status of [undefined, "unknown", "unrecognized", "done"]) {
      assert.equal((await poll({ status })).status, "unknown", adapter.id);
    }
    assert.equal((await poll({ status: "done", path: {}, url: " ", result_url: [] })).status, "unknown");
    assert.deepEqual(await poll({ status: "failed" }), { status: "error", error: "生成失败" });
    assert.deepEqual(await poll({ status: "canceled" }), { status: "error", cancelled: true, error: "已取消" });
    const active = await poll({ status: "queued", progress: 0, pct: 0, phase: "0%" });
    assert.equal(active.status, "running");
    assert.equal(active.queued, true);
    assert.equal((await poll({ status: "cancelled", error: "用户停止" })).cancelled, true);
    assert.equal(active.pct, 0);
    const over = await poll({ status: "queued", progress: 1.2, pct: 120, phase: "120%" });
    assert.equal(over.pct, 100);
  }
});

test("Mie recovers pruned previews and refinements only from a matching completed record", async () => {
  for (const k of ["mie", "hd"]) {
    const current = { id: "job", session_id: "s1", attempt_id: "a1", refine_id: "r1" };
    const node = { k, job: "job", current };
    const record = { id: k === "mie" ? "a1" : "r1", video_url: "/media/s1/output.mp4", status: "done" };
    const session = { id: "s1", [k === "mie" ? "attempts" : "refines"]: [record] };
    const poll = () => mieAdapter.poll(node, {
      api: async (url) => {
        if (url === "/m/api/jobs") return [];
        assert.equal(url, "/m/api/sessions/s1");
        return session;
      },
      statusStore: { mieProjects: "D:/projects/" },
    });
    const done = await poll();
    assert.equal(done.status, "done");
    assert.equal(done.path, "D:/projects/s1/output.mp4");
    assert.equal(done.result.status, "done");
    assert.equal(done.jobId, "job");
    record.status = "error";
    record.error = "渲染中断";
    assert.deepEqual(await poll(), { status: "error", error: "渲染中断" });
    session.id = "other";
    assert.equal((await poll()).status, "unknown");
    session.id = "s1";
    record.status = "running";
    assert.equal((await poll()).status, "unknown");
    record.status = "done";
    session.id = "other";
    assert.equal((await poll()).status, "unknown");
    session.id = "s1";
    current.id = "old";
    assert.equal((await poll()).status, "unknown");
  }
});

test("Mie pruned job lists stay unknown even after many checks", async () => {
  const node = createNode("mie", 0, 0);
  node.job = "job-mm";
  let checks = 0;
  for (let i = 0; i < 5; i += 1) {
    const res = await mieAdapter.poll(node, {
      api: async () => {
        checks += 1;
        return [];
      },
    });
    assert.equal(res.status, "unknown");
    assert.match(res.reason, /可能已被清理或服务重启/);
  }
  assert.equal(checks, 5);
  assert.equal(node.job, "job-mm");

  const doneButGone = await mieAdapter.poll(node, {
    api: async (url) => {
      if (url === "/m/api/jobs") {
        return [{ id: "job-mm", status: "done", session_id: "s1", attempt_id: "a1" }];
      }
      throw new ApiError("not found", { status: 404, json: true });
    },
  });
  assert.equal(doneButGone.status, "unknown");
  assert.match(doneButGone.reason, /未找到产出记录/);
});

test("Mie missing route is unknown, while an explicit failure stays terminal", async () => {
  const node = createNode("mie", 0, 0);
  node.job = "job-mm";
  const route = await mieAdapter.poll(node, {
    api: async () => {
      throw notFound(false);
    },
  });
  assert.equal(route.status, "unknown");

  const failed = await mieAdapter.poll(node, {
    api: async () => [{ id: "job-mm", status: "failed", error: "显存不足" }],
  });
  assert.deepEqual(failed, { status: "error", error: "显存不足" });
});

test("SeedVR2 404 means route unavailable, not a missing render", async () => {
  const node = createNode("seedvr", 0, 0);
  node.job = "11111111-2222-3333-4444-555555555555";

  const route = await seedvrAdapter.poll(node, {
    api: async () => {
      throw notFound(false);
    },
  });
  assert.equal(route.status, "unknown");
  assert.match(route.reason, /暂时无法查询 SeedVR2，任务可能仍在运行/);
  assert.equal(node.job, "11111111-2222-3333-4444-555555555555");

  const empty = await seedvrAdapter.poll(node, { api: async () => null });
  assert.equal(empty.status, "unknown");

  const failed = await seedvrAdapter.poll(node, {
    api: async () => ({ status: "error", error: "模型缺失" }),
  });
  assert.equal(failed.status, "error");
});

test("adapter history capability documents backend support", () => {
  assert.equal(studioAdapter.history, true);
  assert.equal(mieAdapter.history, true);
  assert.equal(seedvrAdapter.history, false);
});
