import test from "node:test";
import assert from "node:assert/strict";

import {
  ANCHOR_LIMIT,
  ANCHOR_PREFIX,
  AUDIT_CODES,
  auditLine,
  auditShots,
  castBrief,
  detectSceneId,
  normalizeText,
  parseCast,
  parseScenes,
  sceneBrief,
  shotAnchorLine,
} from "../../js/consistency.js";
import { createNode } from "../../js/board-graph.js";
import {
  DirectorEngine,
  STORY_SKILL,
  createShotNodes,
  parseMarkdownImport,
  parseShots,
  prepExport,
  rememberStoryboard,
  shotSource,
} from "../../js/director.js";

test("parseCast tolerates missing columns and duplicate names", () => {
  const cast = parseCast(
    "林默｜28｜黑短发｜深灰风衣｜主角\n\n林默｜28｜黑短发｜深灰风衣｜主角\n周岚",
  );
  assert.equal(cast.length, 1);
  assert.equal(cast[0].name, "林默");
  assert.equal(cast[0].wardrobe, "深灰风衣");
  assert.equal(cast[0].role, "主角");

  // 缺列留空、ASCII 竖线也接受、次级列不丢
  const sparse = parseCast("周岚｜35\n\n阿哑|||旧棉袄|配角|沉默");
  assert.equal(sparse.length, 2);
  assert.equal(sparse[0].age, "35");
  assert.equal(sparse[0].look, "");
  assert.equal(sparse[1].name, "阿哑");
  assert.equal(sparse[1].wardrobe, "旧棉袄");
  assert.equal(sparse[1].role, "配角、沉默");
  assert.deepEqual(parseCast(null), []);
  assert.deepEqual(parseCast("只有名字"), []);
});

test("parseScenes reads id, place, time, light, props and dedupes ids", () => {
  const scenes = parseScenes(
    "S1 站台·夜｜顶灯冷白、湿地面反光｜铁栅栏、长椅、电子屏｜站台东侧与轨道西侧\n\n" +
      "S1 站台·夜｜重复场次｜被丢弃｜无\n" +
      "S2 车厢·晨｜侧窗逆光｜折叠桌、行李架｜过道两端",
  );
  assert.equal(scenes.length, 2);
  assert.deepEqual(
    { id: scenes[0].id, place: scenes[0].place, time: scenes[0].time },
    { id: "S1", place: "站台", time: "夜" },
  );
  assert.equal(scenes[0].light, "顶灯冷白、湿地面反光");
  assert.equal(scenes[0].props, "铁栅栏、长椅、电子屏");
  assert.equal(scenes[0].angles, "站台东侧与轨道西侧");
  assert.equal(scenes[1].id, "S2");
  assert.equal(scenes[1].time, "晨");
});

test("castBrief and sceneBrief stay scoped to the given names / scene id", () => {
  const cast = parseCast(
    "林默｜28｜黑短发、左侧眉尾旧疤、瘦削｜深灰长风衣、白衬衫、黑手套｜主角\n" +
      "周岚｜35｜齐肩卷发、圆框眼镜｜卡其色工装、红围巾｜搭档",
  );
  const scenes = parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏、长椅｜东侧");
  assert.match(castBrief(cast, ["林默"]), /林默：28 岁，黑短发/);
  assert.doesNotMatch(castBrief(cast, ["林默"]), /周岚/);
  assert.equal(castBrief(cast, []), "");
  assert.equal(castBrief(cast, ["无名氏"]), "");
  assert.match(sceneBrief(scenes, "s1"), /^场景 S1 站台·夜：顶灯冷白；铁栅栏、长椅$/);
  assert.equal(sceneBrief(scenes, "S9"), "");
});

test("shotAnchorLine only injects characters present in the shot", () => {
  const cast = parseCast(
    "林默｜28｜黑短发｜深灰风衣｜主角\n周岚｜35｜卷发｜工装｜搭档",
  );
  const line = shotAnchorLine({
    cast,
    scenes: [],
    shot: "镜头 3：周岚推门进来，把伞放在门口",
  });
  assert.match(line, /周岚/);
  assert.doesNotMatch(line, /林默/);
  assert.ok(line.length <= 140);
  assert.ok(line.startsWith(ANCHOR_PREFIX));
});

