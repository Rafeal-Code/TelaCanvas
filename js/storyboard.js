// Storyboard contract: one shot record shared by the story card table, the
// storyboard Markdown and the (future) automatic node builder.
//
// Markdown stays the persisted source text; every read projects it into the
// shot records below and every table edit projects them back through
// serializeStoryboard. Runtime-only fields (nodes / origin) are never written
// to Markdown but let a later rebuild tell storyboard-made nodes from manual
// ones and remove only its own.

import { normalizeText } from "./consistency.js";
import { formatMaterials, normalizeRequirement, parseMaterials } from "./materials.js";
import { SHOT_SECONDS } from "./director.js";
import { workflowGroup } from "./workflows.js";

// Shot modes reuse the official video workflow enum, so a shot never invents
// a value the generation payload would not understand.
const VIDEO_GROUP = workflowGroup("video");
export const SHOT_MODES = (VIDEO_GROUP?.workflows || []).map((workflow) => ({
  value: workflow.value,
  label: workflow.label,
}));

export const SHOT_MODE_OPTIONS = Object.fromEntries(
  SHOT_MODES.map((mode) => [mode.value, mode.label]),
);

export const DEFAULT_SHOT_MODE = VIDEO_GROUP?.defaultValue || "standard";

// Frame shape and render budget are shot-level facts: the downstream video
// node reads them back instead of asking the user to fill the same numbers.
export const SHOT_ASPECTS = ["16:9", "9:16", "1:1", "4:3", "3:4"];
export const DEFAULT_SHOT_ASPECT = "16:9";
export const DEFAULT_SHOT_RESOLUTION = "0.5";

export const SHOT_STATUS = {
  draft: "待生成",
  running: "生成中",
  done: "已生成",
  rework: "需返工",
};

export const DEFAULT_SHOT_STATUS = "draft";

// Reference kinds a shot can carry besides its prompt.
export const SHOT_REF_KINDS = [
  { key: "cast", token: "角色卡", label: "角色" },
  { key: "scenes", token: "场景卡", label: "场景" },
  { key: "first", token: "首帧", label: "首帧" },
  { key: "last", token: "尾帧", label: "尾帧" },
];

const REF_BY_TOKEN = new Map(SHOT_REF_KINDS.map((kind) => [kind.token, kind]));
const LIST_REF_KEYS = new Set(["cast", "scenes"]);

const META_LINE =
  /^[ \t]*[-*][ \t]*(时长|画幅|分辨率|模式|状态|素材|参考|产物|键)[ \t]*[:：][ \t]*(.*)$/;
const META_FIELD = {
  时长: "seconds",
  画幅: "aspect",
  分辨率: "resolution",
  模式: "mode",
  状态: "status",
  素材: "materials",
  参考: "refs",
  产物: "output",
  键: "key",
};

// Canonical files (including everything this module serializes) use Markdown
// headings. While a document contains those headings, a prompt that starts
// with "第 2 镜：…" or even mentions "## 镜头 2" as prose must stay prompt text.
const SHOT_HEADING_MARKDOWN =
  /^[ \t]*#{1,6}[ \t]*(?:镜头|分镜|shot)[ \t]*#?[ \t]*(\d+|[一二三四五六七八九十]{1,3})[ \t]*(?:[:：、.．\-—][ \t]*)?(?:\*\*)?[ \t]*/gim;
