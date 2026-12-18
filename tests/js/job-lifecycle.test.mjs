import assert from "node:assert/strict";
import test from "node:test";

import { api, ApiError } from "../../js/api.js";
import { BoardStore, createNode, duplicateBoard, repairLegacyBoard } from "../../js/board-graph.js";
import { getAdapter, mieAdapter, seedvrAdapter, studioAdapter, validateUpstreamReady } from "../../js/engines.js";
import {
  acceptSubmission,
  claimNotice,
  classifyPollError,
  createCancellationGuard,
  createJobController,
  createJobLoop,
  jobFeedback,
  markSyncError,
  markSyncGone,
  markSyncOk,
  markSyncUnknown,
  pendingMessage,
  recoverSubmission,
  startSubmission,
} from "../../js/job-lifecycle.js";

const token = "12345678-1234-1234-1234-123456789abc";
const notFound = (json) => new ApiError("404: Not Found", { status: 404, json });

function boardWithJob(id = "job-1") {
  return {
    title: "测试画布",
    x: 0,
    y: 0,
    z: 1,
    nodes: [
      { id: "n1", k: "video", x: 0, y: 0, links: [], p: {}, job: id, msg: "" },
    ],
  };
}

function offlineError() {
  return Object.assign(new Error("Failed to fetch"), { offline: true });
}

test("save token before POST; no network or state loss when saving fails", () => {
  const n = { completed: true, last: { old: true }, pct: 91, audit: "pass" };
  const previous = structuredClone(n);
  assert.throws(() => startSubmission(n, {}, () => false, assert.fail, token), /未提交/);
  assert.deepEqual(n, previous);
  const calls = [];
  startSubmission(
    n,
    {},
    () => {
      calls.push(n.submissionId);
      return true;
    },
    (id) => calls.push("sent:" + id),
    token,
  );
  assert.deepEqual(calls, [token, "sent:" + token]);
  assert.equal(n.completed, false);
  assert.throws(() => startSubmission(n, {}, assert.fail, assert.fail, token), /上次任务/);
  assert.throws(() => acceptSubmission(n, { id: "/bad" }), /待确认/);
  assert.equal(n.submissionId, token);
});

test("lost response and outage preserve token; read-only recovery restores Mie job", async () => {
  const n = { k: "mie" };
  await assert.rejects(
    startSubmission(n, {}, () => true, async () => {
      throw Error("outage");
    }, token),
  );
  await recoverSubmission(n, async () => {
    throw Error("offline");
  });
  assert.equal(n.submissionId, token);
  await recoverSubmission(n, async () => ({ state: "unknown" }));
  assert.equal(n.submissionId, token);
  const job = { id: "j-1", session_id: "s-1" };
  await recoverSubmission(n, async (...args) => {
    assert.deepEqual(args, ["/jobs/receipts/" + token]);
    return { state: "accepted", job };
  });
  assert.equal(n.job, "j-1");
  assert.equal(n.current, job);
  assert.equal(n.submissionId, undefined);
});

test("only rejection clears unknown submission, late responses cannot revive a cleared token", async () => {
  const n = { submissionId: token };
  await recoverSubmission(n, async () => ({ state: "rejected" }));
  assert.equal(n.submissionId, undefined);
  assert.match(n.failed, /提交未通过/);
  n.submissionId = token;
  await recoverSubmission(n, async () => {
    delete n.submissionId;
    return { state: "accepted", job: { id: "stale" } };
  });
  assert.equal(n.job, undefined);
});

test("pending managed submission survives reload, blocks stale input, undo and duplication", () => {
  const n = { id: "n1", k: "video", links: [], url: "/old", submissionId: token, managed: true, busy: true };
  const board = { title: "test", nodes: [n] };
  repairLegacyBoard(board);
  assert.equal(n.busy, undefined);
  assert.equal(n.managed, true);
  assert.ok(validateUpstreamReady({ links: [n.id] }, () => n));
  const store = new BoardStore({ boards: [board], index: 0 });
  store.snapshot();
  assert.equal(store.hasRunningJobs(), true);
  assert.equal(store.undo(), false);
  assert.equal(duplicateBoard(board).nodes[0].submissionId, undefined);
});

