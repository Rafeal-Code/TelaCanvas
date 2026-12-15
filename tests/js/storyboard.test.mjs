import test from "node:test";
import assert from "node:assert/strict";

import { createNode } from "../../js/board-graph.js";
import {
  createShotNodes,
  parseShots,
  prepRequest,
  referenceList,
  rememberStoryboard,
} from "../../js/director.js";
import {
  DEFAULT_SHOT_MODE,
  DEFAULT_SHOT_STATUS,
  SHOT_MODE_OPTIONS,
  SHOT_STATUS,
  SHOT_MODES,
  formatShotRefs,
  isStoryboardNode,
  linkShotNodes,
  normalizeShotMode,
  normalizeShotStatus,
  parseShotRefs,
  parseStoryboard,
  patchStoryboard,
  serializeStoryboard,
  shotMarker,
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
  assert.equal(shotSeconds("12 秒"), 10); // 上限 SHOT_SECONDS.max
  assert.equal(shotSeconds(0), 5);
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

test("parseShots 复用契约解析：元信息不进入正文", () => {
  const blocks = parseShots(CONTRACT_MD);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[1].text, "Close-up of a hand clutching a torn ticket, flickering sign light.");
  assert.equal(blocks[1].meta.seconds, "4 秒");
  // 旧格式（标题后直接正文）不受影响。
  assert.deepEqual(
    parseShots(LEGACY_MD).map((block) => block.text),
    ["Rain falls on the platform.", "A man opens an umbrella."],
  );
});

test("rememberStoryboard 接受带元信息的分镜并保留契约", () => {
  const n = createNode("story", 0, 0);
  rememberStoryboard(n, CONTRACT_MD);
  assert.equal(n.rawReply, undefined);
  const shots = parseStoryboard(n.md);
  assert.equal(shots[1].status, "done");
  // 只有元信息、没有正文的分镜仍视为无效。
  const empty = createNode("story", 0, 0);
  assert.throws(() => rememberStoryboard(empty, "## 镜头 1\n- 时长：5 秒"), /缺少|正文/);
});

test("拆镜节点带可识别的分镜标记，后续重建可只删自己的节点", () => {
  const story = createNode("story", 0, 0);
  story.md = LEGACY_MD;
  story.links = [];
  const board = { nodes: [story] };
  const getNode = (id) => board.nodes.find((node) => node.id === id);
  let seq = 0;
  const { pairs } = createShotNodes(board, story, getNode, () => `n${++seq}`);
  assert.equal(pairs.length, 2);
  const [text, video] = pairs[0];
  for (const node of [text, video]) {
    assert.equal(node.createdBy, "storyboard");
    assert.equal(node.sbKey, "S1");
    assert.ok(isStoryboardNode(node));
  }
  assert.equal(isStoryboardNode({ k: "text" }), false);
  assert.equal(shotMarker(story.id, { key: "S1" }), `sb:${story.id}:S1`);
  assert.notEqual(shotMarker(story.id, { key: "S1" }), shotMarker(story.id, { key: "S2" }));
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
