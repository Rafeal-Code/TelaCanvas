import test from "node:test";
import assert from "node:assert/strict";

import { GROUP_NAMES, buildGroups, groupOf } from "../../js/inspector-groups.js";

const schema = [
  ["aspect", { type: "string" }],
  ["mp", { type: "string" }],
  ["seconds", { type: "number" }],
  ["frames", { type: "integer" }],
  ["video_submode", { type: "string" }],
  ["first_frame_mode", { type: "string" }],
  ["prompt_neg", { type: "string" }],
  ["steps", { type: "integer" }],
  ["seed", { type: "integer" }],
  ["cfg", { type: "number" }],
  ["sampler", { type: "string" }],
  ["shift", { type: "number" }],
  ["denoise", { type: "number" }],
  ["checkpoint", { type: "string" }],
  ["lora", { type: "string" }],
  ["text_encoder", { type: "string" }],
  ["reference_mode", { type: "string" }],
  ["audio_mode", { type: "string" }],
  ["vram_budget", { type: "number" }],
  ["resolution", { type: "integer" }],
  ["target_mp", { type: "number" }],
  ["batch_size", { type: "integer" }],
  ["out_name", { type: "string" }],
];

test("基础页签只保留高频字段，采样与模型参数移到各自页签", () => {
  assert.equal(GROUP_NAMES[groupOf("aspect")], "基础");
  assert.equal(GROUP_NAMES[groupOf("seconds")], "基础");
  assert.equal(GROUP_NAMES[groupOf("prompt_neg")], "生成");
  for (const key of ["steps", "seed", "cfg", "sampler", "shift", "denoise"]) {
    assert.equal(GROUP_NAMES[groupOf(key)], "生成", key);
  }
  for (const key of ["checkpoint", "lora", "text_encoder"]) {
    assert.equal(GROUP_NAMES[groupOf(key)], "模型", key);
  }
  assert.equal(GROUP_NAMES[groupOf("reference_mode")], "媒体");
  assert.equal(GROUP_NAMES[groupOf("audio_mode")], "音频");
  assert.equal(GROUP_NAMES[groupOf("vram_budget")], "性能");
  for (const key of ["resolution", "target_mp", "batch_size", "out_name"]) {
    assert.equal(GROUP_NAMES[groupOf(key)], "输出", key);
  }
});

test("buildGroups 将每个参数放入且仅放入一个组，不隐藏必需字段", () => {
  const groups = buildGroups(schema);
  const keys = groups.flatMap((group) => group.items.map(([key]) => key));
  assert.deepEqual(keys.slice().sort(), schema.map(([key]) => key).sort());
  assert.equal(new Set(keys).size, schema.length);
  assert.equal(groups.every((group) => group.items.length > 0), true);
  assert.equal(groups.some((group) => group.label === "基础"), true);
  assert.equal(groups.some((group) => group.label === "生成"), true);
  assert.equal(groups.some((group) => group.label === "媒体"), true);
});

test("1586 视口的常用页签控制在八项以内，避免整列滚动", () => {
  const groups = buildGroups(schema);
  const basic = groups.find((group) => group.label === "基础");
  assert.ok(basic.items.length <= 8, `基础参数 ${basic.items.length} 项`);
  assert.equal(basic.items.some(([key]) => ["steps", "seed", "sampler"].includes(key)), false);
});

test("latent_upscaler 参数进入生成页签，不挤占基础页签", () => {
  assert.equal(GROUP_NAMES[groupOf("latent_upscaler")], "生成");
  assert.equal(GROUP_NAMES[groupOf("latent_upscaler_scale")], "生成");
  assert.equal(GROUP_NAMES[groupOf("size")], "基础");
});

test("空参数列表返回空分组，未知字段归入其他", () => {
  assert.deepEqual(buildGroups([]), []);
  assert.equal(GROUP_NAMES[groupOf("mystery_switch")], "其他");
});
