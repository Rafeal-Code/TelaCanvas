import test from "node:test";
import assert from "node:assert/strict";

import {
  BoardStore,
  UndoStack,
  buildSixPartDraft,
  canConnect,
  cleanPaint,
  computeCustomVideoSize,
  computeLayout,
  computeNativeSize,
  connectionRule,
  computeSeedOutput,
  contrastWarnings,
  createBoard,
  createNativeBoard,
  createNode,
  createRefBoard,
  createStudioBoard,
  duplicateBoard,
  formatPixels,
  insertionPoint,
  normalizeLegacyUrl,
  normalizePromptTags,
  NODE_NAMES,
  paintContrast,
  pictureIndex,
  reorderPicture,
  repairLegacyBoard,
  storyStrictOf,
  toggleConnection,
  validateClipEdits,
  validateSceneBoxes,
} from "../../js/board-graph.js";

test("参考图索引保持连线顺序，共享图片按目标去重，重绘后不保留旧链接", () => {
  const a = { id: "a", k: "file", path: "a.PNG" };
  const b = { id: "b", k: "image", path: "b.webp" };
  const video = { id: "v", k: "video", links: ["b", "gone", "a", "a"] };
  const swap = { id: "s", k: "swap", links: ["a"] };
  const board = { nodes: [video, swap, a, b, { id: "c", k: "cut", links: ["b"] }] };
  const first = pictureIndex(board);
  assert.deepEqual(first.inputs.get(video), [b, a, a]);
  assert.deepEqual(first.consumers.get(a), [video, swap]);
  assert.deepEqual(first.consumers.get(b), [video]);
  b.path = "b.mp4";
  video.links.splice(2);
  const next = pictureIndex(board);
  assert.deepEqual(next.inputs.get(video), []);
  assert.deepEqual(next.consumers.get(a), [swap]);
  assert.equal(next.consumers.has(b), false);
});

test("canConnect enforces compatibility and rejects cycles", () => {
  const b = createBoard("video");
  const [txt, file, vid] = b.nodes;
  const seed = createNode("seedvr", 900, 0, [vid.id]);
  b.nodes.push(seed);

  assert.equal(canConnect(b, txt, vid), true); // already linked, toggle off allowed
  assert.equal(canConnect(b, seed, vid), false); // cycle: seed -> vid -> seed
  assert.equal(canConnect(b, vid, txt), false); // cannot wire into text node
  assert.equal(canConnect(b, txt, seed), false); // text cannot connect to seedvr

  const cut = createNode("cut", 1200, 0);
  b.nodes.push(cut);
  assert.equal(canConnect(b, seed, cut), true);
  assert.equal(canConnect(b, txt, cut), false);

  assert.equal(toggleConnection(b, seed.id, cut.id), true);
  assert.deepEqual(cut.links, [seed.id]);
  assert.equal(toggleConnection(b, seed.id, cut.id), true);
  assert.deepEqual(cut.links, []);
  assert.equal(toggleConnection(b, seed.id, vid.id), false);
});

test("新旧画布都允许素材接入创作台，创作台只向分镜输出", () => {
  const story = createNode("story", 0, 0);
  const file = createNode("file", 0, 0);
  const set = { id: "set-1", k: "shotset", links: [], p: {} };
  const video = { id: "v-1", k: "video", links: [], p: {} };
  const strict = { storyStrict: true, nodes: [story, file, set, video] };
  const legacy = { nodes: [story, file, set, video] };

  assert.equal(storyStrictOf(strict), true);
  assert.equal(storyStrictOf(legacy), false);
  assert.equal(createBoard("video").storyStrict, true, "新建画布默认收敛");

  assert.equal(connectionRule(strict, file, story).ok, true);
  assert.equal(connectionRule(legacy, file, story).ok, true, "旧画布继续接受素材连线");

  assert.equal(connectionRule(strict, story, set).ok, true, "创作台到分镜节点是唯一结构边");
  const outbound = connectionRule(strict, story, video);
  assert.equal(outbound.ok, false);
  assert.match(outbound.reason, /分镜节点/);
  assert.equal(connectionRule(legacy, story, video).ok, false, "出边在旧画布同样禁止");
  assert.equal(connectionRule(strict, file, set).ok, false, "分镜节点只接收创作台");

  // 已存在的旧连线永远可以断开，不会被新规则卡住。
  story.links = [file.id];
  assert.equal(connectionRule(strict, file, story).ok, true, "已有连线允许移除");
});

