// Creation desk skeleton state: empty desk -> script card, desk/canvas docks.
// Pure helpers only; the view layer owns rendering and AI calls.

import { createNode } from "./board-graph.js";
import {
  cloneScriptDoc,
  ensureScriptScene,
  normalizeScriptDoc,
  scriptDocOf,
  scriptDocToText,
} from "./script-doc.js";

export const DESK_MANUAL = [
  "说一句想法，或从素材接口加入参考；不想让 AI 写，就点「手动创建」。",
  "剧本、分镜、素材各自独立：都能选「AI 生成」或「自己写」，不用按顺序来。",
  "生成结果会落在创作台右侧，各自是普通节点，可拖动、缩放或删除。",
];

export const DESK_MATERIALS = [
  { kind: "image", label: "图像", accept: "image/*", icon: "image" },
  { kind: "video", label: "视频", accept: "video/*", icon: "clapperboard" },
  { kind: "audio", label: "音频", accept: "audio/*", icon: "music" },
  { kind: "text", label: "文本", accept: ".txt,.md,.markdown,.json,text/plain,text/markdown,application/json", icon: "type" },
  { kind: "model3d", label: "3D", accept: ".blend", icon: "box" },
];

export const DESK_CARDS = ["script", "storyboard", "materials"];

export const DESK_CARD_META = {
  script: { label: "剧本", icon: "notebook-pen", order: 0 },
  storyboard: { label: "分镜", icon: "table", order: 1 },
  materials: { label: "素材", icon: "image", order: 2 },
};

export function isDeskStory(n) {
  return n?.k === "story" && n.deskSkeleton === true;
}

/** The desk keeps the script card visible once a chat turn has been sent. */
export function deskStarted(n) {
  return Boolean(n?.deskSent || n?.script);
}

/** Manual create flags let an empty card appear before any AI content exists. */
export function deskCardVisible(n, type) {
  if (!n || !DESK_CARDS.includes(type)) return false;
  if (n.deskCards?.[type]) return true;
  if (type === "script") return deskStarted(n) || n.scriptMode === "edit";
  if (type === "storyboard") return Boolean(n.deskSent || n.md);
  return Boolean(n.deskSent || n.assets?.length || n.textFiles?.length);
}

export function deskVisibleCards(n) {
  return DESK_CARDS.filter((type) => deskCardVisible(n, type));
}

export function markDeskCard(n, type) {
  if (!n || !DESK_CARDS.includes(type)) return null;
  n.deskCards = { ...(n.deskCards || {}), [type]: true };
  return n;
}

export const DESK_CARD_WIDTH = { script: 460, storyboard: 720, materials: 420 };
// 估算值按卡片常见内容高度给，落位时优先用节点已测高度，避免上下重叠。
const CARD_EST_HEIGHT = { script: 460, storyboard: 450, materials: 320 };
const DESK_GAP = 56;

/** 生成物节点固定落在创作台右侧；位置只在首次创建时计算。 */
export function nextDeskSpot(board, story, type) {
  const x = (story.x || 0) + (story.width || 560) + 96;
  const others = DESK_CARDS.filter((item) => item !== type)
    .map((item) => deskCardNodeOf(board.nodes, story.id, item))
    .filter(Boolean);
  let y = story.y || 0;
  for (const node of others) {
    const height = node.height || CARD_EST_HEIGHT[node.k === "script" ? "script" : node.deskCard] || 320;
    y = Math.max(y, node.y + height + DESK_GAP);
  }
  return { x, y };
}

export function deskCardNodeOf(nodes = [], storyId = "", type = "") {
  if (type === "script") return scriptNodeOf(nodes, storyId);
  return (
    nodes.find(
      (node) => node.k === "deskcard" && node.owner === storyId && node.deskCard === type,
    ) || null
  );
}

export function deskArtifactNodes(nodes = [], storyId = "") {
  return DESK_CARDS.map((type) => deskCardNodeOf(nodes, storyId, type)).filter(Boolean);
}

export function deskCardWidth(type) {
  return DESK_CARD_WIDTH[type] || 460;
}

export function scriptText(n) {
  return String(n?.script || "");
}

export function scriptDraftOf(n) {
  return n?.scriptMode === "edit" ? String(n.scriptDraft ?? scriptText(n)) : scriptText(n);
}

export function beginScriptEdit(n) {
  if (!n) return null;
  n.scriptMode = "edit";
  n.scriptDraft = scriptText(n);
  n.scriptDraftDoc = ensureScriptScene(cloneScriptDoc(scriptDocOf(n)));
  return n;
}

export function cancelScriptEdit(n) {
  if (!n) return null;
  n.scriptMode = "read";
  delete n.scriptDraft;
  delete n.scriptDraftDoc;
  return n;
}

/** 保存结构化剧本，同时把纯文本写回 story.script 供旧链路使用。 */
export function saveScriptDraft(n) {
  if (!n) return null;
  const doc = normalizeScriptDoc(n.scriptDraftDoc || scriptDocOf(n));
  n.scriptDoc = doc;
  n.script = scriptDocToText(doc);
  n.scriptMode = "read";
  n.deskSent = true;
  delete n.scriptDraft;
  delete n.scriptDraftDoc;
  return n;
}

export function scriptNodeOf(nodes = [], storyId = "") {
  return nodes.find((node) => node.k === "script" && node.owner === storyId) || null;
}

/** Resolve either the desk story itself or its canvas script card. */
export function scriptStoryOf(nodes = [], node) {
  if (!node) return null;
  if (node.k === "story") return node;
  if (node.k !== "script") return null;
  return nodes.find((item) => item.id === node.owner) || null;
}

/** 创建（或取回）一个生成物节点，落在创作台右侧并自动错开。 */
export function ensureDeskCardNode(board, story, type, idGen, spot = null) {
  if (!board || !story || !DESK_CARDS.includes(type)) return null;
  const width = deskCardWidth(type);
  const at = spot || nextDeskSpot(board, story, type);
  let node = deskCardNodeOf(board.nodes, story.id, type);
  if (node) {
    if (!node.width) node.width = width;
    return node;
  }
  if (type === "script") {
    node = createNode("script", at.x, at.y, [story.id], idGen);
    Object.assign(node, { owner: story.id, createdBy: "desk", note: "剧本 · 归属创作台", width });
  } else {
    node = createNode("deskcard", at.x, at.y, [], idGen);
    Object.assign(node, {
      owner: story.id,
      deskCard: type,
      createdBy: "desk",
      note: type === "storyboard" ? "分镜 · 归属创作台" : "素材 · 归属创作台",
      width,
    });
    if (type === "storyboard") {
      const script = scriptNodeOf(board.nodes, story.id);
      node.links = script ? [script.id] : [story.id];
    }
  }
  board.nodes.push(node);
  return node;
}

/** 让可见卡片都有对应节点；旧画布里的台内卡在这里迁移成普通节点。 */
export function syncDeskCardNodes(board, story, idGen) {
  if (!board || !story || !isDeskStory(story)) return [];
  if (!story.width) story.width = 560;
  return DESK_CARDS.filter((type) => deskCardVisible(story, type))
    .map((type) => ensureDeskCardNode(board, story, type, idGen))
    .filter(Boolean);
}
