import test from "node:test";
import assert from "node:assert/strict";

import {
  claimNotice,
  classifyPollError,
  createJobLoop,
  markSyncError,
  markSyncGone,
  markSyncOk,
  markSyncUnknown,
} from "../../js/job-tracker.js";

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
