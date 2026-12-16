import assert from "node:assert/strict";
import test from "node:test";

import { createNode } from "../../js/board-graph.js";
import {
  ensureMaterialNode,
  ensureReferenceNode,
  libraryMaterialEntry,
  materialGaps,
  mergeMaterialIndex,
  tempMaterialEntry,
} from "../../js/material-gaps.js";
import { buildMaterialIndex, materialKeyFor, normalizeAssetCard } from "../../js/materials.js";

let seq = 0;
const uid = () => `n${++seq}`;

const card = (over = {}) =>
  normalizeAssetCard({
    key: "char.林默",
    role: "角色",
    name: "林默",
    aliases: ["阿默"],
    requirement: "必需",
    ...over,
  });

const shot = (number, materials, extra = {}) => ({
  number,
  key: `S${number}`,
  materials,
  refs: { cast: [], scenes: [], first: "", last: "" },
  ...extra,
});

test("/prod/temp 与素材库条目归一化，只保留可用状态", () => {
  const temp = tempMaterialEntry({
    id: "tmp1",
    kind: "image",
    state: "temp",
    name: "林默.png",
    media: { path: "S:/MieTela/outputs/林默.png" },
  });
  assert.deepEqual(temp, {
    assetId: "temp:tmp1",
    nodeId: null,
    key: "",
    name: "林默",
    aliases: ["林默", "林默.png"],
    kind: "image",
    path: "S:/MieTela/outputs/林默.png",
    url: "",
    source: "temp",
  });
  assert.equal(tempMaterialEntry({ id: "x", state: "keep_pending", media: { path: "a.png" } }), null);
  assert.equal(tempMaterialEntry({ id: "y", state: "delete_failed", media: { path: "a.png" } }), null);
  assert.equal(tempMaterialEntry({ id: "z", state: "kept", media: { path: "a.png" } })?.kind, "image");
  assert.equal(tempMaterialEntry({ id: "m", kind: "model", state: "temp", media: { path: "a.blend" } })?.kind, "model");

  const lib = libraryMaterialEntry({
    name: "S1.png",
    path: "S:/lib/shots/S1.png",
    rel: "shots/S1.png",
    kind: "image",
    url: "/lib/file/rk/S1.png",
  });
  assert.equal(lib.assetId, "lib:/lib/file/rk/S1.png");
  assert.equal(lib.source, "library");
  assert.equal(lib.name, "S1");
  assert.ok(lib.aliases.includes("shots/S1.png"));
});

test("扩源索引与画布索引合并时画布优先，不产生同名歧义", () => {
  const canvas = buildMaterialIndex([
    { id: "f1", path: "S:/lib/shots/S1.png", assetKey: "loc.s1" },
  ]);
  const merged = mergeMaterialIndex(canvas, [
    { ...libraryMaterialEntry({ path: "S:/lib/shots/S1.png", url: "/lib/file/rk/S1.png", kind: "image" }) },
    { ...libraryMaterialEntry({ path: "S:/lib/shots/S2.png", url: "/lib/file/rk/S2.png", kind: "image" }) },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].nodeId, "f1");
  assert.equal(merged[1].assetId, "lib:/lib/file/rk/S2.png");
});

test("缺口按 assetKey 去重，合并镜头、必需性与节点状态", () => {
  const cards = [
    card({ generate: { kind: "image", prompt: "灰底三视图" } }),
    card({ key: "prop.黄铜钥匙", role: "道具", name: "黄铜钥匙", requirement: "可选", generate: null }),
  ];
  const shots = [
    shot(1, [
      { key: "char.林默", role: "角色", name: "林默", requirement: "可选", usage: "参考", order: 1 },
      { key: "prop.黄铜钥匙", role: "道具", name: "黄铜钥匙", requirement: "可选", usage: "参考", order: 2 },
    ]),
    shot(3, [
      { key: "char.林默", role: "角色", name: "林默", requirement: "必需", usage: "参考", order: 1 },
    ]),
  ];
  const imageNode = createNode("image", 0, 0, [], uid);
  imageNode.materialKey = materialKeyFor("story", "char.林默");
  imageNode.job = "job-1";
  const gaps = materialGaps(shots, { cards, index: [], nodes: [imageNode], storyId: "story" });
  const linmo = gaps.find((gap) => gap.key === "char.林默");
  assert.deepEqual(linmo.shots, [1, 3], "同一素材合并镜头");
  assert.equal(linmo.requirement, "必需", "任一必需即为必需");
  assert.equal(linmo.nodeState, "running");
  assert.equal(linmo.canGenerate, false, "生成中不重复排队");
  assert.equal(linmo.generate.kind, "image");
  const key = gaps.find((gap) => gap.key === "prop.黄铜钥匙");
  assert.equal(key.canGenerate, false, "缺生成提示词不可生成");
  assert.equal(gaps[0].key, "char.林默", "必需缺口排前");
});

