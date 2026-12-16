import test from "node:test";
import assert from "node:assert/strict";

import { createNode } from "../../js/board-graph.js";
import {
  normalizeCarry,
  pickShotRefs,
  refBudget,
} from "../../js/consistency.js";
import { DirectorEngine, createShotNodes } from "../../js/director.js";

function addRef(story, nodes, { id, path, role, view = "", note = "" }) {
  const n = createNode("file", 0, 0);
  n.id = id;
  n.path = path;
  n.url = "/" + path;
  story.links.push(id);
  story.carry[id] = { role, view };
  story.notes[id] = note;
  nodes.push(n);
  return n;
}

function storyBoard({ md, cast = "", scenes = "", chainMode = false, refs = [] }) {
  const story = createNode("story", 0, 0);
  story.cast = cast;
  story.scenes = scenes;
  story.md = md;
  story.chainMode = chainMode;
  story.links = [];
  story.carry = {};
  story.notes = {};
  const nodes = [story];
  for (const ref of refs) addRef(story, nodes, ref);
  const board = { nodes };
  let seq = 1;
  const uid = () => `n${seq++}`;
  const get = (id) => board.nodes.find((x) => x.id === id);
  return { story, board, get, uid };
}

function chainEngine(board, get, overrides = {}) {
  return new DirectorEngine({
    getBoard: () => board,
    uid: () => `x${board.nodes.length}`,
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
    askDirector: async () => "## 镜头 1\nA\n## 镜头 2\nB",
    splitShots: (host) => {
      const { pairs, summary } = createShotNodes(board, host, get, () => `s${board.nodes.length}`);
      return { pairs, summary };
    },
    runNode: async (id) => {
      const v = get(id);
      v.completed = true;
      v.path = `out/${id}.mp4`;
      v.url = `/seed/${id}.mp4`;
    },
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
    ...overrides,
  });
}

function startBatch(story) {
  story.batch = {
    phase: "video",
    queue: story.shots.slice(),
    index: 0,
    done: [],
    audit: [],
    hd: false,
    review: false,
    shotGate: false,
    cutGate: false,
  };
}

const CAST = "林默｜28｜黑短发｜深灰风衣｜主角";
const SCENES = "S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧\nS2 车厢·晨｜侧窗逆光｜折叠桌｜过道";

test("normalizeCarry upgrades legacy booleans and clamps unknown fields", () => {
  assert.deepEqual(normalizeCarry(true), { role: "通用", view: "" });
  assert.deepEqual(normalizeCarry({ role: "角色", view: "正" }), { role: "角色", view: "正" });
  assert.deepEqual(normalizeCarry({ role: "路人", view: "俯" }), { role: "通用", view: "" });
  assert.equal(normalizeCarry(false), null);
  assert.equal(normalizeCarry(null), null);
  assert.equal(normalizeCarry([]), null);
});

test("pickShotRefs filters by character name and scene id", () => {
  const refs = [
    { id: "r1", carry: { role: "角色", view: "正" }, name: "林默" },
    { id: "r2", carry: { role: "角色", view: "正" }, name: "周岚" },
    { id: "r3", carry: { role: "场景", view: "" }, sceneId: "S1" },
  ];
  assert.deepEqual(
    pickShotRefs({ shot: "林默在站台等车", sceneId: "S1", refs }).map((x) => x.id),
    ["r1", "r3"],
  );
  assert.deepEqual(
    pickShotRefs({ shot: "周岚推门进来", sceneId: "S1", refs }).map((x) => x.id),
    ["r2", "r3"],
  );
  // 场号不匹配且镜头没写地点时，场景图不入选
  assert.deepEqual(
    pickShotRefs({ shot: "林默在站台等车", sceneId: "S2", refs }).map((x) => x.id),
    ["r1"],
  );
  // 场号省略时按地点关键词匹配
  assert.deepEqual(
    pickShotRefs({ shot: "雨落在站台铁轨上", refs: [{ id: "r3", carry: { role: "场景" }, place: "站台" }] }).map(
      (x) => x.id,
    ),
    ["r3"],
  );
});

