// Backend support matrix for "task missing" decisions:
// - Studio: per-job history lookup. JSON 404 = task gone; plain 404 = proxy route missing.
// - Mie: active job list only, no per-job lookup. Absent entry is always "unknown".
// - SeedVR2: ComfyUI queue/history via CanvasHost. 404 = seed route missing, not task gone.

import test from "node:test";
import assert from "node:assert/strict";

import { ApiError } from "../../js/api.js";
import { createNode } from "../../js/board-graph.js";
import { mieAdapter, seedvrAdapter, studioAdapter } from "../../js/engines.js";

const notFound = (json) =>
  new ApiError("404: Not Found", { status: 404, json });

test("Studio 404 from JSON is a confirmed miss, plain 404 is a route problem", async () => {
  const node = createNode("video", 0, 0);
  node.job = "job-1";

  const confirmed = await studioAdapter.poll(node, {
    api: async () => {
      throw notFound(true);
    },
  });
  assert.deepEqual(confirmed, { status: "missing", confirmed: true });

  const route = await studioAdapter.poll(node, {
    api: async () => {
      throw notFound(false);
    },
  });
  assert.equal(route.status, "unknown");
  assert.match(route.reason, /路由不可用/);

  const empty = await studioAdapter.poll(node, {
    api: async () => ({ task: null }),
  });
  assert.deepEqual(empty, { status: "missing", confirmed: true });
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
  assert.match(route.reason, /路由不可用/);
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
