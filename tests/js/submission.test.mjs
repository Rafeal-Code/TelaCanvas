import assert from "node:assert/strict";
import test from "node:test";
import { BoardStore, duplicateBoard, repairLegacyBoard } from "../../js/board-graph.js";
import { getAdapter, validateUpstreamReady } from "../../js/engines.js";
import { recoverSubmission, startSubmission, acceptSubmission } from "../../js/submission.js";

const token = "12345678-1234-1234-1234-123456789abc";

test("save token before POST; no network or state loss when saving fails", () => {
  const n = { completed: true, last: { old: true }, pct: 91, audit: "pass" };
  const previous = structuredClone(n);
  assert.throws(() => startSubmission(n, {}, () => false, assert.fail, token), /未提交/);
  assert.deepEqual(n, previous);
  const calls = [];
  startSubmission(n, {}, () => { calls.push(n.submissionId); return true; },
    (id) => calls.push("sent:" + id), token);
  assert.deepEqual(calls, [token, "sent:" + token]);
  assert.equal(n.completed, false);
  assert.throws(() => startSubmission(n, {}, assert.fail, assert.fail, token), /上次任务/);
  assert.throws(() => acceptSubmission(n, { id: "/bad" }), /待确认/);
  assert.equal(n.submissionId, token);
});

test("lost response and outage preserve token; read-only recovery restores Mie job", async () => {
  const n = { k: "mie" };
  await assert.rejects(startSubmission(n, {}, () => true, async () => { throw Error("outage"); }, token));
  await recoverSubmission(n, async () => { throw Error("offline"); });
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
  for (const [k, route] of [["video", "/t/api/generate/video"], ["mie", "/m/api/sessions/s/preview"],
                            ["hd", "/m/api/sessions/s/refine"], ["seedvr", "/seed/run"]]) {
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