test("shotAnchorLine returns empty string for an empty scene shot", () => {
  assert.equal(shotAnchorLine({ cast: [], scenes: [], shot: "空镜：雨落在铁轨上" }), "");
  assert.equal(shotAnchorLine({}), "");
  assert.equal(shotAnchorLine(), "");
});

test("shotAnchorLine matches the scene card and truncates long cards", () => {
  const cast = parseCast(
    `林默｜28｜${"黑短发、".repeat(9)}｜${"深灰长风衣、".repeat(6)}｜主角`,
  );
  const scenes = parseScenes(
    "S1 站台·夜｜顶灯冷白、湿地面反光、远处信号灯泛红｜铁栅栏、长椅、电子屏、售票厅、积水坑｜站台东侧与轨道西侧",
  );
  const line = shotAnchorLine({
    cast,
    scenes,
    shot: "镜头 1：林默站在 S1 站台，列车进站",
  });
  assert.ok(line.startsWith(ANCHOR_PREFIX));
  assert.ok(line.length <= ANCHOR_LIMIT);
  assert.ok(line.endsWith("…"));
  assert.match(line, /林默/);
  assert.equal(detectSceneId(scenes, "镜头 1：林默站在 S1 站台"), "S1");
  assert.equal(detectSceneId(scenes, "镜头 1：有人穿过站台"), "S1");
  assert.equal(detectSceneId([], "镜头 1"), "");

  const single = shotAnchorLine({
    cast: [],
    scenes: parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧"),
    shot: "雨落在站台铁轨上",
  });
  assert.match(single, /场景 S1 站台·夜/);

  // 未命中场景与角色时不注入
  assert.equal(
    shotAnchorLine({
      cast: [],
      scenes: parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧"),
      shot: "雨落在铁轨上",
    }),
    "",
  );
});

test("auditShots flags banned reference words as error", () => {
  const cast = parseCast("林默｜28｜黑短发｜深灰长风衣、白手套｜主角");
  const scenes = parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏、长椅｜东侧");
  const r = auditShots({
    shots: [{ number: 1, text: "同上，林默站在站台，顶灯冷白，深灰长风衣" }],
    cast,
    scenes,
  });
  assert.equal(
    r.issues.find((i) => i.code === AUDIT_CODES.BANNED_REF)?.level,
    "error",
  );
  assert.equal(r.summary.errors, 1);
  assert.equal(r.summary.checked, 1);
  assert.match(auditLine(r.issues[0]), /^镜头 1：出现「同上」/);
});

test("auditShots warns when a character appears without wardrobe", () => {
  const cast = parseCast("林默｜28｜黑短发｜深灰长风衣、白手套｜主角");
  const scenes = parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏、长椅｜东侧");
  const r = auditShots({
    shots: [{ number: 1, text: "林默走进站台，顶灯冷白，铁栅栏在右侧" }],
    cast,
    scenes,
  });
  const hit = r.issues.find((i) => i.code === AUDIT_CODES.NO_WARDROBE);
  assert.equal(hit?.shot, 1);
  assert.equal(hit.level, "warn");
  assert.match(hit.message, /未写服装（角色卡：深灰长风衣、白手套）/);
  assert.equal(r.summary.errors, 0);

  // 写了任一件服装就不再提示
  const ok = auditShots({
    shots: [{ number: 1, text: "林默走进站台，深灰长风衣下摆滴水，顶灯冷白" }],
    cast,
    scenes,
  });
  assert.equal(ok.issues.some((i) => i.code === AUDIT_CODES.NO_WARDROBE), false);
});

test("auditShots reports duplicate consecutive shots", () => {
  const cast = parseCast("林默｜28｜黑短发｜深灰长风衣、白手套｜主角");
  const scenes = parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏、长椅｜东侧");
  const text = "林默站在站台边，深灰长风衣被风吹起，顶灯冷白";
  const r = auditShots({
    shots: [
      { number: 1, text },
      { number: 2, text },
    ],
    cast,
    scenes,
  });
  const dup = r.issues.find((i) => i.code === AUDIT_CODES.DUPLICATE);
  assert.equal(dup?.shot, 2);
  assert.equal(dup.level, "error");
  assert.match(dup.message, /与镜头 1/);

  // 前 16 字相同即判定，标点与空白不计
  const head = "林默站在站台边，深灰长风衣被风吹起，顶灯冷白，列车尚未进站";
  const head2 = "林默站在站台边, 深灰长风衣被风吹起, 顶灯冷白, 广播响了两次";
  const near = auditShots({
    shots: [
      { number: 1, text: head },
      { number: 2, text: head2 },
    ],
    cast,
    scenes,
  });
  assert.ok(near.issues.some((i) => i.code === AUDIT_CODES.DUPLICATE));
});

