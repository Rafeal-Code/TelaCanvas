import test from "node:test";
import assert from "node:assert/strict";

import { createNode } from "../../js/board-graph.js";
import {
  PORT_LIMIT,
  applyPorts,
  applyShotToNode,
  collectionPorts,
  createCollection,
  detachPort,
  findCollection,
  portTargets,
  setPortCount,
  shotVideoParams,
} from "../../js/collection.js";
import { parseStoryboard } from "../../js/storyboard.js";
import { createShotNodes } from "../../js/director.js";

const items = [
  { key: "S1", number: 1 },
  { key: "S2", number: 2 },
  { key: "S3", number: 3 },
];

test("集合节点端口按镜头 key 自动分配，重排镜头后映射不变", () => {
  const set = createCollection("story-1", 0, 0, () => "set-1");
  assert.equal(set.k, "shotset");
  assert.equal(set.portCount, PORT_LIMIT.default);

  let ports = collectionPorts(set, items);
  assert.deepEqual(
    ports.map((port) => [port.id, port.key]),
    [
      ["p1", "S1"],
      ["p2", "S2"],
      ["p3", "S3"],
    ],
  );
  applyPorts(set, ports);

  // Reordering the shot list must not move the saved assignments.
  const reversed = [items[2], items[0], items[1]];
  ports = collectionPorts(set, reversed);
  assert.deepEqual(
    ports.map((port) => port.key),
    ["S1", "S2", "S3"],
  );
  assert.equal(ports[1].item, items[1]);
});

test("输出口数量可增减，减口返回被移除的端口", () => {
  const set = createCollection("story-1", 0, 0, () => "set-1");
  const grown = setPortCount(set, 4, items);
  assert.equal(grown.ports.length, 4);
  assert.deepEqual(grown.removed, []);
  assert.equal(set.portCount, 4);
  applyPorts(set, grown.ports);

  const shrunk = setPortCount(set, 2, items);
  assert.equal(shrunk.ports.length, 2);
  assert.deepEqual(shrunk.removed, ["p3", "p4"]);
  assert.equal(set.portCount, 2);

  assert.equal(setPortCount(set, 99, items).ports.length, PORT_LIMIT.max);
  assert.equal(setPortCount(set, 0, items).ports.length, PORT_LIMIT.min);
});

test("减少端口时保留被移除口上的镜头分配记录", () => {
  const set = createCollection("story-1", 0, 0, () => "set-1");
  applyPorts(set, collectionPorts(set, items));
  const { removed } = setPortCount(set, 1, items);
  assert.deepEqual(removed, ["p2", "p3"]);
});

test("分镜媒体字段写入视频节点，自定义分辨率走自定义尺寸", () => {
  const video = createNode("video", 0, 0);
  const [shot] = parseStoryboard(
    "## 镜头 1\n- 时长：7 秒\n- 画幅：9:16\n- 分辨率：0.98\n\nPrompt.",
  );
  applyShotToNode(shot, video);
  assert.equal(video.p.seconds, 7);
  assert.equal(video.p.aspect, "9:16");
  assert.equal(video.p.mp, "0.98");

  const custom = shotVideoParams({
    seconds: 4,
    aspect: "16:9",
    resolution: "960x544",
    mode: "fl2va",
  });
  assert.equal(custom.mp, "custom");
  assert.equal(custom.size, "960x544");
  assert.equal(custom.video_submode, "fl2va");

  // 非视频节点不写视频参数。
  const image = createNode("image", 0, 0);
  assert.equal(applyShotToNode(shot, image), false);
});