test("all generation adapters register only irreversible requests, never preflights", async () => {
  for (const [k, route] of [
    ["video", "/t/api/generate/video"],
    ["mie", "/m/api/sessions/s/preview"],
    ["hd", "/m/api/sessions/s/refine"],
    ["seedvr", "/seed/run"],
  ]) {
    const calls = [];
    const job = { id: "job" };
    const node = { k, links: ["source"], p: {} };
    const getNode = () => ({ result: { attempt_id: "a", session_id: "s" } });
    const adapter = getAdapter(k);
    const payload = adapter.buildInput(node, getNode);
    const result = await adapter.submit(node, payload, {
      prepareMedia: async () => {},
      ensureSessionWrite: () => assert.equal(k, "mie"),
      getNode,
      api: async () => ({ ok: true, id: "s", vram_plan: {} }),
      submitJob: async (url, data) => {
        if (k === "hd") assert.equal(data.attempt_id, "a");
        calls.push(url);
        return { ...job, tasks: [job], jobs: [job], job };
      },
    });
    assert.deepEqual(calls, [route]);
    assert.equal(result.job.id, "job");
  }
});

test("later edits cannot change nested submitted parameters", () => {
  const node = {};
  const payload = { params: { extra_loras: [{ strength: 2 }] } };
  startSubmission(node, payload, () => true, () => {}, token);
  payload.params.extra_loras[0].strength = 9;
  assert.equal(node.last.params.extra_loras[0].strength, 2);
});

test("同服务同任务的取消不能并发，旧轮询不能解锁，新轮询仍运行时可手动重试", async () => {
  const guard = createCancellationGuard();
  const node = { job: "one" };
  const cancel = Promise.withResolvers();
  const stale = Promise.withResolvers();
  const calls = [];
  const studio = {
    id: "studio",
    cancel: (n) => {
      calls.push(n.job);
      return cancel.promise;
    },
    poll: () => stale.promise,
  };
  const first = guard.cancel(studio, node);
  const oldPoll = guard.poll(studio, node);
  await guard.cancel(studio, { ...node });
  assert.deepEqual(calls, ["one"]);
  cancel.resolve({});
  await first;
  stale.resolve({ status: "running" });
  await oldPoll;
  await guard.cancel(studio, node);
  assert.deepEqual(calls, ["one"]);
  await guard.cancel({ ...studio, id: "mie" }, node);
  await guard.cancel(studio, { job: "two" });
  assert.deepEqual(calls, ["one", "one", "two"]);
  await guard.poll(studio, node);
  await guard.cancel(studio, node);
  assert.deepEqual(calls, ["one", "one", "two", "one"]);
});

test("取消出错或未匹配到任务时立即允许手动重试，清除标记不会遗留锁", async () => {
  const guard = createCancellationGuard();
  const node = { job: "wanted" };
  let attempts = 0;
  const adapter = {
    id: "studio",
    cancel() {
      attempts++;
      if (attempts === 1) throw Error("offline");
      if (attempts > 2) return {};
    },
  };
  await assert.rejects(guard.cancel(adapter, node), /offline/);
  await guard.cancel(adapter, node);
  await guard.cancel(adapter, node);
  guard.forget(adapter, node.job);
  await guard.cancel(adapter, node);
  assert.equal(attempts, 4);
});

test("a throwing persist never stops polling and the job still completes", async () => {
  const board = boardWithJob();
  const queued = [];
  let polls = 0;
  let persists = 0;
  const loop = createJobLoop({
    getBoards: () => [board],
    poll: async (node) => {
      polls += 1;
      if (polls < 3) {
        node.msg = "运行中";
        return;
      }
      delete node.job;
      node.msg = "已完成";
    },
    persist: () => {
      persists += 1;
      throw new Error("localStorage quota exceeded");
    },
    schedule: (fn) => queued.push(fn),
  });

  await loop.tick();
  assert.equal(board.nodes[0].job, "job-1");
  assert.equal(persists, 1);

  await queued.shift()();
  await queued.shift()();
  assert.equal(polls, 3);
  assert.equal(persists, 3);
  assert.equal(board.nodes[0].job, undefined);
  assert.equal(board.nodes[0].msg, "已完成");
  assert.equal(queued.length, 1);
});

