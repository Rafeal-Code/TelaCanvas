import test from "node:test";
import assert from "node:assert/strict";

import {
  initialWriterFlow,
  writerBusy,
  writerCanApply,
  writerCanChain,
  writerDirty,
  writerEvent,
} from "../../js/writer-flow.js";

test("扩写 → 接着结构化 → 应用：一份草稿走完全程", () => {
  let flow = initialWriterFlow({ draft: "雨夜，外卖员在楼下等客户开门" });
  assert.equal(flow.step, "expand");
  assert.equal(writerCanApply(flow), true);

  flow = writerEvent(flow, { type: "expand-start" });
  assert.equal(flow.phase, "expanding");
  assert.equal(writerBusy(flow), true);
  assert.equal(writerCanApply(flow), false, "请求中不能应用");

  flow = writerEvent(flow, { type: "expand-done", draft: "雨夜，外卖员站在单元门口按门铃。\n补：光=暖黄门灯" });
  assert.equal(flow.phase, "expanded");
  assert.equal(writerCanChain(flow), true, "扩写成功后出现串联入口");

  flow = writerEvent(flow, { type: "chain" });
  assert.equal(flow.step, "structure");
  assert.match(flow.draft, /外卖员站在单元门口/, "切页签不清空草稿");
  assert.equal(writerCanChain(flow), false, "串联入口只在扩写页签出现");

  flow = writerEvent(flow, { type: "structure-start" });
  assert.equal(writerBusy(flow), true);
  flow = writerEvent(flow, { type: "structure-done", draft: "subject_definitions:\nN/A\n\nsummary:\n外卖员按门铃" });
  assert.equal(flow.phase, "structured");
  assert.equal(writerCanApply(flow), true);

  flow = writerEvent(flow, { type: "apply" });
  assert.equal(flow.phase, "applied");
  assert.equal(writerDirty(flow), false);
  assert.equal(flow.applied, flow.draft.trim(), "应用只写回草稿，不关闭流程");
});

test("应用后继续编辑可再次应用，草稿脏状态可判定", () => {
  let flow = initialWriterFlow({ draft: "原文" });
  flow = writerEvent(flow, { type: "apply" });
  assert.equal(flow.phase, "applied");
  assert.equal(writerDirty(flow), false);

  flow = writerEvent(flow, { type: "edit", draft: "原文改一版" });
  assert.equal(writerDirty(flow), true, "草稿与已应用内容不同");
  assert.equal(flow.phase, "expanded", "应用后编辑回到可再次生成的状态");

  flow = writerEvent(flow, { type: "apply" });
  assert.equal(flow.applied, "原文改一版");
  assert.equal(writerDirty(flow), false);
});

test("失败与切目标节点：保留草稿、不进入应用态", () => {
  let flow = initialWriterFlow({ draft: "雨夜" });
  flow = writerEvent(flow, { type: "expand-start" });
  flow = writerEvent(flow, { type: "expand-fail", notice: "模型未返回提示词" });
  assert.equal(flow.phase, "idle");
  assert.equal(flow.notice, "模型未返回提示词");
  assert.equal(flow.draft, "雨夜", "失败不清空草稿");
  assert.equal(writerCanApply(flow), true);

  flow = writerEvent(flow, { type: "tab", step: "structure" });
  assert.equal(flow.step, "structure");
  flow = writerEvent(flow, { type: "reset", draft: "新目标" });
  assert.equal(flow.applied, "");
  assert.equal(flow.phase, "idle");
  assert.equal(flow.draft, "新目标");

  assert.equal(writerEvent(flow, { type: "tab", step: "nope" }).step, "structure", "非法步骤被忽略");
});
