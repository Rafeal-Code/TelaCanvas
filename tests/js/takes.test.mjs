import test from "node:test";
import assert from "node:assert/strict";

import { clipList } from "../../js/board-graph.js";
import {
  clipListWithTakes,
  completedTake,
  switchTakeStack,
  takeSettings,
  currentTakeIndex,
  pushTake,
  resolveTake,
  setTake,
  setTakeVerdict,
  takeCount,
  takeList,
  takeRefOf,
  takeVerdict,
} from "../../js/takes.js";

const video = (id, path, extra = {}) => ({
  id,
  k: "video",
  links: [],
  path,
  url: "/v/" + path.split("/").pop(),
  ...extra,
});

test("旧画布只有 path 时按单 take 兜底", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4");
  assert.equal(takeCount(n), 1);
  assert.equal(currentTakeIndex(n), 0);
  assert.equal(resolveTake(n, undefined).path, n.path);
  assert.equal(resolveTake(n, 0).url, n.url);
  assert.equal(takeList(n)[0].at, null);
  assert.equal(n.takes, undefined); // 只读路径不得凭空创建 takes
});

test("没有产物的节点没有 take", () => {
  const n = { id: "v1", k: "video", links: [] };
  assert.deepEqual(takeList(n), []);
  assert.equal(currentTakeIndex(n), -1);
  assert.equal(resolveTake(n, 0), null);
  assert.equal(takeVerdict(n, 0), "");
});

test("pushTake 追加顺序与当前索引", () => {
  const n = video("v1", "C:/Tela/outputs/videos/take_1.mp4");
  pushTake(n, { path: "C:/Tela/outputs/videos/take_2.mp4", url: "/v/take_2.mp4", at: 2 });
  pushTake(n, { path: "C:/Tela/outputs/videos/take_3.mp4", url: "/v/take_3.mp4", at: 3 });
  assert.equal(n.takes.length, 3);
  assert.deepEqual(
    n.takes.map((t) => t.path.split("/").pop()),
    ["take_1.mp4", "take_2.mp4", "take_3.mp4"],
  );
  assert.equal(n.take, 2);
  assert.equal(n.path, "C:/Tela/outputs/videos/take_3.mp4");
  assert.equal(n.url, "/v/take_3.mp4");
  assert.equal(n.takes[0].at, null); // 旧 path 保留为第 1 版
  assert.equal(n.takes[1].at, 2);
  assert.equal(n.takes[2].at, 3);
});

test("pushTake 忽略空产物且不破坏既有 take", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4");
  assert.equal(pushTake(n, {}), null);
  assert.equal(pushTake(n, { path: "", url: "" }), null);
  assert.equal(pushTake(n, null), null);
  assert.equal(takeCount(n), 1);
  assert.equal(n.take, undefined);
});

test("pushTake 携带 seed/time 且不写空 verdict", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4");
  const t = pushTake(n, { path: "b.mp4", url: "/v/b.mp4", at: 5, seed: 42, time: "2026-12-15T00:00:00Z" });
  assert.equal(t.seed, 42);
  assert.equal(t.time, "2026-12-15T00:00:00Z");
  assert.equal(t.verdict, undefined);
});

test("越界与非法 take 索引退回当前 take", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4");
  pushTake(n, { path: "C:/Tela/outputs/videos/b.mp4", url: "/v/b.mp4", at: 2 });
  assert.equal(resolveTake(n, 9).index, 1);
  assert.equal(resolveTake(n, -1).index, 1);
  assert.equal(resolveTake(n, 1.5).index, 1);
  assert.equal(resolveTake(n, "0").index, 1);
  n.take = 9;
  assert.equal(currentTakeIndex(n), 0);
  assert.equal(resolveTake(n, null).path, "C:/Tela/outputs/videos/a.mp4");
});

test("setTake 切换并镜像 path/url，非法索引不改动", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4");
  pushTake(n, { path: "C:/Tela/outputs/videos/b.mp4", url: "/v/b.mp4", at: 2 });
  assert.equal(setTake(n, 0), true);
  assert.equal(n.take, 0);
  assert.equal(n.path, "C:/Tela/outputs/videos/a.mp4");
  assert.equal(n.url, "/v/a.mp4");
  assert.equal(setTake(n, 5), false);
  assert.equal(setTake(n, -2), false);
  assert.equal(n.take, 0);
});