test("a transient service outage keeps the job id and recovers", async () => {
  const board = boardWithJob();
  const queued = [];
  let polls = 0;
  const loop = createJobLoop({
    getBoards: () => [board],
    poll: async (node) => {
      polls += 1;
      if (polls <= 2) throw offlineError();
      delete node.job;
      node.msg = "已完成";
    },
    schedule: (fn) => queued.push(fn),
  });

  await loop.tick();
  assert.equal(board.nodes[0].job, "job-1");
  assert.match(board.nodes[0].msg, /服务暂时不可用/);

  await queued.shift()();
  assert.equal(board.nodes[0].job, "job-1");
  assert.match(board.nodes[0].msg, /第 2 次重试中/);

  await queued.shift()();
  assert.equal(polls, 3);
  assert.equal(board.nodes[0].job, undefined);
  assert.equal(board.nodes[0].msg, "已完成");
});

test("a failed node does not block polling of the remaining nodes", async () => {
  const board = boardWithJob();
  board.nodes.push({ id: "n2", k: "video", links: [], p: {}, job: "job-2", msg: "" });
  const seen = [];
  const loop = createJobLoop({
    getBoards: () => [board],
    poll: async (node) => {
      seen.push(node.id);
      if (node.id === "n1") throw new Error("boom");
      delete node.job;
      node.msg = "已完成";
    },
    schedule: () => {},
  });

  await loop.tick();
  assert.deepEqual(seen, ["n1", "n2"]);
  assert.equal(board.nodes[0].job, "job-1");
  assert.match(board.nodes[0].msg, /状态未知 · 同步失败：boom/);
  assert.equal(board.nodes[1].job, undefined);
});

test("unknown jobs keep the id until the owning service confirms it is gone", () => {
  const node = { job: "job-1" };
  markSyncUnknown(node, "Mie 任务列表未包含此任务");
  assert.equal(node.job, "job-1");
  assert.equal(node.syncUnknown, true);
  assert.match(node.msg, /状态未知/);

  for (let i = 0; i < 5; i += 1) markSyncUnknown(node, "临时查不到");
  assert.equal(node.job, "job-1");

  const result = markSyncGone(node);
  assert.equal(result.drop, true);
  assert.equal(node.job, undefined);
  assert.equal(node.jobLost, true);
  assert.match(node.msg, /不存在/);

  const routed = { job: "job-2" };
  const kept = markSyncError(
    routed,
    Object.assign(new Error("404: Not Found"), { status: 404, json: false }),
  );
  assert.equal(kept.drop, false);
  assert.equal(routed.job, "job-2");
  assert.equal(routed.syncUnknown, true);

  const down = { job: "job-3" };
  const offline = markSyncError(
    down,
    Object.assign(new Error("服务暂未连接"), { status: 502 }),
  );
  assert.equal(offline.drop, false);
  assert.equal(down.job, "job-3");

  markSyncOk(down);
  assert.equal(down.syncFail, undefined);
  assert.equal(down.syncUnknown, undefined);
});

test("classifyPollError separates offline, not-found, and unknown failures", () => {
  assert.equal(classifyPollError(offlineError()), "offline");
  assert.equal(
    classifyPollError(Object.assign(new Error("Bad Gateway"), { status: 502 })),
    "offline",
  );
  assert.equal(
    classifyPollError(Object.assign(new Error("Not Found"), { status: 404 })),
    "not_found",
  );
  assert.equal(classifyPollError(new Error("执行失败")), "unknown");
});

test("claimNotice lets a given job id notify once per session", () => {
  const seen = new Set();
  assert.equal(claimNotice(seen, "job-1"), true);
  assert.equal(claimNotice(seen, "job-1"), false);
  assert.equal(claimNotice(seen, "job-2"), true);
});

