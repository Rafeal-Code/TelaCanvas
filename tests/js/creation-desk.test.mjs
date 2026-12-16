import assert from "node:assert/strict";
import test from "node:test";

import {
  DESK_MANUAL,
  DESK_MATERIALS,
  beginScriptEdit,
  cancelScriptEdit,
  deskCardNodeOf,
  deskCardPlacement,
  deskCardVisible,
  deskStarted,
  deskVisibleCards,
  detachDeskCard,
  detachScriptCard,
  dockDeskCard,
  dockScriptCard,
  isDeskStory,
  markDeskCard,
  overlapRatio,
  saveScriptDraft,
  scriptNodeOf,
  scriptStoryOf,
  scriptText,
} from "../../js/creation-desk.js";

let seq = 0;
const uid = () => `d${++seq}`;

const story = (over = {}) => ({
  id: "story-1",
  k: "story",
  x: 40,
  y: 60,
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

test("初始态没有卡片，生成/手动创建后三张卡各自出现", () => {
  const empty = story();
  assert.deepEqual(deskVisibleCards(empty), [], "初始态不出现任何卡片");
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
  assert.equal(deskCardPlacement(manual, "storyboard"), "desk");
});

test("素材卡与分镜卡拖到画布后复用同一张卡，收回删除画布节点", () => {
  const n = story({ deskSent: true, md: "", assets: [] });
  const board = { nodes: [n] };
  const card = detachDeskCard(board, n, "storyboard", 300, 220, uid);
  assert.equal(card.k, "deskcard");
  assert.equal(card.deskCard, "storyboard");
  assert.equal(card.owner, n.id);
  assert.equal(deskCardPlacement(n, "storyboard"), "canvas");
  const again = detachDeskCard(board, n, "storyboard", 520, 320, uid);
  assert.equal(again, card, "同一类卡片只有一张画布卡");
  assert.equal(board.nodes.filter((node) => node.k === "deskcard").length, 1);
  assert.equal(again.x, 520);

  const materials = detachDeskCard(board, n, "materials", 600, 360, uid);
  assert.equal(materials.deskCard, "materials");
  assert.equal(deskCardNodeOf(board.nodes, n.id, "materials"), materials);

  dockDeskCard(board, n, "storyboard");
  assert.equal(deskCardPlacement(n, "storyboard"), "desk");
  assert.equal(deskCardNodeOf(board.nodes, n.id, "storyboard"), null);
  assert.equal(deskCardNodeOf(board.nodes, n.id, "materials"), materials, "其他卡片不受影响");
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

test("剧本卡拖到画布归属不变，重复拖出复用同一张卡，收回移除节点", () => {
  const n = story({ script: "正文" });
  const board = { nodes: [n] };
  const first = detachScriptCard(board, n, 300, 220, uid);
  assert.equal(first.k, "script");
  assert.equal(first.owner, n.id, "归属仍是创作台");
  assert.equal(first.createdBy, "desk");
  assert.equal(first.width, 460, "画布剧本卡给足卡头宽度");
  assert.equal(n.scriptPos, "canvas");
  assert.equal(scriptNodeOf(board.nodes, n.id), first);
  assert.equal(scriptStoryOf(board.nodes, first), n);

  const again = detachScriptCard(board, n, 520, 320, uid);
  assert.equal(again, first, "同一创作台只有一张剧本卡");
  assert.equal(board.nodes.filter((node) => node.k === "script").length, 1);
  assert.equal(again.x, 520);
  assert.equal(again.y, 320);

  dockScriptCard(board, n);
  assert.equal(n.scriptPos, "desk");
  assert.equal(board.nodes.filter((node) => node.k === "script").length, 0);
  assert.equal(scriptNodeOf(board.nodes, n.id), null);
});

test("收回判定使用重叠面积比例", () => {
  const card = { left: 100, top: 100, width: 200, height: 100 };
  assert.equal(overlapRatio(card, { left: 100, top: 100, width: 200, height: 100 }), 1);
  assert.equal(overlapRatio(card, { left: 300, top: 100, width: 200, height: 100 }), 0);
  assert.ok(overlapRatio(card, { left: 120, top: 120, width: 200, height: 100 }) > 0.35);
  assert.equal(overlapRatio(null, card), 0);
});