test("takeRefs 解析：缺省用当前 take，越界回退", () => {
  const a = video("v1", "C:/Tela/outputs/videos/a.mp4");
  pushTake(a, { path: "C:/Tela/outputs/videos/b.mp4", url: "/v/b.mp4", at: 2 });
  const cut = { id: "c1", k: "cut", links: ["v1"] };
  const find = (id) => (id === "v1" ? a : null);

  assert.equal(takeRefOf(cut, "v1"), null);
  assert.equal(clipListWithTakes(cut, find)[0].path, "C:/Tela/outputs/videos/b.mp4"); // 当前 take
  assert.equal(clipListWithTakes(cut, find)[0].take, 1);

  cut.takeRefs = { v1: 0 };
  assert.equal(takeRefOf(cut, "v1"), 0);
  assert.equal(clipListWithTakes(cut, find)[0].path, "C:/Tela/outputs/videos/a.mp4");
  assert.equal(clipListWithTakes(cut, find)[0].take, 0);

  cut.takeRefs = { v1: 7 };
  assert.equal(clipListWithTakes(cut, find)[0].path, "C:/Tela/outputs/videos/b.mp4");

  cut.takeRefs = { v1: "0" };
  assert.equal(takeRefOf(cut, "v1"), null);
});

test("clipListWithTakes 与 clipList 的 {id,start,end} 向后兼容", () => {
  const a = video("v1", "C:/Tela/outputs/videos/a.mp4");
  const b = video("v2", "C:/Tela/outputs/videos/b.mp4");
  const cut = {
    id: "c1",
    k: "cut",
    links: ["v1", "v2"],
    trims: { v1: { start: 0.5, end: 4.2 }, v2: { start: 0 } },
  };
  const find = (id) => [a, b].find((n) => n.id === id);
  const before = clipList(cut);
  const after = clipListWithTakes(cut, find);
  assert.deepEqual(before, [
    { id: "v1", start: 0.5, end: 4.2 },
    { id: "v2", start: 0 },
  ]);
  assert.deepEqual(
    after.map((c) => [c.id, c.start, c.end]),
    before.map((c) => [c.id, c.start, c.end]),
  );
  assert.deepEqual(
    after.map((c) => c.path),
    ["C:/Tela/outputs/videos/a.mp4", "C:/Tela/outputs/videos/b.mp4"],
  );
});

test("clipListWithTakes 对缺失节点与异常 getNode 不抛异常", () => {
  const cut = { id: "c1", k: "cut", links: ["v1", "v2"], trims: { v1: { start: 1 } } };
  assert.deepEqual(
    clipListWithTakes(cut, null).map((c) => [c.id, c.path, c.take]),
    [
      ["v1", null, -1],
      ["v2", null, -1],
    ],
  );
  const boom = () => {
    throw Error("boom");
  };
  assert.equal(clipListWithTakes(cut, boom).length, 2);
  assert.deepEqual(clipListWithTakes({}, null), []);
  assert.deepEqual(clipListWithTakes(null, null), []);
});

test("verdict 归属：写到对应 take 且切换不串版", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4");
  pushTake(n, { path: "C:/Tela/outputs/videos/b.mp4", url: "/v/b.mp4", at: 2 });
  assert.equal(setTakeVerdict(n, 0, "返工"), true);
  assert.equal(n.takes[0].verdict, "返工");
  assert.equal(n.takes[1].verdict, undefined);
  assert.equal(takeVerdict(n, 0), "返工");
  assert.equal(takeVerdict(n, 1), "");

  setTake(n, 0);
  setTakeVerdict(n, n.take, "通过");
  assert.equal(takeVerdict(n, 0), "通过");
  assert.equal(takeVerdict(n, 1), "");

  setTakeVerdict(n, 8, "待审"); // 越界写到当前 take
  assert.equal(takeVerdict(n, 0), "待审");
  assert.equal(takeVerdict(n, 1), "");
});

test("旧画布写 verdict 时先落成第 1 版", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4");
  assert.equal(setTakeVerdict(n, 0, "通过"), true);
  assert.equal(n.takes.length, 1);
  assert.equal(n.takes[0].path, n.path);
  assert.equal(n.takes[0].verdict, "通过");
});

test("切 take 只影响当前节点", () => {
  const a = video("v1", "C:/Tela/outputs/videos/a.mp4");
  const b = video("v2", "C:/Tela/outputs/videos/b.mp4");
  pushTake(a, { path: "C:/Tela/outputs/videos/a2.mp4", url: "/v/a2.mp4", at: 2 });
  pushTake(b, { path: "C:/Tela/outputs/videos/b2.mp4", url: "/v/b2.mp4", at: 3 });
  setTake(a, 0);
  assert.equal(a.take, 0);
  assert.equal(a.path, "C:/Tela/outputs/videos/a.mp4");
  assert.equal(b.take, 1);
  assert.equal(b.path, "C:/Tela/outputs/videos/b2.mp4");
  assert.equal(b.takes[0].path, "C:/Tela/outputs/videos/b.mp4");
});