test("batch progress across boards, skip unchanged writes, persist terminal state before further polling", async () => {
  const boards = [boardWithJob("a"), boardWithJob("b")];
  const saves = [];
  const updates = [];
  let cycle = 0;
  const loop = createJobLoop({
    getBoards: () => boards,
    poll: async (node) => {
      node.pct = 22;
      if (cycle === 2) {
        if (node.job === "a") {
          delete node.job;
          node.failed = "超时";
        } else {
          updates.push(saves.length);
        }
      }
    },
    persist: () => saves.push(structuredClone(boards)),
    schedule() {},
  });
  await loop.tick();
  assert.equal(saves.length, 1);
  assert.deepEqual(
    saves[0].map((b) => b.nodes[0].pct),
    [22, 22],
  );
  cycle++;
  await loop.tick();
  assert.equal(saves.length, 1);
  cycle++;
  await loop.tick();
  assert.deepEqual(updates, [2]);
  assert.equal(saves.length, 2);
  assert.equal(saves[1][0].nodes[0].failed, "超时");
});

test("failed terminal save is retried without a live job, then stops writing", async () => {
  const board = boardWithJob();
  let attempts = 0;
  let queries = 0;
  const loop = createJobLoop({
    getBoards: () => [board],
    poll: async (node) => {
      queries++;
      delete node.job;
      node.completed = true;
    },
    persist: () => ++attempts > 1,
    schedule() {},
  });
  await loop.tick();
  assert.equal(attempts, 1);
  await loop.tick();
  await loop.tick();
  assert.equal(attempts, 2);
  assert.equal(queries, 1);
  assert.equal(board.nodes[0].completed, true);
});

test("recovered job ID is durable before later requests and stop releases the timer", async () => {
  const boards = [boardWithJob(), boardWithJob("other")];
  const node = boards[0].nodes[0];
  delete node.job;
  node.submissionId = "token";
  let saved;
  let observed;
  let scheduled = 0;
  const canceled = [];
  const loop = createJobLoop({
    getBoards: () => boards,
    poll: async (n) => {
      if (n.submissionId) {
        delete n.submissionId;
        n.job = "restored";
      } else observed = saved;
    },
    persist: () => {
      saved = node.job;
    },
    schedule: () => ++scheduled,
    cancel: (id) => canceled.push(id),
  });
  await loop.tick();
  assert.equal(observed, "restored");
  loop.stop();
  loop.stop();
  await loop.tick();
  assert.equal(scheduled, 1);
  assert.deepEqual(canceled, [1]);
});

test("stop flushes earlier progress and ignores late responses without scheduling new polls", async () => {
  const boards = [boardWithJob("a"), boardWithJob("b"), boardWithJob("c")];
  const calls = [];
  let writes = 0;
  const loop = createJobLoop({
    getBoards: () => boards,
    poll: async (node) => {
      calls.push(node.job);
      if (node.job === "b") loop.stop();
      node.pct = 17;
    },
    persist: () => {
      writes++;
    },
    onNode: (_, node) => calls.push("status:" + node.job),
    schedule: () => calls.push("scheduled"),
  });
  await loop.tick();
  assert.deepEqual(calls, ["a", "status:a", "b"]);
  assert.equal(writes, 1);
});

test("unknown results stop counting offline retries and stay stable until the reason changes", () => {
  const node = { job: "mie" };
  markSyncError(node, offlineError());
  markSyncError(node, offlineError());
  assert.equal(node.syncFail, 2);
  markSyncUnknown(node, "无记录");
  assert.equal(node.syncFail, undefined);
  const first = { ...node };
  markSyncUnknown(node, "无记录");
  assert.deepEqual(node, first);
  markSyncUnknown(node, "列表不可用");
  assert.match(node.msg, /列表不可用/);
  markSyncError(node, offlineError());
  assert.equal(node.syncFail, 1);
});

test("preflight, pending receipt, accepted job and queue are distinct from generation", () => {
  assert.equal(jobFeedback({}), null);
  const node = { busy: true, msg: "正在检查…" };
  assert.equal(jobFeedback(node).state, "checking");
  Object.assign(node, { busy: false, submissionId: "s", msg: pendingMessage });
  assert.equal(jobFeedback(node).state, "pending");
  assert.match(jobFeedback(node).detail, /避免重复生成/);
  delete node.submissionId;
  Object.assign(node, { job: "j", msg: "已提交" });
  assert.equal(jobFeedback(node).state, "submitted");
  Object.assign(node, { queued: true, msg: "0% · 排队中", pct: 0 });
  assert.equal(jobFeedback(node).state, "queued");
  assert.equal(jobFeedback(node).detail, "");
  markSyncOk(node);
  Object.assign(node, { msg: "40% · 采样 4 / 10", pct: 40 });
  assert.equal(jobFeedback(node).state, "running");
  assert.equal(jobFeedback(node).detail, "采样 4 / 10");
});

