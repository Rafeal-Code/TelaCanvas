import assert from "node:assert/strict";
import test from "node:test";

import {
  canvasDeskCards,
  deskCardNodeOf,
  deskCardVisible,
  deskPlacementOf,
  deskPortClass,
  deskShelf,
  dockedDeskCards,
  isDeskCardNode,
  migrateLegacyStory,
  setDeskPlacement,
} from "../../js/creation-desk.js";
import {
  DESK_MANUAL,
  DESK_MATERIALS,
  beginScriptEdit,
  cancelScriptEdit,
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
  assert.equal(n.width, 1080, "创作台作为普通画布节点补默认宽度");
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0], scriptNodeOf(board.nodes, n.id));
  assert.equal(deskCardNodeOf(board.nodes, n.id, "storyboard"), null);
  assert.equal(scriptStoryOf(board.nodes, nodes[0]), n);

  // 用户调整过尺寸后，刷新重绘不能把宽度改回去。
  n.width = 820;
  syncDeskCardNodes(board, n, uid);
  assert.equal(n.width, 820, "保留用户调整后的节点宽度");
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
  assert.notEqual(n.deskSent, true, "手动保存剧本不冒充已发送 AI 对话");
  assert.equal(n.scriptDoc.scenes[0].blocks[0].content, "新正文", "结构化数据同步保存");
  assert.equal("scriptDraft" in n, false);
  assert.equal("scriptDraftDoc" in n, false);
  assert.equal(scriptText(n), "新正文");
});

test("手动保存剧本后仍只显示已手动创建的卡片，不连带弹出分镜/素材", () => {
  const n = story();
  markDeskCard(n, "script");
  beginScriptEdit(n);
  n.scriptDraftDoc.scenes[0].blocks.push({
    type: "action",
    content: "我自己写的正文",
    lang: "",
    speaker: "",
    emotion: "",
    note: "",
  });
  saveScriptDraft(n);
  assert.deepEqual(deskVisibleCards(n), ["script"]);
  const board = { nodes: [n] };
  const nodes = syncDeskCardNodes(board, n, uid);
  assert.deepEqual(nodes.map((item) => item.k), ["script"]);
});

test("新建卡片默认在创作台内；迁移前的卡片保持在画布，不被动换位置", () => {
  const n = story();
  const board = { nodes: [n] };
  markDeskCard(n, "script");
  const script = ensureDeskCardNode(board, n, "script", uid);
  assert.equal(deskPlacementOf(script), "desk", "新建卡片落在台内");
  assert.equal(isDeskCardNode(script), true);

  const legacy = { id: "legacy-script", k: "script", owner: n.id, links: [n.id], x: 10, y: 20 };
  const legacyCard = { id: "legacy-card", k: "deskcard", deskCard: "storyboard", owner: n.id, links: [], x: 30, y: 40 };
  const mixed = { nodes: [n, script, legacyCard] };
  assert.equal(deskPlacementOf(legacy), "canvas", "没有 deskPlace 的旧卡继续按画布节点显示");
  assert.deepEqual(dockedDeskCards(mixed.nodes, n.id).map((item) => item.id), [script.id]);
  assert.deepEqual(canvasDeskCards(mixed.nodes, n.id).map((item) => item.id), [legacyCard.id]);
});

test("移出/收回只改位置，不动归属与内容", () => {
  const n = story({ script: "正文", md: "## 镜头 1" });
  const board = { nodes: [n] };
  markDeskCard(n, "script");
  const script = ensureDeskCardNode(board, n, "script", uid);
  script.script = "正文";
  script.links = [n.id];

  setDeskPlacement(script, "canvas", { x: 900, y: 240 });
  assert.equal(script.deskPlace, "canvas");
  assert.equal(script.x, 900);
  assert.equal(script.y, 240);
  assert.equal(script.owner, n.id, "归属不变");
  assert.deepEqual(script.links, [n.id], "连线不变");
  assert.equal(script.script, "正文", "内容不变");

  setDeskPlacement(script, "desk");
  assert.equal(script.deskPlace, "desk");
  assert.equal(script.x, 900, "收回不清坐标，下次移出回到原处");

  setDeskPlacement(script, "canvas");
  assert.equal(script.x, 900, "没有新落点时回到上次画布坐标");
  assert.equal(setDeskPlacement({ k: "video" }, "canvas"), null, "非卡片节点不接受摆放状态");
  assert.equal(setDeskPlacement(script, "floating"), null, "未知位置被拒绝");

  const shelf = deskShelf(board.nodes, n.id);
  assert.deepEqual(shelf.map((item) => [item.type, item.placement]), [["script", "canvas"]]);
});

test("端口类名区分正常、悬停、可接入与已接入", () => {
  assert.equal(deskPortClass(), "port deskPort out");
  assert.equal(deskPortClass({ side: "in" }), "port deskPort in");
  assert.equal(deskPortClass({ side: "in", linked: true }), "port deskPort in is-linked");
  assert.equal(
    deskPortClass({ side: "out", linkable: true, dragging: true }),
    "port deskPort out can-connect",
  );
  assert.equal(deskPortClass({ side: "out", linkable: true }), "port deskPort out", "不拖线时不显示可接入");
  assert.equal(
    deskPortClass({ side: "out", linked: true, linkable: true, dragging: true }),
    "port deskPort out is-linked can-connect",
    "已接入同时可作为拖线起点",
  );
});

test("旧版大页签创作台迁移后内容无损并落在台内", () => {
  const legacyStory = {
    id: "old-story",
    k: "story",
    x: 40,
    y: 60,
    links: [],
    script: "老剧本正文",
    md: "## 镜头 1\n- 时长：5\n- 提示词：老分镜",
    assets: [{ key: "k1", role: "角色", name: "林默", requirement: "必需" }],
  };
  const board = { nodes: [legacyStory] };
  const result = migrateLegacyStory(board, legacyStory, uid);
  assert.equal(isDeskStory(legacyStory), true);
  assert.deepEqual(result.types, ["script", "storyboard", "materials"]);
  assert.equal(legacyStory.script, "老剧本正文", "剧本原文不改");
  assert.match(legacyStory.md, /老分镜/, "分镜原文不改");
  assert.equal(legacyStory.assets[0].name, "林默", "素材不改");
  const docked = dockedDeskCards(board.nodes, legacyStory.id);
  assert.deepEqual(docked.map((item) => item.k), ["script", "deskcard", "deskcard"]);
  assert.equal(scriptNodeOf(board.nodes, legacyStory.id), docked[0]);
  assert.deepEqual(docked[0].links, [legacyStory.id], "创作台 → 剧本 结构线保留");
  assert.equal(migrateLegacyStory(board, legacyStory, uid), null, "已在台内的创作台不重复迁移");
});
