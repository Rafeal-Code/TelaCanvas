import test from "node:test";
import assert from "node:assert/strict";
import { activeHistoryJobs, createHistoryActions, loadHistory } from "../../js/history.js";
import { mediaPaths } from "../../js/persistence.js";

const studio = "/t/api/history?limit=500";
const sessions = "/m/api/sessions";
const catalog = "/prod/catalog";
const data = {
  [studio]: { items: [{ result_url: "/movie.mp4", title: "Studio", created_at: 1720000000,
    result: { path: "D:/renders/MOVIE.mp4" } }] },
  [sessions]: [{ id: "ok", title: "M" }, { id: "fail" }],
  [sessions + "/ok"]: { id: "ok", attempts: [{ id: "12", video_url: "/media/ok/file.mp4", created: 1730000000 }] },
  [catalog]: { items: [{ url: "/local.mp4", label: "本机", time: "2023-01-01" }],
    trash: [{ id: "old", path: "d:\\renders\\movie.mp4" }] },
};
test("partial Mie results keep identities and sort by time after excluding trash", async () => {
  const { issues, records, trash } = await loadHistory(async url => data[url], "D:/Mie");
  assert.deepEqual(issues, ["Mie 有 1 个会话读取失败"]);
  assert.deepEqual(records.map(r => r.label), ["Mie · M 12", "本机"]);
  assert.equal(records[0].path, "D:/Mie/ok/file.mp4");
  assert.deepEqual(records[0].result, { session_id: "ok", attempt_id: "12" });
  assert.deepEqual(trash, data[catalog].trash);
});
test("offline, malformed data and unavailable trash are distinct from empty lists", async () => {
  const result = await loadHistory(async url => {
    if (url === studio) throw Object.assign(Error("internal"), { offline: true });
    return {};
  });
  assert.deepEqual(result.issues, ["Tela Studio 未连接", "Mie 读取失败", "本机成片与回收区 读取失败"]);
  assert.equal(result.trash, null);
  const empty = await loadHistory(async url => url === sessions ? [] : { items: [], trash: [] });
  assert.deepEqual(empty, { records: [], trash: [], issues: [] });
});
test("permanently deleted paths stay out of history and records keep their source identity", async () => {
  const result = await loadHistory(async (url) => {
    if (url === studio) {
      return {
        items: [{
          id: "task-1",
          kind: "video",
          result_url: "/old.mp4",
          title: "已永久删除",
          created_at: 1730000000,
          result: { path: "D:/renders/purged.mp4" },
        }],
      };
    }
    if (url === sessions) return [];
    return { items: [], trash: [], purged: ["d:\\renders\\PURGED.mp4"] };
  }, "");
  assert.deepEqual(result.records, []);
  const kept = await loadHistory(async (url) => {
    if (url === studio) {
      return {
        items: [{
          id: "task-1",
          kind: "video",
          result_url: "/old.mp4",
          title: "保留",
          created_at: 1730000000,
          result: { path: "D:/renders/kept.mp4" },
        }],
      };
    }
    if (url === sessions) return [];
    return { items: [], trash: [] };
  }, "");
  assert.equal(kept.records[0].taskId, "task-1");
  assert.equal(kept.records[0].source, "studio");
});
test("aborted history stops dispatching Mie batches and never publishes partial results", async () => {
  const ctrl = new AbortController();
  let dispatched = 0;
  const result = loadHistory(async url => {
    if (url === sessions) return Array.from({ length: 23 }, (_, i) => ({ id: "s" + i }));
    if (url.startsWith(sessions)) {
      dispatched++;
      ctrl.abort();
    }
    return data[url];
  }, "", ctrl.signal);
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(dispatched, 4);
});
test("activity across boards distinguishes pending, queued and unknown jobs, and protects old takes", () => {
  const boards = [
    { title: "A", nodes: [{ id: "v", job: "a", msg: "等待", queued: true }] },
    { title: "B", nodes: [{ id: "v", submissionId: "b" }, { id: "w", job: "c", syncUnknown: true },
      { id: "d", job: "d", msg: "生成", pct: 34.6 }, { id: "done", takes: [{ path: "D:/old.mp4" }], workflowTakes: { video: { path: "D:/movie.mp4", takes: [{ path: "D:/second.mp4" }] } } }] },
  ];
  assert.deepEqual(activeHistoryJobs(boards, {}).map(j => [j.index, j.id, j.status]),
    [[0, "v", "排队中"], [1, "v", "提交待确认"], [1, "w", "状态未知"], [1, "d", "生成中 35%"]]);
  assert.deepEqual(mediaPaths(boards).sort(), ["D:/movie.mp4", "D:/old.mp4", "D:/second.mp4"]);
});

test("history moves block only the same file until settled, including after a rejected operation", async () => {
  const actions = createHistoryActions(() => {});
  const file = { path: "D:/A.mp4" };
  const otherView = { path: "d:\\a.mp4" };
  const hold = Promise.withResolvers();
  const moving = actions.run(file, "moving", () => hold.promise);
  assert.equal(actions.busy(otherView), true);
  assert.deepEqual(actions.messages(), ["moving"]);
  await actions.run(otherView, "duplicate", () => assert.fail("same path"));
  assert.equal(await actions.run({ path: "D:/B.mp4" }, "independent", () => 7), 7);
  hold.reject(Error("offline"));
  await assert.rejects(moving, /offline/);
  assert.equal(actions.busy(file), false);
  assert.equal(await actions.run(otherView, "retry", () => 9), 9);
});
