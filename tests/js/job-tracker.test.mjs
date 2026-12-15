import test from "node:test";
import assert from "node:assert/strict";

import {
  claimNotice,
  classifyPollError,
  createCancellationGuard,
  createJobLoop,
  markSyncError,
  markSyncGone,
  markSyncOk,
  markSyncUnknown,
} from "../../js/job-tracker.js";

test("同服务同任务的取消不能并发，旧轮询不能解锁，新轮询仍运行时可手动重试", async () => {
  const guard = createCancellationGuard();
  const node = { job: "one" };
  const cancel = Promise.withResolvers();
  const stale = Promise.withResolvers();
  const calls = [];
  const studio = {
    id: "studio",
    cancel: n => { calls.push(n.job); return cancel.promise; },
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

function boardWithJob(id = "job-1") {
  return {
    title: "测试画布",
    x: 0,
    y: 0,
    z: 1,
    nodes: [
      {
        id: "n1",
        k: "video",
        x: 0,
        y: 0,
        links: [],
        p: {},
        job: id,
        msg: "",
      },
    ],
  };
}

function offlineError() {
  return Object.assign(new Error("Failed to fetch"), { offline: true });
}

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
  assert.equal(queued.length, 1, "the finished tick still schedules the next one");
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
  assert.equal(node.job, "job-1", "repeated misses alone never clear the job");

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
  assert.deepEqual(saves[0].map((b) => b.nodes[0].pct), [22, 22]);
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
    persist: () => { saved = node.job; },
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
    persist: () => { writes++; },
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