test("an outage or missing record takes precedence over the last phase", () => {
  const node = { job: "j", queued: true };
  markSyncError(node, { offline: true });
  assert.equal(jobFeedback(node).state, "recovering");
  markSyncUnknown(node, "服务未确认");
  assert.equal(jobFeedback(node).state, "unknown");
  assert.equal(jobFeedback(node).detail, "服务未确认");
  assert.equal(node.job, "j");
  markSyncGone(node);
  assert.equal(jobFeedback(node).state, "lost");
  assert.equal(jobFeedback(node).detail, "请查看生成历史");
  assert.equal(node.queued, undefined);
});

test("cancelled, failed, completed and waiting for review do not leak into later attempts", () => {
  assert.equal(jobFeedback({ failed: "已取消", msg: "失败 · 已取消" }).state, "cancelled");
  const node = { cancelled: true, msg: "已取消 · 用户停止" };
  assert.equal(jobFeedback(node).state, "cancelled");
  assert.equal(jobFeedback(node).detail, "用户停止");
  node.msg = "服务暂时不可用";
  assert.equal(jobFeedback(node).state, "note");
  startSubmission(node, {}, () => true, () => {}, "s");
  assert.equal(node.cancelled, undefined);
  assert.equal(jobFeedback({ failed: "显存不足", msg: "失败 · 显存不足" }).detail, "显存不足");
  assert.equal(jobFeedback({ completed: true, msg: "已完成 · 32 秒" }).detail, "32 秒");
  assert.equal(jobFeedback({ review: true, msg: "等待审核" }).state, "review");
  assert.equal(jobFeedback({ gate: true }).detail, "完成后人工审核");
});

