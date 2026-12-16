import test from "node:test";
import assert from "node:assert/strict";

import {
  EXPAND_INSTRUCTION,
  PROMPT_GUARD,
  STRUCTURE_INSTRUCTION,
  checkExpand,
  joinExpand,
  parseExpand,
} from "../../js/prompts.js";
import { SIX_PART_KEYS } from "../../js/slop.js";

test("两个技能默认中文：正文是中文指令，六段键名与枚举保留英文", () => {
  for (const body of [EXPAND_INSTRUCTION, STRUCTURE_INSTRUCTION]) {
    assert.match(body, /文风 · 硬规则/, "共用反 AI 味守卫");
    assert.ok([...body].filter((c) => /[\u4e00-\u9fff]/.test(c)).length > 100, "以中文指令为主");
    assert.doesNotMatch(body, /Write a|You are a|Respond with/i, "不再依赖英文指令");
  }
  assert.match(EXPAND_INSTRUCTION, /补：/, "末行补充项是中文契约");
  assert.match(EXPAND_INSTRUCTION, /默认用中文写/);
  for (const key of SIX_PART_KEYS) assert.ok(STRUCTURE_INSTRUCTION.includes(key), key);
  assert.match(STRUCTURE_INSTRUCTION, /fully_preserved/);
  assert.match(STRUCTURE_INSTRUCTION, /\[Shot 1\]/);
  assert.match(PROMPT_GUARD, /只写正向描述/);
});

test("parseExpand 只认最后一行的「补：」", () => {
  assert.deepEqual(parseExpand("雨夜，外卖员按门铃。\n补：陈设=铁栅栏；光=顶灯冷白"), {
    prompt: "雨夜，外卖员按门铃。",
    added: "陈设=铁栅栏；光=顶灯冷白",
    missingNote: false,
  });
  assert.deepEqual(parseExpand("雨夜，外卖员按门铃。").missingNote, true);
  assert.equal(parseExpand("雨夜，外卖员按门铃。").added, "");
  const inline = parseExpand("他说：补：这句是正文\n雨夜，外卖员按门铃。\n补：无");
  assert.equal(inline.prompt.includes("补：这句是正文"), true, "正文里的「补：」不误切");
  assert.equal(inline.added, "");
  assert.deepEqual(parseExpand("```text\n雨夜，外卖员按门铃。\n补：光=顶灯\n```"), {
    prompt: "雨夜，外卖员按门铃。",
    added: "光=顶灯",
    missingNote: false,
  });
  assert.equal(joinExpand("雨夜。", ""), "雨夜。\n补：无");
});

test("扩写拒绝编造原文没有的专有名词", () => {
  const raw = "雨夜，外卖员在楼下等客户开门";
  const invented = checkExpand(raw, "雨夜，外卖员在「蓝湾公寓」楼下等客户开门，手里提着餐袋。\n补：公寓名=蓝湾公寓");
  assert.equal(invented.blocked, true);
  assert.match(invented.issues.find((issue) => issue.level === "error").message, /蓝湾公寓/);

  const ascii = checkExpand(raw, "雨夜，Neon District 的外卖员在楼下等客户开门。\n补：无");
  assert.equal(ascii.blocked, true);

  const faithful = checkExpand(
    raw,
    "雨夜，一个穿荧光雨衣的外卖员站在楼下单元门口，等客户开门，右手提着餐袋，左手按了两次门铃。\n补：陈设=单元门；光=暖黄门灯",
  );
  assert.equal(faithful.blocked, false, JSON.stringify(faithful.issues));
});

test("扩写缺补充项只提醒、不阻断；过短与丢原文才阻断", () => {
  const raw = "雨夜，外卖员在楼下等客户开门";
  const noNote = checkExpand(raw, "雨夜，外卖员在楼下等客户开门，右手提着餐袋，左手按了两次门铃。");
  assert.equal(noNote.blocked, false);
  assert.ok(noNote.issues.some((issue) => issue.level === "warn"));

  assert.equal(checkExpand(raw, "雨夜，外卖员按铃。\n补：无").blocked, true, "过短要拦");
  const lost = checkExpand(raw, "雨夜，一个穿雨衣的人在楼下站着，手里提着东西，等了很久。\n补：无");
  assert.equal(lost.blocked, true, "丢了原文内容要拦");
});
