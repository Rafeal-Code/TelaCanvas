// Material gap closure: widen the asset index with /prod/temp and the media
// library, summarise what every shot still misses, and create the generation
// nodes or read-only reference nodes those gaps need.
// Pure apart from the board mutation helpers; no DOM and no network here.

import { createNode } from "./board-graph.js";
import {
  assetKeyFor,
  assetKindOfPath,
  materialKeyFor,
  resolveShotMaterials,
} from "./materials.js";

const TEMP_USABLE = new Set(["temp", "protected", "kept"]);
const MEDIA_KINDS = new Set(["image", "video", "audio", "model"]);
const USABLE_KINDS = new Set(["image", "video", "audio", "model"]);

function stemOf(path) {
  return String(path || "")
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)
    .replace(/\.[^.]+$/, "");
}

function normalizePath(path) {
  return String(path || "").replaceAll("\\", "/").toLowerCase();
}

/** One usable `/prod/temp` record as an asset-index entry. */
export function tempMaterialEntry(record = {}) {
  const path = String(record.media?.path || record.path || "");
  const id = String(record.id || "");
  if (!path || !id) return null;
  const state = String(record.state || "temp");
  if (!TEMP_USABLE.has(state)) return null;
  const kind =
    record.kind === "model" || record.kind === "model3d"
      ? "model"
      : MEDIA_KINDS.has(record.kind)
        ? record.kind
        : assetKindOfPath(path);
  if (!USABLE_KINDS.has(kind)) return null;
  const file = stemOf(path);
  const name = String(record.name || "").replace(/\.[^.]+$/, "") || file;
  return {
    assetId: `temp:${id}`,
    nodeId: null,
    key: String(record.assetKey || ""),
    name,
    aliases: [file, record.name].filter(Boolean),
    kind,
    path,
    url: "",
    source: "temp",
  };
}

/** One `/lib/search` or `/lib/browse` item as an asset-index entry. */
export function libraryMaterialEntry(item = {}) {
  const path = String(item.path || "");
  const url = String(item.url || "");
  if (!path) return null;
  const kind = MEDIA_KINDS.has(item.kind) ? item.kind : assetKindOfPath(path);
  if (!USABLE_KINDS.has(kind)) return null;
  const file = stemOf(path);
  return {
    assetId: url ? `lib:${url}` : `lib:${normalizePath(path)}`,
    nodeId: null,
    key: String(item.assetKey || ""),
    name: file,
    aliases: [item.name, item.rel].filter(Boolean),
    kind,
    path,
    url,
    source: "library",
  };
}

/**
 * Canvas nodes win over external hits: a library/temp file already placed on
 * the canvas must not turn into an ambiguity.
 */
export function mergeMaterialIndex(base = [], extra = []) {
  const merged = [...base];
  const seenPaths = new Set(base.map((entry) => normalizePath(entry.path)));
  const seenIds = new Set(base.map((entry) => entry.assetId));
  for (const entry of extra) {
    if (!entry?.assetId || seenIds.has(entry.assetId)) continue;
    if (seenPaths.has(normalizePath(entry.path))) continue;
    seenIds.add(entry.assetId);
    merged.push(entry);
  }
  return merged;
}

/**
 * Deduplicate every shot's missing declarations by assetKey. Each gap records
 * which shots need it and what the story card should offer next.
 */
