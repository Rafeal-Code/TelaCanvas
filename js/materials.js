// Material contract: asset keys, per-shot declarations, asset cards, asset
// categories/states and the `.meta.json` fields the asset page shows.
//
// Pure functions only: the story card, the shot table and the asset view all
// project these structures, nothing here touches the DOM or the filesystem.

import { normalizeText } from "./consistency.js";

// ---------- Roles, usages, categories, states ----------

export const ASSET_ROLES = ["角色", "场景", "道具", "风格", "音频", "模型"];
export const DEFAULT_ASSET_ROLE = "道具";

// Short, stable prefix per role: the asset key never depends on file paths.
export const ASSET_ROLE_PREFIX = {
  角色: "char",
  场景: "loc",
  道具: "prop",
  风格: "style",
  音频: "audio",
  模型: "model",
};

export const MATERIAL_USAGES = ["参考", "首帧", "尾帧", "风格", "音频", "模型预览", "视频参考"];
export const DEFAULT_USAGE_BY_ROLE = {
  角色: "参考",
  场景: "参考",
  道具: "参考",
  风格: "风格",
  音频: "音频",
  模型: "模型预览",
};

export const MATERIAL_REQUIREMENTS = ["必需", "可选"];
export const DEFAULT_REQUIREMENT = "必需";

// Asset page groups: 建模 / 图像 / 视频.
export const ASSET_CATEGORIES = { model3d: "建模", image: "图像", video: "视频" };

// Lifecycle states from the design doc; P1 only reads them, P2/P3 will mutate.
export const ASSET_STATES = {
  temp: "临时",
  keep_pending: "待归档",
  kept: "已保留",
  protected: "受保护",
  deleting: "删除中",
  delete_failed: "删除失败",
  missing: "文件已丢失",
};

export const ASSET_STATE_FILTERS = [
  "temp",
  "keep_pending",
  "kept",
  "protected",
  "delete_failed",
  "missing",
];

// `kept` is terminal: only "media + sidecar copied and verified" reaches it.
export const ASSET_TRANSITIONS = {
  temp: ["keep_pending", "protected"],
  keep_pending: ["kept", "temp"],
  protected: ["temp", "keep_pending"],
  kept: [],
  delete_failed: ["temp"],
  missing: ["temp"],
};

export function canTransitionAsset(from, to) {
  return (ASSET_TRANSITIONS[from] || []).includes(to);
}

// ---------- Keys ----------

const KEY_SAFE = /[^a-z0-9\u3400-\u9fff-]+/g;