// Legacy hand-written storyboards use bare "镜头 1：…" / "第1镜：…" lines.
// Keep this fallback line-anchored and only use it when no Markdown heading exists.
const SHOT_HEADING_BARE =
  /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?[【\[]?[ \t]*(?:(?:镜头|分镜|shot)[ \t]*#?[ \t]*(\d+|[一二三四五六七八九十]{1,3})|第[ \t]*(\d+|[一二三四五六七八九十]{1,3})[ \t]*镜头?)[ \t]*[】\]]?(?:\*\*)?[ \t]*(?:[:：、.．\-—][ \t]*)?(?:\*\*)?[ \t]*/gim;

export function shotNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  const [a, b] = String(value).split("十");
  if (b === undefined) return digits.indexOf(a);
  const tens = a ? digits.indexOf(a) : 1;
  const ones = b ? digits.indexOf(b) : 0;
  return tens * 10 + ones;
}

function normalizeKey(value) {
  const raw = String(value ?? "").trim();
  if (Object.hasOwn(SHOT_STATUS, raw)) return raw;
  const flat = normalizeText(raw);
  return (
    Object.keys(SHOT_STATUS).find((key) => normalizeText(SHOT_STATUS[key]) === flat) ||
    DEFAULT_SHOT_STATUS
  );
}

export function shotModeLabel(value) {
  return SHOT_MODE_OPTIONS[value] || "";
}

export function normalizeShotMode(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return DEFAULT_SHOT_MODE;
  const hit = SHOT_MODES.find(
    (mode) => mode.value === raw || normalizeText(mode.label) === normalizeText(raw) ||
      normalizeText(mode.label).includes(normalizeText(raw)),
  );
  return hit?.value || DEFAULT_SHOT_MODE;
}

export function normalizeShotStatus(value) {
  return normalizeKey(value);
}

export function normalizeShotAspect(value) {
  const raw = String(value ?? "").trim();
  return SHOT_ASPECTS.includes(raw) ? raw : DEFAULT_SHOT_ASPECT;
}

// Resolution is either a megapixel key ("0.5") or an explicit pixel box
// ("960x544") so a shot can carry a custom size without a second schema.
export function normalizeShotResolution(value) {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  if (/^\d+(?:\.\d+)?(?:mp)?$/.test(raw)) return raw.replace(/mp$/, "");
  if (/^\d{2,5}x\d{2,5}$/.test(raw)) return raw;
  return DEFAULT_SHOT_RESOLUTION;
}

// The user's AI storyboard limit is a preference in the global 2–10 second
// engine range. Keep one normalizer so prompt, generator and table edits agree.
export function normalizeShotMaxSeconds(value, fallback = SHOT_SECONDS.max) {
  const raw = String(value ?? "").match(/\d+(?:\.\d+)?/)?.[0] ?? value;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(SHOT_SECONDS.max, Math.max(SHOT_SECONDS.min, Math.round(n)));
}

export function shotSeconds(value, maxShotSeconds = SHOT_SECONDS.max) {
  const max = normalizeShotMaxSeconds(maxShotSeconds);
  const n = Number(String(value ?? "").match(/\d+(?:\.\d+)?/)?.[0] ?? value);
  if (!Number.isFinite(n) || n <= 0) return Math.min(SHOT_SECONDS.default, max);
  return Math.min(max, Math.max(SHOT_SECONDS.min, Math.round(n)));
}

export function emptyShotRefs() {
  return { cast: [], scenes: [], first: "", last: "", extra: [] };
}

function splitNames(value) {
  return String(value || "")
    .split(/[、,，]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

// "角色卡·林默、阿九；场景卡·S1；首帧·picture1；尾帧·picture2"
export function parseShotRefs(value = "") {
  const refs = emptyShotRefs();
  for (const part of String(value || "").split(/[；;｜|]+/)) {
    const seg = part.trim();
    if (!seg) continue;
    const [head, ...rest] = seg.split(/[·:：]/);
    const kind = REF_BY_TOKEN.get(head.trim());
    const body = rest.join("·").trim();
    if (!kind) {
      refs.extra.push(seg);
    } else if (LIST_REF_KEYS.has(kind.key)) {
      refs[kind.key].push(...splitNames(body));
    } else {
      refs[kind.key] = body;
    }
  }
  refs.cast = [...new Set(refs.cast)];
  refs.scenes = [...new Set(refs.scenes)];
  return refs;
}

export function formatShotRefs(refs = {}) {
  const parts = [];
  for (const kind of SHOT_REF_KINDS) {
    const value = refs[kind.key];
    if (LIST_REF_KEYS.has(kind.key)) {
      if (value?.length) parts.push(`${kind.token}·${value.join("、")}`);
    } else if (value) {
      parts.push(`${kind.token}·${value}`);
    }
  }
  for (const item of refs.extra || []) parts.push(item);
  return parts.join("；");
}

// Leading "- 时长：4 秒" lines describe the shot; the rest is the prompt.
function splitShotMeta(text = "") {
  const meta = {};
  const body = [];
  let inMeta = true;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (inMeta) {
      if (!line.trim()) continue;
      const m = line.match(META_LINE);
      if (m) {
        meta[META_FIELD[m[1]]] = m[2].trim();
        continue;
      }
      inMeta = false;
    }
    body.push(line);
  }
  return { meta, text: body.join("\n").trim() };
}

export function shotFromBlock(block = {}) {
  const number = Number(block.number) || 1;
  const key = String(block.meta?.key || "").trim();
  return {
    key: /^[A-Za-z0-9_-]{1,32}$/.test(key) ? key : `S${number}`,
    number,
    seconds: shotSeconds(block.meta?.seconds),
    aspect: normalizeShotAspect(block.meta?.aspect),
    resolution: normalizeShotResolution(block.meta?.resolution),
    mode: normalizeShotMode(block.meta?.mode),
    status: normalizeShotStatus(block.meta?.status),
    output: String(block.meta?.output || "").trim(),
    refs: parseShotRefs(block.meta?.refs),
    materials: parseMaterials(block.meta?.materials).items,
    prompt: String(block.text || "").trim(),
    nodes: [],
    origin: "storyboard",
  };
}

// Split Markdown into shot blocks without dropping the legacy heading and
// numbered-list formats. Used by the contract and by the split flow.
export function parseShotBlocks(source = "", numbered = true) {
  const md = String(source || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  let parts = [...md.matchAll(SHOT_HEADING_MARKDOWN)];
  if (!parts.length) parts = [...md.matchAll(SHOT_HEADING_BARE)];
  if (!parts.length && numbered) {
    parts = [...md.matchAll(/^[ \t]*(\d+)(?:[、)）]|[.．](?!\d))[ \t]*/gm)];
    if (parts[0]?.index || parts.some((m, i) => Number(m[1]) !== i + 1)) return [];
  }
  return parts.map((m, i) => {
    const { meta, text } = splitShotMeta(
      md.slice(m.index + m[0].length, parts[i + 1]?.index),
    );
    return {
      number: shotNumber(m[1] || m[2]),
      text,
      prefix: i === 0 ? md.slice(0, m.index).trim() : "",
      meta,
    };
  });
}

export function parseStoryboard(source = "", numbered = true) {
  const shots = parseShotBlocks(source, numbered).map(shotFromBlock);
  // Ports address shots by key, so a duplicated key must not alias two shots.
  const seen = new Set();
  for (const shot of shots) {
    let key = shot.key;
    let n = 2;
    while (seen.has(key)) key = `${shot.key}-${n++}`;
    shot.key = key;
    seen.add(key);
  }
  return shots;
}

export function serializeStoryboard(shots = []) {
  return shots
    .map((shot) => {
      const meta = [
        `- 时长：${shot.seconds} 秒`,
        `- 画幅：${shot.aspect}`,
        `- 分辨率：${shot.resolution}`,
        `- 模式：${shotModeLabel(shot.mode)}`,
        `- 状态：${SHOT_STATUS[shot.status] || SHOT_STATUS.draft}`,
      ];
      const refs = formatShotRefs(shot.refs);
      if (refs) meta.push(`- 参考：${refs}`);
      // Material uses are declared per shot; the asset cards own the details.
      const materials = formatMaterials(shot.materials || []);
      if (materials) meta.push(`- 素材：${materials}`);
      if (shot.output) meta.push(`- 产物：${shot.output}`);
      // The key is not a creative field: it keeps port wiring stable even when
      // shot numbers are edited, so it is persisted next to the other metadata.
      meta.push(`- 键：${shot.key || `S${shot.number}`}`);
      const prompt = String(shot.prompt || "").trim();
      return `## 镜头 ${shot.number}\n${meta.join("\n")}\n\n${prompt}`.trimEnd();
    })
    .join("\n\n");
}

/**
 * Clamp every over-limit shot in an existing Markdown draft. Unchanged drafts
 * stay byte-for-byte untouched; only a real clamp rewrites to canonical MD.
 */
export function clampStoryboardSeconds(source = "", maxShotSeconds = SHOT_SECONDS.max) {
  const md = String(source ?? "");
  const max = normalizeShotMaxSeconds(maxShotSeconds);
  const shots = parseStoryboard(md);
  let clamped = 0;
  const limited = shots.map((shot) => {
    if (shot.seconds <= max) return shot;
    clamped += 1;
    return { ...shot, seconds: max };
  });
  return { md: clamped ? serializeStoryboard(limited) : md, shots: limited, clamped, maxSeconds: max };
}

// Append one empty shot while keeping every existing key and wire intact.
export function appendShot(source = "", over = {}, maxShotSeconds = SHOT_SECONDS.max) {
  const max = normalizeShotMaxSeconds(maxShotSeconds);
  const shots = parseStoryboard(source);
  const used = new Set(shots.map((shot) => shot.key));
  let number = Math.max(0, ...shots.map((shot) => shot.number)) + 1;
  let key = `S${number}`;
  for (let n = 2; used.has(key); n++) key = `S${number}-${n}`;
  const shot = {
    key,
    number,
    seconds: Math.min(SHOT_SECONDS.default, max),
    aspect: DEFAULT_SHOT_ASPECT,
    resolution: DEFAULT_SHOT_RESOLUTION,
    mode: DEFAULT_SHOT_MODE,
    status: DEFAULT_SHOT_STATUS,
    output: "",
    refs: emptyShotRefs(),
    materials: [],
    prompt: "",
    nodes: [],
    origin: "storyboard",
    ...over,
  };
  shot.seconds = shotSeconds(over.seconds ?? shot.seconds, max);
  shots.push(shot);
  return { shots, md: serializeStoryboard(shots) };
}

// Apply one table edit and return the next Markdown plus shot records.
export function patchStoryboard(source, index, patch = {}, maxShotSeconds = SHOT_SECONDS.max) {
  const shots = parseStoryboard(source);
  const shot = shots[index];
  if (!shot) return null;
  for (const [key, value] of Object.entries(patch)) {
    if (key === "refs") {
      shot.refs = { ...shot.refs, ...value };
    } else if (key === "seconds") {
      shot.seconds = shotSeconds(value, maxShotSeconds);
    } else if (key === "aspect") {
      shot.aspect = normalizeShotAspect(value);
    } else if (key === "resolution") {
      shot.resolution = normalizeShotResolution(value);
    } else if (key === "number") {
      // Renumbering must not move the stable key: any port or generated node
      // already bound to this shot keeps following it.
      shot.number = Math.max(1, Math.round(Number(value) || shot.number));
    } else if (key === "mode") {
      shot.mode = normalizeShotMode(value);
    } else if (key === "status") {
      shot.status = normalizeShotStatus(value);
    } else if (key === "materials") {
      // Accept both the parsed list and the raw `角色·林默｜必需｜参考` text.
      const next = Array.isArray(value) ? value : parseMaterials(value).items;
      shot.materials = next.map((item) => ({
        ...item,
        requirement: normalizeRequirement(item.requirement),
      }));
    } else if (key === "prompt" || key === "output") {
      shot[key] = String(value ?? "");
    }
  }
  return { shots, md: serializeStoryboard(shots) };
}

/**
 * Runtime link to the nodes this shot already produced. `output` falls back to
 * the generated video path so the contract always exposes a product path.
 * @param {Array<any>} shots
 * @param {any} storyNode
 * @param {(id: string) => any} [getNode]
 */
export function linkShotNodes(shots = [], storyNode, getNode = () => null) {
  const created = (storyNode?.shots || []).map((id) => getNode(id)).filter(Boolean);
  const byKey = new Map(created.filter((node) => node.sbKey).map((node) => [node.sbKey, node]));
  return shots.map((shot) => {
    // Stable key first: renumbering a shot must not detach its existing nodes.
    const text = byKey.get(shot.key) || created.find((node) => node.shot === `镜头 ${shot.number}`);
    const video = text?.video ? getNode(text.video) : null;
    return {
      ...shot,
      nodes: text ? [text.id, text.video].filter(Boolean) : [],
      output: shot.output || String(video?.path || ""),
    };
  });
}

// Marker for nodes made by a storyboard split. A future regenerate step can
// delete exactly `createdBy === "storyboard" && owner` nodes and keep manual ones.
export function shotMarker(storyId, shot) {
  return `sb:${storyId}:${shot?.key || shot?.number || ""}`;
}

export function isStoryboardNode(node) {
  return node?.createdBy === "storyboard";
}

/**
 * 素材卡「补进分镜」的目标清单。写入必须先选中其中一镜，不再自动挑第一颗
 * 空白镜头：用户确认哪一镜，就只改哪一镜。
 */
export function shotMaterialTargets(shots = [], card = {}) {
  const name = String(card?.name || "").trim();
  return shots.map((shot, index) => {
    const materials = shot.materials || [];
    const has = Boolean(name) && materials.some((item) => String(item.name || "").trim() === name);
    return { index, number: shot.number, key: shot.key, count: materials.length, has };
  });
}

/**
 * 只把素材写进指定镜头，返回新的镜头数组；取消、目标不存在或该镜已有同名
 * 素材时原样返回，调用方据此保留旧绑定。
 */
export function applyShotMaterial(shots = [], index, card = {}) {
  const at = Number(index);
  const shot = Number.isInteger(at) ? shots[at] : null;
  if (!shot) return { shots, shot: null, changed: false, reason: "missing" };
  const name = String(card?.name || "").trim();
  if (!name) return { shots, shot, changed: false, reason: "empty" };
  if ((shot.materials || []).some((item) => String(item.name || "").trim() === name)) {
    return { shots, shot, changed: false, reason: "duplicate" };
  }
  const next = shots.map((item, i) =>
    i === at
      ? {
          ...item,
          materials: [
            ...(item.materials || []),
            {
              role: card.role || "道具",
              name,
              requirement: normalizeRequirement(card.requirement || "必需"),
              usage: "参考",
            },
          ],
        }
      : item,
  );
  return { shots: next, shot: next[at], changed: true, reason: "" };
}

/**
 * 只改目标镜的「素材」一行，其余镜头的原文一个字节都不动。
 * 整份 serializeStoryboard 会把重复素材补上 ｜1/｜2 后缀，确认一颗镜头时
 * 不应因此改写其他镜头；这里按标题定位块，只在该块内追加素材。
 */
export function applyShotMaterialMarkdown(source = "", index = 0, card = {}) {
  const md = String(source ?? "");
  const at = Number(index);
  const name = String(card?.name || "").trim();
  if (!Number.isInteger(at) || !name) return { md, changed: false, reason: "empty" };
  let parts = [...md.matchAll(SHOT_HEADING_MARKDOWN)];
  if (!parts.length) parts = [...md.matchAll(SHOT_HEADING_BARE)];
  const head = parts[at];
  if (!head) return { md, changed: false, reason: "missing" };
  const start = head.index + head[0].length;
  const end = parts[at + 1]?.index ?? md.length;
  let block = md.slice(start, end);
  const line = /^[ \t]*[-*][ \t]*素材[ \t]*[:：][ \t]*(.*)$/m;
  const found = block.match(line);
  const items = found ? parseMaterials(found[1]).items : [];
  if (items.some((item) => String(item.name || "").trim() === name)) {
    return { md, changed: false, reason: "duplicate" };
  }
  items.push({
    role: card.role || "道具",
    name,
    requirement: normalizeRequirement(card.requirement || "必需"),
    usage: "参考",
  });
  const value = formatMaterials(items);
  if (found) {
    const valueStart = found.index + found[0].length - found[1].length;
    block = block.slice(0, valueStart) + value + block.slice(found.index + found[0].length);
  } else {
    const splitAt = block.indexOf("\n\n");
    block =
      splitAt === -1
        ? `${block.replace(/\s*$/, "")}\n- 素材：${value}\n`
        : `${block.slice(0, splitAt)}\n- 素材：${value}${block.slice(splitAt)}`;
  }
  return { md: md.slice(0, start) + block + md.slice(end), changed: true, reason: "" };
}