test("素材缺口只搭台：提示词 + 图片/视频节点连好待运行，建模不建节点", () => {
  const story = { id: "story-1", k: "story", md: "", assets: [] };
  const board = { nodes: [story] };
  const base = {
    key: "char.林默",
    name: "林默",
    role: "角色",
    card: { brief: "黑短发、眉尾旧疤", views: ["正", "侧"] },
    generate: { kind: "image", prompt: "灰底三视图" },
    sample: { seconds: 4, aspect: "9:16", resolution: "0.98", mode: "multiref" },
  };
  const first = ensureMaterialNode(board, story, base, uid);
  assert.equal(first.created, true);
  assert.equal(first.createdPrompt, true);
  assert.equal(first.node.k, "image");
  assert.equal(first.prompt.k, "text");
  assert.equal(first.node.links.includes(first.prompt.id), true, "提示词自动接到生成节点");
  assert.match(first.prompt.text, /角色·林默/);
  assert.match(first.prompt.text, /黑短发、眉尾旧疤/);
  assert.match(first.prompt.text, /视图：正、侧/);
  assert.match(first.prompt.text, /灰底三视图/);
  assert.equal(first.prompt.materialFor, materialKeyFor("story-1", "char.林默"));
  assert.equal(first.node.p.prompt, undefined, "提示词只放在提示词节点");
  assert.equal(first.node.p.aspect, "9:16", "画幅从分镜带过来");
  assert.equal(first.node.msg, "待运行");
  assert.equal(first.node.job, undefined, "不自动入队");
  assert.equal(first.node.createdBy, "material");

  const again = ensureMaterialNode(board, story, base, uid);
  assert.equal(again.created, false);
  assert.equal(again.node, first.node);
  assert.equal(again.prompt, first.prompt);
  assert.equal(board.nodes.filter((node) => node.materialKey).length, 1);
  assert.equal(board.nodes.filter((node) => node.createdBy === "material" && node.k === "text").length, 1);

  const video = ensureMaterialNode(
    board,
    story,
    { ...base, key: "char.阿默", generate: { kind: "video", prompt: "走路" } },
    uid,
  );
  assert.equal(video.node.k, "video");
  assert.equal(video.node.links.includes(video.prompt.id), true);
  assert.equal(video.node.p.seconds, 4);
  assert.equal(video.node.p.mp, "0.98");
  assert.equal(video.node.p.video_submode, "multiref");

  const before = board.nodes.length;
  const model = ensureMaterialNode(
    board,
    story,
    { ...base, key: "prop.钥匙", generate: { kind: "model3d", prompt: "钥匙" } },
    uid,
  );
  assert.equal(model.node, null);
  assert.equal(model.created, false);
  assert.equal(board.nodes.length, before, "建模缺口不生成任何节点");

  const modelGap = materialGaps(
    [shot(1, [{ key: "prop.钥匙", role: "道具", name: "钥匙", requirement: "必需", usage: "参考", order: 1 }])],
    {
      cards: [card({ key: "prop.钥匙", role: "道具", name: "钥匙", generate: { kind: "model3d", prompt: "钥匙" } })],
      index: [],
      nodes: board.nodes,
      storyId: "story-1",
    },
  )[0];
  assert.equal(modelGap.nodeKind, "");
  assert.equal(modelGap.nodeState, "missing");
  assert.equal(modelGap.canGenerate, false, "建模不进入自动生成");
});

test("外部命中建只读引用节点，按 assetRef 复用", () => {
  const board = { nodes: [] };
  const ref = {
    assetId: "lib:/lib/file/rk/S1.png",
    key: "loc.s1",
    name: "S1",
    path: "S:/lib/shots/S1.png",
    url: "/lib/file/rk/S1.png",
    source: "library",
  };
  const first = ensureReferenceNode(board, ref, uid);
  assert.equal(first.k, "file");
  assert.equal(first.readOnly, true);
  assert.equal(first.createdBy, "material-ref");
  assert.equal(first.assetRef, ref.assetId);
  assert.equal(first.url, ref.url);
  assert.equal(first.note, "只读引用 · 素材库");
  const again = ensureReferenceNode(board, ref, uid);
  assert.equal(again, first);
  assert.equal(board.nodes.length, 1);

  const existing = createNode("file", 0, 0, [], uid);
  existing.path = "D:/x.png";
  board.nodes.push(existing);
  assert.equal(ensureReferenceNode(board, { ...ref, nodeId: existing.id }, uid), existing);
});
