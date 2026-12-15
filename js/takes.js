// 镜头版本（take）栈：纯函数、零依赖、不抛异常。
// 生成节点的 takes 记录每一版产物，path/url 始终镜像当前 take；
// 旧画布只有 path/url 时按「单 take」兜底，既有读取方无需改动。

const text = (v) => typeof v === "string" && v !== "";

// Version metadata is visible in exported boards. Keep only reusable model
// controls, never prompts, source media, session payloads, paths or credentials.
const controls = new Set((
  "aspect mp megapixels size width height seconds frames steps sampler cfg shift seed denoise " +
  "checkpoint text_encoder image_vae controlnet dwd_adapter video_submode audio_mode " +
  "lora lora_strength lora2 lora2_strength extra_lora extra_lora_strength " +
  "latent_upscaler latent_upscaler_mode latent_upscaler_scale latent_upscaler_size " +
  "latent_upscaler_s1 latent_upscaler_s2 latent_upscaler_denoise latent_upscaler_split_sigma " +
  "upscaler upscaler_scale upscaler_quant upscaler_tile target_mp first_frame_mode no_upscale " +
  "attention_mode vram_budget gpu_limit resolution max_resolution batch_size temporal_overlap " +
  "color_correction input_noise_scale latent_noise_scale"
).split(" "));

