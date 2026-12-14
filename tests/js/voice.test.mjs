import test from "node:test";
import assert from "node:assert/strict";

import {
  VOICE_GAP,
  applyVoiceDurations,
  cuesFromTimeline,
  parseVoiceLines,
  shotNumberOf,
  voiceTimeline,
} from "../../js/voice.js";

test("parseVoiceLines accepts full/half-width pipes, optional columns and blank lines", () => {
  const text = [
    "# 配音表",
    "镜头 1｜林默｜列车进站了。｜男声·低沉｜-5%｜D:\\audio\\a.wav",
    "",
    "2|旁白|他握紧了车票，没有回头。|-5%",
    "3 ｜ 旁白 ｜ 车门开了。",
  ].join("\n");
  const { lines, errors } = parseVoiceLines(text);
  assert.deepEqual(errors, []);
  assert.equal(lines.length, 3);
  assert.deepEqual(
    lines.map((l) => [l.shot, l.speaker, l.text, l.voice, l.rate, l.path]),
    [
      [1, "林默", "列车进站了。", "男声·低沉", -5, "D:\\audio\\a.wav"],
      [2, "旁白", "他握紧了车票，没有回头。", "-5%", 0, ""],
      [3, "旁白", "车门开了。", "", 0, ""],
    ],
  );
  assert.equal(lines[0].lineId, "v1");
  assert.deepEqual(
    lines.map((l) => l.index),
    [1, 2, 3],
  );
});

test("parseVoiceLines tolerates missing columns, duplicate shots and bad rates without throwing", () => {
  const { lines, errors } = parseVoiceLines(
    [
      "1｜只有台词和说话人",
      "2",
      "三｜旁白｜第三句｜｜快",
      "3｜旁白｜重复镜号",
      "4｜旁白｜第四句｜音色｜10",
      "x｜旁白｜镜号坏了",
    ].join("\n"),
  );
  assert.deepEqual(
    lines.map((l) => [l.shot, l.speaker, l.text, l.rate]),
    [
      [1, "", "只有台词和说话人", 0],
      [3, "旁白", "第三句", 0],
      [4, "旁白", "第四句", 10],
    ],
  );
  assert.equal(errors.length, 4);
  assert.match(errors.join("\n"), /第 2 行镜头 2 缺少台词/);
  assert.match(errors.join("\n"), /第 3 行语速「快」无法识别/);
  assert.match(errors.join("\n"), /第 4 行镜头 3 重复/);
  assert.match(errors.join("\n"), /第 6 行镜号「x」无法识别/);
  // Malformed text never throws, even with odd input types.
  assert.deepEqual(parseVoiceLines(undefined), { lines: [], errors: [] });
  assert.deepEqual(parseVoiceLines("｜｜｜").lines, []);
});

test("shotNumberOf reads Arabic, bracketed and Chinese numerals", () => {
  assert.equal(shotNumberOf("12"), 12);
  assert.equal(shotNumberOf("镜头 7"), 7);
  assert.equal(shotNumberOf("第12镜"), 12);
  assert.equal(shotNumberOf("三"), 3);
  assert.equal(shotNumberOf("十"), 10);
  assert.equal(shotNumberOf("十二"), 12);
  assert.equal(shotNumberOf("二十三"), 23);
  assert.equal(shotNumberOf(""), 0);
  assert.equal(shotNumberOf("abc"), 0);
});

test("voiceTimeline chains single and multiple sentences with a gap", () => {
  const single = voiceTimeline([{ shot: 1, lineId: "v1", text: "一", duration: 2.34 }]);
  assert.equal(VOICE_GAP, 0.5);
  assert.equal(single.gap, 0.5);
  assert.equal(single.total, 2.34);
  assert.deepEqual(single.perShot, { 1: 2.34 });
  assert.deepEqual(
    single.cues.map((c) => [c.start, c.end]),
    [[0, 2.34]],
  );

  const multi = voiceTimeline([
    { shot: 1, lineId: "v1", text: "一", duration: 2.34, path: "a.wav" },
    { shot: 2, lineId: "v2", text: "二", duration: 3.28 },
    { shot: 3, lineId: "v3", text: "三", duration: 1 },
  ]);
  assert.deepEqual(
    multi.cues.map((c) => [c.shot, c.start, c.end]),
    [
      [1, 0, 2.34],
      [2, 2.84, 6.12],
      [3, 6.62, 7.62],
    ],
  );
  assert.equal(multi.total, 7.62);
  assert.deepEqual(multi.perShot, { 1: 2.34, 2: 3.28, 3: 1 });
  assert.equal(multi.cues[0].path, "a.wav");

  const tight = voiceTimeline([{ shot: 1, text: "一", duration: 1 }], { gap: 0 });
  assert.equal(tight.cues[0].end, 1);
  assert.equal(voiceTimeline([{ shot: 1, text: "一" }], { gap: -1 }).gap, VOICE_GAP);
});

