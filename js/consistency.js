// Zero-dependency continuity helpers: cast / scene cards, per-shot anchors and rule audit.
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

export const AUDIT_CODES = {
  BANNED_REF: "banned-ref",
  DUPLICATE: "duplicate",
  NO_CAST: "no-cast",
  NO_WARDROBE: "no-wardrobe",
  NO_SCENE: "no-scene",
  NO_LIGHT: "no-light",
  TOO_SHORT: "too-short",
};

const BANNED_REFS = ["同上", "如前", "见上", "参照上镜", "同前"];
const LIGHT_WORDS = [
  "夜", "日", "晨", "昏", "灯", "光", "影", "黎明", "清晨", "傍晚",
  "白天", "午后", "阳光", "月光", "星光", "火光", "烛光", "暮", "亮", "暗",
];
const DUP_HEAD = 16;
const MIN_CHARS = 20;

function tokens(text) {
  return asText(text)
    .split(/[、,，/／;；\s]+/)
    .map(normalizeText)
    .filter((x) => x.length >= 2);
}

function wardrobeHit(norm, wardrobe) {
  return tokens(wardrobe).some((t) => norm.includes(t));
}

function sceneHit(norm, scene) {
  return [scene.place, ...asText(scene.props).split(/[、,，/／;；]+/)]
    .map(normalizeText)
    .filter((w) => w.length >= 2)
    .some((w) => norm.includes(w));
}

export function auditShots({ shots = [], cast = [], scenes = [], sceneId = "" } = {}) {
  const list = (Array.isArray(shots) ? shots : []).map((s, i) => ({
    number: Number(s?.number) || i + 1,
    text: asText(s?.text),
  }));
  const castEntries = (Array.isArray(cast) ? cast : []).filter(
    (e) => e && normalizeText(e.name),
  );
  const sceneEntries = (Array.isArray(scenes) ? scenes : []).filter(Boolean);
  const target = sceneId ? findScene(sceneEntries, sceneId) : null;
  const pool = target ? [target] : sceneEntries;
  const issues = [];
  const push = (shot, code, level, message, evidence) =>
    issues.push({ shot, code, level, message: asText(message), evidence: asText(evidence) });

  list.forEach((shot, i) => {
    const norm = normalizeText(shot.text);
    const banned = BANNED_REFS.find((w) => norm.includes(normalizeText(w)));
    if (banned) {
      push(shot.number, AUDIT_CODES.BANNED_REF, "error", `出现「${banned}」，请写出具体画面`, banned);
    }
    if (i > 0) {
      const prev = normalizeText(list[i - 1].text);
      const prevNo = list[i - 1].number;
      if (prev && prev === norm) {
        push(shot.number, AUDIT_CODES.DUPLICATE, "error", `与镜头 ${prevNo} 完全相同，疑似复制`, norm.slice(0, DUP_HEAD));
      } else if (
        prev.length >= DUP_HEAD &&
        norm.length >= DUP_HEAD &&
        prev.slice(0, DUP_HEAD) === norm.slice(0, DUP_HEAD)
      ) {
        push(shot.number, AUDIT_CODES.DUPLICATE, "error", `与镜头 ${prevNo} 前 ${DUP_HEAD} 字相同，疑似复制`, norm.slice(0, DUP_HEAD));
      }
    }
    const present = castEntries.filter((e) => {
      const key = normalizeText(e.name);
      return key && norm.includes(key);
    });
    if (castEntries.length && !present.length) {
      push(shot.number, AUDIT_CODES.NO_CAST, "warn", "未提到任何角色（若是空镜可忽略）");
    }
    const clothed = present.filter((e) => normalizeText(e.wardrobe));
    if (clothed.length && !clothed.some((e) => wardrobeHit(norm, e.wardrobe))) {
      push(
        shot.number,
        AUDIT_CODES.NO_WARDROBE,
        "warn",
        `${clothed.map((e) => e.name).join("、")}出场但未写服装（角色卡：${clothed[0].wardrobe}）`,
        clothed[0].wardrobe,
      );
    }
    if (pool.length && !pool.some((s) => sceneHit(norm, s))) {
      const sample = target || pool[0];
      push(
        shot.number,
        AUDIT_CODES.NO_SCENE,
        "warn",
        `未命中场景卡「${sceneLabel(sample)}」的地点或陈设`,
        sceneLabel(sample),
      );
    }
    if (!LIGHT_WORDS.some((w) => norm.includes(w))) {
      push(shot.number, AUDIT_CODES.NO_LIGHT, "warn", "未写光向或时段", "");
    }
    if (norm.length < MIN_CHARS) {
      push(shot.number, AUDIT_CODES.TOO_SHORT, "warn", `正文仅 ${norm.length} 字，太短，难以承载动作与光线`, String(norm.length));
    }
  });

  const summary = {
    errors: issues.filter((i) => i.level === "error").length,
    warnings: issues.filter((i) => i.level === "warn").length,
    checked: list.length,
  };
  return { issues, summary };
}

export function auditLine(issue) {
  const shot = Number(issue?.shot) || 0;
  return `镜头 ${shot}：${asText(issue?.message)}`;
}