test("an empty shot keeps no character or scene image, but 通用 always joins", () => {
  const refs = [
    { id: "r1", carry: { role: "角色" }, name: "林默" },
    { id: "r2", carry: { role: "场景" }, sceneId: "S1" },
  ];
  assert.deepEqual(pickShotRefs({ shot: "", refs }), []);
  assert.deepEqual(
    pickShotRefs({ shot: "", refs: [{ id: "g", carry: true }] }).map((x) => [x.id, x.role]),
    [["g", "通用"]],
  );
});

test("refBudget keeps 角色 > 场景 > 道具 > 通用 and caps at the limit", () => {
  const picked = [
    { id: "a", role: "道具" },
    { id: "b", role: "角色" },
    { id: "c", role: "场景" },
    { id: "d", role: "角色" },
  ];
  assert.deepEqual(refBudget(picked, 3).map((x) => x.id), ["b", "d", "c"]);
  assert.deepEqual(refBudget(picked).map((x) => x.id), ["b", "d", "c"]);
  assert.deepEqual(refBudget([...picked, { id: "g", role: "通用" }], 4).map((x) => x.id), [
    "b",
    "d",
    "c",
    "a",
  ]);
  assert.deepEqual(refBudget(picked, 0), []);
});

test("createShotNodes picks per shot, stores s.refs and reports truncation", () => {
  const { story, board, get, uid } = storyBoard({
    md: "## 镜头 1\n林默在 S1 站台握着钥匙",
    cast: CAST,
    scenes: SCENES,
    refs: [
      { id: "r1", path: "linmo-正.png", role: "角色", view: "正", note: "林默" },
      { id: "r2", path: "linmo-侧.png", role: "角色", view: "侧", note: "林默" },
      { id: "r3", path: "s1.png", role: "场景", note: "S1" },
      { id: "r4", path: "key.png", role: "道具", note: "钥匙" },
    ],
  });
  const { pairs, summary } = createShotNodes(board, story, get, uid);
  const [s, v] = pairs[0];
  assert.deepEqual(s.refs, ["r1", "r2", "r3"]);
  assert.deepEqual(v.links, [s.id, "r1", "r2", "r3"]);
  // New cards carry the default workflow value from the single workflow table.
  assert.equal(v.p.video_submode, "standard");
  assert.deepEqual(summary.roles, { 角色: 2, 场景: 1, 道具: 0, 通用: 0 });
  assert.equal(summary.truncated, 1);
  assert.equal(summary.refs, 3);
});

test("split note reports role counts and budget truncation", async () => {
  const { story, board, get, uid } = storyBoard({
    md: "## 镜头 1\n林默在 S1 站台握着钥匙",
    cast: CAST,
    scenes: SCENES,
    refs: [
      { id: "r1", path: "linmo-正.png", role: "角色", note: "林默" },
      { id: "r2", path: "linmo-侧.png", role: "角色", note: "林默" },
      { id: "r3", path: "s1.png", role: "场景", note: "S1" },
      { id: "r4", path: "key.png", role: "道具", note: "钥匙" },
    ],
  });
  const engine = chainEngine(board, get, {
    splitShots: (host) => createShotNodes(board, host, get, uid).summary,
  });
  await engine.execute(story.id, "split");
  assert.match(story.note, /本镜参考：角色 2、场景 1，按 3 张预算截断 1 张/);
});

