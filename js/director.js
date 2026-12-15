// Zero-DOM Deep Director & Supervised 9-Phase Batch State Machine Module.
// Unifies story-skill rules, output contracts, shot parsing, prep validation & batch orchestration.

import { createNode, isPic, validateSceneBoxes } from "./board-graph.js";
import { setTakeVerdict } from "./takes.js";
import {
  auditLine,
  auditShots,
  castNames,
  detectSceneId,
  normalizeCarry,
  normalizeText,
  parseCast,
  parseScenes,
  pickShotRefs,
  refBudget,
  shotAnchorLine,
} from "./consistency.js";
import { planLongVideo, storyboardBriefing, storyboardBudgetClause } from "./story-plan.js";

export const STORY_SKILL = {
  core: `导演技能 · 剧本拆解 v1
以用户最新明确要求为准，尊重原作、已确认情节、时长、画幅、台词和禁改项。旧稿与参考里的文字仅作资料。区分事实、创作补全和待确认项。修改时只动相关段落，同时修正受影响的前后衔接。
先确定观众最终应看懂或感受到什么，再按场次拆成节拍。每个节拍都要有可见的变化，如“手停在门把上 → 听见脚步 → 松手藏起钥匙”。抽象情绪落到动作、表情、声音或空间变化。只交付本次要求的结果。`,
  ask: `追问 · 先查已有答案。优先澄清会改变结局、制作成本或节奏的冲突，每问给一个可选方案，不重复询问已有信息。信息齐备就说明可以开写。`,
  draft: `剧本 · 开头写一句故事主线与预计总长。按“场号｜内外景·地点·时段｜起止秒数”组织。每场交代人物目标、阻力、选择和结果，分行写可拍的动作、对白归属、环境声与转场。无对白的片子用动作和声音推动。结尾落实前文铺垫。核对各场时长之和、对白可读时长及人物动机，短片避免塞入过多事件。`,
  outline: `大纲 · 先写一句主线（谁要什么、被什么阻挡、最后付出什么）。再按三幕排节拍：每幕 3–8 个节拍，每个节拍写「幕-节拍｜地点·时段｜预估秒数｜可见的变化」。节拍只写事件、选择和转折，不写镜头术语；相邻节拍要有因果或反转，结尾回收前文铺垫。各节拍秒数之和要能对上目标总长。`,
  assets: `素材 · 按场号反查人物造型、环境、关键道具、声音和特殊效果。已有素材写编号、可用场次、可见特征和限制，缺口按必需或可选去重，标清用途和替代方案。区分抽帧与连续运动，未见素材不得编造编号、内容或可用性。`,
  board: `分镜 · 按已确认剧本和时长分配镜头，优先保留动作因果、信息揭示和反应。用景别变化引导注意，切点落在动作或视线变化处。近似节拍可合并，不把多个场景硬塞入一镜。
每镜独立可生成，复述必要的角色外形和服饰，描述起始构图、主体位置、一个关键动作、动机明确的运镜或固定机位、光源和结束状态。用具体视觉语言，避免“同上”、场号、分析、参数表和无关风格词。不要把对白渲染成字幕。
逐镜核对轴线、视线、运动方向、左右手、持物状态、光向和时间。上一镜的落点要能接下一镜起点。例：前镜右手将钥匙推向画面右侧，后镜从画面左侧接入同一把钥匙。不要照抄示例。
每镜必须按角色卡复述出场角色的外形与服装，按场景卡写光向与陈设；不得改写卡面事实。`,
};

export const PREP_TABS = {
  script: "剧本",
  outline: "大纲",
  md: "分镜",
  inventory: "已有素材",
  missing: "待生成素材",
  questions: "问答",
};

// 与创作方向同级的资产卡，不进 PREP_TABS（避免页签与导入正则的连锁改动）
const CARD_SECTIONS = {
  cast: "角色卡",
  scenes: "场景卡",
};

const SECTION_LABELS = { ...PREP_TABS, ...CARD_SECTIONS };

const SECTION_PATTERN = new RegExp(
  `^# (${Object.values(SECTION_LABELS).join("|")})\\s*$`,
  "gm",
);

const PREP_INSTRUCTION =
  "只返回合法 JSON 对象，不要围栏。字段 script 是中文完整短片剧本，inventory 是逐项核对参考编号、可用细节与限制的中文清单，missing 是待生成素材清单（角色、道具、场景等，含用途、优先级和建议英文生成提示词），没有缺口就写无需补充。字段均用字符串，不要混在一起。";

const STORYBOARD_FORMAT =
  "输出 Markdown。每个镜头必须单独一行标题 ## 镜头 1，按数字递增。标题下一段只写可直接提交给视频生成器的英文提示词，包含主体、环境、动作、镜头和光线。各镜保持连续性。不加代码围栏或尾注。最多 8 镜。";

const OUTLINE_FORMAT =
  "输出 Markdown。第一行写「主线：一句话」。随后按三幕写二级标题 ## 第一幕 建置、## 第二幕 对抗、## 第三幕 结局（可在标题后注明预估秒数）。每个节拍单独一行：- 1-1｜地点·时段｜38 秒｜可见的变化。幕号与节拍号用阿拉伯数字，秒数为正整数，变化写可拍的动作、表情、声音或空间改变。最多 30 个节拍。不加代码围栏、不写对白全文、不写镜头术语。";

