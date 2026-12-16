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
  "剧本、分镜、素材各自独立：每张卡片都能选「AI 生成」或「自己写」，不用按顺序来。",
  "卡片默认在创作台里；拖到画布上也能继续编辑，随时拖回来或点「收回创作台」。",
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

export function deskCardPlacement(n, type) {
  if (type === "script") return n?.scriptPos === "canvas" ? "canvas" : "desk";
  if (type === "storyboard") return n?.storyboardPos === "canvas" ? "canvas" : "desk";
  return n?.materialsPos === "canvas" ? "canvas" : "desk";
}

export function setDeskCardPlacement(n, type, placement) {
  if (!n) return null;
  if (type === "script") n.scriptPos = placement;
  else if (type === "storyboard") n.storyboardPos = placement;
  else if (type === "materials") n.materialsPos = placement;
  return n;
}

export function deskCardNodeOf(nodes = [], storyId = "", type = "") {
  if (type === "script") return scriptNodeOf(nodes, storyId);
  return (
    nodes.find(
      (node) => node.k === "deskcard" && node.owner === storyId && node.deskCard === type,
    ) || null
  );
}

export function dockDeskCard(board, story, type) {
  if (!board || !story) return null;
  setDeskCardPlacement(story, type, "desk");
  board.nodes = board.nodes.filter((node) => !(node.owner === story.id && (
    type === "script" ? node.k === "script" : node.k === "deskcard" && node.deskCard === type
  )));
  return story;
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

export function detachScriptCard(board, story, x, y, idGen) {
  if (!board || !story) return null;
  story.scriptPos = "canvas";
  let node = scriptNodeOf(board.nodes, story.id);
  if (!node) {
    node = createNode("script", x, y, [], idGen);
    node.owner = story.id;
    node.createdBy = "desk";
    node.note = "剧本卡 · 归属创作台";
    node.width = 460;
    board.nodes.push(node);
  } else {
    node.x = x;
    node.y = y;
    if (!node.width) node.width = 460;
  }
  return node;
}

export function detachDeskCard(board, story, type, x, y, idGen) {
  if (!board || !story) return null;
  markDeskCard(story, type);
  if (type === "script") {
    story.scriptPos = "canvas";
    return detachScriptCard(board, story, x, y, idGen);
  }
  setDeskCardPlacement(story, type, "canvas");
  let node = deskCardNodeOf(board.nodes, story.id, type);
  if (!node) {
    node = createNode("deskcard", x, y, [], idGen);
    Object.assign(node, {
      owner: story.id,
      deskCard: type,
      createdBy: "desk",
      note: type === "storyboard" ? "分镜卡 · 归属创作台" : "素材卡 · 归属创作台",
    });
    if (type === "storyboard") node.width = 720;
    if (type === "materials") node.width = 420;
    board.nodes.push(node);
  } else {
    node.x = x;
    node.y = y;
  }
  return node;
}

export function dockScriptCard(board, story) {
  if (!board || !story) return null;
  story.scriptPos = "desk";
  board.nodes = board.nodes.filter((node) => !(node.k === "script" && node.owner === story.id));
  return story;
}

/** Overlap ratio of the dragged card inside the desk card, for drag-to-dock. */
export function overlapRatio(a, b) {
  if (!a || !b || !a.width || !a.height) return 0;
  const width = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  return (width * height) / (a.width * a.height);
}
