import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createNode } from "../../js/board-graph.js";
import { prepRequest, referenceList } from "../../js/director.js";
import {
  DEFAULT_SHOT_MODE,
  DEFAULT_SHOT_STATUS,
  SHOT_MODE_OPTIONS,
  SHOT_STATUS,
  SHOT_MODES,
  appendShot,
  applyShotMaterial,
  applyShotMaterialMarkdown,
  clampStoryboardSeconds,
  formatShotRefs,
  isStoryboardNode,
  linkShotNodes,
  normalizeShotMaxSeconds,
  normalizeShotMode,
  normalizeShotStatus,
  parseShotRefs,
  parseStoryboard,
  patchStoryboard,
  serializeStoryboard,
  shotMarker,
  shotMaterialTargets,
  shotSeconds,
} from "../../js/storyboard.js";

const LEGACY_MD = "## 镜头 1\nRain falls on the platform.\n## 镜头 2\nA man opens an umbrella.";

const CONTRACT_MD = `## 镜头 1
- 时长：5 秒
- 画幅：16:9
- 分辨率：0.5
- 模式：文生 / 单图
- 状态：待生成
- 参考：角色卡·林默；场景卡·S1

A soaked man steps onto the platform, neon reflections, slow push-in.

## 镜头 2
- 时长：4 秒
- 画幅：9:16
- 分辨率：0.98
- 模式：首尾帧
- 状态：已生成
- 参考：角色卡·林默、阿九；场景卡·S1；首帧·picture1；尾帧·picture2
- 产物：D:\\out\\shot-2.mp4

Close-up of a hand clutching a torn ticket, flickering sign light.`;

test("现有分镜 Markdown 解析成单一 shots 契约并带默认值", () => {
  const shots = parseStoryboard(LEGACY_MD);
  assert.equal(shots.length, 2);
  assert.deepEqual(
    shots.map((shot) => shot.number),
    [1, 2],
  );
  assert.equal(shots[0].prompt, "Rain falls on the platform.");
  assert.equal(shots[0].seconds, 5);
  assert.equal(shots[0].aspect, "16:9");
  assert.equal(shots[0].resolution, "0.5");
  assert.equal(shots[0].mode, DEFAULT_SHOT_MODE);
  assert.equal(shots[0].status, DEFAULT_SHOT_STATUS);
  assert.equal(shots[0].output, "");
  assert.deepEqual(shots[0].refs, { cast: [], scenes: [], first: "", last: "", extra: [] });
  // Runtime-only linkage is part of the contract from the start.
  assert.deepEqual(shots[0].nodes, []);
  assert.equal(shots[0].origin, "storyboard");
  assert.equal(shots[0].key, "S1");
});

test("契约字段（时长/画幅/分辨率/模式/状态/参考/产物）可从 MD 元信息还原", () => {
  const [first, second] = parseStoryboard(CONTRACT_MD);
  assert.equal(first.seconds, 5);
  assert.equal(first.aspect, "16:9");
  assert.equal(first.resolution, "0.5");
  assert.equal(first.mode, "standard");
  assert.equal(first.status, "draft");
  assert.deepEqual(first.refs.cast, ["林默"]);
  assert.deepEqual(first.refs.scenes, ["S1"]);
  // 元信息不能混进提示词，否则拆分与审查都会拿到脏正文。
  assert.equal(first.prompt, "A soaked man steps onto the platform, neon reflections, slow push-in.");

  assert.equal(second.seconds, 4);
  assert.equal(second.aspect, "9:16");
  assert.equal(second.resolution, "0.98");
  assert.equal(second.mode, "fl2va");
  assert.equal(second.status, "done");
  assert.deepEqual(second.refs.cast, ["林默", "阿九"]);
  assert.equal(second.refs.first, "picture1");
  assert.equal(second.refs.last, "picture2");
  assert.equal(second.output, "D:\\out\\shot-2.mp4");
});

