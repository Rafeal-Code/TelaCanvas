import assert from "node:assert/strict";
import test from "node:test";

import {
  SCRIPT_BLOCK_LABELS,
  SCRIPT_BLOCK_TYPES,
  TRANSITION_NOTICE,
  addScriptBlock,
  cloneScriptDoc,
  deriveCaptions,
  detectLanguage,
  ensureScriptScene,
  moveScriptBlock,
  normalizeScriptDoc,
  parseScriptText,
  removeScriptBlock,
  scriptDocOf,
  scriptDocToText,
  setScriptBlockType,
} from "../../js/script-doc.js";

const SAMPLE = `主线：一个男人在列车进站前找回丢失的车票。

场 1｜内景·站台·夜
摘要：雨夜，林默在站台等车。

△ 雨刷扫过玻璃，站台空荡。
林默（低声）：I thought you'd be gone.
LIN MO: 车票还在我手里。
音效：远处列车进站。
字幕：三年前
转场：切至站台外。

场 2｜外景·站台外·清晨
CUT TO: 雨停了。
他抬头看向电子屏，屏幕只剩一行英文。`;

test("解析场字段：场号、内外景、地点、时间与摘要", () => {
  const doc = parseScriptText(SAMPLE);
  assert.equal(doc.scenes.length, 2);
  const [first, second] = doc.scenes;
  assert.equal(first.no, "1");
  assert.equal(first.space, "内景");
  assert.equal(first.place, "站台");
  assert.equal(first.time, "夜");
  assert.equal(first.summary, "雨夜，林默在站台等车。");
  assert.equal(second.no, "2");
  assert.equal(second.space, "外景");
  assert.equal(second.place, "站台外");
  assert.equal(second.time, "清晨");
});

test("块类型覆盖动作、对白、声音、文字与转场，并识别中英语言", () => {
  const doc = parseScriptText(SAMPLE);
  const blocks = doc.scenes[0].blocks;
  assert.deepEqual(
    blocks.map((block) => block.type),
    ["free", "action", "dialogue", "dialogue", "sound", "dialogue", "transition"],
  );
  const [, action, cnDialogue, enDialogue, sound, subtitle, transition] = blocks;
  assert.equal(action.content, "雨刷扫过玻璃，站台空荡。");
  assert.equal(cnDialogue.speaker, "林默");
  assert.equal(cnDialogue.emotion, "低声");
  assert.equal(cnDialogue.content, "I thought you'd be gone.");
  assert.equal(cnDialogue.lang, "en");
  assert.equal(enDialogue.speaker, "LIN MO");
  assert.equal(enDialogue.lang, "zh");
  assert.equal(sound.content, "远处列车进站。");
  assert.equal(subtitle.content, "三年前");
  assert.equal(subtitle.speaker, "", "字幕并入对白，不单独成块");
  assert.equal(parseScriptText("文字：屏幕标题").scenes[0].blocks[0].type, "text");
  assert.equal(transition.content, "切至站台外。");
  assert.deepEqual(SCRIPT_BLOCK_TYPES, ["character", "environment", "action", "dialogue", "sound", "transition", "text", "free"]);
  assert.equal(SCRIPT_BLOCK_LABELS.free, "原文");
});

test("认不出的段落保留为原文块，不丢内容", () => {
  const doc = parseScriptText(SAMPLE);
  const logline = doc.scenes[0].blocks.find((block) => block.content.includes("主线："));
  assert.ok(logline, "场头前的主线保留");
  assert.equal(logline.type, "free");
  assert.equal(logline.content, "主线：一个男人在列车进站前找回丢失的车票。");

  const notes = parseScriptText("备注：这句不一定拍\n| 角色 | 道具 |");
  assert.equal(notes.scenes[0].blocks.length, 2);
  assert.ok(notes.scenes[0].blocks.every((block) => block.type === "free"));
  assert.equal(notes.scenes[0].blocks[1].content, "| 角色 | 道具 |");
});

test("没有场头时整段归入第 1 场，用户输入也能存下来", () => {
  const doc = parseScriptText("第一版正文\n第二段。");
  assert.equal(doc.scenes.length, 1);
  assert.equal(doc.scenes[0].no, "1");
  assert.equal(doc.scenes[0].blocks.length, 2);
  assert.deepEqual(
    doc.scenes[0].blocks.map((block) => block.content),
    ["第一版正文", "第二段。"],
  );
  assert.equal(scriptDocToText(doc), "第一版正文\n第二段。", "单场无场头时原样回写");
});

test("序列化写回 story.script 后可再次解析出场与块", () => {
  const first = parseScriptText(SAMPLE);
  const text = scriptDocToText(first);
  assert.ok(text.includes("场 1｜内景·站台·夜"));
  assert.ok(text.includes("林默（低声）：I thought you'd be gone."));
  assert.ok(text.includes("音效：远处列车进站。"));
  assert.ok(text.includes("字幕：三年前"), "无说话人的对白按字幕写回");
  assert.ok(text.includes("切至站台外。"));

  const second = parseScriptText(text);
  assert.equal(second.scenes.length, 2);
  assert.deepEqual(
    second.scenes.map((scene) => [scene.no, scene.space, scene.place, scene.time]),
    first.scenes.map((scene) => [scene.no, scene.space, scene.place, scene.time]),
  );
  assert.deepEqual(
    second.scenes[0].blocks.filter((block) => block.type !== "free").map((block) => [block.type, block.content]),
    first.scenes[0].blocks
      .filter((block) => block.type !== "free")
      .map((block) => [block.type, block.content]),
  );
});

