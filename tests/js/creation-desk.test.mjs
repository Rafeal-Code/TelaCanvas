import assert from "node:assert/strict";
import test from "node:test";

import {
  DESK_MANUAL,
  DESK_MATERIALS,
  beginScriptEdit,
  cancelScriptEdit,
  deskCardNodeOf,
  deskCardVisible,
  deskStarted,
  deskVisibleCards,
  ensureDeskCardNode,
  isDeskStory,
  markDeskCard,
  saveScriptDraft,
  scriptNodeOf,
  scriptStoryOf,
  scriptText,
  syncDeskCardNodes,
} from "../../js/creation-desk.js";

let seq = 0;
const uid = () => `d${++seq}`;

const story = (over = {}) => ({
  id: "story-1",
  k: "story",
  x: 40,
  y: 60,
  width: 560,
  links: [],
  p: {},
  deskSkeleton: true,
  ...over,
});

test("空创作台只识别骨架卡，素材接口覆盖图像/视频/音频/文本/3D", () => {
  assert.equal(isDeskStory(story()), true);
  assert.equal(isDeskStory({ k: "story" }), false, "旧创作台保持原界面");
  assert.equal(isDeskStory({ k: "text", deskSkeleton: true }), false);
  assert.deepEqual(
    DESK_MATERIALS.map((item) => item.kind),
    ["image", "video", "audio", "text", "model3d"],
  );
  assert.ok(DESK_MANUAL.length >= 3, "使用手册有静态说明");
  assert.equal(deskStarted(story()), false);
  assert.equal(deskStarted(story({ deskSent: true })), true);
  assert.equal(deskStarted(story({ script: "正文" })), true);
});

test("初始态没有生成物节点，生成/手动创建后各自落成普通节点", () => {
  const empty = story();
  assert.deepEqual(deskVisibleCards(empty), [], "初始态不出现生成物");
  assert.equal(deskCardVisible(empty, "script"), false);
  assert.equal(deskCardVisible(empty, "storyboard"), false);
  assert.equal(deskCardVisible(empty, "materials"), false);

  const generated = story({ deskSent: true });
  assert.deepEqual(deskVisibleCards(generated), ["script", "storyboard", "materials"]);

  const manual = story();
  markDeskCard(manual, "script");
  markDeskCard(manual, "storyboard");
  markDeskCard(manual, "materials");
  assert.deepEqual(deskVisibleCards(manual), ["script", "storyboard", "materials"]);
});

test("生成物节点落在创作台右侧，类型宽度正确且自动接线", () => {
  const n = story();
  const board = { nodes: [n] };
  markDeskCard(n, "script");
  const script = ensureDeskCardNode(board, n, "script", uid);
  assert.equal(script.k, "script");
  assert.equal(script.owner, n.id);
  assert.equal(script.width, 460);
  assert.ok(script.x > n.x + n.width, "剧本节点在创作台右侧");
  assert.deepEqual(script.links, [n.id], "创作台 → 剧本");

  markDeskCard(n, "storyboard");
  const boardNode = ensureDeskCardNode(board, n, "storyboard", uid);
  assert.equal(boardNode.k, "deskcard");
  assert.equal(boardNode.deskCard, "storyboard");
  assert.equal(boardNode.width, 720);
  assert.deepEqual(boardNode.links, [script.id], "剧本 → 分镜");
  assert.ok(boardNode.y >= script.y + 380, "分镜与剧本自动错开");

  markDeskCard(n, "materials");
  const materials = ensureDeskCardNode(board, n, "materials", uid);
  assert.equal(materials.deskCard, "materials");
  assert.equal(materials.width, 420);
  assert.deepEqual(materials.links, [], "素材节点不强制连线");

  const again = ensureDeskCardNode(board, n, "script", uid);
  assert.equal(again, script, "同类生成物只有一个节点");
  assert.equal(board.nodes.filter((node) => node.k === "script").length, 1);
});

test("syncDeskCardNodes 只补可见卡片，并给旧创作台补宽度", () => {
  const n = story({ width: 0 });
  const board = { nodes: [n] };
  markDeskCard(n, "script");
  const nodes = syncDeskCardNodes(board, n, uid);
  assert.equal(n.width, 560, "旧创作台节点补默认宽度");
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0], scriptNodeOf(board.nodes, n.id));
  assert.equal(deskCardNodeOf(board.nodes, n.id, "storyboard"), null);
  assert.equal(scriptStoryOf(board.nodes, nodes[0]), n);
});

test("剧本阅读/编辑/保存复用 story.script，取消不覆盖正文", () => {
  const n = story({ script: "旧正文" });
  beginScriptEdit(n);
  assert.equal(n.scriptMode, "edit");
  assert.equal(n.scriptDraft, "旧正文");
  assert.equal(n.scriptDraftDoc.scenes[0].blocks[0].content, "旧正文");
  n.scriptDraftDoc.scenes[0].blocks[0].content = "新正文";
  cancelScriptEdit(n);
  assert.equal(n.scriptMode, "read");
  assert.equal(n.script, "旧正文", "取消不写回");
  assert.equal("scriptDraft" in n, false);
  assert.equal("scriptDraftDoc" in n, false);

  beginScriptEdit(n);
  n.scriptDraftDoc.scenes[0].blocks[0].content = "新正文";
  saveScriptDraft(n);
  assert.equal(n.script, "新正文");
  assert.equal(n.scriptMode, "read");
  assert.equal(n.deskSent, true);
  assert.equal(n.scriptDoc.scenes[0].blocks[0].content, "新正文", "结构化数据同步保存");
  assert.equal("scriptDraft" in n, false);
  assert.equal("scriptDraftDoc" in n, false);
  assert.equal(scriptText(n), "新正文");
});
