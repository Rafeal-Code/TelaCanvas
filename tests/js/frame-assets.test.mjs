import test from "node:test";
import assert from "node:assert/strict";

import { createNode } from "../../js/board-graph.js";
import {
  TAIL_FRAME_AT,
  TAIL_FRAME_MSG,
  addTailFrameAsset,
  findTailFrameAsset,
} from "../../js/frame-assets.js";

function videoSource() {
  const v = createNode("video", 100, 200, ["prompt", "start.png"]);
  v.id = "v1";
  v.path = "outputs/videos/shot.mp4";
  return v;
}

test("tail frame extraction targets the 98% frame", () => {
  assert.equal(TAIL_FRAME_AT, 0.98);
});

test("addTailFrameAsset creates an unlinked file node beside the source", () => {
  const v = videoSource();
  const board = { nodes: [v] };
  const links = [...v.links];
  const { node, reused } = addTailFrameAsset(
    board,
    v,
    { path: "outputs/frames/frame_tail.png", url: "/prod/frame/frame_tail.png" },
    () => "frame1",
  );
  assert.equal(reused, false);
  assert.equal(node.id, "frame1");
  assert.equal(node.k, "file");
  assert.equal(node.path, "outputs/frames/frame_tail.png");
  assert.equal(node.url, "/prod/frame/frame_tail.png");
  assert.equal(node.msg, TAIL_FRAME_MSG);
  assert.deepEqual(node.links, []);
  assert.deepEqual(v.links, links);
  assert.equal(findTailFrameAsset(board, node.path), node);
});

test("addTailFrameAsset reuses an existing asset for the same frame", () => {
  const v = videoSource();
  const board = { nodes: [v] };
  let next = 0;
  const frame = { path: "outputs/frames/frame_tail.png", url: "/prod/frame/frame_tail.png" };
  const first = addTailFrameAsset(board, v, frame, () => `frame${++next}`);
  const second = addTailFrameAsset(
    board,
    v,
    { ...frame, url: "/prod/frame/frame_tail.png?v=2" },
    () => `frame${++next}`,
  );
  assert.equal(second.reused, true);
  assert.equal(second.node, first.node);
  assert.equal(board.nodes.filter((n) => n.k === "file").length, 1);
  assert.equal(second.node.url, "/prod/frame/frame_tail.png?v=2");
});

test("addTailFrameAsset stacks new frames below occupied positions", () => {
  const v = videoSource();
  const board = { nodes: [v] };
  const first = addTailFrameAsset(
    board,
    v,
    { path: "outputs/frames/frame_a.png", url: "/prod/frame/frame_a.png" },
    () => "a",
  );
  const second = addTailFrameAsset(
    board,
    v,
    { path: "outputs/frames/frame_b.png", url: "/prod/frame/frame_b.png" },
    () => "b",
  );
  assert.equal(first.node.x, v.x);
  assert.equal(first.node.y, v.y + 300);
  assert.equal(second.node.x, v.x);
  assert.equal(second.node.y, first.node.y + 260);
});

test("addTailFrameAsset rejects non-video sources and missing frames", () => {
  const board = { nodes: [] };
  assert.throws(
    () => addTailFrameAsset(board, { k: "file" }, { path: "a.png" }, () => "f"),
    /只能从视频节点抽取尾帧/,
  );
  assert.throws(
    () => addTailFrameAsset(board, videoSource(), { url: "/prod/frame/a.png" }, () => "f"),
    /抽帧失败（无输出）/,
  );
});
