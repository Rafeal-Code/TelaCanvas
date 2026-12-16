import test from "node:test";
import assert from "node:assert/strict";
import { createPostProduction, describeBudget, exportClips } from "../../js/post-production.js";

test("export respects the cut's version and reports missing clips in timeline order", () => {
  const cut = { links: ["a"], takeRefs: { a: 1 }, trims: { a: { start: 1, end: 2 } } };
  const get = id => id === "a" ? { take: 0, takes: [{ path: "a.mp4" }, { path: "b.mp4" }] } : null;
  assert.deepEqual(exportClips(cut, get), [{ id: "a", start: 1, end: 2, path: "b.mp4" }]);
  assert.throws(() => exportClips({ ...cut, takeRefs: { a: 7 } }, get), /版本已失效/);
  cut.links.push("b");
  assert.throws(() => exportClips(cut, get), /第 2 段/);
  assert.throws(() => exportClips({}, get), /请先连接/);
});

test("budget estimates never imply success for missing media or an unknown disk size", () => {
  const budget = { clips: 2, duration: 3, required_bytes: 2 ** 30, disk_free_bytes: null };
  assert.match(describeBudget(budget), /可用空间未知/);
  assert.match(describeBudget({ ...budget, disk_free_bytes: 0 }), /空间不足/);
  assert.match(describeBudget({ ...budget, unreadable_clips: [2, 4] }), /第 2、4 段/);
  assert.match(describeBudget({ ...budget, degraded: true }), /未能核实/);
});

test("post-production tracks review staleness, subtitle cues, voice staging fallback, and render timeline safety", async () => {
  const nodes = new Map([
    ["story1", {
      id: "story1",
      k: "story",
      voiceLines: "1｜旁白｜开场白｜｜0｜C:/raw/a.wav",
      note: "",
    }],
    ["shot1", { id: "shot1", k: "shot", owner: "story1", shot: "镜头 1", links: [] }],
    ["clip1", { id: "clip1", k: "video", links: ["shot1"], path: "clip1.mp4", take: 0, takes: [{ path: "clip1.mp4" }] }],
    ["cut1", { id: "cut1", k: "cut", links: ["clip1"], path: "cut.mp4", trims: { clip1: { start: 0, end: 2 } } }],
  ]);
  const calls = [];
  const post = createPostProduction({
    getNode: (id) => nodes.get(id),
    getNodes: () => [...nodes.values()],
    el: () => null,
    prod: async (kind, payload) => {
      calls.push([kind, payload]);
      if (kind === "tts" && payload.lines[0].path.startsWith("C:/")) {
        throw Error("不在允许目录");
      }
      if (kind === "tts") {
        return { total: 2.5, items: [{ id: payload.lines[0].id, path: "outputs/uploads/a.wav", url: "/uploads/a.wav", duration: 2.5 }] };
      }
      if (kind === "check") return { elapsed: 0.4, verdict: "pass", checks: {}, defects: [] };
      if (kind === "subtitle") return { path: "sub.srt", url: "/sub.srt" };
      if (kind === "mix") return { path: "mix_cut.mp4", url: "/mix_cut.mp4" };
      if (kind === "render") {
        nodes.get("cut1").trims.clip1.end = 3;
        return { path: "cut_new.mp4", url: "/cut_new.mp4" };
      }
      return {};
    },
    callTool: async (_name, { files }) => ({ [files[0]]: "outputs/uploads/a.wav" }),
    setNodeNote: (n, msg) => { n.note = msg; },
    toast: () => {},
    draw: () => {},
    esc: String,
    icon: (n) => `<i data-lucide="${n}"></i>`,
    icons: () => {},
    actionBtn: (action, txt) => `<button data-action="${action}">${txt}</button>`,
    mediaHtml: (u) => `<video src="${u}"></video>`,
  });

  await post.measureVoice(nodes.get("story1"));
  assert.equal(nodes.get("story1").voiceSource, "1｜旁白｜开场白｜｜0｜C:/raw/a.wav");
  assert.match(nodes.get("story1").note, /合计 2.5 秒/);

  await post.runReview("cut1");
  assert.equal(post.reviewState(nodes.get("cut1")).phase, "done");
  assert.equal(post.reviewState(nodes.get("cut1")).stale, undefined);

  await post.mixCut(nodes.get("cut1"));
  assert.equal(nodes.get("cut1").mixPath, "mix_cut.mp4");
  assert.ok(calls.some(([k, p]) => k === "mix" && p.subtitle === "sub.srt"));

  let checked = false;
  await assert.rejects(
    post.renderCut(nodes.get("cut1"), () => { checked = true; }),
    /时间线已变更/,
  );
  assert.equal(checked, true);
  assert.equal(post.reviewState(nodes.get("cut1")).stale, true);
});
