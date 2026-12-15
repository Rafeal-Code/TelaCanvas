import test from "node:test";
import assert from "node:assert/strict";

import {
  checkRows,
  defectRows,
  describeProbe,
  expectedCuts,
  locateTime,
  reviewSummary,
  seamSummary,
  snapDuration,
  timecode,
} from "../../js/review.js";

// 与服务端 /prod/check 200 响应同形；只覆盖本案用到的字段。
function report(overrides = {}) {
  return {
    path: "/tmp/tela/outputs/edits/cut_abc.mp4",
    version: "check-v1",
    elapsed: 1.86,
    probe: {
      duration: 11,
      video_duration: 11,
      audio_duration: 11.034,
      width: 640,
      height: 360,
      fps: 24,
      has_audio: true,
    },
    frames: 264,
    defects: [
      { code: "black", start: 3.042, end: 3.542, severity: "error", detail: "黑场 0.500 s" },
      { code: "freeze", start: 6.542, end: 8.042, severity: "error", detail: "冻帧 1.500 s" },
      { code: "silence", start: 3.029, end: 3.529, severity: "info", detail: "接缝处静音 0.500 s" },
    ],
    checks: {
      black: { ok: false, count: 1, elapsed: 0.27 },
      freeze: { ok: false, count: 1, suppressed: 1, elapsed: 0.25 },
      silence: { ok: true, count: 1, elapsed: 0.25 },
      loudness: {
        ok: null,
        i: -21.8,
        lra: 6.2,
        true_peak: -3.1,
        target: null,
        detail: "响度口径未决策，仅报告",
        elapsed: 0.25,
      },
      sync: { ok: true, delta_ms: 34, limit_ms: 40 },
      frames: { ok: true, got: 264, want: 264 },
      hash: { ok: null, sampled: 22, min_mad: 0.4, duplicate_pairs: 2, detail: "代理指标，仅交叉校验" },
    },
    expect: { cuts_checked: 3, cuts_missing: [], cuts_extra: [] },
    ...overrides,
  };
}

test("snapDuration snaps to whole frames and never returns zero", () => {
  assert.equal(snapDuration(3), 3);
  assert.equal(snapDuration(3.04), 73 / 24);
  assert.equal(snapDuration(0), 0);
  assert.equal(snapDuration(-2), 0);
  assert.equal(snapDuration("x"), 0);
  assert.equal(snapDuration(1, 0), 1);
});

test("expectedCuts derives interior cuts from explicit out points only", () => {
  const clips = [
    { id: "a", start: 0, end: 3 },
    { id: "b", start: 1, end: 4.04 },
    { id: "c", start: 0.5, end: 2.46 },
  ];
  const found = expectedCuts(clips);
  assert.deepEqual(found.cuts, [3, 6.042]);
  assert.equal(found.total, 8);
  assert.equal(found.frames, 192);
  assert.deepEqual(found.missing, []);

  const open = expectedCuts([
    { id: "a", start: 0, end: 3 },
    { id: "b", start: 0, end: "" },
  ]);
  assert.deepEqual(open.cuts, []);
  assert.equal(open.total, null);
  assert.deepEqual(open.missing, [1]);

  assert.deepEqual(expectedCuts(null), { cuts: [], total: null, frames: 0, missing: [] });
  assert.deepEqual(expectedCuts([]), { cuts: [], total: null, frames: 0, missing: [] });
  assert.deepEqual(expectedCuts([{ end: -1 }, { end: NaN }]).missing, [0, 1]);
});

test("reviewSummary counts only boolean checks and separates hard defects", () => {
  const summary = reviewSummary(report());
  assert.equal(summary.state, "fail");
  assert.equal(summary.verdict, "有硬缺陷");
  assert.equal(summary.checked, 5);
  assert.equal(summary.passed, 3);
  assert.equal(summary.failed, 2);
  assert.equal(summary.unknown, 0);
  assert.equal(summary.errors, 2);
  assert.equal(summary.notes, 1);
  assert.equal(summary.ratio, 3 / 5);
});