test("chainMode links each later shot to the previous tail frame as first frame", async () => {
  const { story, board, get } = storyBoard({
    md: "## 镜头 1\n林默走进 S1 站台\n## 镜头 2\n林默抬头看电子屏\n## 镜头 3\n林默转身离开",
    cast: CAST,
    scenes: "S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧",
    chainMode: true,
  });
  createShotNodes(board, story, get, (() => {
    let i = 1;
    return () => `n${i++}`;
  })());
  const calls = [];
  const engine = chainEngine(board, get, {
    extractFrame: async (path, at) => {
      calls.push([path, at]);
      return { path: `frames/f${calls.length}.png`, url: `/prod/frame/f${calls.length}.png` };
    },
  });
  startBatch(story);
  await engine.execute(story.id, "continue");

  const videos = board.nodes.filter((n) => n.k === "video");
  const frames = board.nodes.filter((n) => n.k === "file");
  assert.equal(frames.length, 2);
  assert.equal(frames[0].msg, "上一镜尾帧");
  assert.equal(frames[0].path, "frames/f1.png");
  assert.deepEqual(calls, [
    [videos[0].path, 0.98],
    [videos[1].path, 0.98],
  ]);
  assert.equal(videos[0].p.video_submode, "standard");
  assert.equal(videos[0].links.length, 1);
  assert.equal(videos[1].p.video_submode, "fl2va");
  assert.deepEqual(videos[1].links, [frames[0].id, story.shots[1]]);
  assert.equal(videos[2].p.video_submode, "fl2va");
  assert.deepEqual(videos[2].links, [frames[1].id, story.shots[2]]);
  assert.equal(story.batch, undefined);
});

test("a failed tail-frame export falls back to multiref without stopping the batch", async () => {
  const { story, board, get } = storyBoard({
    md: "## 镜头 1\n林默走进 S1 站台\n## 镜头 2\n林默抬头看电子屏\n## 镜头 3\n林默转身离开",
    cast: CAST,
    scenes: "S1 站台·夜｜顶灯冷白｜铁栅栏｜东侧",
    chainMode: true,
    refs: [{ id: "g", path: "look.png", role: "通用" }],
  });
  createShotNodes(board, story, get, (() => {
    let i = 1;
    return () => `n${i++}`;
  })());
  const notes = [];
  const engine = chainEngine(board, get, {
    setNote: (n, t) => {
      n.note = t;
      notes.push(t);
    },
    extractFrame: async () => {
      throw Error("ffmpeg 失败");
    },
  });
  startBatch(story);
  await engine.execute(story.id, "continue");

  const videos = board.nodes.filter((n) => n.k === "video");
  assert.equal(board.nodes.some((n) => n.k === "file" && n.id !== "g"), false);
  assert.equal(videos[1].p.video_submode, "multiref");
  assert.ok(videos[1].links.includes("g"));
  assert.equal(videos[2].p.video_submode, "multiref");
  assert.ok(notes.some((t) => /取尾帧失败/.test(t) && /退回多参考/.test(t)));
  assert.equal(story.batch, undefined);
});

test("a scene change keeps multiref for the first shot of the new scene", async () => {
  const { story, board, get } = storyBoard({
    md: "## 镜头 1\n林默在 S1 站台\n## 镜头 2\n林默在 S2 车厢",
    cast: CAST,
    scenes: SCENES,
    chainMode: true,
    refs: [{ id: "g", path: "look.png", role: "通用" }],
  });
  createShotNodes(board, story, get, (() => {
    let i = 1;
    return () => `n${i++}`;
  })());
  const calls = [];
  const notes = [];
  const engine = chainEngine(board, get, {
    setNote: (n, t) => {
      n.note = t;
      notes.push(t);
    },
    extractFrame: async (path) => {
      calls.push(path);
      return { path: "frames/f.png", url: "/prod/frame/f.png" };
    },
  });
  startBatch(story);
  await engine.execute(story.id, "continue");

  const videos = board.nodes.filter((n) => n.k === "video");
  assert.deepEqual(calls, []);
  assert.equal(videos[1].p.video_submode, "multiref");
  assert.ok(notes.some((t) => /换场首镜/.test(t)));
  assert.equal(story.batch, undefined);
});
