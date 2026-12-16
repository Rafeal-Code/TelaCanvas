// S9 expand / S10 structure prompt bodies (Chinese default) and their local checks.
import { coversOriginal, inventedTerms, looksEnglish } from "./slop.js";

// Shared anti-AI-slop guard for the two prompt skills. Style only: it never blocks.
export const PROMPT_GUARD = `文风 · 硬规则（与任务冲突时以本段为准）
一、只写摄影机能拍到的东西：主体、动作、陈设、光的方向与性质、运动或结束状态。
二、不写情绪词、不写比喻、不写「电影感」「氛围感」「大片质感」这类评价词。
三、数量写具体；原文没有的人物、道具、地点、时间、天气一律不加。
四、英文画面提示词只写正向描述，禁止 no / not / without / avoid 句式，禁用 cinematic、masterpiece、8k、ultra detailed、hyper-realistic、award-winning、breathtaking、epic、beautiful、high quality。
五、一个镜头只写一个主动作、一个机位、一次运镜。`;

export const EXPAND_INSTRUCTION = `${PROMPT_GUARD}

扩写 · 把一句话补成能拍的一条
输入是用户当前的一句话、关键词或多行草稿，可能带参考图 picture1 到 pictureN。
目标：补足可见要素，让这句话能直接交给视频或图片模型，同时一句原意都不能丢。
一、只补五类东西：主体数量与身份特征、一个主动作、环境中的 1 到 2 件陈设、光的方向与性质、画面运动或结束状态。
二、严禁加戏：不新增人物、不新增道具、不新增地点、不新增情节、不改变时间与天气、不改变动作结果。
三、原文里的每个实义词都要保留，可以换位置、可以展开成短句，但不能删、不能改判。
四、有参考图时，主体与服装只能写图里看得见的；图里没有的细节写「未指定」，不猜。
五、只写一个主动作。原文有两个动作就保留先发生的那个，另一个留给下一镜，并在「补：」里注明「还有一动作未写」。
六、长度 80 到 160 字；原文已经够长就只做顺序整理，不再加词。
七、默认用中文写；只有原文本身是英文时才用英文。
输出格式：先写中文提示词正文，最后单独一行写「补：」加相对原文新增的可见要素（用分号分隔），没有新增写「补：无」。不写标题、不写解释、不写别的。`;

export const STRUCTURE_INSTRUCTION = `${PROMPT_GUARD}

结构化 · 六段锁定，不改原意
输入是用户已经写好的提示词，可能来自上一步扩写，也可能就是他自己的原文。
任务：把它拆进下面六个固定字段，字段名、顺序、冒号都不能变；字段名保持英文，内容用中文。
subject_definitions:
每张参考图一行：<Subject 编号> — <Picture 编号>；没有图就写 N/A
summary:
一句话概括这条镜头，30 字以内，只写谁做了什么、结果如何
retention_analysis:
每张图一行：<Picture 编号>: fully_preserved 或 partially_preserved 或 reference；没有图写 N/A
detailed_description:
[Shot 1] 加完整中文画面描述，写主体、动作、环境、光、运动与结束状态；原文只有一个镜头就只写 [Shot 1]
overall_soundscape:
环境声与画内音，写具体声源；原文没提写 N/A
non_diegetic_music:
配乐，写乐器、速度、情绪走向；原文没提写 N/A
硬约束：
一、原文里的每个实体、动作、数字、方向都必须在 summary 或 detailed_description 里出现，一个都不能删。
二、不新增原文没有的人物、道具、地点、风格词。
三、不把一镜拆成两镜，也不把两镜合并。
四、正文只输出这六段，不加说明、不加标题层级、不加代码围栏。`;

const NOTE_PREFIX = "补：";

/** Split the trailing 「补：」 audit line off an expanded prompt. */
export function parseExpand(text) {
  const src = String(text || "")
    .trim()
    .replace(/^```(?:markdown|md|text)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const lines = src.split("\n");
  const last = lines.at(-1)?.trim() || "";
  if (!last.startsWith(NOTE_PREFIX)) {
    return { prompt: src, added: "", missingNote: true };
  }
  const added = last.slice(NOTE_PREFIX.length).trim();
  const prompt = lines.slice(0, -1).join("\n").trim();
  if (!prompt) return { prompt: "", added, missingNote: true };
  return { prompt, added: added === "无" ? "" : added, missingNote: false };
}

export function joinExpand(prompt, added) {
  const body = String(prompt || "").trim();
  const note = String(added || "").trim();
  return `${body}\n${NOTE_PREFIX}${note || "无"}`;
}

/**
 * Local gate for S9. Errors block write-back, warnings only inform —
 * mirrors the design table (missing 「补：」 line still writes).
 */
export function checkExpand(raw, draft) {
  const source = String(raw || "").trim();
  const parsed = parseExpand(draft);
  const prompt = parsed.prompt.trim();
  const issues = [];
  const push = (level, message, evidence = "") => issues.push({ level, message, evidence: String(evidence) });

  if ([...prompt].length < 20) push("error", "扩写结果过短，没有可用画面信息", String([...prompt].length));
  const invented = inventedTerms(source, prompt);
  if (invented.length) push("error", `出现原文与参考图都没有的专有名词：${invented.join("、")}`, invented.join("、"));
  const kept = coversOriginal(source, prompt, 0.6);
  if (!kept.ok) {
    push("error", `原文内容保留不足 ${Math.round(kept.ratio * 100)}%，可能改写过头`, kept.missing.slice(0, 6).join("、"));
  }
  if (parsed.missingNote) push("warn", "未标注补充项，请核对是否加戏");
  if (prompt.length > source.length * 3 && prompt.length > 60) {
    push("warn", "长度超过原文三倍，可能加戏，请核对");
  }
  if (source && !looksEnglish(source) && looksEnglish(prompt)) {
    push("warn", "模型返回疑似英文，请核对；如需中文请改用本地模板或重试");
  }
  return { ...parsed, issues, blocked: issues.some((i) => i.level === "error") };
}