test("剧本卡是托管卡，任何方向都不参与自由连线", () => {
  const story = createNode("story", 0, 0);
  const card = createNode("script", 0, 0);
  card.owner = story.id;
  const video = createNode("video", 0, 0);
  const board = { storyStrict: true, nodes: [story, card, video] };
  for (const [from, to] of [
    [video, card],
    [card, video],
    [story, card],
    [card, story],
  ]) {
    const rule = connectionRule(board, from, to);
    assert.equal(rule.ok, false);
    assert.match(rule.reason, /剧本卡.*托管卡/);
  }
});

test("创作台分镜卡可把输出端口接到分镜集合，素材卡仍不可自由连线", () => {
  const story = createNode("story", 0, 0);
  const set = { id: "set-1", k: "shotset", links: [], p: {} };
  const board = { storyStrict: true, nodes: [story, set] };
  const storyboard = { id: "sb-1", k: "deskcard", deskCard: "storyboard", owner: story.id, links: [], p: {} };
  const materials = { id: "mat-1", k: "deskcard", deskCard: "materials", owner: story.id, links: [], p: {} };
  board.nodes.push(storyboard, materials);
  assert.equal(connectionRule(board, storyboard, set).ok, true);
  assert.equal(canConnect(board, storyboard, set), true, "端口实际能连上分镜集合");
  assert.equal(connectionRule(board, materials, set).ok, false);
  assert.equal(canConnect(board, materials, set), false);
});

test("computeLayout handles DAGs and tolerates malformed cycles without stack overflow", () => {
  const a = createNode("text", 0, 0);
  const b = createNode("video", 0, 0, [a.id]);
  const c = createNode("seedvr", 0, 0, [b.id]);
  const board = { nodes: [a, b, c] };
  const sizes = new Map([
    [a.id, { width: 300, height: 150 }],
    [b.id, { width: 360, height: 220 }],
    [c.id, { width: 320, height: 180 }],
  ]);
  computeLayout(board, sizes);
  assert.equal(a.x, 0);
  assert.equal(b.x, 410);
  assert.equal(c.x, 880);

  // Cyclic graph should not blow the call stack.
  a.links.push(c.id);
  computeLayout(board, sizes);
  assert.ok(Number.isFinite(a.x) && Number.isFinite(b.x) && Number.isFinite(c.x));
});

test("repairLegacyBoard normalizes 17889/17892 URLs and restores shot links safely", () => {
  const story = createNode("story", 0, 0);
  const shot1 = createNode("text", 400, 0, []);
  shot1.shot = "镜头 1";
  shot1.owner = story.id;
  const shot2 = createNode("text", 400, 200, []);
  shot2.shot = "镜头 2";
  shot2.owner = story.id;
  // User already fed shot2 back into story as reference -> must NOT create cycle!
  story.links.push(shot2.id);

  const file = createNode("file", 0, 200);
  file.url = "http://127.0.0.1:17889/lib/file/abc/def.png";
  const cut = createNode("cut", 800, 0);
  cut.url = "http://127.0.0.1:17892/movie/剪辑成片/cut_1.mp4";
  cut.busy = true;
  story.batch = { phase: "video", queue: [] };

  const board = { nodes: [story, shot1, shot2, file, cut] };
  assert.equal(repairLegacyBoard(board), true);
  assert.equal(repairLegacyBoard(board), false);

  assert.deepEqual(shot1.links, [story.id]);
  assert.deepEqual(shot2.links, []);
  assert.equal(file.url, "/lib/file/abc/def.png");
  assert.equal(cut.url, "/prod/movie/剪辑成片/cut_1.mp4");
  assert.equal(cut.busy, undefined);
  assert.match(story.note, /页面重新加载/);
  assert.equal(
    normalizeLegacyUrl("http://127.0.0.1:17889/seed/output/a.mp4"),
    "/seed/output/a.mp4",
  );
});

