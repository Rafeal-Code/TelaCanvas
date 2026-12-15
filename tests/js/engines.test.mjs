import test from "node:test";
import assert from "node:assert/strict";

import { api } from "../../js/api.js";
import { BoardStore, createBoard, createNode } from "../../js/board-graph.js";
import {
  EngineStatusStore,
  SERVICE_PORTS,
  buildStudioReport,
  estimateLocalPressure,
  getAdapter,
  mieAdapter,
  parseProgressText,
  seedvrAdapter,
  serviceLight,
  studioAdapter,
} from "../../js/engines.js";

test("getAdapter routes node kinds symmetrically to Studio, Mie, and SeedVR2 adapters", () => {
  assert.equal(getAdapter("video"), studioAdapter);
  assert.equal(getAdapter("image"), studioAdapter);
  assert.equal(getAdapter("swap"), studioAdapter);
  assert.equal(getAdapter("upscale"), studioAdapter);
  assert.equal(getAdapter("mie"), mieAdapter);
  assert.equal(getAdapter("hd"), mieAdapter);
  assert.equal(getAdapter("seedvr"), seedvrAdapter);
});

test("serviceLight reports all, some and none of the four services", () => {
  assert.deepEqual([...SERVICE_PORTS], ["17860", "17870", "8191", "8192"]);
  assert.equal(serviceLight({ 17860: true, 17870: true, 8191: true, 8192: true }), "online");
  assert.equal(serviceLight({ 17860: true, 17870: true, 8191: false, 8192: false }), "partial");
  assert.equal(serviceLight({ 17860: true }), "partial");
  assert.equal(serviceLight({ 17860: true, 17870: false, 8191: false, 8192: false }), "partial");
  assert.equal(serviceLight({ 17860: false, 17870: false, 8191: false, 8192: false }), "offline");
  assert.equal(serviceLight({ 17860: undefined, 17870: null, 8191: 0, 8192: false }), "offline");
  assert.equal(serviceLight({}), "offline");
  assert.equal(serviceLight(), "offline");
});

test("buildInput & validate work across Studio, Mie, and SeedVR2 edge cases", () => {
  const txt = createNode("text", 0, 0);
  txt.text = "图1 走进车站";
  const img1 = createNode("file", 0, 100);
  img1.path = "a.png";
  const img2 = createNode("file", 0, 200);
  img2.path = "b.jpg";
  const vidFile = createNode("file", 0, 300);
  vidFile.path = "clip.mp4";
  const map = new Map([txt, img1, img2, vidFile].map((n) => [n.id, n]));
  const getNode = (id) => map.get(id);

  // Studio video fl2va
  const v = createNode("video", 400, 0, [txt.id, img1.id, img2.id]);
  v.p.video_submode = "fl2va";
  v.p.mp = 2;
  const vp = studioAdapter.buildInput(v, getNode);
  assert.equal(vp.mp, "2.0");
  assert.equal(vp.prompt, "<Picture 1> 走进车站");
  assert.equal(vp.first_frame, "a.png");
  assert.equal(vp.last_frame, "b.jpg");
  assert.equal(studioAdapter.validate(v, vp, getNode), null);

  // fl2va with >2 refs rejected
  v.links.push(vidFile.id);
  assert.match(studioAdapter.validate(v, studioAdapter.buildInput(v, getNode), getNode), /两帧/);

  // Mie rejects non-image ref
  const mie = createNode("mie", 400, 0, [txt.id, vidFile.id]);
  assert.match(mieAdapter.validate(mie, mieAdapter.buildInput(mie, getNode), getNode), /只支持参考图片/);

  // SeedVR2 requires single video
  const sv = createNode("seedvr", 400, 0, []);
  assert.match(seedvrAdapter.validate(sv, seedvrAdapter.buildInput(sv, getNode), getNode), /连接一条视频/);
  sv.links = [vidFile.id];
  assert.equal(seedvrAdapter.validate(sv, seedvrAdapter.buildInput(sv, getNode), getNode), null);
});