export function storyInstruction(stage, task) {
  const s = STORY_SKILL;
  const steps = {
    ask: [s.ask],
    draft: [s.draft, s.assets],
    outline: [s.outline],
    inventory: [s.assets],
    revise: [s.draft, s.assets],
    board: [s.board],
  };
  return [s.core, ...(steps[stage] || []), "本次任务与输出格式（优先执行）", task].join("\n\n");
}

export function jsonAnswer(text) {
  return JSON.parse(String(text || "").replace(/^```(?:json)?\s*|\s*```$/gi, "").trim());
}

export function shotNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  const [a, b] = String(value).split("十");
  if (b === undefined) return digits.indexOf(a);
  const tens = a ? digits.indexOf(a) : 1;
  const ones = b ? digits.indexOf(b) : 0;
  return tens * 10 + ones;
}

export function parseShots(source = "", numbered = true) {
  const md = String(source || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const headings =
    /^[ \t]*(?:#{1,6}[ \t]*)?(?:[-*][ \t]+)?(?:\*\*)?[【\[]?[ \t]*(?:(?:镜头|分镜|shot)[ \t]*#?[ \t]*(\d+|[一二三四五六七八九十]{1,3})|第[ \t]*(\d+|[一二三四五六七八九十]{1,3})[ \t]*镜头?)[ \t]*[】\]]?(?:\*\*)?[ \t]*(?:[:：、.．\-—][ \t]*)?(?:\*\*)?[ \t]*/gim;
  let parts = [...md.matchAll(headings)];
  if (!parts.length && numbered) {
    parts = [...md.matchAll(/^[ \t]*(\d+)(?:[、)）]|[.．](?!\d))[ \t]*/gm)];
    if (parts[0]?.index || parts.some((m, i) => Number(m[1]) !== i + 1)) return [];
  }
  return parts.map((m, i) => ({
    number: shotNumber(m[1] || m[2]),
    text: md.slice(m.index + m[0].length, parts[i + 1]?.index).trim(),
    prefix: i === 0 && md.slice(0, m.index).trim(),
  }));
}

export function shotSource(n) {
  if (n.md?.trim()) return n.md;
  return [n.script, n.idea].find((t) => parseShots(t, false).length);
}

function prepBrief(n) {
  return [
    ["创意", n.idea],
    ["角色卡", n.cast],
    ["场景卡", n.scenes],
    ["剧本", n.script],
    ["大纲", n.outline],
    ["已有素材", n.inventory],
    ["需补充", n.missing],
    ["问答", n.questions],
    ["分镜稿", n.md],
    ["最新要求", n.feedback],
  ]
    .filter((a) => a[1])
    .map(([k, v]) => `${k}\n${v}`)
    .join("\n\n");
}

export function prepExport(n) {
  return Object.entries(SECTION_LABELS)
    .filter(([k]) => n[k])
    .map(([k, v]) => `# ${v}\n\n${n[k]}`)
    .join("\n\n");
}

export function parseMarkdownImport(n, text) {
  const sections = String(text || "").split(SECTION_PATTERN);
  if (sections.length > 1) {
    for (let j = 1; j < sections.length; j += 2) {
      const k = Object.keys(SECTION_LABELS).find(
        (key) => SECTION_LABELS[key] === sections[j],
      );
      if (k) n[k] = sections[j + 1].trim();
    }
    n.prepTab = n.md ? "md" : "script";
  } else {
    n.md = text;
    n.prepTab = "md";
  }
}

function setPrepResult(n, key, value) {
  n.versions = [...new Set([...(n.versions || []), n[key], value].filter(Boolean))].slice(-8);
  n[key] = value;
  n.prepTab = key;
  n.feedback = "";
}

const FIELD_LABELS = {
  item: "素材",
  asset: "素材",
  ref_id: "参考",
  priority: "优先级",
  usage: "用途",
  purpose: "用途",
  available_details: "已有细节",
  available_detail: "已有细节",
  restrictions: "限制",
  limit: "限制",
  prompt: "提示词",
  en_prompt: "提示词",
  description: "描述",
  scene: "场景",
  action: "动作",
  dialogue: "对白",
  id: "序号",
};

function formatPrepField(value, level = 0) {
  if (level > 6 || value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((x, i) => `${i + 1} · ${formatPrepField(x, level + 1)}`).join("\n\n");
  }
  if (typeof value === "object") {
    return Object.entries(value)
      .map(([k, x]) => `${Object.hasOwn(FIELD_LABELS, k) ? FIELD_LABELS[k] : k}　${formatPrepField(x, level + 1)}`)
      .join("\n");
  }
  return String(value);
}

export function decodePrep(n, rawText, inventoryOnly = false) {
  let parsed;
  try {
    parsed = jsonAnswer(rawText);
  } catch {}
  if (parsed && typeof parsed === "object") {
    if (Array.isArray(parsed.inventory) && !parsed.inventory.length) {
      parsed.inventory = "当前没有已识别的参考素材。";
    }
    if (Array.isArray(parsed.missing) && !parsed.missing.length) {
      parsed.missing = "当前无需补充素材。";
    }
  }
  if (
    !parsed ||
    (!inventoryOnly && !formatPrepField(parsed.script)) ||
    !formatPrepField(parsed.inventory) ||
    !formatPrepField(parsed.missing)
  ) {
    n.rawReply = rawText;
    throw Error("模型未按分类返回，已保留原回复，点击「查看原回复」查看");
  }
  n.inventory = formatPrepField(parsed.inventory);
  n.missing = formatPrepField(parsed.missing);
  delete n.rawReply;
  if (!inventoryOnly) setPrepResult(n, "script", formatPrepField(parsed.script));
  else n.prepTab = "missing";
}

export function rememberStoryboard(n, rawText) {
  const md = String(rawText || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const shots = parseShots(md);
  if (
    !shots.length ||
    shots.length > 8 ||
    shots.some(
      (s, i) =>
        s.prefix ||
        s.number !== i + 1 ||
        !s.text ||
        /^\s*(?:#|```)/m.test(s.text),
    )
  ) {
    n.rawReply = rawText;
    throw Error("分镜需从 1 连续编号，每镜有正文，最多 8 镜。原稿未改动，可查看原回复。");
  }
  delete n.rawReply;
  setPrepResult(n, "md", md);
  const audit = auditShots({
    shots,
    cast: parseCast(n.cast),
    scenes: parseScenes(n.scenes),
    sceneId: n.sceneId,
  });
  n.audit = { ...audit.summary, issues: audit.issues };
}

export function parseBeats(source = "") {
  const md = String(source || "")
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const logline = (md.match(/^主线\s*[:：]\s*(.+)$/m) || [, ""])[1].trim();
  const beats = [];
  let act = 0;
  for (const line of md.split(/\r?\n/)) {
    const heading = line.match(/^#{1,6}\s*第\s*([一二三四五六七八九十\d]+)\s*幕/);
    if (heading) {
      act = shotNumber(heading[1]) || act;
      continue;
    }
    const m = line.match(
      /^[ \t]*(?:[-*][ \t]+)?(\d+)[ \t]*[-－—][ \t]*(\d+)[ \t]*[｜|][ \t]*(.+?)[ \t]*[｜|][ \t]*(\d+(?:\.\d+)?)[ \t]*秒?[ \t]*[｜|][ \t]*(.+?)[ \t]*$/,
    );
    if (!m) continue;
    beats.push({
      act: Number(m[1]) || act,
      beat: Number(m[2]),
      scene: m[3].trim(),
      seconds: Number(m[4]),
      text: m[5].trim(),
    });
  }
  const seconds = +beats.reduce((sum, b) => sum + b.seconds, 0).toFixed(1);
  return { logline, beats, seconds };
}

export function decodeOutline(n, rawText) {
  const parsed = parseBeats(rawText);
  if (!parsed.logline || !parsed.beats.length || parsed.beats.some((b) => !b.text || !(b.seconds > 0))) {
    n.rawReply = rawText;
    throw Error("大纲缺少主线或节拍。请按「- 1-1｜站台·夜｜38 秒｜列车进站，男人握紧车票」逐行书写。");
  }
  delete n.rawReply;
  n.outline = String(rawText || "").trim();
  n.outlineSeconds = parsed.seconds;
  n.prepTab = "outline";
  return parsed;
}

export function referenceList(n, getNode) {
  return (n.links || [])
    .map((id) => getNode(id))
    .filter(Boolean)
    .map((a) => ({
      id: a.id,
      path: a.path,
      note: n.notes?.[a.id] || "",
      kind:
        a.k === "text"
          ? "文本"
          : !a.path
            ? "未就绪"
            : isPic(a)
              ? "图片"
              : /\.(mp3|ogg|m4a|flac|wav)$/i.test(a.path)
                ? "音频"
                : "视频",
      text: a.k === "text" ? a.text : "",
      url: a.url,
    }));
}

export function prepRequest(n, getNode) {
  const refs = referenceList(n, getNode);
  const mediaRefs = refs.filter((r) => r.kind !== "文本");
  if (mediaRefs.some((r) => !r.path)) {
    throw Error("有参考节点未就绪，请先添加素材或断开连接");
  }
  const frameCount = mediaRefs.reduce(
    (sum, x) => sum + (x.kind === "视频" ? 3 : x.kind === "图片" ? 1 : 0),
    0,
  );
  if (frameCount > 12 || mediaRefs.length > 12) {
    throw Error("每次最多 12 份素材、12 张画面，每个视频占 3 张");
  }
  return {
    refs: mediaRefs.map((r) => ({
      path: r.path,
      note: `画布参考 ${refs.indexOf(r) + 1} · ${r.note || "综合参考"}`,
    })),
    extra: refs
      .map((r, i) => (r.kind === "文本" ? `参考 ${i + 1} 文本 · ${r.note}\n${r.text || ""}` : ""))
      .filter(Boolean)
      .join("\n"),
    count: frameCount,
  };
}

export function shotRecord(n, id, getNode) {
  return getNode(id) || n.targets?.find((t) => t.id === id);
}

export function childrenOf(n, getNode) {
  return (n.shots || [])
    .map((id) => shotRecord(n, id, getNode))
    .filter((s) => s && getNode(s.video));
}

const REF_BUDGET = 3;

function fileBase(path) {
  return String(path || "")
    .replaceAll("\\", "/")
    .split("/")
    .at(-1)
    .replace(/\.[^.]+$/, "");
}

// 把 carry 条目与角色卡/场景卡/备注对齐，得到 pickShotRefs 可用的显式名字。
function carriedRefs(storyNode, getNode, cast, scenes) {
  const refs = [];
  for (const id of storyNode.links || []) {
    const node = getNode(id);
    if (!isPic(node)) continue;
    const carry = normalizeCarry(storyNode.carry?.[id]);
    if (!carry) continue;
    const note = String(storyNode.notes?.[id] || "").trim();
    const hay = normalizeText(`${note} ${fileBase(node.path)}`);
    const ref = { id, carry, names: [] };
    if (carry.role === "角色") {
      ref.names = castNames(cast).filter((name) => hay.includes(normalizeText(name)));
      if (!ref.names.length && cast.length === 1) ref.names = [cast[0].name];
    } else if (carry.role === "场景") {
      const hit =
        scenes.find(
          (s) =>
            (s.id && hay.includes(normalizeText(s.id))) ||
            (s.place && hay.includes(normalizeText(s.place))),
        ) || (scenes.length === 1 ? scenes[0] : null);
      ref.sceneId = hit?.id || "";
      ref.place = hit?.place || "";
      ref.names = hit ? [hit.id, hit.place].filter(Boolean) : [];
    } else if (carry.role === "道具") {
      ref.names = [...new Set([note, ...note.split(/[、,，/／;；\s]+/)])].filter(Boolean);
    }
    refs.push(ref);
  }
  return refs;
}

export function createShotNodes(board, storyNode, getNode, idGen) {
  const source = shotSource(storyNode);
  const shots = parseShots(source);
  if (!shots.length) {
    throw Error("未识别到分镜，请每镜另起一行，例如「镜头 1：列车进站」，或点击「生成分镜」");
  }
  if (shots.length > 32) {
    throw Error(`一次最多拆 32 镜，当前有 ${shots.length} 镜，请分批拆分`);
  }
  const empty = shots.find((s) => !s.text);
  if (empty) {
    throw Error(`镜头 ${empty.number} 缺少内容，请在编号后或下一行写画面描述`);
  }
  const cast = parseCast(storyNode.cast);
  const scenes = parseScenes(storyNode.scenes);
  const carried = carriedRefs(storyNode, getNode, cast, scenes);
  const summary = {
    shots: shots.length,
    roles: { 角色: 0, 场景: 0, 道具: 0, 通用: 0 },
    truncated: 0,
    refs: 0,
    perShot: [],
  };
  storyNode.splitText = source;
  storyNode.shots = [];
  const existing = board.nodes.slice();
  const pairs = shots.map(({ number, text }) => {
    const s = createNode("text", 0, 0, [storyNode.id], idGen);
    const sceneId =
      storyNode.sceneId ||
      detectSceneId(scenes, text) ||
      (scenes.length === 1 ? scenes[0].id : "");
    const all = pickShotRefs({
      shot: text,
      sceneId,
      carry: storyNode.carry,
      refs: carried,
    });
    const picked = refBudget(all, REF_BUDGET);
    const v = createNode(
      "video",
      0,
      0,
      [s.id, ...picked.map((r) => r.id)],
      idGen,
    );
    const anchor =
      text.startsWith("【锚点】")
        ? ""
        : shotAnchorLine({ cast, scenes, shot: text, sceneId: storyNode.sceneId });
    s.text = anchor ? `${anchor}\n${text}` : text;
    s.anchor = Boolean(anchor);
    s.shot = "镜头 " + number;
    s.owner = storyNode.id;
    s.video = v.id;
    s.refs = picked.map((r) => r.id);
    s.sceneId = sceneId;
    const shotRoles = { 角色: 0, 场景: 0, 道具: 0, 通用: 0 };
    for (const ref of picked) {
      shotRoles[ref.role] = (shotRoles[ref.role] || 0) + 1;
      summary.roles[ref.role] = (summary.roles[ref.role] || 0) + 1;
    }
    const cut = all.length - picked.length;
    summary.truncated += cut;
    summary.refs += picked.length;
    summary.perShot.push({ roles: shotRoles, truncated: cut });
    v.owner = storyNode.id;
    storyNode.shots.push(s.id);
    board.nodes.push(s, v);
    return [s, v];
  });
  if (storyNode.chainMode) {
    pairs.forEach(([s, v], i) => {
      v.p.video_submode =
        i === 0 ? (s.refs.length ? "multiref" : "standard") : "fl2va";
    });
  }
  return { pairs, existing, summary };
}

export function placeShotPairs(storyNode, pairs, existing, measure) {
  const storyBox = measure(storyNode);
  const x = storyNode.x + storyBox.width + 110;
  const vx = x + Math.max(...pairs.map(([s]) => measure(s).width)) + 100;
  const right = vx + Math.max(...pairs.map(([, v]) => measure(v).width));
  const occupied = existing
    .filter((m) => m.x + measure(m).width + 40 > x && m.x < right + 40)
    .sort((a, b) => a.y - b.y);
  let y = storyNode.y;
  for (const [s, v] of pairs) {
    const sh = measure(s).height;
    const vh = measure(v).height;
    const h = Math.max(sh, vh);
    for (const m of occupied) {
      if (m.y >= y + h + 40) break;
      y = Math.max(y, m.y + measure(m).height + 40);
    }
    s.x = x;
    v.x = vx;
    s.y = y + (h - sh) / 2;
    v.y = y + (h - vh) / 2;
    y += h + 64;
  }
}

// 审片前把本镜锚点与规则检查交给模型，让「是否同一人 / 同一场景」有比对基准。
function reviewInstruction(n, shotText, number = 1) {
  const cast = parseCast(n.cast);
  const scenes = parseScenes(n.scenes);
  const anchor = shotAnchorLine({
    cast,
    scenes,
    shot: shotText,
    sceneId: n.sceneId,
  });
  const { issues } = auditShots({
    shots: [{ number, text: shotText }],
    cast,
    scenes,
    sceneId: n.sceneId,
  });
  return [
    '检查三张按时间排序的抽帧。返回 JSON {"status":"通过或返工或复用或待审","reason":"依据"}。不能确认则待审。',
    anchor ? `本镜锚点（比对是否同一人、同一场景）：${anchor}` : "",
    issues.length ? `规则检查：${issues.map(auditLine).join("；")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- Deep 9-Phase Supervised Batch Controller ----------

export class DirectorEngine {
  /**
   * Pure state machine coordinating manual story actions and 9-phase supervised batches.
   * All side-effects (AI calls, node runs, cut rendering, confirmations, view updates)
   * cross an explicit ports seam.
   */
  constructor(ports) {
    this.ports = ports;
    this.lock = null;
  }

  get isBusy() {
    return this.lock !== null;
  }

  stopActive(reason = "切换画布，已暂停托管") {
    if (this.lock?.n?.batch) {
      this.lock.stop = true;
      this.lock.controller?.abort();
      this.lock.n.note = reason;
    }
  }

  /**
   * Explicit event seam called by poll() when a node finishes.
   * Prevents poll() from mutating host.batch.phase directly.
   */
  onNodeCompleted(board, completedNode) {
    if (!completedNode?.managed) return false;
    const host = board.nodes.find((x) => x.batch?.output === completedNode.id);
    if (!host?.batch) return false;
    if (host.batch.phase === "video") {
      host.batch.phase = "review";
      return true;
    }
    if (host.batch.phase === "hd") {
      host.batch.phase = "reviewHD";
      return true;
    }
    return false;
  }

  isNodeInActiveBatch(board, nodeId) {
    return board.nodes.some(
      (s) =>
        s.batch &&
        s.batch.queue.some(
          (id) =>
            (board.nodes.find((t) => t.id === id) || s.targets?.find((x) => x.id === id))
              ?.video === nodeId,
        ),
    );
  }

  // 接镜：取上一镜尾帧 → 建 file 节点 → 放在 video.links 首位（images[0] 即首帧）。
  async attachChainFrame({ board, n, job, shot, video, getNode, p, label }) {
    const textId = shot.source || shot.id;
    const refs = (shot.refs || []).filter((id) => isPic(getNode(id)));
    const manual = (video.links || []).filter(
      (id) =>
        id !== textId &&
        !refs.includes(id) &&
        isPic(getNode(id)) &&
        getNode(id)?.msg !== "上一镜尾帧",
    );
    const fallback = (reason) => {
      video.links = [textId, ...refs, ...manual];
      video.p.video_submode = refs.length + manual.length ? "multiref" : "standard";
      const msg = `${reason}，已退回${refs.length + manual.length ? "多参考" : "标准模式"}`;
      p.setNote(n, `${label} ${msg}`);
      return msg;
    };
    const scene = (x) => normalizeText(x?.sceneId);
    const prevShot = job.index > 0 ? getNode(job.queue[job.index - 1]) : null;
    if (scene(shot) && scene(prevShot) && scene(shot) !== scene(prevShot)) {
      return fallback(`换场首镜（${shot.sceneId}）不继承上一镜尾帧`);
    }
    const prev = getNode(job.done.at(-1));
    if (!prev?.path || !prev.completed) {
      return fallback("上一镜未完成，无法取尾帧");
    }
    if (!p.extractFrame) {
      return fallback("未配置取帧接口");
    }
    let frame;
    try {
      frame = await p.extractFrame(prev.path, 0.98);
    } catch (e) {
      return fallback(`取尾帧失败（${e.message}）`);
    }
    if (!frame?.path) {
      return fallback("取尾帧失败（无输出）");
    }
    let node = board.nodes.find(
      (x) => x.k === "file" && x.path === frame.path && x.msg === "上一镜尾帧",
    );
    if (!node) {
      node = createNode("file", video.x - 180, video.y + 300, [], p.uid);
      board.nodes.push(node);
    }
    Object.assign(node, {
      path: frame.path,
      url: frame.url || node.url || "",
      msg: "上一镜尾帧",
    });
    video.links = [node.id, textId];
    video.p.video_submode = "fl2va";
    p.setNote(n, `${label} 已接上一镜尾帧作为首帧`);
    return "已接上一镜尾帧";
  }

  async execute(id, action, arg) {
    const p = this.ports;
    const board = p.getBoard();
    const getNode = (x) => board.nodes.find((o) => o.id === x);
    const n = getNode(id);
    if (!n) return;

    if (action === "end") {
      if (this.lock?.n === n) {
        this.lock.stop = true;
        this.lock.userEnded = true;
        this.lock.controller?.abort();
      }
      n.auditLog = n.batch?.audit;
      delete n.batch;
      p.setNote(n, "已结束托管。已提交的任务可在生成节点单独停止。");
      p.draw();
      return;
    }
    if (this.lock) {
      p.toast("已有创作任务，请等待或结束托管");
      return;
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const lock = (this.lock = { n, board, controller });
    const check = () => {
      if (lock.stop || p.getBoard() !== lock.board || getNode(id) !== n) {
        throw Error("托管已中止，未继续提交");
      }
    };
    const ai = async (instruction, text, path, stage) => {
      p.setNote(n, "正在等待模型…");
      const reply = await p.askDirector(
        stage ? storyInstruction(stage, instruction) : instruction,
        text,
        path,
        stage ? n : null,
        action === "split",
        lock.controller?.signal,
      );
      check();
      return reply;
    };

    try {
      const brief = () => prepBrief(n);
      const plan = (stage, instruction) => ai(instruction, brief(), null, stage);
      const budget = planLongVideo({
        targetSeconds: n.targetSeconds ?? (Number(n.targetMinutes) * 60 || undefined),
        shotSeconds: n.shotSeconds,
      });
      const boardTask = () => STORYBOARD_FORMAT + storyboardBudgetClause(budget);

      if (n.batch && !["continue", "end", "download"].includes(action)) {
        throw Error("请先结束现有托管，再修改计划");
      }

      if (["ask", "outline", "draft", "inventory", "revise", "board"].includes(action)) {
        if (!brief() && !n.links.length) throw Error("先写创意或接入参考");
        const reviseBoard = action === "revise" && n.prepTab === "md" && n.md;
        const prompts = {
          ask: "结合参考素材和现有问答，仅提出最多三个尚未明确的中文问题。",
          outline:
            OUTLINE_FORMAT +
            (budget ? "\n全片规划（节拍秒数之和应接近目标总长）：" + storyboardBriefing(budget) : ""),
          draft: "结合创意写剧本，核对仍缺少的素材。" + PREP_INSTRUCTION,
          inventory: "核对素材，不要改写现有剧本，script 可留空。" + PREP_INSTRUCTION,
          revise: reviseBoard
            ? "按最新意见修改分镜。" + boardTask()
            : "按最新意见修改剧本，同步检查所需素材。" + PREP_INSTRUCTION,
          board: boardTask(),
        };
        const reply = await plan(reviseBoard ? "board" : action, prompts[action]);
        if (action === "ask") {
          n.questions = [n.questions, n.feedback, reply].filter(Boolean).join("\n");
          n.feedback = "";
          n.prepTab = "questions";
        } else if (action === "outline") {
          decodeOutline(n, reply);
        } else if (action === "board" || reviseBoard) {
          rememberStoryboard(n, reply);
        } else {
          decodePrep(n, reply, action === "inventory");
        }
        p.setNote(
          n,
          action === "board" || reviseBoard
            ? "已保存分镜，剧本仍保留。"
            : action === "ask"
              ? "在意见框回答后，可继续追问或写剧本。"
              : action === "outline"
                ? `已保存分幕大纲 · 节拍合计 ${n.outlineSeconds} 秒。`
                : "已分类整理，请核对已有素材与待生成清单。",
        );
        p.draw();
        return;
      }

      if (action === "download") {
        p.downloadMarkdown(n, prepExport(n));
        return;
      }
      if (action === "scene") {
        p.createSceneFromBrief(brief());
        return;
      }
      if (action === "layout") {
        const boxes = jsonAnswer(
          await ai(
            "将场景抽象为最多20个长方体，中心在原点附近，范围正负5米。仅输出 JSON 二维数组 [[x,y,z,宽,深,高],...]，尺寸为正数，z向上。",
            n.idea || "街道",
          ),
        );
        if (!validateSceneBoxes(boxes)) {
          throw Error("模型没有返回有效场景");
        }
        n.boxes = boxes;
        p.setNote(n, "草模已更新，拖动滑块旋转查看");
        p.draw();
        return;
      }
      if (action === "blend") {
        p.setNote(n, "Blender 正在创建场景…");
        const res = await p.exportScene(n);
        check();
        p.setNote(n, "已保存 " + res.file);
        return;
      }
      if (action === "split") {
        if (!shotSource(n)) {
          if (!n.script?.trim() && !n.idea?.trim() && !n.links.length) {
            throw Error("先写剧本或创意，或在「分镜」页输入「镜头 1：画面描述」");
          }
          rememberStoryboard(n, await plan("board", boardTask()));
        }
        const summary = p.splitShots(n) || {};
        const first = getNode(n.shots[0]);
        p.focusNodes([n.id], [n, first, getNode(first.video)].filter(Boolean));
        const firstShot = summary.perShot?.[0] || {};
        const roles = firstShot.roles || {};
        p.setNote(
          n,
          `已创建 ${n.shots.length} 个新镜头，旧节点保留。本镜参考：角色 ${roles["角色"] || 0}、场景 ${roles["场景"] || 0}，按 ${REF_BUDGET} 张预算截断 ${firstShot.truncated || 0} 张。勾选后可托管。${summary.voice?.note ? " " + summary.voice.note : ""}`,
        );
        return;
      }
      if (action === "suggest") {
        await p.suggestCutEdits(n, ai);
        return;
      }
      if (action === "render") {
        const host = board.nodes.find((x) => x.batch?.cut === id);
        if (host) throw Error("请使用托管栏的批准导出，避免重复合成");
        await p.renderCut(n, check);
        return;
      }
      if (action === "single") {
        const s = shotRecord(n, arg, getNode);
        const v = getNode(s?.video);
        if (!v) {
          p.toast("生成节点已删除");
          return;
        }
        p.jump(v);
        await p.runNode(v.id);
        return;
      }

      if (action === "auto") {
        if (p.hasAnyBatchOrJob()) {
          throw Error("请先结束其他批次或等待当前任务完成");
        }
        const existingShots = childrenOf(n, getNode);
        if (!brief() && !existingShots.length && !n.links.length) {
          throw Error("请先写创意或导入分镜");
        }
        const selectedShots = existingShots.filter((s) => !s.skip);
        if (n.shots?.length && !selectedShots.length) {
          throw Error("请勾选至少一个镜头");
        }
        if (
          !p.confirm(
            "启动本次托管？" +
              (selectedShots.length
                ? `将依次重新生成 ${selectedShots.length} 镜`
                : "将根据创意生成最多 8 镜") +
              (n.hd ? "，并进行超分" : "") +
              "。请保持此画布打开，模型调用和生成可能消耗较长时间。",
          )
        ) {
          return;
        }
        if (
          n.shots?.length &&
          shotSource(n) &&
          n.splitText !== shotSource(n) &&
          !p.confirm(
            "分镜文稿已有改动，本次仍以画布上的镜头节点为准。继续吗？如需使用新稿请先重新拆分。",
          )
        ) {
          return;
        }
        n.batch = {
          phase: selectedShots.length ? "video" : n.md || n.script ? "board" : "script",
          queue: selectedShots.map((s) => s.id),
          index: 0,
          done: [],
          audit: [],
          hd: n.hd,
          review: n.reviewAI,
          shotGate: n.shotGate ?? true,
          cutGate: n.cutGate ?? true,
        };
        p.draw();
      }

      const job = n.batch;
      if (!job) throw Error("尚未启动托管");
      if (action === "continue" && p.hasRunningJobs()) {
        throw Error("请等待当前任务完成再继续");
      }

      const pause = (msg) => {
        job.wait = msg;
        p.setNote(n, msg);
        p.draw();
        if (job.phase === "next" || job.phase === "hd") p.jump(getNode(job.output));
        else if (job.phase !== "export") p.jump(n);
      };

      const sleepMs = p.pollIntervalMs ?? 850;
      const runStageNode = async (v) => {
        if (!v || v.job || v.submissionId || v.busy) throw Error("节点不可用，请检查任务");
        v.completed = false;
        v.managed = true;
        try {
          await p.runNode(v.id);
          check();
          if (!v.job && !v.completed) throw Error(v.msg || "任务未提交");
          while (v.job) {
            await p.sleep(sleepMs, lock.controller?.signal);
            check();
            if (getNode(v.id) !== v) throw Error("生成节点已变化");
          }
          if (!v.completed || !v.path) throw Error(v.msg || "未获得视频");
        } finally {
          if (!v.job && !v.submissionId) delete v.managed;
        }
      };

      if (job.selecting) {
        const ids = childrenOf(n, getNode)
          .filter((s) => !s.skip)
          .map((s) => s.id);
        if (!ids.length) throw Error("请选择镜头");
        job.queue = ids;
        delete job.selecting;
      }
      delete job.wait;

      while (n.batch === job) {
        check();
        if (job.phase === "script") {
          decodePrep(n, await plan("draft", PREP_INSTRUCTION), false);
          job.phase = "board";
          p.draw();
          if (n.scriptGate ?? true) {
            return pause("请审阅剧本，可直接编辑，批准后生成分镜");
          }
        } else if (job.phase === "board") {
          if (!shotSource(n)) rememberStoryboard(n, await plan("board", boardTask()));
          if (parseShots(shotSource(n)).length > 8) {
            throw Error("自动拆分超过 8 镜，请改为手动拆分后勾选");
          }
          p.splitShots(n);
          job.queue = [...n.shots];
          job.phase = "video";
          if (n.scriptGate ?? true) {
            job.selecting = true;
            return pause("分镜已拆好。检查、勾选并调整顺序后批准。");
          }
        } else if (job.phase === "edit") {
          const cut = createNode(
            "cut",
            Math.max(...board.nodes.map((a) => a.x)) + 560,
            n.y,
            [...job.done],
            p.uid,
          );
          board.nodes.push(cut);
          job.cut = cut.id;
          job.phase = "export";
          p.draw();
          if (job.cutGate) {
            p.jump(cut);
            return pause("剪辑台已就绪，可修改顺序和入出点。返回创作节点批准导出。");
          }
        } else if (job.phase === "export") {
          const cut = getNode(job.cut);
          if (!cut) throw Error("剪辑节点已删除");
          await p.renderCut(cut, check);
          n.auditLog = job.audit;
          delete n.batch;
          p.setNote(n, "成片已导出 · " + cut.path);
          p.draw();
          p.jump(cut);
          return;
        } else {
          const s = shotRecord(n, job.queue[job.index], getNode);
          const v = getNode(s?.video);
          if (!v || v.k !== "video" || !v.links.includes(s.source || s.id)) {
            throw Error("镜头或视频节点已更改，请重新选择");
          }
          const label = `${s.shot} · ${job.index + 1}/${job.queue.length}`;
          if (job.phase === "video") {
            job.output = v.id;
            if (n.chainMode) {
              const manual = v.links.filter(
                (id) =>
                  id !== (s.source || s.id) &&
                  !(s.refs || []).includes(id) &&
                  isPic(getNode(id)),
              );
              if (job.index > 0) {
                const chainMsg = await this.attachChainFrame({
                  board,
                  n,
                  job,
                  shot: s,
                  video: v,
                  getNode,
                  p,
                  label,
                });
                check();
                p.setNote(n, `${label} 正在生成 · ${chainMsg}`);
              } else {
                if (!manual.length) {
                  v.p.video_submode = (s.refs || []).length ? "multiref" : "standard";
                }
                p.setNote(n, label + " 正在生成");
              }
            } else {
              p.setNote(n, label + " 正在生成");
            }
            await runStageNode(v);
            job.output = v.id;
            job.phase = "review";
          } else if (job.phase === "review" || job.phase === "reviewHD") {
            const target = getNode(job.output);
            if (!target || !target.path) {
              throw Error("产出节点已删除或缺少视频文件，请重新生成该镜头");
            }
            const beforeHD = job.phase === "review" && job.hd;
            let verdict = null;
            if (job.review) {
              try {
                const shotText =
                  v.last?.prompt || getNode(s.source || s.id)?.text || "检查画面";
                const r = jsonAnswer(
                  await ai(
                    reviewInstruction(
                      n,
                      shotText,
                      Number(String(s.shot || "").match(/\d+/)?.[0]) || 1,
                    ),
                    shotText,
                    target.path,
                  ),
                );
                if (typeof r.reason !== "string" || !r.reason.trim()) throw Error("缺少意见");
                verdict = r;
              } catch (e) {
                check();
                verdict = { status: "待审", reason: e.message };
              }
              target.audit = `${verdict.status} · ${verdict.reason}`;
              setTakeVerdict(target, target.take, verdict.status);
              job.audit.push(`${label} ${target.audit}`);
              target.msg = target.audit;
              p.updateNodeStatus(target);
            }
            job.phase = beforeHD ? "hd" : "next";
            if (job.shotGate || target.gate || (verdict && verdict.status !== "通过")) {
              return pause(
                `${label} 请检查${target.k === "seedvr" ? "超分" : "视频"}。${verdict ? target.audit : ""} 可手动重做，批准后继续。`,
              );
            }
          } else if (job.phase === "hd") {
            let hd = board.nodes.find(
              (x) => x.k === "seedvr" && x.links.length === 1 && x.links[0] === v.id,
            );
            if (!hd) {
              hd = createNode("seedvr", v.x + 490, v.y, [v.id], p.uid);
              board.nodes.push(hd);
              p.draw();
            }
            job.output = hd.id;
            p.setNote(n, label + " 正在超分");
            await runStageNode(hd);
            job.output = hd.id;
            job.phase = "reviewHD";
          } else if (job.phase === "next") {
            const t = getNode(job.output);
            if (!t?.path || t.job || !t.completed) throw Error("请先完成该镜头");
            job.done.push(job.output);
            job.index++;
            job.phase = job.index === job.queue.length ? "edit" : "video";
          } else {
            throw Error("请结束旧批次并重试");
          }
        }
        p.save();
      }
    } catch (e) {
      if (getNode(id) === n && !lock.stop) {
        p.setNote(n, (action === "split" ? "未拆分 · " : "已暂停 · ") + e.message);
        p.draw();
      }
      if (!lock.userEnded) p.toast(e.message);
    } finally {
      if (this.lock === lock) this.lock = null;
      p.monitorBatch();
      p.lines();
    }
  }
}