test("resolution and pixel derivation unify video_size_map, seedvr, native upscaler & custom size", () => {
  const studio = {
    video_size_map: {
      "0.5": { "16:9": "960x544", "9:16": "544x960" },
      "2.0": { "16:9": "1920x1088" },
    },
    image_size_map: { "16:9|4mp": "2560x1440" },
  };
  const seed = createNode("seedvr", 0, 0);
  assert.match(computeSeedOutput(seed, null, null, studio), /16:9.*1934 × 1088.*1080p/);

  const vid = createNode("video", -400, 0);
  vid.p.aspect = "9:16";
  vid.p.mp = "0.5";
  seed.links = [vid.id];
  assert.match(computeSeedOutput(seed, vid, null, studio), /上游 544 × 960 → 预计 1088 × 1920/);

  // Explicit video metadata overrides upstream param estimate.
  assert.match(
    computeSeedOutput(seed, vid, { width: 720, height: 1280 }, studio),
    /输入 720 × 1280 → 预计 1088 × 1934/,
  );

  // max_resolution capping + even rounding.
  seed.p.max_resolution = 1280;
  assert.match(
    computeSeedOutput(seed, vid, { width: 720, height: 1280 }, studio),
    /预计 720 × 1280 像素 · 已限制长边/,
  );

  seed.p.resolution = 0;
  assert.equal(computeSeedOutput(seed, vid, null, studio), "请设置有效的输出短边");

  // formatPixels handles mp: 2 -> "2.0" map key cleanly.
  assert.match(formatPixels(vid, "mp", 2, { studio }), /≈1056 × 1888/);
  vid.p.aspect = "16:9";
  assert.match(formatPixels(vid, "mp", 2, { studio }), /1920 × 1088/);
  assert.equal(computeCustomVideoSize("16:9"), "960x544");

  const turboBoard = createNativeBoard("turbo", studio);
  assert.match(computeNativeSize(turboBoard.nodes[2], studio), /原生 3\+1 → .*1920 × 1088/);
  const refB = createRefBoard();
  assert.equal(refB.nodes.at(-1).k, "upscale");
});

test("reorderPicture, normalizePromptTags, buildSixPartDraft, clip/scene validation & UndoStack", () => {
  const b = createBoard("video");
  const [, f1, v] = b.nodes;
  f1.path = "a.png";
  const f2 = createNode("file", 0, 400);
  f2.path = "b.jpg";
  b.nodes.push(f2);
  v.links.push(f2.id);

  assert.equal(reorderPicture(b, v.id, 0, 1), true);
  assert.equal(v.links[1], f2.id);
  assert.equal(v.links[2], f1.id);
  assert.equal(reorderPicture(b, v.id, 0, 0), false);
  assert.equal(reorderPicture(b, v.id, 0, 9), false);

  assert.equal(normalizePromptTags("图1 与 picture 2 和 图三"), "<Picture 1> 与 <Picture 2> 和 <Picture 3>");
  const six = buildSixPartDraft("hello", 2);
  assert.match(six, /<Subject 2> — <Picture 2>/);
  assert.equal(buildSixPartDraft(six, 2), six); // idempotent

  assert.equal(validateClipEdits([{ index: 1 }, { index: 2 }], [{ index: 2, start: 0.5, end: 2 }, { index: 1, start: 0, end: null }]), true);
  assert.equal(validateClipEdits([{ index: 1 }], [{ index: 1, start: 2, end: 1 }]), false);
  assert.equal(validateClipEdits([{ index: 1 }], [{ index: 1, start: 0, end: null }, { index: 1, start: 0, end: null }]), false);

  assert.equal(validateSceneBoxes([[0, 0, 0, 1, 2, 3]]), true);
  assert.equal(validateSceneBoxes([[0, 0, 0, 0, 2, 3]]), false);
  assert.equal(validateSceneBoxes([]), false);

  const stack = new UndoStack(2);
  stack.push({ a: 1 });
  stack.push({ a: 2 });
  stack.push({ a: 3 });
  assert.equal(stack.length, 2);
  assert.deepEqual(stack.pop(), { a: 3 });

  const store = new BoardStore({ index: 0, boards: [duplicateBoard(b)] });
  let changes = 0;
  store.onChange(() => changes++);
  store.snapshot();
  store.current.title = "Modified";
  store.notify("edit");
  assert.equal(changes, 1);
  assert.equal(store.undo(true), false); // locked
  assert.equal(store.undo(false), true);
  assert.notEqual(store.current.title, "Modified");
});

