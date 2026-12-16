// Pure anti-AI-slop rules and the six-part prompt contract. No DOM, no deps.
// Levels: only generation-breaking problems are `error`; style advice stays `warn`.

export const SLOP_CODES = {
  DASH: "SLOP_DASH",
  TRIAD: "SLOP_TRIAD",
  ABSTRACT: "SLOP_ABSTRACT",
  EMOTION: "SLOP_EMOTION",
  SIMILE: "SLOP_SIMILE",
  ADVERB: "SLOP_ADVERB",
  VAGUE: "SLOP_VAGUE",
  ENDING: "SLOP_ENDING",
  DIALOGUE: "SLOP_DIALOGUE",
  NEG_PROMPT: "SLOP_NEG_PROMPT",
  HYPE: "SLOP_HYPE",
  LONG_PROMPT: "SLOP_LONG_PROMPT",
  MULTI_CAM: "SLOP_MULTI_CAM",
  NO_SIZE: "SLOP_NO_SIZE",
};

const ERROR_CODES = new Set([
  SLOP_CODES.NEG_PROMPT,
  SLOP_CODES.HYPE,
  SLOP_CODES.LONG_PROMPT,
  SLOP_CODES.MULTI_CAM,
]);

export const SLOP_WORDS = {
  simile: ["仿佛", "似乎", "宛如", "犹如"],
  adverb: ["缓缓", "静静", "默默", "深深地", "瞬间", "刹那"],
  vague: ["许多", "无数", "各种", "一些"],
  emotion: ["愤怒", "悲伤", "恐惧", "委屈", "心疼", "孤独", "绝望", "欣慰"],
  abstract: ["空气", "时间", "沉默", "孤独", "气氛", "命运"],
  abstractVerb: ["凝固", "静止", "弥漫", "笼罩", "蔓延"],
  ending: ["终于明白", "才懂", "原来", "意义", "救赎", "温暖"],
  hype: [
    "电影感",
    "大片感",
    "质感",
    "氛围感",
    "超清",
    "8k",
    "杰作",
    "cinematic",
    "masterpiece",
    "ultra detailed",
    "hyper-realistic",
    "award-winning",
    "breathtaking",
    "epic",
    "beautiful",
    "high quality",
  ],
  negPrompt: ["no ", "not ", "without ", "avoid ", "不要出现", "不要有"],
  negPromptHead: ["不要", "避免", "没有"],
  camera: [
    "推镜",
    "拉镜",
    "摇镜",
    "移镜",
    "跟拍",
    "升降",
    "环绕",
    "手持",
    "pan",
    "tilt",
    "dolly",
    "zoom",
    "tracking",
    "orbit",
    "crane",
    "handheld",
  ],
  cameraCtx: ["镜头", "机位", "画面"],
  size: [
    "远景",
    "全景",
    "中景",
    "近景",
    "特写",
    "大特写",
    "过肩",
    "插入",
    "空镜",
    "wide",
    "medium",
    "close-up",
    "close up",
    "extreme close",
    "over-the-shoulder",
    "ots",
    "insert",
    "cutaway",
  ],
};

const CJK = /[\u3400-\u9fff]/;
const CJK_ALL = /[\u3400-\u9fff]/g;

export const SIX_PART_KEYS = Object.freeze([
  "subject_definitions",
  "summary",
  "retention_analysis",
  "detailed_description",
  "overall_soundscape",
  "non_diegetic_music",
]);

const RETENTION_VALUES = new Set(["fully_preserved", "partially_preserved", "reference"]);

function asText(value) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function cjkCount(text) {
  return (asText(text).match(CJK_ALL) || []).length;
}

export function textLang(text) {
  const src = asText(text);
  const cjk = cjkCount(src);
  const latin = (src.match(/[A-Za-z]+/g) || []).length;
  return cjk > latin ? "zh" : "en";
}