function validSeed(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function safeControl(value) {
  return typeof value === "boolean" || Number.isFinite(value) ||
    (typeof value === "string" && value.length <= 256 && !/[\\/\r\n]/.test(value));
}

// Sanitize a second time on read because a backup can contain arbitrary keys.
export function takeSettings(entry) {
  const params = {};
  for (const [key, value] of Object.entries(entry?.params || {})) {
    if (controls.has(key) && safeControl(value)) params[key] = value;
    if (key === "extra_loras" && Array.isArray(value)) {
      params.extra_loras = value.filter(item => text(item?.file) && safeControl(item.file) &&
        Number.isFinite(item.strength)).map(item => ({
          file: item.file, strength: item.strength,
          mode: ["auto", "branch", "fold", "ref"].includes(item.mode) ? item.mode : "auto",
        }));
    }
  }
  const seed = validSeed(entry?.seed) ?? validSeed(params.seed);
  if (seed !== undefined) params.seed = seed;
  else if (params.seed !== -1) delete params.seed;
  return params;
}

function mieSource(kind, job) {
  if (kind !== "mie" && kind !== "hd") return;
  const key = kind === "mie" ? "attempt_id" : "refine_id";
  const id = value => text(value) && /^[\w-]{1,256}$/.test(value);
  if (!id(job?.session_id) || !id(job[key])) return;
  return { session_id: job.session_id, [key]: job[key] };
}

export function completedTake(node, result) {
  const submitted = node.k === "mie" ? node.last?.params : node.last;
  const params = takeSettings({ params: submitted || result.params, seed: validSeed(result.seed) ?? validSeed(result.params?.seed) });
  return {
    path: result.path, url: result.url, at: Date.now(), time: new Date().toISOString(),
    params, seed: validSeed(params.seed), source: mieSource(node.k, result.result),
  };
}

// A workflow change must never feed the preceding workflow's result into a cut.
// Keep each stack and its explicit cut choices together, including old single takes.
export function switchTakeStack(node, kind, nodes) {
  if (kind === node.k) return;
  const keys = ["takes", "take", "path", "url", "result", "audit"];
  const stacks = { ...node.workflowTakes };
  const cuts = nodes.filter(n => n.k === "cut" && n.links?.includes(node.id));
  if (takeCount(node)) {
    const saved = Object.fromEntries(keys.map(k => [k, node[k]]));
    saved.pins = Object.fromEntries(cuts.filter(c => takeRefOf(c, node.id) !== null)
      .map(c => [c.id, takeRefOf(c, node.id)]));
    stacks[node.k] = saved;
  }
  const restored = stacks[kind];
  for (const key of keys) {
    delete node[key];
    if (restored && Object.hasOwn(restored, key)) node[key] = restored[key];
  }
  for (const cut of cuts) {
    if (cut.takeRefs) delete cut.takeRefs[node.id];
    const pin = restored?.pins?.[cut.id];
    if (Number.isInteger(pin) && pin >= 0 && pin < takeCount(node)) {
      cut.takeRefs ??= {};
      cut.takeRefs[node.id] = pin;
    }
  }
  delete stacks[kind];
  if (Object.keys(stacks).length) node.workflowTakes = stacks;
  else delete node.workflowTakes;
  for (const key of ["current", "completed", "failed", "cancelled", "jobLost", "started", "finishedAt", "pct"]) {
    delete node[key];
  }
}

function isTake(v) {
  return Boolean(v) && typeof v === "object" && (text(v.path) || text(v.url));
}

function legacyTake(node) {
  return { path: node?.path || "", url: node?.url || "", at: null };
}

// 写入前的归一：补齐 takes、剔除坏条目、把旧画布的 path 提升为第 1 版。
function ensureTakes(node) {
  if (!node || typeof node !== "object") return null;
  if (!Array.isArray(node.takes)) node.takes = [];
  node.takes = node.takes.filter(isTake);
  if (!node.takes.length && (text(node.path) || text(node.url))) {
    node.takes.push(legacyTake(node));
  }
  return node.takes;
}

// 只读取值：不修改节点，缺省时不凭空创建 takes。
export function takeList(node) {
  const raw = Array.isArray(node?.takes) ? node.takes.filter(isTake) : [];
  if (raw.length) return raw;
  return text(node?.path) || text(node?.url) ? [legacyTake(node)] : [];
}

export function takeCount(node) {
  return takeList(node).length;
}

export function currentTakeIndex(node) {
  const list = takeList(node);
  if (!list.length) return -1;
  const i = node?.take;
  return Number.isInteger(i) && i >= 0 && i < list.length ? i : 0;
}

// index 非法（缺省、越界、非整数）时退回当前 take；没有产物时返回 null。
export function resolveTake(node, index) {
  const list = takeList(node);
  if (!list.length) return null;
  const i =
    Number.isInteger(index) && index >= 0 && index < list.length ? index : currentTakeIndex(node);
  return { ...list[i], index: i };
}

export function takeVerdict(node, index) {
  const take = resolveTake(node, index);
  return text(take?.verdict) ? take.verdict : "";
}

// 产物完成时追加一版（旧画布的 path 会先落成第 1 版），并镜像 path/url。
export function pushTake(node, entry) {
  const list = ensureTakes(node);
  if (!list || !entry || typeof entry !== "object") return null;
  const path = text(entry.path) ? entry.path : "";
  const url = text(entry.url) ? entry.url : "";
  if (!path && !url) return null;
  const take = { path, url, at: Number.isFinite(entry.at) ? entry.at : Date.now() };
  if (text(entry.time)) take.time = entry.time;
  if (entry.params && Object.keys(entry.params).length) take.params = takeSettings(entry);
  const source = mieSource(node.k, entry.source);
  if (source) take.source = source;
  if (entry.seed !== undefined && entry.seed !== null && entry.seed !== "") take.seed = entry.seed;
  if (text(entry.verdict)) take.verdict = entry.verdict;
  rememberCurrentSource(node, list);
  list.push(take);
  applyTake(node, list, list.length - 1);
  return take;
}

// 切换当前 take；索引非法时不改动任何字段。
export function setTake(node, index) {
  const list = ensureTakes(node);
  if (!list || !Number.isInteger(index) || index < 0 || index >= list.length) return false;
  rememberCurrentSource(node, list);
  return applyTake(node, list, index);
}

function rememberCurrentSource(node, list) {
  // Before appending, match legacy session IDs to the old mirrored output.
  // An out-of-range saved index could become valid after the append.
  const previous = mieSource(node.k, node.result);
  if (!previous || !list.length) return;
  const matches = t => (t.path || t.url) && (!t.path || t.path === node.path) && (!t.url || t.url === node.url);
  const current = list[currentTakeIndex(node)];
  const old = matches(current) ? current : list.find(matches);
  if (old && !old.source) old.source = previous;
}

function applyTake(node, list, index) {
  if (node.k === "mie" || node.k === "hd") {
    node.result = mieSource(node.k, list[index].source) || null;
  }
  node.take = index;
  // Never combine a new preview URL with a previous render's local file.
  node.path = text(list[index].path) ? list[index].path : "";
  node.url = text(list[index].url) ? list[index].url : "";
  return true;
}

// 审片结论写在对应 take 上；索引非法时写到当前 take。
export function setTakeVerdict(node, index, verdict) {
  const list = ensureTakes(node);
  if (!list || !list.length) return false;
  const i =
    Number.isInteger(index) && index >= 0 && index < list.length ? index : currentTakeIndex(node);
  if (i < 0) return false;
  const value = typeof verdict === "string" ? verdict.trim() : "";
  if (value) list[i].verdict = value;
  else delete list[i].verdict;
  return true;
}

export function takeRefOf(cut, id) {
  const ref = cut?.takeRefs?.[id];
  return Number.isInteger(ref) ? ref : null;
}

// 剪辑台取片段：形状仍是 {id,start,end}，另带解析后的 path/url/take。
export function clipListWithTakes(cut, getNode) {
  const links = Array.isArray(cut?.links) ? cut.links : [];
  return links.map((id) => {
    let src = null;
    try {
      src = typeof getNode === "function" ? getNode(id) : null;
    } catch {
      src = null;
    }
    const trim = cut?.trims?.[id];
    const take = resolveTake(src, takeRefOf(cut, id));
    return {
      id,
      start: 0,
      ...(trim && typeof trim === "object" ? trim : {}),
      path: text(take?.path) ? take.path : null,
      url: text(take?.url) ? take.url : null,
      take: take ? take.index : -1,
    };
  });
}