test("Studio only accepts explicit history misses and keeps ambiguous responses", async () => {
  const node = { k: "video", job: "job-1" };
  const poll = (body, status) =>
    studioAdapter.poll(node, {
      api: (url) =>
        api(url, undefined, undefined, async () =>
          new Response(JSON.stringify(body), { status }),
        ),
    });
  for (const detail of ["找不到指定任务记录", "任务不存在"]) {
    assert.deepEqual(await poll({ detail }, 404), { status: "missing", confirmed: true });
  }
  for (const body of [{ detail: "Not Found" }, { detail: "没有权限" }, "任务不存在", {}]) {
    assert.equal((await poll(body, 404)).status, "unknown");
  }
  const route = await studioAdapter.poll(node, {
    api: async () => {
      throw notFound(false);
    },
  });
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
      const response =
        adapter === studioAdapter ? { task } : adapter === mieAdapter ? [task] : task;
      return adapter.poll({ job: "job" }, { api: async () => response });
    };
    for (const status of [undefined, "unknown", "unrecognized", "done"]) {
      assert.equal((await poll({ status })).status, "unknown", adapter.id);
    }
    assert.equal(
      (await poll({ status: "done", path: {}, url: " ", result_url: [] })).status,
      "unknown",
    );
    assert.deepEqual(await poll({ status: "failed" }), { status: "error", error: "生成失败" });
    assert.deepEqual(await poll({ status: "canceled" }), {
      status: "error",
      cancelled: true,
      error: "已取消",
    });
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
    const poll = () =>
      mieAdapter.poll(node, {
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

test("createJobController stopTracking clears miss and current alongside job fields", () => {
  const node = {
    id: "n1",
    k: "video",
    job: "job-1",
    submissionId: token,
    queued: true,
    pct: 55,
    syncUnknown: true,
    syncFail: 2,
    miss: 3,
    current: { id: "job-1", session_id: "s1" },
  };
  let saved = 0;
  let drawn = 0;
  const controller = createJobController({
    getBoards: () => [{ nodes: [node] }],
    getCurrentBoard: () => ({ nodes: [node] }),
    getNode: (id) => (id === "n1" ? node : null),
    hasRunningJobs: () => false,
    isBoardWriter: () => true,
    persistBoard: () => true,
    persistAndCheck: () => {},
    clearHistory: () => {},
    isManagedLocked: () => false,
    isInActiveBatch: () => false,
    onNodeCompleted: () => {},
    getAdapter: () => ({ id: "studio" }),
    validateUpstreamReady: () => "",
    estimateLocalPressure: () => ({}),
    allowPressure: () => true,
    showPressure: () => {},
    prepareMedia: async (p) => p,
    api: async () => ({}),
    statusStore: {},
    readPref: () => null,
    writePref: () => true,
    confirm: () => true,
    toast: () => {},
    markValidation: () => {},
    clearValidation: () => {},
    draw: () => {
      drawn++;
    },
    lines: () => {},
    renderStatus: () => {},
    updateHistoryJobs: () => {},
    refreshTakeTray: () => {},
    queuePressure: () => {},
    pushTake: () => {},
    completedTake: (_, r) => r,
    getNodeLabel: () => "镜头1",
    save: () => {
      saved++;
    },
  });

  controller.stopTracking(node);
  assert.equal(saved, 1);
  assert.equal(drawn, 1);
  for (const field of ["submissionId", "job", "queued", "pct", "syncUnknown", "syncFail", "miss", "current"]) {
    assert.equal(node[field], undefined, field);
  }
  assert.match(node.msg, /已停止追踪/);
});

test("createJobController pollNode completes parent and auto-chains single downstream child via lock", async () => {
  const parent = { id: "v1", k: "video", links: [], p: {}, job: "job-1" };
  const child = { id: "s1", k: "seedvr", links: ["v1"], p: {}, auto: true };
  const board = { title: "B", nodes: [parent, child] };
  const prefs = new Map();
  const submitted = [];
  const toasts = [];
  const controller = createJobController({
    getBoards: () => [board],
    getCurrentBoard: () => board,
    getNode: (id) => board.nodes.find((n) => n.id === id),
    hasRunningJobs: () => board.nodes.some((n) => Boolean(n.job || n.submissionId)),
    isBoardWriter: () => true,
    persistBoard: () => true,
    persistAndCheck: () => {},
    clearHistory: () => {},
    isManagedLocked: () => false,
    isInActiveBatch: () => false,
    onNodeCompleted: () => {},
    getAdapter: (k) =>
      k === "video"
        ? {
            id: "studio",
            poll: async () => ({
              status: "done",
              path: "/tmp/out.mp4",
              url: "/media/out.mp4",
              elapsedSec: 4,
            }),
          }
        : {
            id: "seedvr",
            buildInput: () => ({ input_path: "/tmp/out.mp4" }),
            validate: () => "",
            submit: async (_node, payload, ctx) => {
              const res = await ctx.submitJob("/seed/run", payload);
              return { job: res };
            },
          },
    validateUpstreamReady: () => "",
    estimateLocalPressure: () => ({ level: "ok" }),
    allowPressure: () => true,
    showPressure: () => {},
    prepareMedia: async (p) => p,
    api: async (url, data) => {
      submitted.push({ url, data });
      return { id: "seed-1" };
    },
    fetchImpl: async () => new Response(JSON.stringify({ id: "seed-1" }), { status: 200 }),
    statusStore: {},
    readPref: (k) => prefs.get(k) ?? null,
    writePref: (k, v) => {
      prefs.set(k, v);
      return true;
    },
    allowAutoChain: true,
    locks: { request: async (_key, fn) => fn() },
    confirm: () => true,
    toast: (m) => toasts.push(m),
    markValidation: (n, m) => toasts.push(m),
    clearValidation: () => {},
    draw: () => {},
    lines: () => {},
    renderStatus: () => {},
    updateHistoryJobs: () => {},
    refreshTakeTray: () => {},
    queuePressure: () => {},
    pushTake: (n, t) => {
      n.url = t.url;
      n.path = t.path;
    },
    completedTake: (_, r) => r,
    getNodeLabel: (n) => n.id,
    save: () => {},
  });

  await controller.pollNode(parent, board);
  assert.equal(parent.completed, true);
  assert.equal(parent.job, undefined);
  assert.equal(child.job, "seed-1");
  assert.equal(child.review, false);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].url, "/seed/run");
  assert.ok(toasts.some((t) => t.includes("已完成")));
});
