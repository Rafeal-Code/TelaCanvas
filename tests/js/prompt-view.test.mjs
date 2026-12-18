import test from "node:test";
import assert from "node:assert/strict";
import { buildSixPartDraft } from "../../js/board-graph.js";
import { studioAdapter } from "../../js/engines.js";
import { readablePrompt, editPrompt } from "../../js/prompt-view.js";
import { parseScriptText, scriptDocToText } from "../../js/script-doc.js";

test("自然语言编辑保留角色映射、参考策略、声音与配乐", () => {
  const raw = buildSixPartDraft("<Subject 1> 走向 <Picture 1>。", 1)
    .replace("overall_soundscape:\nN/A", "overall_soundscape:\n雨声")
    .replace("non_diegetic_music:\nN/A", "non_diegetic_music:\n钢琴");
  const visible = "主体1 走向 图1。\n声音：雨声\n配乐：钢琴";
  assert.equal(readablePrompt(raw),visible);
  assert.equal(editPrompt(raw,visible),raw);
  const next = editPrompt(raw,visible.replace("走向","跑向"));
  assert.equal(readablePrompt(next),visible.replace("走向","跑向"));
  assert.match(next,/<Picture 1>: fully_preserved/);
  assert.match(next,/\[Shot 1\] <Subject 1> 跑向 <Picture 1>/);
  assert.equal(editPrompt(next,""),"");
});

test("普通文字不会被误拆，隐藏的角色锚点随编辑保留",()=>{
  const text="【锚点】小满\n她说：雨停了。";
  assert.equal(readablePrompt(text),"她说：雨停了。");
  assert.equal(editPrompt(text,"她笑了。"),"【锚点】小满\n她笑了。");
  assert.equal(readablePrompt("summary: 今天"),"summary: 今天");
});

test("Tela 多参考视频在构建请求时转换，画布保留自然语言",()=>{
  const node={k:"video",links:["f"],p:{video_submode:"multiref", prompt:"图1 的小满抬头。"}};
  const payload=studioAdapter.buildInput(node,()=>({k:"file",path:"x.png"}));
  assert.match(payload.prompt,/subject_definitions:/);
  assert.match(payload.prompt,/\[Shot 1\] <Picture 1>/);
  assert.equal(readablePrompt(payload.prompt),node.p.prompt);
  assert.equal(node.p.prompt,"图1 的小满抬头。");
});

test("剧本场头的时间段能读写，不混进场景摘要",()=>{
  const doc=parseScriptText("场 1｜外景·码头·黄昏·0–12 秒\n动作：小满抬头。");
  assert.equal(doc.scenes[0].duration,"0–12 秒");
  assert.equal(doc.scenes[0].summary,"");
  assert.match(scriptDocToText({...doc,logline:"小满等船。"}),/^主线：小满等船。[\s\S]*0–12 秒/);
});