function countWords(text) {
  return (asText(text).match(/[A-Za-z][A-Za-z'-]*/g) || []).length;
}

function sentences(text) {
  return asText(text)
    .split(/[\n。！？!?]+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function paragraphs(text) {
  return asText(text)
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

function firstTwo(line) {
  return [...line.replace(/^[>*\-#\s]+/, "")].slice(0, 2).join("");
}

function issue(code, message, evidence = "") {
  return {
    code,
    level: ERROR_CODES.has(code) ? "error" : "warn",
    message,
    evidence: asText(evidence),
  };
}

function hitsOf(src, words, { word = true } = {}) {
  const lower = src.toLowerCase();
  return words.filter((w) => (word ? lower.includes(w.toLowerCase()) : src.includes(w)));
}

/**
 * Rule-based lint for Chinese/English prompts.
 * Returns `{code, level, message, evidence}` items; `error` blocks generation,
 * `warn` is advice and must never block the user.
 * @param {string} text
 * @param {{ lang?: "zh" | "en", mode?: "prompt" | "prose" }} [options]
 */
export function lintSlop(text, options = {}) {
  const { lang, mode = "prompt" } = options;
  const src = asText(text).trim();
  if (!src) return [];
  const language = lang || textLang(src);
  // Prose (scripts, notes) skips prompt-only rules; style rules always apply.
  const isPrompt = mode !== "prose";
  const issues = [];

  if (src.includes("——")) issues.push(issue(SLOP_CODES.DASH, "不用破折号补充解释", "——"));

  let run = 1;
  for (const block of paragraphs(src)) {
    const list = sentences(block);
    run = 1;
    for (let i = 1; i < list.length; i++) {
      const prev = firstTwo(list[i - 1]);
      run = prev && prev === firstTwo(list[i]) ? run + 1 : 1;
      if (run >= 3) {
        issues.push(issue(SLOP_CODES.TRIAD, "连续三句同字开头，像模板", list.slice(i - 2, i + 1).join(" / ")));
        break;
      }
    }
  }

  for (const noun of SLOP_WORDS.abstract) {
    const at = src.indexOf(noun);
    if (at < 0) continue;
    const tail = src.slice(at + noun.length, at + noun.length + 8);
    const verb = SLOP_WORDS.abstractVerb.find((w) => tail.includes(w));
    if (verb) {
      issues.push(issue(SLOP_CODES.ABSTRACT, `「${noun}${verb}」是抽象主语，换成能拍的物体`, noun + verb));
      break;
    }
  }

  for (const lead of ["感到", "心里", "内心", "心中"]) {
    const at = src.indexOf(lead);
    if (at < 0) continue;
    const tail = src.slice(at + lead.length, at + lead.length + 6);
    const emotion = SLOP_WORDS.emotion.find((w) => tail.includes(w));
    if (emotion) {
      issues.push(issue(SLOP_CODES.EMOTION, "不直写情绪名，改写身体动作", lead + emotion));
      break;
    }
  }

  const simile = hitsOf(src, SLOP_WORDS.simile);
  if (simile.length > 1) {
    issues.push(issue(SLOP_CODES.SIMILE, `「仿佛/似乎」类词用了 ${simile.length} 次`, simile.join("、")));
  }

  const adverb = hitsOf(src, SLOP_WORDS.adverb);
  if (adverb.length > 1) {
    issues.push(issue(SLOP_CODES.ADVERB, `「缓缓/静静」类词用了 ${adverb.length} 次`, adverb.join("、")));
  }

  const vague = hitsOf(src, SLOP_WORDS.vague);
  if (vague.length) {
    issues.push(issue(SLOP_CODES.VAGUE, "数量写具体，不用模糊量词", vague.join("、")));
  }

  const tail = sentences(src).slice(-2).join(" ");
  const ending = hitsOf(tail, SLOP_WORDS.ending);
  if (ending.length) {
    issues.push(issue(SLOP_CODES.ENDING, "结尾不升华，最后一句写画面", ending.join("、")));
  }

  for (const line of src.split(/\n+/)) {
    if (!/[：:]/.test(line)) continue;
    if (!/(因为|所以|其实|毕竟)/.test(line)) continue;
    if (!/(我|你)/.test(line)) continue;
    issues.push(issue(SLOP_CODES.DIALOGUE, "台词不解释动机", line.trim().slice(0, 40)));
    break;
  }

  if (isPrompt) {
    // Chinese negation only counts at the head of a sentence, so 「没有回头」 is safe.
    const negEn = /(^|[^A-Za-z])(no|not|without|avoid)\s+[A-Za-z]/i.test(src);
    const negZh =
      SLOP_WORDS.negPromptHead.some((w) => new RegExp(`(^|[。！？!?\\n])${w}`).test(src)) ||
      /(不要出现|不要有)/.test(src);
    if (negEn || negZh) {
      issues.push(
        issue(
          SLOP_CODES.NEG_PROMPT,
          "画面提示词不写否定句",
          negEn ? src.match(/(no|not|without|avoid)\s+\w+/i)?.[0] || "" : "不要/避免",
        ),
      );
    }

    const hype = hitsOf(src, SLOP_WORDS.hype);
    if (hype.length) {
      issues.push(issue(SLOP_CODES.HYPE, "堆词没有画面信息，删掉", hype.join("、")));
    }

    const long = language === "zh" ? cjkCount(src) > 160 : countWords(src) > 60;
    if (long) {
      issues.push(
        issue(
          SLOP_CODES.LONG_PROMPT,
          language === "zh"
            ? `中文提示词 ${cjkCount(src)} 字，超过 160 字`
            : `英文提示词 ${countWords(src)} 词，超过 60 词`,
          String(language === "zh" ? cjkCount(src) : countWords(src)),
        ),
      );
    }

    const cameras = cameraHits(src);
    if (cameras.length >= 2) {
      issues.push(issue(SLOP_CODES.MULTI_CAM, "一镜一次运镜，运镜词过多", cameras.join("、")));
    }

    if (!hitsOf(src, SLOP_WORDS.size).length) {
      issues.push(issue(SLOP_CODES.NO_SIZE, "没写景别", ""));
    }
  }

  return issues;
}

// Chinese single-character moves only count next to a camera word, so 「推门」 is safe.
function cameraHits(src) {
  const lower = src.toLowerCase();
  const found = new Set(SLOP_WORDS.camera.filter((w) => lower.includes(w.toLowerCase())));
  for (const move of ["推", "拉", "摇"]) {
    const re = new RegExp(move, "g");
    for (const match of src.matchAll(re)) {
      const from = Math.max(0, match.index - 6);
      const window = src.slice(from, match.index + 1 + 6);
      if (SLOP_WORDS.cameraCtx.some((w) => window.includes(w))) found.add(move + "镜");
    }
  }
  return [...found];
}

export function slopSummary(issues = []) {
  return {
    errors: issues.filter((i) => i.level === "error").length,
    warnings: issues.filter((i) => i.level === "warn").length,
  };
}

// ---------- Six-part contract ----------

function sixPartValues(text) {
  const src = asText(text).replace(/\r\n/g, "\n");
  const parts = {};
  const order = [];
  let key = "";
  for (const line of src.split("\n")) {
    const match = line.match(/^([a-z_]+):[ \t]*(.*)$/);
    if (match && SIX_PART_KEYS.includes(match[1])) {
      key = match[1];
      if (!order.includes(key)) order.push(key);
      parts[key] = match[2] ? [match[2]] : [];
      continue;
    }
    if (key) parts[key].push(line);
  }
  const values = {};
  for (const name of Object.keys(parts)) values[name] = parts[name].join("\n").trim();
  return { values, order };
}

export function splitSixPart(text) {
  const { values } = sixPartValues(text);
  return values;
}

export function checkSixPart(text, { images = 0, shots = 1, entities = [] } = {}) {
  const src = asText(text);
  const { values, order } = sixPartValues(src);
  const issues = [];
  const push = (code, message, evidence = "") => issues.push({ code, level: "error", message, evidence: asText(evidence) });

  const missing = SIX_PART_KEYS.filter((key) => !(key in values));
  if (missing.length) push("MISSING", `缺少字段：${missing.join("、")}`, missing.join("、"));

  const expected = SIX_PART_KEYS.filter((key) => key in values);
  if (order.join(",") !== expected.join(",")) {
    push("ORDER", "六段顺序不对", order.join(" → "));
  }

  const empty = SIX_PART_KEYS.filter((key) => key in values && !values[key]);
  if (empty.length) push("EMPTY", `字段内容为空：${empty.join("、")}`, empty.join("、"));

  const subjects = (values.subject_definitions?.match(/<Subject\s+\d+>/gi) || []).length;
  const pictures = (values.subject_definitions?.match(/<Picture\s+\d+>/gi) || []).length;
  const placeholders = values.subject_definitions === "N/A";
  if (images > 0 && (subjects !== images || pictures !== images)) {
    push("SUBJECT_MISMATCH", `主体 ${subjects} 条、图像 ${pictures} 条，实际 ${images} 张图`, `${subjects}/${pictures}/${images}`);
  }
  if (images === 0 && !placeholders && (subjects || pictures)) {
    push("SUBJECT_MISMATCH", "没有参考图时应写 N/A", `主体 ${subjects} 条、图像 ${pictures} 条`);
  }

  const retention = (values.retention_analysis || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of retention) {
    if (line === "N/A") continue;
    const value = line.split(/[:：]/).slice(1).join(":").trim();
    if (!RETENTION_VALUES.has(value)) {
      push("RETENTION_INVALID", "保留级别只能是三个枚举值", line);
      break;
    }
  }

  const shotMarks = (values.detailed_description?.match(/\[Shot\s+\d+\]/gi) || []).length;
  if (shotMarks !== shots) {
    push("SHOT_COUNT", `[Shot] 数量 ${shotMarks} 与原文 ${shots} 镜不一致`, `${shotMarks}/${shots}`);
  }

  const body = [values.summary, values.detailed_description].join("\n");
  const lost = (Array.isArray(entities) ? entities : [])
    .map((word) => asText(word).trim())
    .filter((word) => word && !body.includes(word) && !coversOriginal(word, body, 0.5).ok);
  if (lost.length) push("ENTITY_LOST", `丢了原文内容：${lost.join("、")}`, lost.join("、"));

  return { ok: issues.length === 0, issues, parts: values };
}

/** Split the original prompt into comparable fragments (no POS tagging). */
export function promptEntities(text, max = 30) {
  const src = asText(text);
  const seen = new Set();
  const out = [];
  for (const raw of src.split(/[，。；、！？,.;!?\n\r\t（）()【】[\]「」“”"]+/)) {
    const word = raw.trim();
    if (word.length < 2) continue;
    if (seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * How much of the original survives, by CJK 2-gram overlap. Chinese segmentation
 * is unreliable, so this is a lenient 「宁可漏判」 approximation.
 */
export function coversOriginal(original, body, floor = 0.6) {
  const compact = asText(original)
    .replace(/[^\u3400-\u9fffA-Za-z0-9]/g, "")
    .slice(0, 2000);
  const grams = new Set();
  for (let i = 0; i < compact.length - 1; i++) grams.add(compact.slice(i, i + 2));
  if (!grams.size) return { ok: true, ratio: 1, missing: [] };
  const target = asText(body);
  const missing = [...grams].filter((gram) => !target.includes(gram));
  const ratio = 1 - missing.length / grams.size;
  return { ok: ratio >= floor, ratio, missing };
}

/** Proper nouns a rewrite must not invent: quoted terms and ASCII identifiers. */
export function inventedTerms(original, rewritten) {
  const base = asText(original);
  const text = asText(rewritten).replace(/<\/?Picture\s+\d+>|<\/?Subject\s+\d+>/gi, " ");
  const lower = base.toLowerCase();
  const found = new Set();
  for (const match of text.matchAll(/[「『“"《]([^」』”"》]{2,20})[」』”"》]/g)) {
    const term = match[1].trim();
    if (term && !base.includes(term)) found.add(term);
  }
  for (const match of text.matchAll(/[A-Za-z][A-Za-z0-9_-]{2,}/g)) {
    const term = match[0];
    if (!lower.includes(term.toLowerCase())) found.add(term);
  }
  return [...found];
}

export function looksEnglish(text) {
  const src = asText(text);
  return cjkCount(src) < 5 && (src.match(/[A-Za-z]{3,}/g) || []).length >= 8;
}

export function isCjkText(text) {
  return CJK.test(asText(text));
}