export function materialGaps(
  shots = [],
  { cards = [], index = [], nodes = [], storyId = "" } = {},
) {
  const gaps = new Map();
  for (const shot of shots) {
    const { missing } = resolveShotMaterials(shot, { cards, index });
    for (const item of missing) {
      const key = item.key || assetKeyFor(item.role, item.name);
      if (!key) continue;
      const card =
        cards.find((entry) => entry.key === key) ||
        cards.find((entry) => entry.name === item.name) ||
        null;
      let gap = gaps.get(key);
      if (!gap) {
        gap = {
          key,
          name: item.name,
          role: item.role,
          requirement: item.requirement,
          usage: item.usage,
          reasons: new Set(),
          shots: [],
          card,
          generate: card?.generate || null,
        };
        gaps.set(key, gap);
      }
      if (item.requirement === "必需") gap.requirement = "必需";
      gap.reasons.add(item.reason);
      if (!gap.shots.includes(shot.number)) gap.shots.push(shot.number);
    }
  }
  return [...gaps.values()]
    .map((gap) => {
      const node = materialNodeOf(nodes, storyId, gap.key);
      const nodeState = !node
        ? "missing"
        : node.path
          ? "ready"
          : node.failed
            ? "failed"
            : node.job || node.busy || node.submissionId
              ? "running"
              : "idle";
      const buildable =
        gap.generate?.kind !== "model3d" || nodeState === "missing" || nodeState === "failed";
      return {
        ...gap,
        reasons: [...gap.reasons],
        shots: [...gap.shots].sort((a, b) => a - b),
        nodeId: node?.id || "",
        nodeKind: node?.k || "",
        nodeState,
        canGenerate:
          Boolean(gap.generate?.prompt) &&
          buildable &&
          nodeState !== "running" &&
          nodeState !== "ready",
      };
    })
    .sort(
      (a, b) =>
        (a.requirement === "必需" ? 0 : 1) - (b.requirement === "必需" ? 0 : 1) ||
        a.name.localeCompare(b.name, "zh"),
    );
}

export function materialNodeOf(nodes = [], storyId = "", key = "") {
  if (!storyId || !key) return null;
  const materialKey = materialKeyFor(storyId, key);
  return nodes.find((node) => node.materialKey === materialKey) || null;
}

/**
 * Create or reuse the generation node of one gap. `model3d` becomes a scene
 * node (built manually), image/video map to the matching generation node.
 */
export function ensureMaterialNode(board, story, gap, idGen) {
  const materialKey = materialKeyFor(story.id, gap.key);
  const existing = board.nodes.find((node) => node.materialKey === materialKey);
  if (existing) return { node: existing, created: false };
  const kind =
    gap.generate?.kind === "model3d" ? "scene" : gap.generate?.kind === "video" ? "video" : "image";
  const node = createNode(kind, 0, 0, [], idGen);
  Object.assign(node, {
    shot: `${gap.role}·${gap.name}`,
    owner: story.id,
    createdBy: "material",
    materialKey,
    assetKey: gap.key,
    assetName: gap.name,
    assetRole: gap.role,
    note: "素材生成 · 素材卡",
    msg: kind === "scene" ? "待搭建 3D 场景" : "待生成",
  });
  node.p = { ...(node.p || {}), prompt: gap.generate?.prompt || "" };
  board.nodes.push(node);
  return { node, created: true };
}

/**
 * Read-only canvas reference for an external hit. Reuses the same assetId so
 * repeated runs never stack duplicate reference nodes.
 */
export function ensureReferenceNode(board, ref, idGen) {
  const assetId = String(ref.assetId || "");
  if (ref.nodeId && board.nodes.some((node) => node.id === ref.nodeId)) {
    return board.nodes.find((node) => node.id === ref.nodeId);
  }
  const existing = assetId ? board.nodes.find((node) => node.assetRef === assetId) : null;
  if (existing) return existing;
  const node = createNode("file", 0, 0, [], idGen);
  Object.assign(node, {
    path: String(ref.path || ""),
    url: String(ref.url || ""),
    assetRef: assetId,
    assetKey: String(ref.key || ""),
    assetName: String(ref.name || ""),
    assetSource: String(ref.source || ""),
    readOnly: true,
    createdBy: "material-ref",
    note: ref.source === "library" ? "只读引用 · 素材库" : "只读引用 · 临时素材",
  });
  board.nodes.push(node);
  return node;
}
