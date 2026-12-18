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
  "拖入一张图或一段视频，或者直接写下想拍的故事。已有素材也能从左侧圆点接入。",
  "点「AI 出分镜」可直接拆镜，也可以先用「AI 写剧本」或「手动创建」写好剧本，再生成分镜。",
  "逐镜点「建视频节点」，确认后手动生成。将视频直接或经超分接到剪辑台，导出后可取帧做封面。",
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

export const DESK_PLACEMENTS = ["desk", "canvas"];

export function isDeskCardNode(n) {
  if (!n) return false;
  if (n.k === "script") return true;
  return n.k === "deskcard" && DESK_CARDS.includes(n.deskCard);
}

/**
 * 卡片默认在创作台内。迁移前创建的卡片没有 deskPlace 字段，继续按画布节点显示，
 * 旧画布的观感与连线不会因为这次改版被动变化。
 */
export function deskPlacementOf(n) {
  if (!isDeskCardNode(n)) return "canvas";
  return n.deskPlace === "desk" ? "desk" : "canvas";
}

/**
 * 只改位置：卡片归属、内容与数据都不动。收回台内时记住画布坐标，
 * 下次移出直接回到原处。
 */
export function setDeskPlacement(n, place, at = null) {
  if (!isDeskCardNode(n) || !DESK_PLACEMENTS.includes(place)) return null;
  if (place === "canvas") {
    if (Number.isFinite(at?.x) && Number.isFinite(at?.y)) {
      n.x = at.x;
      n.y = at.y;
    } else if (Number.isFinite(n.deskLast?.x) && Number.isFinite(n.deskLast?.y)) {
      n.x = n.deskLast.x;
      n.y = n.deskLast.y;
    }
    n.deskLast = { x: n.x, y: n.y };
  }
  n.deskPlace = place;
  return n;
}

/** 台内卡片按 DESK_CARDS 顺序返回，画布上的卡片不在其中。 */
export function dockedDeskCards(nodes = [], storyId = "") {
  return DESK_CARDS.map((type) => deskCardNodeOf(nodes, storyId, type))
    .filter((node) => node && deskPlacementOf(node) === "desk");
}

/** 画布上的卡片（含迁移前没有 deskPlace 的卡片）。 */
export function canvasDeskCards(nodes = [], storyId = "") {
  return DESK_CARDS.map((type) => deskCardNodeOf(nodes, storyId, type))
    .filter((node) => node && deskPlacementOf(node) === "canvas");
}

/** 「此创作台管理的卡片」：台内和画布上的都列出来，标注位置。 */
export function deskShelf(nodes = [], storyId = "") {
  return DESK_CARDS.map((type) => {
    const node = deskCardNodeOf(nodes, storyId, type);
    return node ? { type, node, placement: deskPlacementOf(node) } : null;
  }).filter(Boolean);
}

/**
 * 端口样式统一由这里给出：正常、悬停、拖线时可接入、已接入。
 * 悬停由 CSS :hover 处理，其余状态在这里拼类名。
 */
export function deskPortClass({ side = "out", linked = false, linkable = false, dragging = false } = {}) {
  const names = ["port", "deskPort", side === "in" ? "in" : "out"];
  if (linked) names.push("is-linked");
  if (dragging && linkable) names.push("can-connect");
  return names.join(" ");
}

/**
 * 旧版大页签创作台转入新版创作台：把已有剧本、分镜与素材映射成台内卡片。
 * 不改写 script/md/assets 本身；只补 deskSkeleton 与卡片节点。
 */
export function migrateLegacyStory(board, story, idGen = null) {
  if (!board || !story || story.k !== "story" || isDeskStory(story)) return null;
  const gen = idGen || (() => `desk${board.nodes.length + 1}`);
  story.deskSkeleton = true;
  if (!story.width) story.width = 560;
  const migrated = [];
  if (String(story.script || "").trim()) migrated.push("script");
  if (String(story.md || "").trim()) migrated.push("storyboard");
  if (story.assets?.length || story.textFiles?.length) migrated.push("materials");
  for (const type of migrated) markDeskCard(story, type);
  const nodes = syncDeskCardNodes(board, story, gen);
  for (const node of nodes) node.deskPlace = "desk";
  return { story, types: migrated, nodes };
}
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
    Object.assign(node, { owner: story.id, createdBy: "desk", note: "剧本 · 归属创作台", width, deskPlace: "desk" });
  } else {
    node = createNode("deskcard", at.x, at.y, [], idGen);
    Object.assign(node, {
      owner: story.id,
      deskCard: type,
      createdBy: "desk",
      note: type === "storyboard" ? "分镜 · 归属创作台" : "素材 · 归属创作台",
      width,
      deskPlace: "desk",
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
  // 创作台是普通画布节点：默认宽度要放得下三张卡；只升级一次，之后尊重用户调整的尺寸。
  if (!story.deskWidthOnce) {
    story.deskWidthOnce = true;
    if (!story.width || story.width === 560) {
      // 给左侧素材节点留出位置，窄窗口里的表格可横向滚动。
      const viewport = Number(globalThis.innerWidth) || 0;
      const margin = viewport >= 900 ? 304 : 96;
      story.width = viewport ? Math.min(820, Math.max(480, viewport - margin)) : 820;
    }
  }
  return DESK_CARDS.filter((type) => deskCardVisible(story, type))
    .map((type) => ensureDeskCardNode(board, story, type, idGen))
    .filter(Boolean);
}