test("takes 中的坏条目被忽略且不影响兜底", () => {
  const n = video("v1", "C:/Tela/outputs/videos/a.mp4", { takes: [{}, "x", { path: "" }], take: 0 });
  assert.equal(takeCount(n), 1);
  assert.equal(resolveTake(n, 0).path, "C:/Tela/outputs/videos/a.mp4");
});

test("只有预览或只有文件的新版本，不会将旧素材交给下游或剪辑台", () => {
  const n = video("v1", "old.mp4");
  pushTake(n, { url: "/new.mp4" });
  assert.equal(n.path, "");
  assert.equal(n.url, "/new.mp4");
  pushTake(n, { path: "third.mp4" });
  assert.equal(n.url, "");
  assert.equal(n.path, "third.mp4");
  setTake(n, 0);
  assert.equal(n.path, "old.mp4");
  const clip = (v1) => clipListWithTakes({ links: ["v1"], takeRefs: { v1 } }, () => n)[0];
  assert.equal(clip(1).path, null);
  assert.equal(clip(2).url, null);
  setTake(n, 1);
  assert.equal(n.path, "");
  assert.equal(n.url, "/new.mp4");
});

test("versions record submitted controls, prefer resolved seeds and omit secrets and inputs", () => {
  for (const k of ["mie", "hd", "video", "seedvr"]) {
    const params = { seed: 123, steps: 6, prompt: "private", key: "secret", refs: ["src"],
      input_path: "/file", checkpoint: "C:/private", extra_loras: [{ file: "a", strength: 1, key: "secret" }] };
    const n = { k, p: { seed: 999 }, last: k === "mie" ? { params } : params };
    const take = pushTake(n, completedTake(n, { path: "test" }));
    assert.deepEqual(take.params, { seed: 123, steps: 6, extra_loras: [{ file: "a", strength: 1, mode: "auto" }] });
    assert.equal(completedTake(n, { path: "test", seed: "0" }).seed, 0);
    assert.equal(completedTake({ k, p: n.p }, { path: "test" }).seed, undefined);
    assert.deepEqual(takeSettings({ params: { token: "invalid", ref_items: ["x"], seed: "wrong" } }), {});
  }
});

test("switching Mie takes restores the exact session or leaves an old unknown version unbound", () => {
  const n = { k: "mie", path: "first", result: { session_id: "s1", attempt_id: "a1", prompt: "private" } };
  pushTake(n, completedTake(n, { path: "second", result: { session_id: "s2", attempt_id: "a2" } }));
  assert.deepEqual(n.result, { session_id: "s2", attempt_id: "a2" });
  setTake(n, 0);
  assert.deepEqual(n.result, { session_id: "s1", attempt_id: "a1" });
  pushTake(n, { path: "unknown" });
  assert.equal(n.result, null);
  setTake(n, 1);
  assert.deepEqual(n.result, { session_id: "s2", attempt_id: "a2" });
});

test("an invalid saved take index never attaches an old Mie session to a newly appended take", () => {
  const n = {
    k: "mie", path: "first", takes: [{ path: "first" }], take: 1,
    result: { session_id: "original", attempt_id: "a1" },
  };
  pushTake(n, { path: "second" });
  assert.equal(n.result, null);
  setTake(n, 0);
  assert.deepEqual(n.result, { session_id: "original", attempt_id: "a1" });
});

test("workflow switches isolate outputs and cut overrides, preserving old results on return", () => {
  const n = video("v", "first");
  pushTake(n, { path: "second" });
  const cut = { k: "cut", id: "c", links: ["v"], takeRefs: { v: 0 } };
  switchTakeStack(n, "image", [cut]);
  n.k = "image";
  assert.equal(clipListWithTakes(cut, () => n)[0].path, null);
  assert.equal(takeRefOf(cut, "v"), null);
  pushTake(n, { path: "third" });
  switchTakeStack(n, "video", [cut]);
  assert.equal(takeRefOf(cut, "v"), 0);
  assert.equal(clipListWithTakes(cut, () => n)[0].path, "first");
  assert.equal(n.path, "second");
  assert.equal(takeCount(n), 2);
});