test("buildStudioReport maps upscaler_* fix keys and rejects unknown schema keys", () => {
  const up = createNode("upscale", 0, 0);
  up.p = { scale: 4, quant: "fp16" };
  const schema = { upscale: { scale: {}, quant: {}, tile: {} } };
  const report = buildStudioReport(
    up,
    {
      vram_plan: { level: "warn", vram_budget_gb: 14, summary: "显存偏高" },
      conflicts: [
        {
          severity: "warn",
          message: "建议使用 2x",
          fix_label: "降到 2x",
          fix_patch: { upscaler_scale: 2, upscaler_quant: "int8" },
        },
        {
          severity: "warn",
          message: "未知键被丢弃",
          fix_patch: { unknown_field: 123 },
        },
      ],
      readiness: { ready: true, reasons: [] },
    },
    schema,
  );
  assert.equal(report.level, "warn");
  assert.equal(report.budget, "预算 14 GB");
  assert.equal(report.fixes.length, 1);
  assert.deepEqual(report.fixes[0].patch, { scale: 2, quant: "int8" });

  // Local pressure heuristics
  const sv = createNode("seedvr", 0, 0);
  sv.p = { resolution: 1440, batch_size: 9, temporal_overlap: 6 };
  const local = estimateLocalPressure(sv);
  assert.equal(local.level, "warn");
  assert.deepEqual(local.fixes[0].patch, { resolution: 1088, batch_size: 5, temporal_overlap: 0 });
});

test("parseProgressText decodes percentages, steps, Unicode progress bars & split upscaler stages", () => {
  const p1 = parseProgressText("Denoising 45.5% 10s");
  assert.equal(p1.pct, 45.5);

  const p2 = parseProgressText(
    "step 1/2 ████░░░░",
    { latent_upscaler_mode: "split", latent_upscaler: "model.safetensors", latent_upscaler_s2: 2 },
    true,
  );
  assert.equal(p2.pct, 62.5); // 4*1 + 4*0.25 = 5 / 8 = 62.5%
  assert.equal(p2.stepText, "放大后采样 1 / 2");

  const p3 = parseProgressText(
    "step 2/4",
    { latent_upscaler_mode: "split", latent_upscaler: "model.safetensors", latent_upscaler_s2: 2 },
    true,
  );
  assert.equal(p3.pct, 50);
  assert.equal(p3.stepText, "基础采样 2 / 4");
});

test("EngineStatusStore caches unified status and skips offline ports", async () => {
  const calls = [];
  const fakeApi = async (url) => {
    calls.push(url);
    if (url === "/paths") return { projects: "S:/MieTela/projects/" };
    if (url === "/ports") return { "17860": false, "17870": true };
    if (url === "/m/api/health") return { ok: true, engine: { version: "0.19" } };
    throw Error("unexpected " + url);
  };
  const names = {};
  const store = new EngineStatusStore(fakeApi, names);
  let emitted = 0;
  store.subscribe(() => emitted++);
  const res = await store.refreshAll();

  assert.equal(emitted, 1);
  assert.equal(res.studio.version, undefined);
  assert.equal(res.health.ok, true);
  assert.equal(store.mieProjects, "S:/MieTela/projects/");
  assert.ok(!calls.includes("/t/api/status")); // skipped because port 17860 is false!
});

test("buildInput safely handles multi-arg BoardStore.getNode getter passed to map", () => {
  const b = createBoard("video");
  b.nodes[0].text = "A neon street";
  b.nodes[1].path = "S:/media/ref.png";
  const store = new BoardStore({ index: 0, boards: [b] });
  const twoArgGet = (id, board = store.current) => store.getNode(id, board);
  const input = studioAdapter.buildInput(b.nodes[2], twoArgGet);
  assert.equal(input.prompt, "A neon street");
  assert.equal(input.video_submode, "standard");
  assert.deepEqual(input.ref_image, "S:/media/ref.png");
});

