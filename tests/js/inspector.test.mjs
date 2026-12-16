import test from "node:test";
import assert from "node:assert/strict";
import {
  GROUP_NAMES,
  IMAGE_RESOLUTIONS,
  PARAM_LABELS,
  REUSABLE_CONTROLS,
  buildGroups,
  controlHtml,
  editUIHtml,
  formatParamValue,
  groupOf,
  inspectorPan,
  overviewScale,
  quickValue,
  takeTray,
  takeWindow,
} from "../../js/inspector.js";

test("卡片摘要保留画幅、秒数和自定义像素，空值不伪造时长", () => {
  assert.equal(quickValue("mp", "1.25 MP（自定 · 约 1.5K）"), "1.25 MP");
  assert.equal(quickValue("megapixels", "4 MP（约 2.7K）"), "4 MP");
  assert.equal(quickValue("aspect", "9:16"), "9:16");
  assert.equal(quickValue("seconds", 2.5), "2.5 秒");
  assert.equal(quickValue("seconds", ""), "默认");
  assert.equal(quickValue("seconds", 0), "0 秒");
});

test("参数侧栏只平移被遮住的节点，保留缩放并优先显示右侧操作", () => {
  assert.equal(inspectorPan({ width: 300, right: 750 }, 20, 900), 0);
  assert.equal(inspectorPan({ width: 300, right: 1024 }, 20, 900), -124);
  assert.equal(inspectorPan({ width: 300, right: 440 }, 400, 900), 260);
  assert.equal(inspectorPan({ width: 900, right: 650 }, 20, 600), -50);
  assert.equal(inspectorPan({ width: 300, right: 720 }, 20, 8), 0);
});

test("仅为本来完整显示、接近可用宽度的项目略微调小视图", () => {
  assert.equal(overviewScale(100, 1100, 20, 960, 1200), 0.94);
  assert.equal(overviewScale(100, 1100, 20, 770, 1200), 1);
  assert.equal(overviewScale(-1, 999, 20, 980, 1200), 1);
  assert.equal(overviewScale(30, 780, 20, 980, 1200), 1);
});

test("任意版本数量只加载当前版和邻近一版，旧版无预览也能选", () => {
  assert.deepEqual(takeWindow(0, -1), []);
  assert.deepEqual(takeWindow(1, 0), [0]);
  assert.deepEqual(takeWindow(5, 0), [0, 1]);
  assert.deepEqual(takeWindow(28, 20), [19, 20]);
  assert.deepEqual(takeWindow(28, 27), [26, 27]);
  const list = [{ path: "old.png" }, { url: "preview.mp4" }, { url: "new.png" }];
  const tray = takeTray({ id: "shot" }, list, 0, { esc: String, icon: String });
  assert.match(tray, /file-question/);
  assert.match(tray, /preload="metadata"/);
  assert.doesNotMatch(tray, /new.png/);
  assert.equal(tray.match(/data-action="select-take"/g).length, 2);
});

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

test("统一参数 schema：中文标签、可复用控制集、值格式化与面板 HTML 生成保持一致", () => {
  assert.equal(PARAM_LABELS.aspect, "画幅");
  assert.equal(PARAM_LABELS.seed, "随机种子");
  assert.equal(REUSABLE_CONTROLS.has("seed"), true);
  assert.equal(REUSABLE_CONTROLS.has("prompt"), false);
  assert.deepEqual(IMAGE_RESOLUTIONS, ["4mp", "8mp", "16mp"]);
  assert.equal(formatParamValue("seed", undefined), "未记录");
  assert.equal(formatParamValue("seed", ""), "空值");
  assert.equal(formatParamValue("seed", -1), "随机");
  assert.equal(formatParamValue("no_upscale", true), "是");
  assert.equal(formatParamValue("extra_loras", [{ file: "a.safetensors", strength: 0.8, mode: "auto" }]), "a.safetensors × 0.8 · auto");

  const node = { id: "v1", k: "video", p: { aspect: "16:9", steps: 20, prompt: "skip me" } };
  const html = editUIHtml(node, {
    schema: {
      video: {
        prompt: { type: "string" },
        aspect: { type: "string", default: "16:9" },
        steps: { type: "integer", default: 20 },
      },
    },
    studio: {},
    esc: String,
    icon: (n) => `<i data-lucide="${n}"></i>`,
    optionsHtml: (obj, val) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k == val ? "selected" : ""}>${v}</option>`).join(""),
    actionBtn: (action, txt) => `<button data-action="${action}">${txt}</button>`,
    pixelOption: (_n, _k, x) => String(x),
    pixelNote: () => "",
  });
  assert.doesNotMatch(html, /skip me/);
  assert.match(html, /data-key="aspect"/);
  assert.match(html, /data-key="steps"/);
  assert.match(controlHtml(node, "aspect", { type: "string" }, {
    studio: {},
    esc: String,
    optionsHtml: () => "",
    actionBtn: () => "",
    pixelOption: (_n, _k, x) => String(x),
    pixelNote: () => "",
  }), /16:9/);
});
