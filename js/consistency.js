// Zero-dependency continuity helpers: cast / scene cards and per-shot anchors.
// Pure functions only: no DOM, no network, never throws (they run inside the split flow).

const PIPE = /[｜|]/;
const FENCE = /^```/;
const HEADING = /^#{1,6}\s/;

export const ANCHOR_PREFIX = "【锚点】";
export const ANCHOR_LIMIT = 120;

export function asText(value) {
  return String(value ?? "");
}

// Fold full-width ASCII, drop whitespace / punctuation / symbols, lowercase.
export function normalizeText(value) {
  return asText(value)
    .replace(/[\uFF01-\uFF5E]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0),
    )
    .replace(/[\s\p{P}\p{S}]/gu, "")
    .toLowerCase();
}

function rows(text) {
  return asText(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !FENCE.test(line) && !HEADING.test(line));
}

function columns(line) {
  return line.split(PIPE).map((x) => x.trim());
}

// 角色名｜年龄｜外形｜服装｜身份（缺失列留空，重复名只留第一条）
export function parseCast(text) {
  const out = [];
  const seen = new Set();
  for (const line of rows(text)) {
    const cols = columns(line);
    if (cols.length < 2) continue;
    const [name, age = "", look = "", wardrobe = "", role = "", ...rest] = cols;
    const key = normalizeText(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      age,
      look,
      wardrobe,
      role: [role, ...rest].filter(Boolean).join("、"),
      raw: line,
    });
  }
  return out;
}

const SCENE_HEAD = /^([A-Za-z]{0,3}\d+)\s*[-－—.．、,，:：]?\s*(.*)$/;

// 场号 地点·时段｜光向与主色｜关键陈设｜可用机位
export function parseScenes(text) {
  const out = [];
  const seen = new Set();
  for (const line of rows(text)) {
    const cols = columns(line);
    if (cols.length < 2) continue;
    const [head, light = "", props = "", angles = "", ...rest] = cols;
    const m = head.match(SCENE_HEAD);
    const id = m ? m[1].toUpperCase() : "";
    const placeTime = (m ? m[2] : head).trim();
    const parts = placeTime
      .split(/[·・‧/／]/)
      .map((x) => x.trim())
      .filter(Boolean);
    const place = parts[0] || "";
    const time = parts.slice(1).join("·");
    const key = normalizeText(id || place);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      place,
      time,
      light,
      props,
      angles: [angles, ...rest].filter(Boolean).join("、"),
      raw: line,
    });
  }
  return out;
}

export function castNames(cast) {
  return (Array.isArray(cast) ? cast : [])
    .map((e) => asText(e?.name).trim())
    .filter(Boolean);
}

function castLine(entry) {
  const age = asText(entry.age);
  const head = [age ? (/岁$/.test(age) ? age : `${age} 岁`) : "", entry.look]
    .filter(Boolean)
    .join("，");
  const body = [head, entry.wardrobe].filter(Boolean).join(head ? "；" : "");
  return body ? `${entry.name}：${body}` : entry.name;
}

// 只写出场角色；前 3 个写全，其余只写姓名
export function castBrief(cast, names = []) {
  const entries = (Array.isArray(cast) ? cast : []).filter(
    (e) => e && normalizeText(e.name),
  );
  if (!entries.length) return "";
  const picked = [];
  for (const name of Array.isArray(names) ? names : []) {
    const key = normalizeText(name);
    const hit = key && entries.find((e) => normalizeText(e.name) === key);
    if (hit && !picked.includes(hit)) picked.push(hit);
  }
  if (!picked.length) return "";
  const full = picked.slice(0, 3).map(castLine);
  const rest = picked.slice(3).map((e) => e.name);
  return [...full, rest.length ? rest.join("、") : ""]
    .filter(Boolean)
    .join("；");
}

export function sceneLabel(scene) {
  return [scene.id, [scene.place, scene.time].filter(Boolean).join("·")]
    .filter(Boolean)
    .join(" ");
}

export function findScene(scenes, sceneId) {
  const list = (Array.isArray(scenes) ? scenes : []).filter(Boolean);
  const key = normalizeText(sceneId);
  if (!key) return null;
  return (
    list.find((s) => normalizeText(s.id) === key) ||
    list.find((s) => normalizeText(s.place) === key) ||
    null
  );
}

export function sceneBrief(scenes, sceneId = "") {
  const scene = findScene(scenes, sceneId);
  if (!scene) return "";
  const detail = [scene.light, scene.props].filter(Boolean).join("；");
  return `场景 ${sceneLabel(scene)}${detail ? `：${detail}` : ""}`;
}

export function detectSceneId(scenes, shot) {
  const list = (Array.isArray(scenes) ? scenes : []).filter(
    (s) => s && (s.id || s.place),
  );
  if (!list.length) return "";
  const text = normalizeText(shot);
  const byId = list.find((s) => s.id && text.includes(normalizeText(s.id)));
  if (byId) return byId.id;
  const byPlace = list.find(
    (s) => s.place && text.includes(normalizeText(s.place)),
  );
  return byPlace ? byPlace.id || byPlace.place : "";
}

function clip(line, limit) {
  return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
}

// 一行「【锚点】…」；本镜无可注入内容时返回 ""（调用方不得写空行）
export function shotAnchorLine(input = {}) {
  const { cast = [], scenes = [], shot = "", sceneId = "" } = input || {};
  const text = asText(shot);
  const flat = normalizeText(text);
  const names = castNames(cast).filter((name) => {
    const key = normalizeText(name);
    return key && flat.includes(key);
  });
  const parts = [
    castBrief(cast, names),
    sceneBrief(scenes, sceneId || detectSceneId(scenes, text)),
  ].filter(Boolean);
  if (!parts.length) return "";
  return clip(`${ANCHOR_PREFIX}${parts.join("。")}。`, ANCHOR_LIMIT);
}
