// 剧本结构第一版：场 → 元素块。只处理剧本层，镜头仍留在分镜层。
// 这里保持纯数据与纯函数，视图层负责渲染，story.script 仍作为兼容的纯文本出口。

export const SCRIPT_BLOCK_TYPES = ["character", "environment", "action", "dialogue", "sound", "transition", "text", "free"];

export const SCRIPT_BLOCK_LABELS = {
  character: "人物",
  environment: "环境",
  action: "动作",
  dialogue: "对白",
  sound: "声音",
  transition: "转场",
  text: "文字",
  free: "原文",
};

export const SCRIPT_LANGUAGES = {
  "": "未标",
  zh: "中文",
  en: "英文",
  mixed: "中英",
};

export const TRANSITION_NOTICE = "转场只能放在场尾，已自动移到最后";

const CJK = /[\u3400-\u9fff]/;
const LATIN = /[A-Za-z]/;

const SCENE_TAGGED =
  /^\s*(?:#{1,6}\s*)?场(?:景)?\s*(?:#|第)?\s*(\d{1,3}|[一二三四五六七八九十]{1,3})\s*(?:[｜|:：]\s*(.*?))?\s*$/i;
const SCENE_PIPE =
  /^\s*(?:#{1,6}\s*)?(\d{1,3}|[一二三四五六七八九十]{1,3})\s*[｜|]\s*(.+)$/;
const SCENE_HINT = /内景|外景|内外景|日景|夜景|清晨|黄昏|白天|夜晚|深夜|INT\.?|EXT\.?/i;

const SPACE_WORD = /^(?:内景|外景|内外景|内|外|INT\.?|EXT\.?|INT\/EXT)$/i;
const TIME_WORD =
  /^(?:日|夜|日景|夜景|晨|清晨|早晨|白天|中午|下午|黄昏|傍晚|深夜|午夜|凌晨|黎明|DAY|NIGHT|DAWN|DUSK|MORNING|EVENING|AFTERNOON)$/i;

const SCENE_META_LINE = /^(地点|场景|场地|时间|时段|内外景|景别|摘要|概要)\s*[:：]\s*(.+)$/;
const DURATION_LINE = /^(?:时长|起止|片长|秒数)\s*[:：]/;
const DURATION_TOKEN = /^\d+(?:\.\d+)?\s*(?:[-~–—至]\s*\d+(?:\.\d+)?)?\s*秒?$/;

const TRANSITION_HEAD =
  /^(?:转场|切至|切到|淡出|淡入|叠化|硬切|黑场|闪白|划像|FADE(?:\s*(?:IN|OUT|TO))?|CUT(?:\s*TO)?|DISSOLVE|TRANSITION)/i;
const SOUND_LINE = /^(?:音效|环境声|环境音|声音|音乐|配乐|SFX|SOUND(?:\s*EFFECT)?|MUSIC|BGM)\s*[:：]\s*(.+)$/i;
const SUBTITLE_LINE = /^(?:字幕|SUBTITLE)\s*[:：]\s*(.+)$/i;
const TEXT_LINE = /^(?:屏幕文字|画面文字|标题|文字|TEXT|TITLE)\s*[:：]\s*(.+)$/i;
const ACTION_LINE = /^(?:动作)\s*[:：]\s*(.+)$/;
const ACTION_MARK = /^[△▲]\s*(.+)$/;
const DIALOGUE_LINE =
  /^([^：:。！？!?，,；;\n]{1,24}?)\s*(?:[（(]([^）)]{0,24})[）)])?\s*[:：]\s*(.+)$/;
const META_SPEAKER =
  /^(?:主线|梗概|大纲|简介|片名|剧名|标题|总长|时长|起止|场次|镜头|景别|素材|参考|状态|模式|备注|说明|提示|地点|时间|摘要|内外景|人物|角色)$/;
const META_LINE_START =
  /^(?:\||#|>|```|注[:：]|备注[:：]|说明[:：]|提示[:：]|主线[:：]|梗概[:：]|大纲[:：]|简介[:：]|片名[:：]|标题[:：])/;

function str(value) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

export function detectLanguage(text) {
  const value = str(text);
  const cjk = CJK.test(value);
  const latin = LATIN.test(value);
  if (cjk && latin) return "mixed";
  if (cjk) return "zh";
  if (latin) return "en";
  return "";
}

export function normalizeBlock(block = {}) {
  return {
    type: SCRIPT_BLOCK_TYPES.includes(block.type) ? block.type : "free",
    content: str(block.content),
    lang: Object.hasOwn(SCRIPT_LANGUAGES, block.lang) ? block.lang : "",
    speaker: str(block.speaker),
    emotion: str(block.emotion),
    note: str(block.note),
  };
}

export function normalizeScene(scene = {}, index = 0) {
  return {
    no: str(scene.no) || String(index + 1),
    place: str(scene.place),
    time: str(scene.time),
    space: str(scene.space),
    ...(scene.duration ? { duration: str(scene.duration) } : {}),
    summary: str(scene.summary),
    blocks: (Array.isArray(scene.blocks) ? scene.blocks : []).map(normalizeBlock),
  };
}

export function normalizeScriptDoc(doc) {
  const scenes = Array.isArray(doc?.scenes) ? doc.scenes : [];
  return { version: 1, scenes: scenes.map(normalizeScene), ...(doc?.logline ? { logline: str(doc.logline) } : {}) };
}

export function ensureScriptScene(doc) {
  const next = normalizeScriptDoc(doc);
  if (!next.scenes.length) next.scenes.push(normalizeScene({}, 0));
  return next;
}

export function cloneScriptDoc(doc) {
  return structuredClone(normalizeScriptDoc(doc));
}

/** 场里有结构化内容就用它，否则把现有纯文本按场解析出来。 */
export function scriptDocOf(story) {
  if (Array.isArray(story?.scriptDoc?.scenes) && story.scriptDoc.scenes.length) {
    return normalizeScriptDoc(story.scriptDoc);
  }
  return parseScriptText(scriptTextOf(story));
}

function scriptTextOf(story) {
  return str(story?.script);
}

function cleanSource(text) {
  return str(text)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^```(?:markdown|md|text)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
}

function normalizeSpace(word) {
  const value = str(word).trim();
  if (/^(?:内|内景|INT\.?)$/i.test(value)) return "内景";
  if (/^(?:外|外景|EXT\.?)$/i.test(value)) return "外景";
  if (/内外景|INT\/EXT/i.test(value)) return "内外景";
  return value;
}

function assignSceneMeta(meta, key, value) {
  const text = str(value).trim();
  if (!text) return;
  if (/地点|场景|场地/.test(key)) meta.place ||= text;
  else if (/时间|时段/.test(key)) meta.time ||= text;
  else if (/内外景|景别/.test(key)) meta.space ||= normalizeSpace(text);
  else if (/摘要|概要/.test(key)) meta.summary ||= text;
}

function sceneFromMeta(rest, number) {
  const meta = { no: str(number), place: "", time: "", space: "", summary: "", duration: "" };
  for (const chunk of str(rest).split(/[｜|]/)) {
    for (const token of chunk.split(/[·•]|\s+-\s+/)) {
      const value = token.trim();
      if (!value) continue;
      const label = value.match(SCENE_META_LINE);
      if (label) {
        assignSceneMeta(meta, label[1], label[2]);
        continue;
      }
      if (DURATION_LINE.test(value) || DURATION_TOKEN.test(value)) {
        meta.duration = value.replace(DURATION_LINE, "").trim();
        continue;
      }
      if (SPACE_WORD.test(value)) {
        meta.space ||= normalizeSpace(value);
        continue;
      }
      if (TIME_WORD.test(value)) {
        meta.time ||= value;
        continue;
      }
      if (!meta.place) meta.place = value;
      else if (!meta.summary) meta.summary = value;
    }
  }
  return meta;
}

function parseSceneHead(line) {
  const tagged = line.match(SCENE_TAGGED);
  if (tagged) return sceneFromMeta(tagged[2] || "", tagged[1]);
  const piped = line.match(SCENE_PIPE);
  if (piped) {
    const rest = piped[2].trim();
    const sceneLike = SCENE_HINT.test(rest) || (!/[。！？!?]/.test(rest) && rest.length <= 40);
    if (sceneLike) return sceneFromMeta(rest, piped[1]);
  }
  return null;
}

function makeBlock(type, content, extra = {}) {
  const text = str(content).trim();
  return normalizeBlock({
    ...extra,
    type,
    content: text,
    lang: extra.lang ?? detectLanguage(text),
  });
}

function parseBlockLine(line, scene) {
  const element = line.match(/^(人物|角色|出场人物|环境|氛围|环境描写|台词|对白)\s*[:：]\s*(.+)$/);
  if (element) {
    if (/^(对白|台词)$/.test(element[1])) {
      const speech = element[2].match(DIALOGUE_LINE);
      return speech ? makeBlock("dialogue", speech[3], {speaker:speech[1], emotion:speech[2]}) : makeBlock("dialogue", element[2]);
    }
    return makeBlock(/人物|角色/.test(element[1]) ? "character" : "environment", element[2]);
  }
  const meta = line.match(SCENE_META_LINE);
  if (meta) {
    if (!scene.blocks.some((block) => block.type !== "free")) {
      assignSceneMeta(scene, meta[1], meta[2]);
      return null;
    }
    return makeBlock("free", line);
  }
  if (DURATION_LINE.test(line)) return makeBlock("free", line);

  if (TRANSITION_HEAD.test(line)) {
    const label = line.match(
      /^(?:转场|切至|切到|淡出|淡入|叠化|硬切|黑场|闪白|划像|FADE(?:\s*(?:IN|OUT|TO))?|CUT(?:\s*TO)?|DISSOLVE|TRANSITION)\s*[:：]\s*(.+)$/i,
    );
    return makeBlock("transition", label ? label[1] : line);
  }
  const sound = line.match(SOUND_LINE);
  if (sound) return makeBlock("sound", sound[1]);
  // 字幕不单独成块：并进对白，预览字幕再由对白派生。
  const subtitle = line.match(SUBTITLE_LINE);
  if (subtitle) return makeBlock("dialogue", subtitle[1], { speaker: "" });
  const text = line.match(TEXT_LINE);
  if (text) return makeBlock("text", text[1]);

  const action = line.match(ACTION_LINE) || line.match(ACTION_MARK);
  if (action) return makeBlock("action", action[1]);
  const dialogue = line.match(DIALOGUE_LINE);
  if (dialogue) {
    const speaker = dialogue[1].trim();
    if (!META_SPEAKER.test(speaker)) {
      return makeBlock("dialogue", dialogue[3], {
        speaker,
        emotion: str(dialogue[2]).trim(),
      });
    }
  }


  if (META_LINE_START.test(line)) return makeBlock("free", line);
  return makeBlock("action", line);
}

/**
 * AI 返回的剧本（或用户整段输入）解析成场与块。
 * 认不出的行按原文保留，不丢内容；没有场头时整段归入第 1 场。
 */
export function parseScriptText(text) {
  const source = cleanSource(text);
  if (!source) return { version: 1, scenes: [] };
  const chunks = [];
  const preamble = [];
  let current = null;
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const head = parseSceneHead(line);
    if (head) {
      current = { meta: head, lines: [] };
      chunks.push(current);
      continue;
    }
    if (current) current.lines.push(line);
    else preamble.push(line);
  }
  if (!chunks.length) chunks.push({ meta: {}, lines: preamble });
  // 场头前的零散文字并入第一场，避免凭一个空场把场号顶乱。
  else chunks[0].lines.unshift(...preamble);
  const scenes = chunks.map((chunk, index) => {
    const scene = normalizeScene({ ...chunk.meta, no: chunk.meta.no || String(index + 1) }, index);
    for (const line of chunk.lines) {
      const block = parseBlockLine(line, scene);
      if (block) scene.blocks.push(block);
    }
    return scene;
  });
  return { version: 1, scenes };
}

/** 回写纯文本，旧的分镜生成、素材与缺口链路继续读 story.script。 */
export function scriptDocToText(doc) {
  const next = normalizeScriptDoc(doc);
  const scenes = next.scenes
    .map((scene) => {
      const meta = [scene.space, scene.place, scene.time, scene.duration].filter(Boolean).join("·");
      const useHead = next.scenes.length > 1 || Boolean(meta || scene.summary);
      const lines = [];
      if (useHead) lines.push(meta ? `场 ${scene.no}｜${meta}` : `场 ${scene.no}`);
      if (scene.summary) lines.push(`摘要：${scene.summary}`);
      for (const block of scene.blocks) {
        const content = block.content.trim();
        if (!content) continue;
        if (block.type === "dialogue") {
          const who = block.speaker
            ? `${block.speaker}${block.emotion ? `（${block.emotion}）` : ""}：`
            : "字幕：";
          lines.push(`${who}${content}`);
        } else if (["character","environment"].includes(block.type)) {
          lines.push(`${SCRIPT_BLOCK_LABELS[block.type]}：${content}`);
        } else if (block.type === "sound") {
          lines.push(`音效：${content}`);
        } else if (block.type === "text") {
          lines.push(`文字：${content}`);
        } else if (block.type === "transition") {
          lines.push(TRANSITION_HEAD.test(content) ? content : `转场：${content}`);
        } else {
          lines.push(content);
        }
      }
      return lines.join("\n");
    })
    .filter(Boolean);
  if (next.logline) scenes.unshift("主线：" + next.logline);
  return scenes.join("\n\n").trim();
}

/** 字幕不单独成块，始终由对白派生。 */
export function deriveCaptions(doc) {
  return normalizeScriptDoc(doc).scenes.flatMap((scene) =>
    scene.blocks
      .filter((block) => block.type === "dialogue" && block.content.trim())
      .map((block) => ({
        scene: scene.no,
        speaker: block.speaker,
        text: block.content,
        lang: block.lang,
      })),
  );
}

/** 把所有转场块稳定地移到场尾，返回是否需要提示。 */
export function settleTransitions(doc, sceneIndex) {
  const scene = doc?.scenes?.[sceneIndex];
  if (!scene?.blocks) return "";
  const transitions = scene.blocks.filter((block) => block.type === "transition");
  if (!transitions.length) return "";
  const rest = scene.blocks.filter((block) => block.type !== "transition");
  const moved = scene.blocks.some(
    (block, index) => block.type === "transition" && index !== rest.length + transitions.indexOf(block),
  );
  scene.blocks = [...rest, ...transitions];
  return moved ? TRANSITION_NOTICE : "";
}

export function addScriptBlock(doc, sceneIndex, type = "action") {
  const scene = doc?.scenes?.[sceneIndex];
  if (!scene) return null;
  const block = normalizeBlock({ type });
  scene.blocks.push(block);
  settleTransitions(doc, sceneIndex);
  return block;
}

export function removeScriptBlock(doc, sceneIndex, blockIndex) {
  const scene = doc?.scenes?.[sceneIndex];
  if (!scene || !Number.isInteger(blockIndex)) return false;
  if (blockIndex < 0 || blockIndex >= scene.blocks.length) return false;
  scene.blocks.splice(blockIndex, 1);
  return true;
}

export function setScriptBlockType(doc, sceneIndex, blockIndex, type) {
  const scene = doc?.scenes?.[sceneIndex];
  const block = scene?.blocks?.[blockIndex];
  if (!block) return { ok: false, notice: "" };
  block.type = SCRIPT_BLOCK_TYPES.includes(type) ? type : "free";
  const notice = settleTransitions(doc, sceneIndex);
  return { ok: true, notice };
}

export function moveScriptBlock(doc, sceneIndex, blockIndex, delta) {
  const scene = doc?.scenes?.[sceneIndex];
  if (!scene || !Number.isInteger(blockIndex)) return { moved: false, notice: "" };
  const target = blockIndex + delta;
  if (target < 0 || target >= scene.blocks.length) return { moved: false, notice: "" };
  const [block] = scene.blocks.splice(blockIndex, 1);
  scene.blocks.splice(target, 0, block);
  const notice = settleTransitions(doc, sceneIndex);
  return { moved: true, notice };
}