test("auditShots is silent for a well-formed empty shot with no cast", () => {
  const cast = parseCast("林默｜28｜黑短发｜深灰长风衣、白手套｜主角");
  const scenes = parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏、长椅｜东侧");
  const r = auditShots({
    shots: [{ number: 1, text: "空镜：雨点打在铁轨上，站台顶灯在积水里拉出长条反光" }],
    cast,
    scenes,
  });
  assert.equal(r.summary.errors, 0);
  assert.equal(r.issues.some((i) => i.code === AUDIT_CODES.NO_SCENE), false);
  assert.equal(r.issues.some((i) => i.code === AUDIT_CODES.NO_LIGHT), false);
  assert.ok(r.issues.some((i) => i.code === AUDIT_CODES.NO_CAST));
});

test("auditShots reports missing scene, missing light and too-short bodies", () => {
  const scenes = parseScenes("S1 站台·夜｜顶灯冷白｜铁栅栏、长椅｜东侧");
  const r = auditShots({
    shots: [{ number: 7, text: "他走过来" }],
    scenes,
  });
  const codes = r.issues.map((i) => i.code);
  assert.ok(codes.includes(AUDIT_CODES.NO_SCENE));
  assert.ok(codes.includes(AUDIT_CODES.NO_LIGHT));
  assert.ok(codes.includes(AUDIT_CODES.TOO_SHORT));
  assert.equal(r.summary.errors, 0);
  assert.deepEqual(auditShots({}), { issues: [], summary: { errors: 0, warnings: 0, checked: 0 } });
});

test("cast/scene cards survive the Markdown export → import roundtrip", () => {
  const doc = createNode("story", 0, 0);
  doc.script = "S1";
  doc.cast = "林默｜28｜黑短发｜深灰风衣｜主角";
  doc.scenes = "S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧";
  const exported = prepExport(doc);
  assert.match(exported, /# 角色卡\n\n林默｜28｜黑短发｜深灰风衣｜主角/);
  assert.match(exported, /# 场景卡\n\nS1 站台·夜｜顶灯冷白｜铁栅栏｜东侧/);

  const target = createNode("story", 0, 0);
  parseMarkdownImport(target, exported);
  assert.equal(target.cast, doc.cast);
  assert.equal(target.scenes, doc.scenes);
  assert.equal(target.script, "S1");
});

test("board skill requires reciting the cards without rewriting them", () => {
  assert.match(STORY_SKILL.board, /角色卡/);
  assert.match(STORY_SKILL.board, /场景卡/);
  assert.match(STORY_SKILL.board, /不得改写卡面事实/);
});

test("createShotNodes prefixes each anchor once without touching existing nodes", () => {
  const story = createNode("story", 0, 0);
  story.cast = "林默｜28｜黑短发｜深灰长风衣｜主角\n周岚｜35｜卷发｜工装｜搭档";
  story.scenes = "S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧";
  story.md = "## 镜头 1\n林默走进 S1 站台，顶灯冷白\n## 镜头 2\n空镜：雨落在铁轨上";
  const board = { nodes: [story] };
  const get = (id) => board.nodes.find((x) => x.id === id);
  let seq = 1;
  const uid = () => `c${seq++}`;

  const first = createShotNodes(board, story, get, uid);
  const [s1, s2] = first.pairs.map(([s]) => s);
  assert.equal(s1.anchor, true);
  assert.ok(s1.text.startsWith(ANCHOR_PREFIX));
  assert.match(s1.text, /林默/);
  assert.doesNotMatch(s1.text, /周岚/);
  assert.ok(s1.text.split("\n")[1].includes("林默走进"));
  assert.equal(s2.anchor, false);
  assert.equal(s2.text, "空镜：雨落在铁轨上");

  // 原节点未被污染；再次拆镜产生新节点，锚点不叠加
  assert.equal(story.md.includes(ANCHOR_PREFIX), false);
  const second = createShotNodes(board, story, get, uid);
  const [, n2] = second.pairs.map(([s]) => s);
  assert.equal(n2.anchor, false);
  assert.equal(n2.text.split(ANCHOR_PREFIX).length - 1, 0);
  assert.equal(s1.text.split(ANCHOR_PREFIX).length - 1, 1);
});

test("createShotNodes never throws on malformed cards", () => {
  const story = createNode("story", 0, 0);
  story.cast = null;
  story.scenes = "｜｜｜";
  story.md = "## 镜头 1\n有人推门";
  const board = { nodes: [story] };
  const { pairs } = createShotNodes(board, story, () => null, () => "x1");
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0][0].text, "有人推门");
});

