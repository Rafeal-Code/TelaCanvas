import test from "node:test";
import assert from "node:assert/strict";
import { jobFeedback } from "../../js/job-feedback.js";
import { pendingMessage, startSubmission } from "../../js/submission.js";
import { markSyncOk, markSyncUnknown, markSyncGone, markSyncError } from "../../js/job-tracker.js";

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
