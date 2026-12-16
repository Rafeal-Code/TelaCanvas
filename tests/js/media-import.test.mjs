import assert from "node:assert/strict";
import test from "node:test";
import { createMediaImports, importProblem, linkImportedFile, replaceFileMedia } from "../../js/media-import.js";

test("replacing Mie history media detaches the old attempt, refreshing its URL preserves it", () => {
  const result = { session_id: "session", attempt_id: "a" };
  const target = { id: "ref", k: "file", note: "keep", result, path: "D:\\Mie\\clip.mp4", url: "/old" };
  replaceFileMedia(target, { path: "d:/mie/clip.mp4", url: "/library" });
  assert.equal(target.result, result);
  assert.equal(target.url, "/library");
  replaceFileMedia(target, { path: "E:/other/clip.mp4", url: "/other" });
  assert.deepEqual(target, { id: "ref", k: "file", note: "keep", path: "E:/other/clip.mp4", url: "/other" });
  const missingPath = { result, url: "/original" };
  replaceFileMedia(missingPath, { path: "D:/Mie/new.mp4", url: "/new" });
  assert.equal(missingPath.result, undefined);
});

test("changing a reference file clears its source URL, refreshing the same file keeps it", () => {
  const target = {
    k: "file",
    path: "D:\\refs\\character.png",
    url: "/old",
    sourceUrl: "https://example.com/character",
  };
  replaceFileMedia(target, { path: "d:/refs/character.png", url: "/fresh" });
  assert.equal(target.sourceUrl, "https://example.com/character");
  replaceFileMedia(target, { path: "D:\\refs\\other.png", url: "/other" });
  assert.equal("sourceUrl" in target, false);
});

function setup(upload) {
  const target = { k: "file", id: "r", path: "old", url: "/old" };
  const board = { nodes: [target] };
  const store = { db: { boards: [board, structuredClone(board)], index: 0 },
    get current() { return this.db.boards[this.db.index]; } };
  const commits = [];
  const queue = createMediaImports({
    store, upload, refresh() {}, notify() {},
    commit(batch, { board, target }, items) {
      commits.push({ board, slots: items.map(item => item.i) });
      if (items[0].i === 0) target.path = items[0].path;
    },
  });
  return { store, queue, commits, target };
}
const media = name => ({ path: name, url: "/" + name });

test("only failed entries are retried, preserving original selection order", async () => {
  const uploads = [];
  const { queue, commits, target } = setup(async name => {
    uploads.push(name);
    if (name === "b" && uploads.length === 2) return { path: "b", url: "" };
    return media(name);
  });
  await queue.start(target, ["a", "b", "c"]);
  assert.deepEqual(queue.issues()[0].items, [{ file: "b", i: 1 }]);
  await queue.retry(queue.issues()[0].id);
  assert.equal(target.path, "a");
  assert.deepEqual(uploads, ["a", "b", "c", "b"]);
  assert.deepEqual(commits.map(c => c.slots), [[0, 2], [1]]);
  assert.deepEqual(queue.issues(), []);
  const consumer = { links: ["prompt", "a", "c"] };
  linkImportedFile(consumer, ["a", , "c"], 1, "b");
  assert.deepEqual(consumer.links, ["prompt", "a", "b", "c"]);
});

test("concurrent retries run once against the original board even after switching", async () => {
  const pause = Promise.withResolvers();
  let calls = 0;
  const { queue, commits, target, store } = setup(async () => ++calls === 1 ? {} : pause.promise);
  await queue.start(target, ["a"]);
  const { id } = queue.issues()[0];
  store.db.index = 1;
  await queue.retry(id);
  assert.equal(calls, 1);
  store.db.index = 0;
  const task = queue.retry(id);
  await queue.retry(id);
  assert.equal(calls, 2);
  store.db.index = 1;
  assert.deepEqual(queue.issues(), []);
  pause.resolve(media("a"));
  await task;
  assert.equal(commits[0].board, store.db.boards[0]);
  assert.equal(store.current.nodes[0].path, "old");
});

test("changed destination, dismissal, reload or superseding the file discards stale responses", async () => {
  for (const change of ["path", "target", "dismiss", "clear", "supersede"]) {
    const pause = Promise.withResolvers();
    let calls = 0;
    const { queue, commits, target, store } = setup(async () => ++calls === 1 ? {} : pause.promise);
    await queue.start(target, ["a"]);
    const { id } = queue.issues()[0];
    const retry = queue.retry(id);
    if (change === "path") target.path = "other";
    if (change === "target") store.current.nodes = [];
    if (change === "dismiss") queue.dismiss(id);
    if (change === "clear") queue.clear();
    if (change === "supersede") queue.supersede(target);
    pause.resolve(media("a"));
    await retry;
    assert.deepEqual(commits, [], change);
    assert.deepEqual(queue.issues(), [], change);
  }
});

test("user-facing failures distinguish type, size and connection without leaking server details", () => {
  assert.match(importProblem({ status: 413 }), /过大/);
  assert.match(importProblem({ status: 415 }), /格式/);
  assert.match(importProblem({ offline: true }), /连接/);
  assert.doesNotMatch(importProblem(new Error("internal:secret")), /secret/);
});