test("rememberStoryboard stores the audit summary without blocking the save", () => {
  const n = createNode("story", 0, 0);
  n.cast = "林默｜28｜黑短发｜深灰长风衣｜主角";
  n.scenes = "S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧";
  rememberStoryboard(n, "## 镜头 1\n同上，林默站在站台，顶灯冷白");
  assert.match(n.md, /同上/);
  assert.equal(n.audit.errors, 1);
  assert.equal(n.audit.checked, 1);
  assert.ok(n.audit.issues.some((i) => i.code === AUDIT_CODES.BANNED_REF));

  // 纯空镜不产生硬错误，保存照旧
  rememberStoryboard(n, "## 镜头 1\n空镜：雨落在铁轨上，站台顶灯拉出长条反光");
  assert.equal(n.audit.errors, 0);
  assert.equal(n.audit.checked, 1);
});

test("normalizeText folds width and drops punctuation for comparisons", () => {
  assert.equal(normalizeText("Ｓ１ 站台·夜，"), "s1站台夜");
  assert.equal(normalizeText(null), "");
  assert.equal(parseShots("## 镜头 1\nA").length, 1);
  assert.equal(shotSource(createNode("story", 0, 0)), undefined);
});

test("review instruction carries this shot's anchor and rule findings", async () => {
  const story = createNode("story", 0, 0);
  story.cast = "林默｜28｜黑短发｜深灰长风衣｜主角";
  story.scenes = "S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧";
  const shot = createNode("text", 100, 0, [story.id]);
  shot.text = "【锚点】林默：28 岁，黑短发\n林默站在 S1 站台，顶灯冷白";
  shot.shot = "镜头 3";
  const vid = createNode("video", 300, 0, [shot.id]);
  shot.video = vid.id;
  vid.path = "out/a.mp4";
  vid.completed = true;
  const board = { nodes: [story, shot, vid] };
  const instructions = [];
  const engine = new DirectorEngine({
    getBoard: () => board,
    uid: () => "r1",
    hasAnyBatchOrJob: () => false,
    hasRunningJobs: () => false,
    confirm: () => true,
    toast: () => {},
    setNote: (n, t) => {
      n.note = t;
    },
    draw: () => {},
    save: () => {},
    lines: () => {},
    jump: () => {},
    monitorBatch: () => {},
    updateNodeStatus: () => {},
    askDirector: async (instruction) => {
      instructions.push(instruction);
      return JSON.stringify({ status: "通过", reason: "同一人" });
    },
    splitShots: () => {},
    runNode: async () => {},
    renderCut: async (cut) => {
      cut.path = "edits/final.mp4";
    },
    focusNodes: () => {},
    downloadMarkdown: () => {},
    createSceneFromBrief: () => {},
    exportScene: async () => ({ file: "a.blend" }),
    suggestCutEdits: async () => {},
    sleep: async () => {},
    pollIntervalMs: 1,
  });

  story.batch = {
    phase: "review",
    queue: [shot.id],
    index: 0,
    output: vid.id,
    done: [],
    audit: [],
    review: true,
    shotGate: false,
    cutGate: false,
  };
  await engine.execute(story.id, "continue");
  assert.equal(instructions.length, 1);
  assert.match(instructions[0], /本镜锚点/);
  assert.match(instructions[0], /林默：28 岁/);
  assert.match(instructions[0], /规则检查/);
  assert.match(instructions[0], /镜头 3：林默出场但未写服装/);
  assert.equal(vid.audit, "通过 · 同一人");
});