test("undo and redo belong only to their own board, even for identical node IDs", () => {
  const board = createBoard("video");
  const store = new BoardStore({ index: 0, boards: [board, structuredClone(board)] });
  const edit = (value) => {
    store.snapshot();
    store.current.nodes[0].text = value;
    store.notify("edit");
  };
  edit("A1");
  edit("A2");
  assert.equal(store.undo(), true);
  store.selectBoard(1);
  assert.equal(store.redo(), false);
  edit("B1");
  store.selectBoard(0);
  assert.equal(store.current.nodes[0].text, "A1");
  assert.equal(store.redo(true), false);
  assert.equal(store.redo(), true);
  assert.equal(store.current.nodes[0].text, "A2");
  store.selectBoard(1);
  assert.equal(store.undo(), true);
  assert.equal(store.redo(), true);
  assert.equal(store.current.nodes[0].text, "B1");
  store.db = structuredClone(store.db);
  assert.equal(store.undo(), false, "a reloaded archive cannot borrow the replaced archive's history");
});

test("inactive imports branch only the destination board's history", () => {
  const store = new BoardStore({index:0, boards:[createBoard("video"), createBoard("image")]});
  const owner = store.current;
  store.selectBoard(1);
  store.snapshot();
  store.current.title = "other";
  store.undo();
  store.snapshot(owner);
  owner.nodes[1].path = "imported.png";
  assert.equal(store.redo(), true);
  assert.equal(store.current.title, "other");
  store.selectBoard(0);
  assert.equal(store.undo(), true);
  assert.equal(store.current.nodes[1].path, undefined);
  assert.equal(store.redo(), true);
  assert.equal(store.current.nodes[1].path, "imported.png");
  const restored = store.current;
  store.selectBoard(1);
  restored.nodes[2].job = "running";
  store.snapshot(restored);
  delete restored.nodes[2].job;
  assert.equal(store.undo(), true);
  store.selectBoard(0);
  assert.equal(store.undo(), false);
});

test("snapshot and direct edits both invalidate redo, including a new parameter value", () => {
  const store = new BoardStore({index:0, boards:[createBoard("video"), createBoard("image")]});
  store.snapshot();
  store.current.title = "first";
  assert.equal(store.undo(), true);
  store.current.nodes[2].p.seconds = 17;
  store.notify("set-val");
  assert.equal(store.redo(), false);
  assert.equal(store.current.nodes[2].p.seconds, 17);
  store.snapshot();
  store.current.title = "second";
  assert.equal(store.undo(), true);
  store.snapshot();
  store.current.title = "third";
  assert.equal(store.redo(), false);
  assert.equal(store.current.title, "third");
});

test("background task transitions cannot restore a live job or clear another board's history", () => {
  for (const key of ["job", "busy", "submissionId", "batch"]) {
    const store = new BoardStore({index:0, boards:[createBoard("video"), createBoard("image")]});
    store.snapshot();
    store.current.title = "prior";
    store.undo();
    const owner = store.current;
    const node = owner.nodes[2];
    node[key] = key;
    store.snapshot();
    assert.equal(store.undo(), false, key);
    assert.equal(store.redo(), false, key);
    store.selectBoard(1);
    store.snapshot();
    store.current.title = "other";
    store.undo();
    store.clearHistory(owner);
    delete node[key];
    node.path = "complete.mp4";
    assert.equal(store.redo(), true);
    assert.equal(store.current.title, "other");
    store.selectBoard(0);
    assert.equal(store.undo(), false);
    assert.equal(store.redo(), false);
    assert.equal(store.current.nodes[2].path, "complete.mp4");
  }
});

test("paint cleaning and WCAG contrast check", () => {
  const cleaned = cleanPaint({
    ink: "#112233",
    node: "not-a-color",
    flow: "always",
    motion: "invalid",
    speed: 2,
    thickness: 9,
  });
  assert.deepEqual(cleaned, { ink: "#112233", flow: "always", speed: 2 });
  assert.ok(paintContrast("#ffffff") > paintContrast("#000000"));
  const bad = contrastWarnings({
    ink: "#777777",
    node: "#707070",
    sheet: "#000000",
    input: "#000000",
    actionText: "#ffffff",
    action: "#000000",
    nodeHead: "#ffffff",
  });
  assert.deepEqual(bad, ["节点"]);
  const dark = {
    ink: "#f5f5f7", node: "#16181d", sheet: "#16181d", input: "#1c1f25",
    action: "#0a84ff", actionText: "#ffffff", nodeHead: "#f5f5f7",
  };
  assert.deepEqual(contrastWarnings(dark), ["主按钮"]);
  assert.deepEqual(contrastWarnings({ ...dark, actionText: "#101923" }), []);
});