test("端口目标按口查询，断开只移除自己的线", () => {
  const set = createCollection("story-1", 0, 0, () => "set-1");
  const video = createNode("video", 0, 0, [set.id]);
  video.port = "p1";
  video.owner = "story-1";
  video.sbSource = set.id;
  video.sbKey = "S1";
  const other = createNode("video", 0, 0, []);
  const board = { nodes: [set, video, other] };
  assert.deepEqual(portTargets(board, set, "p1"), [video]);
  assert.deepEqual(portTargets(board, set, "p2"), []);

  detachPort(board, set, "p1");
  assert.deepEqual(video.links, []);
  assert.equal(video.port, undefined);
  assert.equal(video.sbSource, undefined);
  assert.equal(video.sbKey, undefined);
  assert.deepEqual(other.links, []);
});

test("findCollection 只认当前分镜拥有的集合节点", () => {
  const board = { nodes: [createCollection("a", 0, 0, () => "1"), createCollection("b", 0, 0, () => "2")] };
  assert.equal(findCollection(board, "a").id, "1");
  assert.equal(findCollection(board, "c"), null);
});

test("重复拆分按 key 复用节点，只清理分镜自己且已消失的节点", () => {
  const story = createNode("story", 0, 0);
  story.md = "## 镜头 1\nShot A\n## 镜头 2\nShot B";
  const board = { nodes: [story] };
  const getNode = (id) => board.nodes.find((node) => node.id === id);
  let seq = 0;
  const uid = () => `n${++seq}`;
  const manual = createNode("text", 0, 0);
  manual.text = "手动提示词";
  board.nodes.push(manual);

  const first = createShotNodes(board, story, getNode, uid);
  assert.equal(first.pairs.length, 2);
  const textA = first.pairs[0][0];
  const videoA = first.pairs[0][1];
  assert.equal(board.nodes.filter((node) => node.k === "video").length, 2);
  assert.equal(textA.sbFrom, "split");

  // Change shot 1's prompt and drop shot 2, then split again.
  story.md = "## 镜头 1\nShot A updated";
  const second = createShotNodes(board, story, getNode, uid);
  assert.equal(second.pairs.length, 1);
  assert.equal(second.summary.removed, 2);
  assert.equal(second.pairs[0][0], textA);
  assert.equal(second.pairs[0][1], videoA);
  assert.match(textA.text, /Shot A updated/);
  assert.equal(board.nodes.filter((node) => node.k === "video").length, 1);
  assert.ok(board.nodes.includes(manual));
  // 分镜节点自己的连线被清掉，手动节点原样保留。
  assert.deepEqual(story.shots, [textA.id]);
});

test("拆分只作用于指定镜头，未选中的已有镜头节点保留", () => {
  const story = createNode("story", 0, 0);
  story.md = "## 镜头 1\nShot A\n## 镜头 2\nShot B\n## 镜头 3\nShot C";
  const board = { nodes: [story] };
  const getNode = (id) => board.nodes.find((node) => node.id === id);
  let seq = 0;
  const uid = () => `n${++seq}`;
  createShotNodes(board, story, getNode, uid);

  const storyShots = parseStoryboard(story.md);
  const partial = createShotNodes(board, story, getNode, uid, {
    only: [storyShots[1].key],
  });
  assert.equal(partial.pairs.length, 1);
  assert.equal(partial.summary.removed, 0);
  assert.equal(board.nodes.filter((node) => node.k === "video").length, 3);
  assert.deepEqual(
    story.shots.map((id) => getNode(id).sbKey),
    ["S1", "S2", "S3"],
  );
});

test("只拆指定镜头时，其他未选镜头为空或整稿超过 32 镜都不阻断", () => {
  const story = createNode("story", 0, 0);
  story.md = Array.from({ length: 33 }, (_, i) =>
    `## 镜头 ${i + 1}\n${i === 1 ? "Shot B" : ""}`,
  ).join("\n\n");
  const board = { nodes: [story] };
  const getNode = (id) => board.nodes.find((node) => node.id === id);
  let seq = 0;
  const only = createShotNodes(board, story, getNode, () => `n${++seq}`, { only: ["S2"] });
  assert.equal(only.pairs.length, 1);
  assert.equal(only.pairs[0][0].sbKey, "S2");
  assert.equal(board.nodes.filter((node) => node.k === "video").length, 1);
});
