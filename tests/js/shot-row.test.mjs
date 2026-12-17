import test from "node:test";
import assert from "node:assert/strict";

import { createNode } from "../../js/board-graph.js";
import { mieAdapter, studioAdapter } from "../../js/engines.js";
import {
  bindRowShotTarget,
  createRowShotNode,
  findRowShotNode,
  isRowShotNode,
  linkedRowShotNode,
} from "../../js/shot-row.js";

const shot = {
  key: "S2",
  number: 2,
  seconds: 8,
  aspect: "9:16",
  resolution: "0.5",
  mode: "standard",
  status: "draft",
  prompt: "第2镜：雨夜的站台，镜头缓缓推近。",
};

function fixture() {
  let seq = 0;
  const uid = () => `id-${++seq}`;
  const story = createNode("story", 0, 0, [], uid);
  const row = createRowShotNode(story, shot, 900, 100, uid, shot.prompt);
  const video = createNode("video", 1000, 100, [row.id], uid);
  const mie = createNode("mie", 1000, 400, [row.id], uid);
  const board = { nodes: [story, row, video, mie] };
  return { story, row, video, mie, board, uid };
}

test("拆出本镜只生成该镜的独立提示词节点，重复查找不会按镜号猜错键", () => {
  const { story, row, board } = fixture();
  assert.equal(isRowShotNode(row), true);
  assert.equal(isRowShotNode(story), false);
  assert.equal(row.k, "text");
  assert.equal(row.sbFrom, "row");
  assert.equal(row.sbKey, "S2");
  assert.equal(row.text, shot.prompt);
  assert.equal(findRowShotNode(board, story.id, "S2"), row);
  assert.equal(findRowShotNode(board, story.id, "S1"), null);
  assert.equal(linkedRowShotNode(board, board.nodes[2]), row);
});

test("手动把本镜节点连到 Tela 视频后，适配器输入实际收到提示词/时长/画幅", () => {
  const { story, row, video, board } = fixture();
  assert.equal(bindRowShotTarget(row, story, shot, video), true);
  assert.equal(video.sbKey, "S2");
  assert.equal(video.sbSource, row.id);
  assert.equal(video.p.seconds, 8);
  assert.equal(video.p.aspect, "9:16");
  assert.equal(video.p.mp, "0.5");
  assert.equal(video.p.video_submode, "standard");
  const payload = studioAdapter.buildInput(video, (id) => board.nodes.find((node) => node.id === id));
  assert.equal(payload.prompt, shot.prompt);
  assert.equal(payload.seconds, 8);
  assert.equal(payload.aspect, "9:16");
  assert.equal(payload.mp, "0.5");
  // 连接本身不提交任务、不写运行时任务字段。
  assert.equal(video.job, undefined);
  assert.equal(video.busy, undefined);
});

test("同一行节点连到 Mie 时同步提示词与画幅，并按 24fps 写入对应帧数", () => {
  const { story, row, mie, board } = fixture();
  mie.p.frames = 107;
  assert.equal(bindRowShotTarget(row, story, shot, mie), true);
  assert.equal(mie.p.aspect, "9:16");
  assert.equal(mie.p.frames, 192);
  const payload = mieAdapter.buildInput(mie, (id) => board.nodes.find((node) => node.id === id));
  assert.equal(payload.prompt, shot.prompt);
  assert.equal(payload.params.aspect, "9:16");
  assert.equal(payload.params.frames, 192);
  assert.equal(payload.title.slice(0, 4), "第2镜：");
});