test("computeNativeSize guards against NaN from malformed size, scale, or seconds", () => {
  const n = createNode("video", 0, 0);
  n.p = {
    mp: "custom",
    size: "badxsize",
    latent_upscaler: "model.safetensors",
    latent_upscaler_mode: "split",
    latent_upscaler_s1: 3,
    latent_upscaler_s2: 1,
    latent_upscaler_scale: "not-a-num",
    seconds: undefined,
  };
  assert.equal(computeNativeSize(n, {}), "请在细节中检查尺寸");

  n.p.size = "960x544";
  n.p.latent_upscaler_size = "invalidx0";
  assert.equal(computeNativeSize(n, {}), "请在细节中检查尺寸");

  delete n.p.latent_upscaler_size;
  const out = computeNativeSize(n, {});
  assert.doesNotMatch(out, /NaN/);
  assert.match(out, /1920 × 1088/);
});

test("新建创作台只放一个可见创作台节点，不预置生成物", () => {
  // 节点标题、选择器与右键菜单共用同一份命名表。
  assert.equal(NODE_NAMES.story, "创作台");
  const board = createStudioBoard(() => "n1");
  assert.equal(board.title, "未命名创作台");
  assert.equal(board.nodes.length, 1);
  const host = board.nodes[0];
  assert.equal(host.k, "story");
  assert.equal(host.deskSkeleton, true);
  assert.equal(host.deskSent, false);
  assert.equal(host.width, 560);
  assert.equal(board.storyStrict, true);
  assert.equal(createBoard("studio").nodes[0].deskSkeleton, true);
});

test("recent boards keep stable indices through repeated titles, undo and legacy archives", () => {
  const boards = Array.from({ length: 8 }, () => createBoard("blank"));
  const store = new BoardStore({ boards, index: 0, recent: [999, -1, 0, "1"] });
  assert.deepEqual(store.current.nodes, []);
  assert.deepEqual(store.recentBoards(), [0]);
  for (const i of [1, 2, 3, 4, 5, 2]) store.selectBoard(i);
  store.snapshot();
  store.current.title = "edited";
  assert.ok(store.undo());
  assert.deepEqual(store.recentBoards(), [2, 5, 4, 3, 1]);
  assert.equal(boards[5], store.db.boards[5]);
  assert.equal(store.current.title, "未命名项目");
});

test("就近添加避开卡片，连接时保持下游方向，超高节点优先露出标题", () => {
  const area = { left: 100, right: 1200, top: 80, bottom: 680 };
  const card = { width: 320, height: 240 };
  const target = { x: 0, y: 200 };
  const source = { left: 100, right: 980, top: 80, bottom: 320 };
  assert.deepEqual(insertionPoint(area, card, target, [], 20), { x: 100, y: 80, panX: 0, panY: 0 });
  assert.deepEqual(insertionPoint(area, card, target, [source], 20), { x: 100, y: 340, panX: 0, panY: 0 });
  assert.deepEqual(insertionPoint(area, card, target, [source], 20, source),
    { x: 1000, y: 80, panX: -120, panY: 0 });
  assert.equal(insertionPoint(area, { ...card, height: 900 }, target, [], 20).y, 80);
});

test("初始工作空间以创作台为主，后处理只接一个剪辑台", () => {
  const store = new BoardStore();
  assert.equal(store.current.nodes[0].k, "story");
  assert.ok(!store.db.boards.some(b => b.nodes.some(n => ["mie","hd"].includes(n.k))));
  const cut = createNode("cut", 0, 0);
  const other = createNode("cut", 0, 0);
  const post = createNode("post", 0, 0);
  const board = {nodes:[cut, other, post]};
  assert.ok(canConnect(board,cut,post));
  post.links.push(cut.id);
  assert.ok(!canConnect(board,other,post));
  assert.ok(!canConnect(board,post,cut));
});