test("api() omits Content-Type on GET, sets JSON Content-Type on POST, and forwards AbortSignal", async () => {
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, init });
    return { ok: true, text: async () => '{"ok":true}' };
  };
  await api("/ports", undefined, undefined, fakeFetch);
  assert.equal(seen[0].init.method, "GET");
  assert.equal(seen[0].init.headers["Content-Type"], undefined);

  const ac = new AbortController();
  await api("/prod/ai", { text: "hi" }, undefined, fakeFetch, ac.signal);
  assert.equal(seen[1].init.method, "POST");
  assert.equal(seen[1].init.headers["Content-Type"], "application/json");
  assert.equal(seen[1].init.signal, ac.signal);
});

test("mieAdapter.poll handles missing record, studioAdapter.cancel guards missing queue/pending, EngineStatusStore clears offline state", async () => {
  const mieNode = createNode("mie", 0, 0);
  mieNode.job = "j1";
  const pollRes = await mieAdapter.poll(mieNode, {
    api: async (url) => {
      if (url === "/m/api/jobs") {
        return [{ id: "j1", status: "done", session_id: "s_1", attempt_id: "missing_id" }];
      }
      if (url === "/m/api/sessions/s_1") return { id: "s_1", attempts: [] };
      throw Error("unexpected " + url);
    },
    statusStore: { mieProjects: "" },
  });
  assert.equal(pollRes.status, "unknown");
  assert.match(pollRes.reason, /未找到产出记录/);

  // studioAdapter.cancel must not throw when queue or queue.pending is absent
  const vidNode = createNode("video", 0, 0);
  vidNode.job = "t1";
  await studioAdapter.cancel(vidNode, { canCancel: () => true, api: async () => ({}) });
  await studioAdapter.cancel(vidNode, { canCancel: () => true, api: async () => ({ queue: {} }) });

  // EngineStatusStore.setStatuses clears stale Studio/Mie state when offline
  const st = new EngineStatusStore(async () => ({}));
  st.setStatuses({ studio: { version: "0.4.15" }, health: { ok: true } });
  assert.equal(st.studio.version, "0.4.15");
  assert.equal(st.health.ok, true);
  st.setStatuses({ studio: {}, health: {} });
  assert.equal(st.studio.version, undefined);
  assert.equal(st.health.ok, undefined);
});

test("Studio never cancels a replacement job or acts after the writer changes", async () => {
  for (const state of ["cleared", "replaced", "paused"]) {
    const node = { job: "before" };
    const calls = [];
    await studioAdapter.cancel(node, {
      canCancel: () => state !== "paused",
      api: async (url) => {
        calls.push(url);
        if (state === "cleared") delete node.job;
        if (state === "replaced") node.job = "after";
        return { queue: { active: node.job ? { id: node.job } : null } };
      },
    });
    assert.deepEqual(calls, ["/t/api/task"], state);
  }
});

test("Studio still cancels the matching active or queued job", async () => {
  for (const active of [true, false]) {
    const job = { id: "wanted" };
    const queue = active ? { active: job } : { pending: [job] };
    const calls = [];
    await studioAdapter.cancel({ job: job.id }, {
      canCancel: () => true,
      api: async (url, data, method) => {
        calls.push([url, method]);
        return { queue };
      },
    });
    assert.deepEqual(calls, [
      ["/t/api/task", undefined],
      active ? ["/t/api/task/cancel", undefined] : ["/t/api/queue/wanted", "DELETE"],
    ]);
  }
});

test("HD preflight cannot send the previous attempt into another Mie session", async () => {
  const n = { k: "hd", links: ["preview"], p: {} };
  const upstream = { result: { session_id: "s1", attempt_id: "a1" } };
  const getNode = () => upstream;
  const payload = mieAdapter.buildInput(n, getNode);
  const posts = [];
  await assert.rejects(mieAdapter.submit(n, payload, {
    getNode,
    async api() {
      upstream.result = { session_id: "s2", attempt_id: "a1" };
      return { ok: true };
    },
    async submitJob(path) { posts.push(path); return { job: { id: "wrong" } }; },
  }), /预览已变化/);
  assert.deepEqual(posts, []);
});