test("回写 MD 后再次解析得到同一契约", () => {
  const shots = parseStoryboard(CONTRACT_MD);
  const md = serializeStoryboard(shots);
  assert.match(
    md,
    /^## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 分辨率：0\.5\n- 模式：文生 \/ 单图\n- 状态：待生成\n- 参考：/,
  );
  assert.match(
    md,
    /## 镜头 2\n- 时长：4 秒\n- 画幅：9:16\n- 分辨率：0\.98\n- 模式：首尾帧\n- 状态：已生成\n- 参考：/,
  );
  assert.match(md, /- 产物：D:\\out\\shot-2\.mp4/);
  assert.deepEqual(parseStoryboard(md), shots);
  // 运行时字段不写进 MD；稳定键必须写进去，否则重载后端口映射会漂移。
  assert.doesNotMatch(md, /nodes|origin|createdBy|sb:/);
  assert.match(md, /- 键：S1/);
});

test("改镜号不改稳定 key，端口映射不随顺序漂移", () => {
  const renumbered = patchStoryboard(CONTRACT_MD, 0, { number: "7" });
  assert.equal(renumbered.shots[0].number, 7);
  assert.equal(renumbered.shots[0].key, "S1");
  const parsed = parseStoryboard(renumbered.md);
  assert.equal(parsed[0].number, 7);
  assert.equal(parsed[0].key, "S1");
  // 重新排序 MD 后旧 key 仍然跟着原镜头。
  const reordered = serializeStoryboard([parsed[1], parsed[0]]);
  assert.deepEqual(
    parseStoryboard(reordered).map((shot) => shot.key),
    ["S2", "S1"],
  );
});

test("表格就地编辑通过 patchStoryboard 同步回 MD", () => {
  const prompt = patchStoryboard(CONTRACT_MD, 0, { prompt: "New prompt line." });
  assert.equal(prompt.shots[0].prompt, "New prompt line.");
  assert.equal(parseStoryboard(prompt.md)[0].prompt, "New prompt line.");

  const timing = patchStoryboard(prompt.md, 0, { seconds: "7" });
  assert.equal(parseStoryboard(timing.md)[0].seconds, 7);
  assert.equal(parseStoryboard(timing.md)[1].seconds, 4);

  const media = patchStoryboard(timing.md, 0, { aspect: "9:16", resolution: "960x544" });
  assert.equal(parseStoryboard(media.md)[0].aspect, "9:16");
  assert.equal(parseStoryboard(media.md)[0].resolution, "960x544");

  const mode = patchStoryboard(timing.md, 1, { mode: "extend", status: "rework" });
  assert.equal(parseStoryboard(mode.md)[1].mode, "extend");
  assert.equal(parseStoryboard(mode.md)[1].status, "rework");

  const refs = patchStoryboard(mode.md, 1, { refs: { first: "picture7", cast: ["阿九"] } });
  assert.deepEqual(parseStoryboard(refs.md)[1].refs.cast, ["阿九"]);
  assert.equal(parseStoryboard(refs.md)[1].refs.first, "picture7");
  // 未编辑的参考保持原样。
  assert.equal(parseStoryboard(refs.md)[1].refs.last, "picture2");

  assert.equal(patchStoryboard(CONTRACT_MD, 9, { prompt: "x" }), null);
});

test("模式与状态沿用工作流枚举，未知值落到默认", () => {
  assert.equal(SHOT_MODES.length, Object.keys(SHOT_MODE_OPTIONS).length);
  assert.equal(normalizeShotMode("首尾帧"), "fl2va");
  assert.equal(normalizeShotMode("fl2va"), "fl2va");
  assert.equal(normalizeShotMode("不存在的模式"), DEFAULT_SHOT_MODE);
  assert.equal(normalizeShotMode(""), DEFAULT_SHOT_MODE);
  assert.equal(normalizeShotStatus("已生成"), "done");
  assert.equal(normalizeShotStatus("done"), "done");
  assert.equal(normalizeShotStatus("??"), DEFAULT_SHOT_STATUS);
  assert.equal(SHOT_STATUS.rework, "需返工");
  assert.equal(shotSeconds("12 秒"), 10);
  assert.equal(shotSeconds(0), 5);
});

