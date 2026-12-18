import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sourceOf = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const ruleOf = (css, selector) =>
  css.match(new RegExp(`${selector.replaceAll(".", "\\.")} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";

test("生成卡只保留结果占位，不再带卡内提示词与导入参考", () => {
  const app = sourceOf("js/app.js");
  const css = sourceOf("styles/nodes.css");

  assert.doesNotMatch(app, /class="inlinePrompt/);
  assert.doesNotMatch(app, /导入参考/);
  assert.doesNotMatch(app, /data-action="pick" data-node="\$\{esc\(id\)\}"/);
  assert.match(app, /生成结果将在这里显示/);

  assert.doesNotMatch(css, /\.inlinePrompt/);
  assert.doesNotMatch(css, /\.emptyRow/);
  assert.doesNotMatch(css, /\.drop\.composer/);
});

test("视频 / 图片 / Mie / 局部重绘共用纯端口来源的校验文案", () => {
  const engines = sourceOf("js/engines.js");
  assert.match(engines, /接一个提示词节点，或从分镜节点生成/);
  assert.doesNotMatch(engines, /请先填写并连接提示词/);
});

test("卡片标题最多两行，不再用单行省略号截断", () => {
  const title = ruleOf(sourceOf("styles/nodes.css"), "#cards article > .title .titles b");
  assert.match(title, /-webkit-line-clamp: 2/);
  assert.doesNotMatch(title, /white-space: nowrap/);
  assert.doesNotMatch(title, /max-width: 13em/);
  assert.match(title, /overflow-wrap: anywhere/);
});

test("创作卡保留手动分镜和搭建场景，隐藏托管入口", () => {
  const app = sourceOf("js/app.js");
  const flow = app.match(/<div class="prepFlow workBtns">([\s\S]*?)<div class="sp"><\/div>/)?.[1] ?? "";

  for (const label of ["生成分镜", "生成分镜节点", "一致性检查", "搭建场景"]) {
    assert.ok(flow.includes(label), label);
  }
  assert.doesNotMatch(flow, /启动托管/);

  // 折叠区外只保留托管进行中的状态操作，不再重复一套启动/场景入口。
  assert.match(app, /<\/details>\$\{n\.batch \? `<div class="workBtns">\$\{b\("continue"/);
  assert.doesNotMatch(app, /<\/details><div class="workBtns">\$\{b\("auto"/);
});