test("reviewSummary downgrades advisory and seam gaps to a review state", () => {
  const clean = report({
    defects: [],
    checks: {
      black: { ok: true, count: 0 },
      freeze: { ok: true, count: 0, suppressed: 1 },
      silence: { ok: true, count: 0 },
      sync: { ok: true, delta_ms: 12, limit_ms: 40 },
      frames: { ok: true, got: 264, want: 264 },
    },
    expect: { cuts_checked: 3, cuts_missing: [], cuts_extra: [] },
  });
  assert.equal(reviewSummary(clean).state, "pass");
  assert.equal(reviewSummary(clean).verdict, "通过");
  assert.equal(reviewSummary(clean).checked, 5);
  assert.equal(reviewSummary(clean).ratio, 1);

  // 响度与画面重复按设计只报告，不能把干净成片判成待复核。
  const advisory = {
    ...clean,
    checks: { ...clean.checks, loudness: { ok: null, i: -18.2 }, hash: { ok: null, sampled: 14 } },
  };
  assert.equal(reviewSummary(advisory).state, "pass");
  assert.equal(reviewSummary(advisory).unknown, 0);

  const seam = report({
    defects: [],
    checks: { sync: { ok: true, delta_ms: 12, limit_ms: 40 } },
    expect: { cuts_checked: 3, cuts_missing: [6.5], cuts_extra: [8.041] },
  });
  assert.equal(reviewSummary(seam).state, "warn");
  assert.equal(reviewSummary(seam).verdict, "待复核");

  const noise = report({ checks: { black: { ok: null, detail: "超时" } }, defects: [], expect: undefined });
  assert.equal(reviewSummary(noise).state, "warn");
  assert.equal(reviewSummary(noise).unknown, 1);
});

test("reviewSummary reports unreadable and unchecked files without inventing a score", () => {
  const blocked = reviewSummary(
    report({ probe: null, frames: null, defects: [], checks: { probe: { ok: false, detail: "无法解码" } } }),
  );
  assert.equal(blocked.state, "blocked");
  assert.equal(blocked.verdict, "无法读取");
  assert.equal(blocked.checked, 0);
  assert.equal(blocked.ratio, null);

  for (const value of [null, undefined, {}, "x", []]) {
    const empty = reviewSummary(value);
    assert.equal(empty.state, "empty");
    assert.equal(empty.ratio, null);
  }
});

test("checkRows exposes existing fields verbatim and never fakes a threshold", () => {
  const rows = checkRows(report());
  assert.deepEqual(
    rows.map((row) => [row.key, row.label, row.state]),
    [
      ["black", "黑场", "fail"],
      ["freeze", "冻帧", "fail"],
      ["silence", "静音", "pass"],
      ["loudness", "响度", "note"],
      ["sync", "音画同步", "pass"],
      ["frames", "帧数", "pass"],
      ["hash", "画面重复", "note"],
    ],
  );
  const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
  assert.equal(byKey.black.value, "1 处");
  assert.equal(byKey.freeze.value, "1 处");
  assert.equal(byKey.freeze.note, "已抑制 1 段黑场");
  assert.equal(byKey.silence.value, "1 处（不拦截）");
  assert.equal(byKey.loudness.value, "I -21.8 LUFS · TP -3.1 dBTP");
  assert.equal(byKey.loudness.note, "响度口径未决策，仅报告");
  assert.equal(byKey.sync.value, "差 34 ms");
  assert.equal(byKey.frames.value, "264 / 264 帧");
  assert.equal(byKey.hash.value, "采样 22 帧 · 重复 2 对");

  const unknown = checkRows({
    checks: { frames: { ok: null, got: 240, want: null, detail: "缺少预期切点，仅报告帧数" } },
  });
  assert.equal(unknown[0].value, "实得 240 帧");
  assert.equal(unknown[0].state, "note");

  assert.deepEqual(checkRows(null), []);
  assert.deepEqual(checkRows({}), []);
});