test("单镜时长上限：偏好归一化、单格修改、追加行与整稿压回保持一致", () => {
  assert.equal(normalizeShotMaxSeconds(undefined), 10);
  assert.equal(normalizeShotMaxSeconds("7 秒"), 7);
  assert.equal(normalizeShotMaxSeconds(1), 2);
  assert.equal(normalizeShotMaxSeconds(99), 10);
  assert.equal(normalizeShotMaxSeconds("bad"), 10);
  assert.equal(shotSeconds("9 秒", 5), 5);
  assert.equal(shotSeconds("1 秒", 5), 2);
  assert.equal(shotSeconds(0, 5), 5);

  const patched = patchStoryboard(CONTRACT_MD, 0, { seconds: "8" }, 5);
  assert.equal(patched.shots[0].seconds, 5);
  assert.equal(parseStoryboard(patched.md)[0].seconds, 5);
  assert.equal(patched.shots[1].seconds, 4);

  const unchanged = clampStoryboardSeconds(CONTRACT_MD, 10);
  assert.equal(unchanged.clamped, 0);
  assert.equal(unchanged.md, CONTRACT_MD);

  const [first, second] = parseStoryboard(CONTRACT_MD);
  const oversize = serializeStoryboard([
    { ...first, seconds: 9 },
    { ...second, seconds: 4 },
  ]);
  const limited = clampStoryboardSeconds(oversize, 5);
  assert.equal(limited.clamped, 1);
  assert.equal(limited.maxSeconds, 5);
  assert.deepEqual(limited.shots.map((shot) => shot.seconds), [5, 4]);
  assert.deepEqual(parseStoryboard(limited.md).map((shot) => shot.seconds), [5, 4]);

  assert.equal(appendShot("", {}, 3).shots[0].seconds, 3);
  assert.equal(parseStoryboard(appendShot("", {}, 3).md)[0].seconds, 3);
  assert.equal(appendShot("").shots[0].seconds, 5);
});

test("参考读写支持角色卡/场景卡/首帧/尾帧，未知项保留在 extra", () => {
  const refs = parseShotRefs("角色卡·林默、阿九；场景卡·S1；首帧·p1；尾帧·p2；灯光参考·暖");
  assert.deepEqual(refs.cast, ["林默", "阿九"]);
  assert.deepEqual(refs.scenes, ["S1"]);
  assert.equal(refs.first, "p1");
  assert.equal(refs.last, "p2");
  assert.deepEqual(refs.extra, ["灯光参考·暖"]);
  assert.equal(formatShotRefs(refs), "角色卡·林默、阿九；场景卡·S1；首帧·p1；尾帧·p2；灯光参考·暖");
  // 重复名字去重，空串不产生元信息行。
  assert.deepEqual(parseShotRefs("角色卡·林默、林默").cast, ["林默"]);
  assert.equal(formatShotRefs(parseShotRefs("")), "");
});

test("拆镜节点带可识别的分镜标记，只认分镜自己的节点", () => {
  assert.equal(isStoryboardNode({ k: "text" }), false);
  assert.equal(isStoryboardNode({ k: "text", createdBy: "storyboard" }), true);
  assert.equal(shotMarker("s1", { key: "S1" }), "sb:s1:S1");
  assert.notEqual(shotMarker("s1", { key: "S1" }), shotMarker("s1", { key: "S2" }));
});

test("契约可回挂已有镜头节点并补出产物路径", () => {
  const story = createNode("story", 0, 0);
  const text = createNode("text", 0, 0, [story.id]);
  text.shot = "镜头 1";
  text.video = "v1";
  const video = createNode("video", 0, 0, [text.id]);
  video.id = "v1";
  video.path = "D:/out/shot-1.mp4";
  story.shots = [text.id];
  const map = new Map([
    [story.id, story],
    [text.id, text],
    [video.id, video],
  ]);
  const shots = parseStoryboard("## 镜头 1\nShot A");
  const [linked] = linkShotNodes(shots, story, (id) => map.get(id));
  assert.deepEqual(linked.nodes, [text.id, "v1"]);
  assert.equal(linked.output, "D:/out/shot-1.mp4");
  // 契约本身不被污染（纯函数，返回新对象）。
  assert.deepEqual(shots[0].nodes, []);
});