/** `角色·林默` → `char.林默`; ASCII names lowercase and keep dashes. */
export function assetKeyFor(role, name, variant = 1) {
  const prefix = ASSET_ROLE_PREFIX[role] || ASSET_ROLE_PREFIX[DEFAULT_ASSET_ROLE];
  const slug = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(KEY_SAFE, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const base = `${prefix}.${slug || "untitled"}`;
  const index = Math.max(1, Math.round(Number(variant) || 1));
  return index > 1 ? `${base}.${index}` : base;
}

/** Split `char.linmo.2` back into base key and variant number. */
export function parseAssetKey(key) {
  const raw = String(key ?? "").trim();
  const hit = raw.match(/^(.*?)\.(\d+)$/);
  if (!hit) return { base: raw, variant: 1 };
  return { base: hit[1], variant: Math.max(1, Number(hit[2])) };
}

/** Stable requirement key of a generated material node. */
export function materialKeyFor(storyId, assetKey) {
  return `mat:${storyId}:${assetKey}`;
}

export function normalizeAssetRole(value) {
  const raw = String(value ?? "").trim();
  return ASSET_ROLES.includes(raw) ? raw : DEFAULT_ASSET_ROLE;
}

export function normalizeUsage(value, role = DEFAULT_ASSET_ROLE) {
  const raw = String(value ?? "").trim();
  return MATERIAL_USAGES.includes(raw) ? raw : DEFAULT_USAGE_BY_ROLE[role] || "参考";
}

export function normalizeRequirement(value) {
  const raw = String(value ?? "").trim();
  return MATERIAL_REQUIREMENTS.includes(raw) ? raw : DEFAULT_REQUIREMENT;
}

// ---------- Per-shot material declarations ----------

/**
 * One `- 素材：` line: `角色·林默#2｜必需｜参考｜1；场景·S1｜必需｜参考｜2`.
 * Unknown roles fall back to 道具 and are reported so the table can hint.
 */
export function parseMaterials(value = "") {
  const items = [];
  const warnings = [];
  const parts = String(value ?? "").split(/[；;]+/);
  parts.forEach((part, index) => {
    const seg = part.trim();
    if (!seg || seg === "无") return;
    const [head, ...rest] = seg.split(/[｜|]/);
    const headText = head.trim();
    // `角色·林默#2` — the variant disambiguates same-name assets.
    const [roleText, ...nameParts] = headText.split(/[·:：]/);
    const roleRaw = roleText.trim();
    const role = ASSET_ROLES.includes(roleRaw) ? roleRaw : null;
    const namePart = nameParts.join("·").trim();
    const hash = namePart.match(/#(\d+)\s*$/);
    const name = (hash ? namePart.slice(0, hash.index) : namePart).trim();
    if (!name) {
      warnings.push(`素材声明缺少名称：${seg}`);
      return;
    }
    if (!role) warnings.push(`未知素材类型「${roleRaw}」，按道具处理`);
    const fields = rest.map((x) => x.trim());
    const finalRole = role || DEFAULT_ASSET_ROLE;
    const requirement = normalizeRequirement(fields[0]);
    const usage = normalizeUsage(fields[1], finalRole);
    const order = Number(String(fields[2] ?? "").match(/\d+/)?.[0]);
    items.push({
      key: assetKeyFor(finalRole, name, hash ? Number(hash[1]) : 1),
      role: finalRole,
      name,
      requirement,
      usage,
      order: Number.isFinite(order) && order > 0 ? order : index + 1,
    });
  });
  items.sort((a, b) => a.order - b.order);
  return { items, warnings };
}

export function formatMaterials(items = []) {
  return items
    .map((item) => {
      const role = normalizeAssetRole(item.role);
      const name = String(item.name ?? "").trim();
      const { variant } = parseAssetKey(item.key || "");
      const head = `${role}·${name}${variant > 1 ? `#${variant}` : ""}`;
      return [
        head,
        normalizeRequirement(item.requirement),
        normalizeUsage(item.usage, role),
        String(Math.max(1, Math.round(Number(item.order) || 1))),
      ].join("｜");
    })
    .join("；");
}

/** Required materials decide whether a shot may run. */
export function requiredMaterials(items = []) {
  return items.filter((item) => normalizeRequirement(item.requirement) === "必需");
}

// ---------- Canvas asset index & per-shot resolution (P2) ----------

// One video node takes at most three visual references today.
export const MATERIAL_REF_LIMIT = 3;

const IMAGE_PATH = /\.(png|jpe?g|webp|bmp|gif)$/i;
const VIDEO_PATH = /\.(mp4|webm|mov|mkv|avi)$/i;
const AUDIO_PATH = /\.(mp3|wav|flac|ogg|m4a)$/i;
const MODEL_PATH = /\.blend$/i;

const USAGE_KINDS = {
  参考: ["image", "video"],
  视频参考: ["video"],
  首帧: ["image"],
  尾帧: ["image"],
  风格: ["image"],
  // 3D 只接已有资产：.blend/.glb 可满足「模型」声明；绝不在这里生成建模。
  模型预览: ["image", "model"],
  音频: ["audio"],
};

export function materialUsageKinds(usage) {
  return USAGE_KINDS[usage] || ["image", "video"];
}

const KIND_LABELS = { image: "图像", video: "视频", audio: "音频", model: "建模" };

export function assetKindOfPath(path = "") {
  const raw = String(path || "");
  if (MODEL_PATH.test(raw)) return "model";
  if (VIDEO_PATH.test(raw)) return "video";
  if (AUDIO_PATH.test(raw)) return "audio";
  if (IMAGE_PATH.test(raw)) return "image";
  return "unknown";
}

function baseNameOf(path) {
  return String(path || "")
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)
    .replace(/\.[^.]+$/, "");
}

/**
 * Available media on the canvas: any node with a file path can serve as a
 * reference. Explicit `assetKey` / `assetName` win over the file name.
 */
export function buildMaterialIndex(nodes = []) {
  return (Array.isArray(nodes) ? nodes : [])
    .filter((node) => node && node.path)
    .map((node) => {
      const file = baseNameOf(node.path);
      return {
        assetId: `node:${node.id}`,
        nodeId: node.id,
        key: String(node.assetKey || ""),
        name: String(node.assetName || node.name || file || "未命名"),
        aliases: [...(Array.isArray(node.aliases) ? node.aliases : []), file].filter(Boolean),
        kind: assetKindOfPath(node.path),
        path: node.path,
      };
    })
    .filter((entry) => entry.kind !== "unknown");
}

/**
 * Declared uses of one shot. Falls back to the legacy `- 参考：` names so old
 * storyboards keep resolving after the table adds `- 素材：`.
 */
export function materialUsesOf(shot = {}) {
  const declared = Array.isArray(shot.materials) ? shot.materials : [];
  if (declared.length) {
    return declared.map((item, i) => ({
      ...item,
      requirement: normalizeRequirement(item.requirement),
      usage: normalizeUsage(item.usage, item.role),
      order: Math.max(1, Number(item.order) || i + 1),
    }));
  }
  const refs = shot.refs || {};
  const uses = [];
  const push = (role, name, usage) => {
    const text = String(name || "").trim();
    if (!text) return;
    uses.push({
      key: assetKeyFor(role, text),
      role,
      name: text,
      requirement: DEFAULT_REQUIREMENT,
      usage,
      order: uses.length + 1,
    });
  };
  for (const name of refs.cast || []) push("角色", name, "参考");
  for (const name of refs.scenes || []) push("场景", name, "参考");
  push("道具", refs.first, "首帧");
  push("道具", refs.last, "尾帧");
  return uses;
}

/**
 * Match one shot's declarations against the canvas index.
 * Returns `{refs, missing}`: refs carry the node to wire, missing explains why
 * nothing was filled. A miss never throws and never blocks other shots.
 */
export function resolveShotMaterials(shot, { cards = [], index = [], limit = MATERIAL_REF_LIMIT } = {}) {
  const refs = [];
  const missing = [];
  const used = new Set();
  const cap = Math.max(1, Number(limit) || MATERIAL_REF_LIMIT);
  for (const use of materialUsesOf(shot)) {
    const wantedName = normalizeText(use.name);
    const card =
      cards.find((item) => item.key === use.key) ||
      cards.find((item) =>
        [item.name, ...(item.aliases || [])].some(
          (name) => wantedName && normalizeText(name) === wantedName,
        ),
      );
    const role = use.role || card?.role || DEFAULT_ASSET_ROLE;
    const base = {
      key: use.key || card?.key || "",
      name: use.name || card?.name || "",
      role,
      requirement: normalizeRequirement(use.requirement),
      usage: normalizeUsage(use.usage, role),
    };
    const names = [use.name, card?.name, ...(card?.aliases || [])]
      .map((name) => normalizeText(name))
      .filter(Boolean);
    const keys = new Set([use.key, card?.key].filter(Boolean));
    const matched = index.filter(
      (entry) =>
        (entry.key && keys.has(entry.key)) ||
        names.some((wanted) =>
          [entry.name, ...(entry.aliases || [])].some(
            (value) => normalizeText(value) === wanted,
          ),
        ),
    );
    // 用户明确绑定后的 assetKey 优先于同名/别名匹配：解决“多个同名素材请手动指定”。
    const keyed = matched.filter((entry) => entry.key && keys.has(entry.key));
    const candidates = [
      ...new Map((keyed.length ? keyed : matched).map((entry) => [entry.assetId, entry])).values(),
    ];
    if (!candidates.length) {
      missing.push({ ...base, reason: "未找到可用素材" });
      continue;
    }
    const allowed = materialUsageKinds(base.usage);
    const compatible = candidates.filter((entry) => allowed.includes(entry.kind));
    if (!compatible.length) {
      const kind = KIND_LABELS[candidates[0].kind] || candidates[0].kind;
      missing.push({ ...base, reason: `类型不兼容（${kind}）` });
      continue;
    }
    if (compatible.length > 1) {
      missing.push({ ...base, reason: `多个同名素材（${compatible.length}），请手动指定` });
      continue;
    }
    const entry = compatible[0];
    if (used.has(entry.assetId)) continue;
    if (refs.length >= cap) {
      missing.push({ ...base, reason: `超出单镜参考上限（${cap}）` });
      continue;
    }
    used.add(entry.assetId);
    refs.push({
      assetId: entry.assetId,
      nodeId: entry.nodeId,
      key: base.key,
      name: base.name || entry.name,
      usage: base.usage,
      requirement: base.requirement,
      kind: entry.kind,
      path: entry.path,
      url: entry.url || "",
      source: entry.source || "",
    });
  }
  return { refs, missing };
}

// ---------- Asset cards (创作台) ----------

export const ASSET_CARD_COLUMNS = ["键", "类型", "名称", "别名", "锚点", "视图", "默认", "生成"];
const GENERATE_KINDS = { 图片: "image", 建模: "model3d", 视频: "video" };
const GENERATE_LABELS = { image: "图片", model3d: "建模", video: "视频" };

function splitList(value) {
  return String(value ?? "")
    .split(/[、,，/]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function emptyAssetCard() {
  return {
    key: "",
    role: DEFAULT_ASSET_ROLE,
    name: "",
    aliases: [],
    brief: "",
    views: [],
    requirement: DEFAULT_REQUIREMENT,
    generate: null,
  };
}

export function normalizeAssetCard(card = {}) {
  const role = normalizeAssetRole(card.role);
  const name = String(card.name ?? "").trim();
  const generate = card.generate?.prompt
    ? {
        kind: GENERATE_KINDS[card.generate.kind] || card.generate.kind || "image",
        prompt: String(card.generate.prompt).trim(),
        refKeys: Array.isArray(card.generate.refKeys) ? card.generate.refKeys.map(String) : [],
      }
    : null;
  return {
    key: String(card.key ?? "").trim() || assetKeyFor(role, name),
    role,
    name,
    aliases: Array.isArray(card.aliases) ? card.aliases.map(String).filter(Boolean) : splitList(card.aliases),
    brief: String(card.brief ?? "").trim(),
    views: Array.isArray(card.views) ? card.views.map(String).filter(Boolean) : splitList(card.views),
    requirement: normalizeRequirement(card.requirement),
    generate,
  };
}

// `| char.linmo | 角色 | 林默 | 林默、阿默 | 黑短发 | 正、侧 | 必需 | 图片：灰底三视图 |`
const CARD_HEADING = /^[ \t]*#{1,6}[ \t]*素材卡[ \t]*$/m;

export function parseAssetCards(source = "") {
  const md = String(source ?? "");
  const heading = md.match(CARD_HEADING);
  if (!heading) return [];
  const rest = md.slice(heading.index + heading[0].length);
  const cards = [];
  for (const line of rest.split(/\r?\n/)) {
    const row = line.match(/^[ \t]*\|(.+)\|[ \t]*$/);
    if (!row) {
      if (line.trim()) break;
      continue;
    }
    const cells = row[1].split("|").map((cell) => cell.trim());
    if (!cells.length || /^(键|:?-{2,})/.test(cells[0])) continue;
    const [key, role, name, aliases, brief, views, requirement, generate] = cells;
    if (!key && !name) continue;
    const gen = String(generate ?? "").match(/^(图片|建模|视频)[:：]\s*(.*)$/);
    cards.push(
      normalizeAssetCard({
        key,
        role,
        name,
        aliases,
        brief,
        views,
        requirement,
        generate: gen ? { kind: GENERATE_KINDS[gen[1]], prompt: gen[2] } : null,
      }),
    );
  }
  return cards;
}

export function serializeAssetCards(cards = []) {
  if (!cards.length) return "";
  const rows = cards.map((card) => {
    const c = normalizeAssetCard(card);
    const generate = c.generate
      ? `${GENERATE_LABELS[c.generate.kind] || c.generate.kind}：${c.generate.prompt}`
      : "";
    return `| ${[c.key, c.role, c.name, c.aliases.join("、"), c.brief, c.views.join("、"), c.requirement, generate].join(" | ")} |`;
  });
  return [
    "# 素材卡",
    "",
    `| ${ASSET_CARD_COLUMNS.join(" | ")} |`,
    `| ${ASSET_CARD_COLUMNS.map(() => "---").join(" | ")} |`,
    ...rows,
  ].join("\n");
}

// ---------- `.meta.json` sidecars ----------

const IMAGE_KIND = "image";
const VIDEO_EXTS = /\.(mp4|webm|mov|mkv|avi)$/i;
const MODEL_EXTS = /\.blend$/i;

export function assetCategoryOf(record = {}) {
  const kind = String(record.kind || record.meta?.kind || "").toLowerCase();
  const path = String(record.path || record.media?.path || "");
  if (kind === "model" || kind === "model3d" || kind === "blend") return "model3d";
  if (kind === "video") return "video";
  if (kind === "image") return "image";
  if (MODEL_EXTS.test(path)) return "model3d";
  if (VIDEO_EXTS.test(path)) return "video";
  return "image";
}

export function assetCategoryLabel(record) {
  return ASSET_CATEGORIES[assetCategoryOf(record)] || "图像";
}

// `seed = -1` means "random": it must never be used as an identity.
export function seedLabel(seed) {
  const value = Number(seed);
  if (!Number.isFinite(value) || value < 0) return "随机";
  return String(value);
}

/**
 * Image sidecar: size / aspect / megapixels / seed.
 * Video sidecar: size / base_size / seconds / frames / upscaler / audio_mode.
 * Unknown or malformed JSON returns the fields it does have, never throws.
 */
export function parseAssetMeta(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object") return null;
  const params = data.params && typeof data.params === "object" ? data.params : {};
  const kind = String(data.kind || (data.frames ? "video" : IMAGE_KIND)).toLowerCase();
  const base = {
    kind,
    createdAt: String(data.created_at || ""),
    checkpoint: String(data.checkpoint || ""),
    lora: String(data.lora || ""),
    prompt: String(data.prompt || ""),
    seed: Number.isFinite(Number(data.seed)) ? Number(data.seed) : -1,
    size: String(data.size || ""),
    aspect: String(data.aspect || params.aspect || ""),
    megapixels: String(data.megapixels || ""),
    refCount: Array.isArray(params.ref_images)
      ? params.ref_images.length
      : Array.isArray(params.ref_items)
        ? params.ref_items.length
        : 0,
  };
  if (kind === "video") {
    return {
      ...base,
      baseSize: String(data.base_size || ""),
      seconds: Number.isFinite(Number(data.seconds)) ? Number(data.seconds) : 0,
      frames: Number.isFinite(Number(data.frames)) ? Number(data.frames) : 0,
      upscaler: String(data.upscaler || params.upscaler || ""),
      audioMode: String(params.audio_mode || ""),
      videoSubmode: String(params.video_submode || ""),
      aspect: String(data.aspect || params.aspect || ""),
    };
  }
  return {
    ...base,
    imageSubmode: String(params.image_submode || ""),
  };
}

/** Badges for the asset card; empty fields are simply skipped. */
export function assetBadges(record = {}) {
  const meta = record.meta && typeof record.meta === "object" ? record.meta : {};
  const category = assetCategoryOf(record);
  const badges = [];
  if (meta.size) badges.push({ key: "size", label: meta.size });
  if (category === "video") {
    if (meta.baseSize && meta.baseSize !== meta.size) badges.push({ key: "base", label: `基础 ${meta.baseSize}` });
    if (meta.seconds) badges.push({ key: "seconds", label: `${meta.seconds}s` });
    if (meta.frames) badges.push({ key: "frames", label: `${meta.frames} 帧` });
    if (meta.upscaler) badges.push({ key: "upscaler", label: `超分 ${meta.upscaler}` });
    if (meta.audioMode) badges.push({ key: "audio", label: `音频 ${meta.audioMode}` });
  } else if (category === "image") {
    if (meta.aspect) badges.push({ key: "aspect", label: meta.aspect });
    if (meta.megapixels) badges.push({ key: "mp", label: meta.megapixels });
    badges.push({ key: "seed", label: `种子 ${seedLabel(meta.seed)}` });
  }
  return badges;
}

// ---------- Asset view projection ----------

export function groupAssets(records = []) {
  const groups = { model3d: [], image: [], video: [] };
  for (const record of records) {
    const category = assetCategoryOf(record);
    (groups[category] || groups.image).push(record);
  }
  return groups;
}

export function filterAssets(records = [], { category = "", state = "" } = {}) {
  return records.filter((record) => {
    if (category && assetCategoryOf(record) !== category) return false;
    if (state && assetStateOf(record) !== state) return false;
    return true;
  });
}

export function assetStateOf(record = {}) {
  const state = String(record.state || "temp");
  return Object.hasOwn(ASSET_STATES, state) ? state : "temp";
}

export function countAssets(records = []) {
  const counts = { model3d: 0, image: 0, video: 0 };
  for (const record of records) counts[assetCategoryOf(record)] += 1;
  return counts;
}

/**
 * Placeholder rows for the asset view until `/prod/temp` exists (P2). Shaped
 * exactly like the lifecycle records so swapping the source changes nothing.
 */
export function demoAssets() {
  return [
    {
      id: "tmp_linmo",
      kind: "image",
      path: "outputs/img_1208_140906_2560x1440.png",
      name: "img_1208_140906_2560x1440.png",
      state: "temp",
      job: { engine: "studio", state: "done" },
      meta: parseAssetMeta({
        kind: "image",
        created_at: "2026-12-08T14:11:53",
        checkpoint: "minimax-h3-image-int4.safetensors",
        size: "2560x1440",
        aspect: "16:9",
        megapixels: "4mp",
        seed: -1,
        prompt: "灰底三视图，冷光，写实，林默",
        params: { image_submode: "standard", ref_images: ["E:\\small model\\Tela\\a.png"] },
      }),
    },
    {
      id: "tmp_station",
      kind: "image",
      path: "outputs/img_1208_151200_1920x1080.png",
      name: "img_1208_151200_1920x1080.png",
      state: "keep_pending",
      job: { engine: "studio", state: "done" },
      meta: parseAssetMeta({
        kind: "image",
        created_at: "2026-12-08T15:12:00",
        size: "1920x1080",
        aspect: "16:9",
        megapixels: "2mp",
        seed: 815623,
        prompt: "雨夜站台全景，冷白顶灯，湿地面反光",
        params: { image_submode: "standard" },
      }),
    },
    {
      id: "tmp_shot3",
      kind: "video",
      path: "outputs/vid_1213_214820_928x544.mp4",
      name: "vid_1213_214820_928x544.mp4",
      state: "kept",
      job: { engine: "studio", state: "done" },
      meta: parseAssetMeta({
        kind: "video",
        created_at: "2026-12-13T21:48:20",
        checkpoint: "minimax-h3-ref2va-int4.safetensors",
        size: "928x544",
        base_size: "928x544",
        upscaler: "",
        seconds: 5,
        frames: 124,
        seed: -1,
        prompt: "浅蓝色渐变头发少女在地铁站台回头",
        params: {
          video_submode: "multiref",
          ref_items: ["E:\\small model\\Tela\\outputs\\uploads\\canvas_a1fe.png"],
          audio_mode: "generate",
          upscaler: "off",
        },
      }),
    },
    {
      id: "tmp_shot3up",
      kind: "video",
      path: "outputs/vid_1214_090500_1792x1056.mp4",
      name: "vid_1214_090500_1792x1056.mp4",
      state: "protected",
      job: { engine: "studio", state: "running" },
      meta: parseAssetMeta({
        kind: "video",
        created_at: "2026-12-14T09:05:00",
        size: "1792x1056",
        base_size: "928x544",
        upscaler: "seedvr2",
        seconds: 5,
        frames: 124,
        seed: 42,
        prompt: "浅蓝色渐变头发少女在地铁站台回头，超分版本",
        params: { video_submode: "multiref", audio_mode: "generate" },
      }),
    },
    {
      id: "tmp_key",
      kind: "model",
      path: "outputs/scene_3f9a.blend",
      name: "scene_3f9a.blend",
      state: "temp",
      job: { engine: "blender", state: "done" },
      meta: null,
    },
    {
      id: "tmp_lost",
      kind: "image",
      path: "outputs/img_1209_101010_1024x1024.png",
      name: "img_1209_101010_1024x1024.png",
      state: "delete_failed",
      job: { engine: "studio", state: "done" },
      meta: parseAssetMeta({
        kind: "image",
        created_at: "2026-12-09T10:10:10",
        size: "1024x1024",
        aspect: "1:1",
        megapixels: "1mp",
        seed: 7,
        prompt: "黄铜钥匙特写，齿纹磨损，铜色发暗",
        params: { image_submode: "standard" },
      }),
    },
  ];
}

// ---------- /prod/temp lifecycle records (P2) ----------

// States that must not start another keep: kept is terminal, the rest are busy.
const KEEP_BLOCKED = new Set(["kept", "keep_pending", "deleting", "missing"]);

/** Normalize one `/prod/temp` record; missing fields degrade instead of throwing. */
export function assetRecord(record = {}) {
  const media = record.media && typeof record.media === "object" ? record.media : {};
  const keep = record.keep && typeof record.keep === "object" ? record.keep : null;
  const path = String(media.path || record.path || "");
  return {
    id: String(record.id || ""),
    kind: assetCategoryOf(record),
    state: assetStateOf(record),
    path,
    name: String(record.name || path.split(/[\\/]/).pop() || "未命名"),
    ext: String(media.ext || ""),
    bytes: Number(media.size || record.size || 0),
    digest: String(media.digest || ""),
    meta: record.meta && typeof record.meta === "object" ? record.meta : null,
    job: record.job && typeof record.job === "object" ? record.job : null,
    createdAtIso: String(record.createdAtIso || ""),
    attempts: Number(record.attempts || 0),
    lastError: String(record.lastError || ""),
    leaseCount: Array.isArray(record.leases) ? record.leases.length : 0,
    keep: keep
      ? {
          targetDir: String(keep.targetDir || ""),
          mediaPath: String(keep.mediaPath || ""),
          digest: String(keep.digest || ""),
        }
      : null,
  };
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (!value) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function canKeepAsset(record = {}) {
  const view = assetRecord(record);
  return Boolean(view.id) && !KEEP_BLOCKED.has(view.state);
}

/** Reason + next step for the awkward states; `action` names the button to offer. */
export function keepHintOf(record = {}) {
  const view = assetRecord(record);
  const reason = view.lastError;
  switch (view.state) {
    case "keep_pending":
      return {
        tone: "pending",
        reason: reason || "复制中断，尚未完成校验与登记。",
        next: "待归档：点「重试保留」继续复制进素材库。",
        action: "keep-retry",
      };
    case "delete_failed":
      return {
        tone: "error",
        reason: reason || "关闭清理时删除失败。",
        next: "可以「重试保留」收进素材库，或稍后再清理。",
        action: "keep-retry",
      };
    case "kept":
      return {
        tone: "ok",
        reason: "",
        next: view.keep?.targetDir ? `已入库：${view.keep.targetDir}` : "已入库",
        action: "",
      };
    case "protected":
      return {
        tone: "busy",
        reason: `生成占用中（${view.leaseCount} 个租约）`,
        next: "任务结束后即可保留。",
        action: "",
      };
    case "deleting":
      return { tone: "busy", reason: "正在删除。", next: "稍后刷新再看。", action: "" };
    case "missing":
      return { tone: "error", reason: "媒体或侧车已丢失。", next: "需要重新生成。", action: "" };
    default:
      return { tone: "", reason, next: "", action: "" };
  }
}

/** Map `/prod/temp/keep` HTTP status to an actionable message. */
export function keepErrorMessage(status, detail = "") {
  const extra = String(detail || "").trim();
  switch (Number(status)) {
    case 403:
      return `目标目录不在已接入的素材库内（403）。请从 /vault 已接入的目录里选。${extra ? ` ${extra}` : ""}`;
    case 404:
      return `素材或文件已不存在（404）。${extra ? ` ${extra}` : "刷新后再试。"}`;
    case 409:
      return `当前状态不允许保留（409）。${extra || "素材可能已被占用或已入库。"}`;
    case 500:
      return `复制或校验失败（500），素材已标记为待归档，可重试保留。${extra ? ` ${extra}` : ""}`;
    case 400:
      return `目标目录无效（400）。${extra || "请选择已存在的目录。"}`;
    default:
      return extra || "保留失败，请检查画布服务是否仍在运行。";
  }
}

/** Join a vault root with a relative folder exactly like the backend expects. */
export function targetDirOf(root, folder = "") {
  const base = String(root || "")
    .trim()
    .replace(/[\\/]+$/, "");
  const sub = String(folder || "")
    .trim()
    .replace(/^[\\/]+/, "")
    .replace(/[\\/]+$/, "");
  return sub ? `${base}/${sub}` : base;
}

/** Success payload of keep: target path + digest for the confirmation toast. */
export function keepSummaryOf(item = {}) {
  const view = assetRecord(item);
  return {
    targetPath: view.keep?.mediaPath || "",
    targetDir: view.keep?.targetDir || "",
    digest: view.keep?.digest || view.digest,
    state: view.state,
  };
}

export function leaseLabel(count) {
  const value = Number(count) || 0;
  return value > 0 ? `${value} 个租约` : "";
}