test("checkRows keeps unknown future checks visible instead of dropping them", () => {
  const rows = checkRows({ checks: { lut: { ok: true, detail: "ok" } } });
  assert.deepEqual(rows.map((row) => [row.key, row.label, row.state]), [["lut", "lut", "pass"]]);
});

test("defectRows orders hard defects first, labels known codes and formats ranges", () => {
  const rows = defectRows(report());
  assert.deepEqual(
    rows.map((row) => [row.code, row.severity, row.range]),
    [
      ["black", "error", "0:03.04–0:03.54"],
      ["freeze", "error", "0:06.54–0:08.04"],
      ["silence", "info", "0:03.03–0:03.53"],
    ],
  );
  assert.equal(rows[0].label, "黑场");
  assert.equal(rows[0].text, "黑场 0.500 s");
  assert.equal(rows[0].duration, 0.5);
  assert.equal(rows[0].severityWord, "硬缺陷");
  assert.equal(rows[2].label, "静音");
  assert.equal(rows[2].text, "接缝处静音 0.500 s");
  assert.equal(rows[2].severityWord, "提示");

  const mixed = defectRows({
    defects: [
      { code: "silence", start: 5, end: 6, severity: "info" },
      { code: "empty_segment", start: 1, end: 2, severity: "error" },
      { code: "frames", start: 0, end: 9, severity: "error" },
      { code: "made_up", start: 8, end: 9 },
    ],
  });
  assert.deepEqual(mixed.map((row) => row.code), ["frames", "empty_segment", "silence", "made_up"]);
  assert.equal(mixed[1].label, "整段静音");
  assert.equal(mixed[2].severityWord, "提示");
  assert.equal(mixed[3].label, "made_up");
  const sync = defectRows({
    defects: [{ code: "sync", start: 0, end: 9, severity: "error", detail: "音画流时长差 120.0 ms" }],
  });
  assert.equal(sync[0].text, "音画不同步 · 音画流时长差 120.0 ms");
  assert.deepEqual(defectRows(null), []);
});

test("timecode and describeProbe stay readable for long and empty inputs", () => {
  assert.equal(timecode(0), "0:00.00");
  assert.equal(timecode(3.042), "0:03.04");
  assert.equal(timecode(62.5), "1:02.50");
  assert.equal(timecode(3600), "1:00:00.00");
  assert.equal(timecode(null), "—");
  assert.equal(timecode(-1), "—");
  assert.equal(describeProbe(report()), "640×360 · 24 fps · 11.00 秒 · 有音轨");
  assert.equal(describeProbe({ probe: null }), "");
  assert.equal(describeProbe(null), "");
});

test("seamSummary reads only the server reconciliation fields", () => {
  assert.deepEqual(seamSummary(report()), { checked: 3, missing: 0, extra: 0 });
  assert.deepEqual(
    seamSummary({ expect: { cuts_checked: 2, cuts_missing: [6.5], cuts_extra: [8.04, 9.1] } }),
    { checked: 2, missing: 1, extra: 2 },
  );
  assert.equal(seamSummary({}), null);
  assert.equal(seamSummary(null), null);
});

test("locateTime maps a time to a segment and an offset inside it", () => {
  assert.deepEqual(locateTime(0, [3, 6.042], 8), { index: 0, offset: 0 });
  assert.deepEqual(locateTime(3, [3, 6.042], 8), { index: 1, offset: 0 });
  assert.deepEqual(locateTime(4.5, [3, 6.042], 8), { index: 1, offset: 1.5 });
  assert.deepEqual(locateTime(8, [3, 6.042], 8), { index: 2, offset: 1.958 });
  assert.deepEqual(locateTime(12, [3, 6.042], 8), { index: 2, offset: 1.958 });
  assert.equal(locateTime(3, [], 8), null);
  assert.equal(locateTime(3, null, 8), null);
  assert.equal(locateTime("x", [3], 8), null);
});