test("已有素材列表接收画布节点与文本文件并标注类型", () => {
  const story = createNode("story", 0, 0);
  const image = createNode("file", 0, 0);
  image.path = "S:/media/hero.png";
  image.url = "/media/hero.png";
  const video = createNode("file", 0, 0);
  video.path = "S:/media/clip.mp4";
  const audio = createNode("file", 0, 0);
  audio.path = "S:/media/line.wav";
  const text = createNode("text", 0, 0);
  text.text = "旁白";
  story.links = [image.id, video.id, audio.id, text.id];
  story.textFiles = [{ name: "notes.md", text: "角色参考笔记" }];
  story.notes = { [audio.id]: "轻快钢琴" };
  const map = new Map([image, video, audio, text].map((node) => [node.id, node]));
  const refs = referenceList(story, (id) => map.get(id));
  assert.deepEqual(
    refs.map((ref) => ref.kind),
    ["图片", "视频", "音频", "文本", "文本文件"],
  );
  assert.equal(refs.at(-1).name, "notes.md");

  const request = prepRequest(story, (id) => map.get(id));
  assert.equal(request.refs.length, 3);
  assert.match(request.extra, /notes\.md/);
  assert.match(request.extra, /角色参考笔记/);
  assert.match(request.extra, /旁白/);
  // 文本文件不算画面数。
  assert.equal(request.count, 4);
});

