import test from "node:test";
import assert from "node:assert/strict";

import {
  SLOP_CODES,
  checkSixPart,
  inventedTerms,
  lintSlop,
  promptEntities,
  slopSummary,
  splitSixPart,
} from "../../js/slop.js";

const codes = (issues) => issues.map((issue) => issue.code);

test("文风规则命中但不阻断：破折号、抽象主语、结尾升华", () => {
  const issues = lintSlop("空气仿佛凝固了——他终于明白了。");
  assert.ok(codes(issues).includes(SLOP_CODES.DASH));
  assert.ok(codes(issues).includes(SLOP_CODES.ABSTRACT));
  assert.ok(codes(issues).includes(SLOP_CODES.ENDING));
  assert.equal(slopSummary(issues).errors, 0, "文风类一律 warn，不阻断");
  assert.ok(issues.every((issue) => issue.level === "warn"));
});

test("提示词硬伤是 error：否定句、堆词、多运镜", () => {
  const issues = lintSlop("Medium shot, no camera movement, cinematic, pan and zoom");
  const errors = codes(issues.filter((issue) => issue.level === "error"));
  assert.ok(errors.includes(SLOP_CODES.NEG_PROMPT));
  assert.ok(errors.includes(SLOP_CODES.HYPE));
  assert.ok(errors.includes(SLOP_CODES.MULTI_CAM));
});

test("中文否定只在句首或固定搭配算硬伤，叙述里的「没有」不误伤", () => {
  assert.ok(codes(lintSlop("不要出现人物")).includes(SLOP_CODES.NEG_PROMPT));
  assert.ok(!codes(lintSlop("他走进屋里，没有回头。")).includes(SLOP_CODES.NEG_PROMPT));
});

test("英文词数 60 / 61 是 SLOP_LONG_PROMPT 的边界", () => {
  const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
  assert.ok(!codes(lintSlop(words(60))).includes(SLOP_CODES.LONG_PROMPT));
  assert.ok(codes(lintSlop(words(61))).includes(SLOP_CODES.LONG_PROMPT));
  const cjk = (n) => "雨".repeat(n);
  assert.ok(!codes(lintSlop(cjk(160))).includes(SLOP_CODES.LONG_PROMPT));
  assert.ok(codes(lintSlop(cjk(161))).includes(SLOP_CODES.LONG_PROMPT));
});

test("同段三句同字开头才算排比，两句不算", () => {
  assert.ok(codes(lintSlop("他把门推开。他把伞放下。他把灯关了。")).includes(SLOP_CODES.TRIAD));
  assert.ok(!codes(lintSlop("他把门推开。他把伞放下。")).includes(SLOP_CODES.TRIAD));
  assert.ok(!codes(lintSlop("# 他把门推开\n\n- 他把伞放下\n\n他把灯关了。")).includes(SLOP_CODES.TRIAD));
});

test("空文本、null 与剧本模式不抛错、不误报提示词硬伤", () => {
  for (const value of ["", null, undefined]) assert.deepEqual(lintSlop(value), []);
  const script = "INT. KITCHEN - NIGHT. " + "He opens the fridge and looks inside. ".repeat(12);
  const issues = lintSlop(script, { mode: "prose" });
  assert.equal(issues.filter((issue) => issue.level === "error").length, 0);
  assert.ok(!codes(issues).includes(SLOP_CODES.NO_SIZE));
});

test("景别缺失只是建议，不是阻断", () => {
  const issues = lintSlop("雨夜，外卖员站在单元门口按门铃，顶灯照着他半边肩膀。");
  const size = issues.find((issue) => issue.code === SLOP_CODES.NO_SIZE);
  assert.equal(size?.level, "warn");
});

const VALID_SIX = `subject_definitions:
<Subject 1> — <Picture 1>

summary:
外卖员在雨夜按了三次门铃

retention_analysis:
<Picture 1>: fully_preserved

detailed_description:
[Shot 1] 雨夜，穿荧光雨衣的外卖员站在单元门口，右手提餐袋，左手按门铃。

overall_soundscape:
雨声、门铃声、远处车辆驶过积水

non_diegetic_music:
N/A`;

test("六段契约的 7 个错误码逐个可判定", () => {
  const ok = checkSixPart(VALID_SIX, { images: 1, shots: 1, entities: ["外卖员", "门铃"] });
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  assert.deepEqual(Object.keys(ok.parts), [
    "subject_definitions",
    "summary",
    "retention_analysis",
    "detailed_description",
    "overall_soundscape",
    "non_diegetic_music",
  ]);

  const missing = checkSixPart("summary:\n只有一句", { images: 0 });
  assert.ok(missing.issues.some((issue) => issue.code === "MISSING"));

  const empty = checkSixPart(VALID_SIX.replace("summary:\n外卖员在雨夜按了三次门铃", "summary:\n"), { images: 1 });
  assert.ok(empty.issues.some((issue) => issue.code === "EMPTY"));

  const subject = checkSixPart(VALID_SIX, { images: 2 });
  assert.ok(subject.issues.some((issue) => issue.code === "SUBJECT_MISMATCH"));

  const retention = checkSixPart(VALID_SIX.replace("fully_preserved", "mostly_ok"), { images: 1 });
  assert.ok(retention.issues.some((issue) => issue.code === "RETENTION_INVALID"));

  const shots = checkSixPart(VALID_SIX, { images: 1, shots: 2 });
  assert.ok(shots.issues.some((issue) => issue.code === "SHOT_COUNT"));

  const lost = checkSixPart(VALID_SIX, { images: 1, entities: ["外卖员", "蓝色电动车"] });
  const lostIssue = lost.issues.find((issue) => issue.code === "ENTITY_LOST");
  assert.match(lostIssue?.evidence || "", /蓝色电动车/);
});

test("六段顺序错位单独报 ORDER", () => {
  const swapped = `summary:
外卖员在雨夜按了三次门铃

subject_definitions:
<Subject 1> — <Picture 1>

retention_analysis:
<Picture 1>: fully_preserved

detailed_description:
[Shot 1] 雨夜，外卖员站在单元门口。

overall_soundscape:
雨声、门铃声

non_diegetic_music:
N/A`;
  const result = checkSixPart(swapped, { images: 1 });
  assert.ok(result.issues.some((issue) => issue.code === "ORDER"));
});

test("原文片段与杜撰专名可被本地检出", () => {
  assert.deepEqual(promptEntities("雨夜，外卖员在楼下等客户开门"), ["雨夜", "外卖员在楼下等客户开门"]);
  assert.deepEqual(inventedTerms("雨夜 外卖员 门铃", "雨夜，外卖员按下「蓝湾公寓」的门铃"), ["蓝湾公寓"]);
  assert.deepEqual(inventedTerms("雨夜 外卖员", "雨夜，Neon District 的外卖员"), ["Neon", "District"]);
  assert.deepEqual(inventedTerms("<Picture 1> 雨夜", "<Picture 1> 雨夜"), []);
  assert.equal(splitSixPart(VALID_SIX).summary, "外卖员在雨夜按了三次门铃");
});
