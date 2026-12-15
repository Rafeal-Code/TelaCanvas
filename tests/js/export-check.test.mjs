import test from "node:test";
import assert from "node:assert/strict";
import { describeBudget, exportClips } from "../../js/export-check.js";

test("export respects the cut's version and reports missing clips in timeline order", () => {
  const cut = { links: ["a"], takeRefs: { a: 1 }, trims: { a: { start: 1, end: 2 } } };
  const get = id => id === "a" ? { take: 0, takes: [{ path: "a.mp4" }, { path: "b.mp4" }] } : null;
  assert.deepEqual(exportClips(cut, get), [{ id: "a", start: 1, end: 2, path: "b.mp4" }]);
  assert.throws(() => exportClips({ ...cut, takeRefs: { a: 7 } }, get), /版本已失效/);
  cut.links.push("b");
  assert.throws(() => exportClips(cut, get), /第 2 段/);
  assert.throws(() => exportClips({}, get), /请先连接/);
});

test("budget estimates never imply success for missing media or an unknown disk size", () => {
  const budget = { clips: 2, duration: 3, required_bytes: 2 ** 30, disk_free_bytes: null };
  assert.match(describeBudget(budget), /可用空间未知/);
  assert.match(describeBudget({ ...budget, disk_free_bytes: 0 }), /空间不足/);
  assert.match(describeBudget({ ...budget, unreadable_clips: [2, 4] }), /第 2、4 段/);
  assert.match(describeBudget({ ...budget, degraded: true }), /未能核实/);
});