test("空分镜也能加第一行，镜号与键稳定且不覆盖已有行", () => {
  const first = appendShot("");
  assert.equal(first.shots.length, 1);
  assert.equal(first.shots[0].number, 1);
  assert.equal(first.shots[0].key, "S1");
  assert.match(first.md, /## 镜头 1/);

  const second = appendShot(first.md);
  assert.equal(second.shots.length, 2);
  assert.equal(second.shots[1].number, 2);
  assert.equal(second.shots[1].key, "S2");
  assert.match(second.md, /## 镜头 1[\s\S]*## 镜头 2/);
});

test("正文中的「第2镜」或 Markdown 字样不会被当成新分镜标题", () => {
  const shots = Array.from({ length: 4 }, (_, i) => ({
    key: `S${i + 1}`,
    number: i + 1,
    seconds: 5,
    aspect: i === 1 ? "9:16" : "16:9",
    resolution: "0.5",
    mode: "standard",
    status: "draft",
    refs: { cast: [], scenes: [], first: "", last: "", extra: [] },
    materials: [],
    prompt: i === 1
      ? "第2镜：请严格竖屏构图。\n第二段提到 ## 镜头 3 也只是画面文字。"
      : `第${i + 1}镜：普通正文。`,
  }));
  const md = serializeStoryboard(shots);
  const parsed = parseStoryboard(md);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[1].prompt, shots[1].prompt);
  assert.equal(parsed[1].aspect, "9:16");
  // 表格改时长的整行重写也不能把提示词里的「第2镜」当成标题而复制/清空。
  const patched = patchStoryboard(md, 1, { seconds: "8" });
  const after = parseStoryboard(patched.md);
  assert.equal(after.length, 4);
  assert.equal(after[1].prompt, shots[1].prompt);
  assert.equal(after[1].seconds, 8);
});

test("没有 Markdown 标题时仍兼容旧版行首「镜头 N」「第N镜」标题", () => {
  const legacy = parseStoryboard("镜头 1：列车进站\n镜头 2：车门打开");
  assert.deepEqual(legacy.map((shot) => [shot.number, shot.prompt]), [[1, "列车进站"], [2, "车门打开"]]);
  const numbered = parseStoryboard("第一镜：雨夜站台\n第二镜：车门打开");
  assert.deepEqual(numbered.map((shot) => shot.number), [1, 2]);
  // 行中间提到的字样不是标题。
  const prose = parseStoryboard("雨夜站台，第2镜要改成近景。\n下一行继续写。");
  assert.equal(prose.length, 0);
});

test("分镜卡把表格与素材列表渲染进同一张卡，提示词只来自表格与连线", () => {
  const app = readFileSync(new URL("../../js/app.js", import.meta.url), "utf8");
  assert.match(app, /class="shotTable"/);
  assert.match(app, /class="deskShotTable"/);
  assert.match(app, /data-input="shot-field"/);
  assert.match(app, /data-change="shot-status"/);
  assert.match(app, /class="materialTable"/);
  assert.doesNotMatch(app, /class="inlinePrompt/);
  assert.match(app, /validationHint/);
});

test("素材确认只写进选中的那一镜，其他镜头保持原样", () => {
  const shots = parseStoryboard(CONTRACT_MD);
  assert.equal(shots.length, 2);
  const card = { role: "道具", name: "红伞", requirement: "必需" };
  const result = applyShotMaterial(shots, 1, card);
  assert.equal(result.changed, true);
  assert.equal(result.shot.number, shots[1].number);
  assert.equal(result.shot.materials.at(-1).name, "红伞");
  assert.equal(result.shot.materials.at(-1).role, "道具");
  // 第 1 镜没有被顺带修改。
  assert.deepEqual(result.shots[0], shots[0]);
  // 原数组保持不变，取消时可以直接沿用旧绑定。
  assert.deepEqual(shots[1].materials, parseStoryboard(CONTRACT_MD)[1].materials);
});

test("素材确认在目标不存在、重复或未选时拒绝写入并保留旧数据", () => {
  const shots = parseStoryboard(CONTRACT_MD);
  const card = { role: "道具", name: "红伞" };
  const missing = applyShotMaterial(shots, 9, card);
  assert.equal(missing.changed, false);
  assert.equal(missing.shots, shots);
  assert.equal(applyShotMaterial(shots, 0, { role: "道具", name: "" }).changed, false);
  const once = applyShotMaterial(shots, 0, card);
  const twice = applyShotMaterial(once.shots, 0, card);
  assert.equal(twice.changed, false);
  assert.equal(twice.reason, "duplicate");
  assert.equal(twice.shots, once.shots);
});

test("素材目标清单标出每镜已有素材数量与是否已含该素材", () => {
  const shots = [
    { ...parseStoryboard(CONTRACT_MD)[0], materials: [{ role: "角色", name: "林默" }] },
    { ...parseStoryboard(CONTRACT_MD)[1], materials: [] },
  ];
  const targets = shotMaterialTargets(shots, { name: "林默" });
  assert.deepEqual(
    targets.map((target) => [target.index, target.count, target.has]),
    [[0, 1, true], [1, 0, false]],
  );
  assert.deepEqual(targets.map((target) => target.number), [1, 2]);
});

test("按原文写入素材时其他镜头字节不变，重复素材也不再补 ｜1/｜2", () => {
  const md = [
    "## 镜头 1\n- 时长：5 秒\n- 画幅：16:9\n- 分辨率：0.5\n- 状态：待生成\n- 素材：角色·林默｜必需｜参考\n- 键：S1\n\n雨夜站台，林默拖着旧皮箱。",
    "## 镜头 2\n- 时长：8 秒\n- 画幅：9:16\n- 分辨率：0.5\n- 状态：待生成\n- 素材：角色·林默｜必需｜参考\n- 键：S2\n\n林默在售票机前停下。",
    "## 镜头 3\n- 时长：6 秒\n- 画幅：16:9\n- 分辨率：0.5\n- 状态：待生成\n- 键：S3\n\n列车进站，灯光扫过站台。",
  ].join("\n\n");
  const before1 = md.split("## 镜头 2")[0];
  const before3 = `## 镜头 3${md.split("## 镜头 3")[1]}`;
  const result = applyShotMaterialMarkdown(md, 1, { role: "道具", name: "红伞", requirement: "必需" });
  assert.equal(result.changed, true);
  assert.equal(result.md.split("## 镜头 2")[0], before1);
  assert.equal(`## 镜头 3${result.md.split("## 镜头 3")[1]}`, before3);
  assert.match(result.md, /## 镜头 2[\s\S]*素材：角色·林默｜必需｜参考｜1；道具·红伞｜必需｜参考｜1/);
  assert.doesNotMatch(result.md, /林默｜1\/|红伞｜1\//);
  // 目标镜已有同名素材时拒绝，原文完全不动。
  const duplicate = applyShotMaterialMarkdown(md, 0, { role: "角色", name: "林默" });
  assert.equal(duplicate.changed, false);
  assert.equal(duplicate.md, md);
  assert.equal(duplicate.reason, "duplicate");
});

test("按原文写入素材会给没有素材行的目标镜补一行，其他行不动", () => {
  const md = "## 镜头 1\n- 时长：5 秒\n- 键：S1\n\n第一镜。\n\n## 镜头 2\n- 时长：6 秒\n- 键：S2\n\n第二镜。";
  const result = applyShotMaterialMarkdown(md, 0, { role: "场景", name: "旧站台" });
  assert.equal(result.changed, true);
  assert.match(result.md, /## 镜头 1\n- 时长：5 秒\n- 键：S1\n- 素材：场景·旧站台｜必需｜参考｜1\n\n第一镜。/);
  assert.ok(result.md.endsWith("## 镜头 2\n- 时长：6 秒\n- 键：S2\n\n第二镜。"));
  assert.equal(applyShotMaterialMarkdown(md, 9, { name: "旧站台" }).changed, false);
});