test("字幕由对白派生，不单独成块", () => {
  const doc = parseScriptText(SAMPLE);
  const captions = deriveCaptions(doc);
  assert.equal(captions.length, 3);
  assert.deepEqual(captions[0], {
    scene: "1",
    speaker: "林默",
    text: "I thought you'd be gone.",
    lang: "en",
  });
  assert.equal(captions[1].speaker, "LIN MO");
  assert.deepEqual(captions[2], {
    scene: "1",
    speaker: "",
    text: "三年前",
    lang: "zh",
  });
  assert.ok(!SCRIPT_BLOCK_TYPES.includes("subtitle"), "没有字幕块类型");
  assert.ok(
    !doc.scenes[0].blocks.some((block) => block.type === "text"),
    "字幕不会单独留在文字块里",
  );
});

test("转场只能在场尾：移动或改类型时自动挪到最后并给出提示", () => {
  const doc = parseScriptText(SAMPLE);
  const scene = doc.scenes[0];
  const transitionIndex = scene.blocks.length - 1;
  const result = moveScriptBlock(doc, 0, transitionIndex, -1);
  assert.equal(result.moved, true);
  assert.equal(result.notice, TRANSITION_NOTICE);
  assert.equal(scene.blocks.at(-1).type, "transition", "转场回到场尾");

  const middle = scene.blocks.length - 2;
  const changed = setScriptBlockType(doc, 0, middle, "transition");
  assert.equal(changed.ok, true);
  assert.equal(scene.blocks.at(-1).type, "transition");
  assert.ok(scene.blocks.filter((block) => block.type === "transition").length >= 2);
  assert.ok(changed.notice || scene.blocks.at(-2)?.type === "transition");
});

test("增删块、上下移动与规范化", () => {
  const doc = ensureScriptScene({ scenes: [] });
  assert.equal(doc.scenes.length, 1);
  const dialogue = addScriptBlock(doc, 0, "dialogue");
  assert.equal(dialogue.type, "dialogue");
  dialogue.speaker = "林默";
  dialogue.content = "Ready?";
  addScriptBlock(doc, 0, "action");
  assert.equal(doc.scenes[0].blocks.length, 2);

  moveScriptBlock(doc, 0, 1, -1);
  assert.equal(doc.scenes[0].blocks[0].type, "action");
  assert.equal(doc.scenes[0].blocks[1].type, "dialogue");

  removeScriptBlock(doc, 0, 0);
  assert.equal(doc.scenes[0].blocks.length, 1);
  assert.equal(removeScriptBlock(doc, 0, 9), false, "越界删除不生效");
  assert.equal(moveScriptBlock(doc, 0, 0, -1).moved, false, "已到头不能再上移");

  const normalized = normalizeScriptDoc({
    scenes: [{ blocks: [{ type: "subtitle", content: 42, lang: "fr" }] }],
  });
  assert.equal(normalized.scenes[0].no, "1");
  assert.deepEqual(normalized.scenes[0].blocks[0], {
    type: "free",
    content: "42",
    lang: "",
    speaker: "",
    emotion: "",
    note: "",
  });

  const copy = cloneScriptDoc(doc);
  copy.scenes[0].blocks[0].content = "改过的";
  assert.notEqual(doc.scenes[0].blocks[0].content, "改过的", "草稿副本不污染原数据");
});

test("story.scriptDoc 优先，缺失时按纯文本解析；语言检测覆盖中英混排", () => {
  const stored = normalizeScriptDoc({
    scenes: [{ no: "3", place: "天台", blocks: [{ type: "dialogue", content: "走吧", speaker: "她" }] }],
  });
  const story = { script: "旧正文", scriptDoc: stored };
  const doc = scriptDocOf(story);
  assert.equal(doc.scenes[0].no, "3");
  assert.equal(doc.scenes[0].blocks[0].content, "走吧");

  const fallback = scriptDocOf({ script: "旧正文" });
  assert.equal(fallback.scenes[0].blocks[0].content, "旧正文");

  assert.equal(detectLanguage("雨夜站台"), "zh");
  assert.equal(detectLanguage("Hold the ticket"), "en");
  assert.equal(detectLanguage("车票 ticket"), "mixed");
  assert.equal(detectLanguage("123"), "");
});

test("人物和环境块不会当作对白，转回文本再解析仍保留", () => {
  const doc = parseScriptText("场 1｜内景·小店·夜\n人物：阿宁\n环境：灯光昏暗\n阿宁（轻声）：你好。");
  const roundTrip = parseScriptText(scriptDocToText(doc));
  assert.deepEqual(roundTrip.scenes[0].blocks.map(b => b.type), ["character","environment","dialogue"]);
});
