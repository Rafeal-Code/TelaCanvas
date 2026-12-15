import assert from "node:assert/strict";
import test from "node:test";
import { advanceOutput, runBatch } from "../../js/director-batch.js";

test("轮询和等待回调只推进一次，过期任务不改变阶段", () => {
  for (const [phase, next] of [["video", "review"], ["hd", "reviewHD"]]) {
    const job = { phase, output: "v" };
    assert.equal(advanceOutput(job, "other"), false);
    assert.equal(job.phase, phase);
    assert.equal(advanceOutput(job, "v"), true);
    assert.equal(job.phase, next);
    assert.equal(advanceOutput(job, "v"), false);
    assert.equal(job.phase, next);
  }
  assert.equal(advanceOutput(null, "v"), false);
});

function fixture() {
  const shot = { id: "s", shot: "镜头 1", video: "v" };
  const video = { id: "v", k: "video", links: ["s"], p: {} };
  const job = { queue: ["s"], index: 0, phase: "video", done: [], audit: [], shotGate: true, cutGate: true };
  const n = { id: "story", batch: job };
  const board = { nodes: [n, shot, video] };
  const calls = [];
  const ctx = {
    board, n,
    check() {},
    getNode: (id) => board.nodes.find((x) => x.id === id),
    p: {
      uid: () => "cut",
      draw() {}, save() {}, setNote() {}, jump() {}, updateNodeStatus() {},
      runNode: async (id) => { calls.push(id); video.job = "pending"; },
      sleep: async () => {
        delete video.job;
        video.path = "take.mp4";
        video.completed = true;
        advanceOutput(job, video.id);
      },
      renderCut: async (cut) => { calls.push(cut.id); cut.path = "final.mp4"; },
    },
  };
  return { job, ctx, video, calls };
}

test("已由轮询推进的镜头保留审核与导出门禁，批准不重复提交", async () => {
  const { job, ctx, calls } = fixture();
  await runBatch(ctx);
  assert.equal(job.phase, "next");
  assert.match(job.wait, /请检查视频/);
  assert.deepEqual(job.done, []);
  await runBatch(ctx);
  assert.equal(job.phase, "export");
  assert.deepEqual(job.done, ["v"]);
  assert.deepEqual(calls, ["v"]);
  await runBatch(ctx);
  assert.deepEqual(calls, ["v", "cut"]);
  assert.equal(ctx.n.batch, undefined);
});

test("回执未确认时不能再次提交，恢复后直接审片", async () => {
  const { job, ctx, video, calls } = fixture();
  ctx.p.runNode = async () => { calls.push("submit"); video.submissionId = "token"; };
  await assert.rejects(runBatch(ctx), /任务未提交/);
  assert.equal(video.managed, true);
  await assert.rejects(runBatch(ctx), /节点不可用/);
  assert.deepEqual(calls, ["submit"]);
  delete video.submissionId;
  video.completed = true;
  video.path = "restored.mp4";
  assert.equal(advanceOutput(job, video.id), true);
  await runBatch(ctx);
  assert.equal(job.phase, "next");
  assert.deepEqual(calls, ["submit"]);
});

test("切换画布时丢弃迟到的取帧结果，不改动节点或启动生成", async () => {
  const { job, ctx, video, calls } = fixture();
  ctx.n.chainMode = true;
  job.index = 1;
  job.queue.unshift("prev");
  job.done.push("previousVideo");
  ctx.board.nodes.push({ id: "previousVideo", completed: true, path: "previous.mp4" });
  let stopped = false;
  ctx.p.extractFrame = async () => { stopped = true; return { path: "late.png" }; };
  ctx.check = () => { if (stopped) throw Error("已切换画布"); };
  await assert.rejects(runBatch(ctx), /已切换画布/);
  assert.deepEqual(video.links, ["s"]);
  assert.equal(ctx.board.nodes.some((x) => x.path === "late.png"), false);
  assert.deepEqual(calls, []);
});

test("预检期间暂停不覆盖旧成片，提交后暂停仍保留回执", async () => {
  const { job, ctx, video, calls } = fixture();
  Object.assign(video, { completed: true, path: "previous.mp4" });
  let stopped = false;
  ctx.check = () => { if (stopped) throw Error("托管已暂停"); };
  ctx.p.runNode = async (id, check) => {
    stopped = true;
    check();
    calls.push(id);
  };
  await assert.rejects(runBatch(ctx), /托管已暂停/);
  assert.equal(video.completed, true);
  assert.equal(video.path, "previous.mp4");
  assert.equal(video.managed, undefined);
  assert.equal(job.phase, "video");
  assert.deepEqual(calls, []);

  stopped = false;
  ctx.p.runNode = async (id, check) => {
    check();
    calls.push(id);
    Object.assign(video, { completed: false, submissionId: "in-flight" });
    stopped = true;
  };
  await assert.rejects(runBatch(ctx), /托管已暂停/);
  assert.equal(video.submissionId, "in-flight");
  assert.equal(video.managed, true);
  assert.equal(job.phase, "video");
  assert.deepEqual(calls, ["v"]);
});