test("voiceTimeline keeps zero-duration cues but never overlaps the next sentence", () => {
  const t = voiceTimeline([
    { shot: 1, lineId: "v1", text: "有", duration: 2 },
    { shot: 2, lineId: "v2", text: "没测到", duration: 0 },
    { shot: 3, lineId: "v3", text: "又有", duration: 1 },
  ]);
  assert.deepEqual(
    t.cues.map((c) => [c.start, c.end, c.duration]),
    [
      [0, 2, 2],
      [2.5, 2.5, 0],
      [3, 4, 1],
    ],
  );
  assert.equal(t.total, 4);
  assert.deepEqual(t.perShot, { 1: 2, 3: 1 });
  assert.equal(voiceTimeline([]).total, 0);
});

test("cuesFromTimeline drops zero-length and empty-text cues and keeps speaker", () => {
  const timeline = voiceTimeline([
    { shot: 1, lineId: "v1", text: "第一句", speaker: "林默", duration: 2, path: "a.wav" },
    { shot: 2, lineId: "v2", text: "  ", speaker: "旁白", duration: 2 },
    { shot: 3, lineId: "v3", text: "第三句", duration: 0 },
    { shot: 4, lineId: "v4", text: "第四句", duration: 1.5 },
  ]);
  const cues = cuesFromTimeline(timeline);
  assert.deepEqual(
    cues.map((c) => [c.start, c.end, c.text, c.speaker]),
    [
      [0, 2, "第一句", "林默"],
      [5.5, 7, "第四句", ""],
    ],
  );
  assert.equal(cues[0].path, "a.wav");
  assert.deepEqual(cuesFromTimeline(), []);
});

test("applyVoiceDurations writes seconds/voice, clamps to min, and skips unmeasured shots", () => {
  const timeline = voiceTimeline([
    { shot: 1, lineId: "v1", text: "一", duration: 2.34, path: "out/line_a.wav" },
    { shot: 2, lineId: "v2", text: "二", duration: 0 },
    { shot: 3, lineId: "v3", text: "三", duration: 0.4 },
  ]);
  const pairs = [1, 2, 3].map((shot) => ({
    shot,
    target: { shot: `镜头 ${shot}` },
    video: { p: { seconds: 5 } },
  }));
  const { applied, skipped } = applyVoiceDurations(pairs, timeline, { min: 2, max: 10 });

  assert.equal(pairs[0].video.p.seconds, 3); // round(2.34 + 0.5) = 3
  assert.deepEqual(pairs[0].target.voice, {
    lineId: "v1",
    path: "out/line_a.wav",
    duration: 2.34,
    start: 0,
    end: 2.34,
  });
  // Unmeasured shot keeps the canvas default and is reported.
  assert.equal(pairs[1].video.p.seconds, 5);
  assert.equal(pairs[1].target.voice, undefined);
  // Below the engine minimum clamps up to min instead of producing a broken shot.
  assert.equal(pairs[2].video.p.seconds, 2);
  assert.equal(applied.length, 2);
  assert.deepEqual(
    skipped.map((s) => [s.shot, s.reason]),
    [[2, "未测时长"]],
  );
  assert.equal(applied[1].seconds, 2);
});

test("applyVoiceDurations refuses over-limit sentences without partial writes", () => {
  const timeline = voiceTimeline([
    { shot: 1, lineId: "v1", text: "一", duration: 2, path: "a.wav" },
    { shot: 2, lineId: "v2", text: "太长", duration: 10.2 },
  ]);
  const pairs = [1, 2].map((shot) => ({
    shot,
    target: { shot: `镜头 ${shot}` },
    video: { p: { seconds: 5 } },
  }));
  assert.throws(
    () => applyVoiceDurations(pairs, timeline, { min: 2, max: 10 }),
    /第 2 句.*超过单镜上限 10 秒/,
  );
  // Validation happens before any write-back.
  assert.equal(pairs[0].video.p.seconds, 5);
  assert.equal(pairs[0].target.voice, undefined);

  const missing = applyVoiceDurations(
    [{ shot: 9, target: {}, video: { p: { seconds: 5 } } }],
    timeline,
  );
  assert.deepEqual(missing.applied, []);
  assert.deepEqual(missing.skipped, [{ shot: 9, reason: "无配音行" }]);
});
