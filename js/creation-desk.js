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
  "在下方对话里描述想拍的内容：人物、目标、场景、时长。",
  "发送后 AI 写一版剧本正文，放进台内的「剧本卡」；失败可重试，输入不会丢。",
  "「我自己写」直接编辑正文；「只写分镜」让 AI 只产出分镜。",
  "剧本卡可以拖到画布上自由摆放，归属仍是这台创作台，点「收回」放回台内。",
];

export const DESK_MATERIALS = [
  { kind: "image", label: "图像", accept: "image/*", icon: "image" },
  { kind: "video", label: "视频", accept: "video/*", icon: "clapperboard" },
  { kind: "audio", label: "音频", accept: "audio/*", icon: "music" },
  { kind: "text", label: "文本", accept: ".txt,.md,.markdown,.json,text/plain,text/markdown,application/json", icon: "type" },
];

export function isDeskStory(n) {
  return n?.k === "story" && n.deskSkeleton === true;
}

/** The desk keeps the script card visible once a chat turn has been sent. */
export function deskStarted(n) {
  return Boolean(n?.deskSent || n?.script);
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
