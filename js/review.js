// 全片审片（/prod/check）的纯函数投影：切点推算、评分卡与缺陷行。
// 零 DOM、零依赖、不抛异常；只读服务端已返回的字段，不补造指标。

export const REVIEW_FPS = 24;

export const CHECK_ORDER = [
  "black",
  "freeze",
  "silence",
  "loudness",
  "sync",
  "frames",
  "hash",
];

export const CHECK_LABELS = {
  black: "黑场",
  freeze: "冻帧",
  silence: "静音",
  loudness: "响度",
  sync: "音画同步",
  frames: "帧数",
  hash: "画面重复",
};

export const DEFECT_LABELS = {
  black: "黑场",
  freeze: "冻帧",
  silence: "静音",
  sync: "音画不同步",
  frames: "帧数不符",
  empty_segment: "整段静音",
};

const STATE_WORDS = { pass: "通过", fail: "缺陷", note: "仅报告", off: "未检查" };

// 响度与画面重复按设计只报告（ok 恒为 null），不能因此把整片判成待复核。
const ADVISORY = new Set(["loudness", "hash"]);

const num = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const round3 = (value) => Math.round(value * 1000) / 1000;
const text = (value) => (typeof value === "string" ? value : "");

// 与 render_planner.snap_duration 同式：吸附到整数帧，至少一帧。
export function snapDuration(seconds, fps = REVIEW_FPS) {
  const n = num(seconds);
  if (n === null || n <= 0) return 0;
  const rate = num(fps) > 0 ? num(fps) : REVIEW_FPS;
  return Math.max(1, Math.round(n * rate)) / rate;
}

// 预期切点只能由「显式出点」推算：出点留空时服务端按源片时长补足，
// 前端拿不到源片时长，因此返回 missing 而不是猜一个值。
export function expectedCuts(clips, fps = REVIEW_FPS) {
  const list = Array.isArray(clips) ? clips : [];
  if (!list.length) return { cuts: [], total: null, frames: 0, missing: [] };
  const rate = num(fps) > 0 ? num(fps) : REVIEW_FPS;
  const spans = [];
  const missing = [];
  list.forEach((clip, index) => {
    const start = num(clip?.start) ?? 0;
    const end = num(clip?.end);
    if (end === null || end <= start) {
      missing.push(index);
      spans.push(null);
      return;
    }
    spans.push(snapDuration(end - start, rate));
  });
  if (missing.length) return { cuts: [], total: null, frames: 0, missing };
  let at = 0;
  let frames = 0;
  const cuts = [];
  spans.forEach((span, index) => {
    at += span;
    frames += Math.round(span * rate);
    if (index < spans.length - 1) cuts.push(round3(at));
  });
  return { cuts, total: round3(at), frames, missing: [] };
}

export function timecode(seconds) {
  const n = num(seconds);
  if (n === null || n < 0) return "—";
  const total = Math.round(n * 100) / 100;
  const whole = Math.floor(total);
  const centis = String(Math.round((total - whole) * 100)).padStart(2, "0");
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = String(whole % 60).padStart(2, "0");
  if (hours) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${secs}.${centis}`;
  }
  return `${minutes}:${secs}.${centis}`;
}

function probeLine(probe) {
  if (!probe || typeof probe !== "object") return "";
  const parts = [];
  if (num(probe.width) && num(probe.height)) parts.push(`${probe.width}×${probe.height}`);
  if (num(probe.fps)) parts.push(`${Math.round(num(probe.fps) * 100) / 100} fps`);
  if (num(probe.duration) !== null) parts.push(`${Number(num(probe.duration)).toFixed(2)} 秒`);
  parts.push(probe.has_audio ? "有音轨" : "无音轨");
  return parts.join(" · ");
}

export function describeProbe(report) {
  return probeLine(report?.probe);
}

function checkRow(key, item) {
  const label = CHECK_LABELS[key] || key;
  const data = item && typeof item === "object" ? item : {};
  const ok = data.ok;
  const state = ok === true ? "pass" : ok === false ? "fail" : "note";
  const detail = text(data.detail);
  let value = "";
  if (key === "black" || key === "freeze") {
    if (ok === true) value = "未发现";
    else if (ok === false) value = `${num(data.count) ?? 0} 处`;
    else value = detail || "未完成";
  } else if (key === "silence") {
    if (ok === null) value = detail || "未完成";
    else if (!num(data.count)) value = "未发现";
    else value = ok === false ? `${num(data.count)} 处` : `${num(data.count)} 处（不拦截）`;
  } else if (key === "loudness") {
    const i = num(data.i);
    const peak = num(data.true_peak);
    value = `${i === null ? "I —" : `I ${i} LUFS`} · ${peak === null ? "TP —" : `TP ${peak} dBTP`}`;
  } else if (key === "sync") {
    const delta = num(data.delta_ms);
    value = delta === null ? detail || "不可用" : `差 ${delta} ms`;
    if (ok === false) value += ` / 上限 ${num(data.limit_ms) ?? "—"} ms`;
  } else if (key === "frames") {
    const got = num(data.got);
    const want = num(data.want);
    if (got === null) value = detail || "未完成";
    else value = want === null ? `实得 ${got} 帧` : `${got} / ${want} 帧`;
  } else if (key === "hash") {
    const sampled = num(data.sampled);
    const pairs = num(data.duplicate_pairs);
    if (sampled === null) value = detail || "未完成";
    else value = `采样 ${sampled} 帧 · 重复 ${pairs ?? 0} 对`;
    if (detail.includes("待复核")) value += " · 待复核";
  } else {
    value = detail || (ok === true ? "通过" : ok === false ? "缺陷" : "仅报告");
  }
  let note = "";
  if (key === "freeze" && num(data.suppressed)) note = `已抑制 ${num(data.suppressed)} 段黑场`;
  if (key === "loudness" && detail) note = detail;
  return { key, label, state, word: STATE_WORDS[state], value, note };
}

export function checkRows(report) {
  const checks = report?.checks;
  if (!checks || typeof checks !== "object") return [];
  const keys = CHECK_ORDER.filter((key) => key in checks);
  for (const key of Object.keys(checks)) {
    if (key !== "probe" && !CHECK_ORDER.includes(key)) keys.push(key);
  }
  return keys.map((key) => checkRow(key, checks[key]));
}

const SEVERITY_WEIGHT = { error: 0, info: 1 };

export function defectRows(report) {
  const defects = Array.isArray(report?.defects) ? report.defects : [];
  return defects
    .filter((item) => item && typeof item === "object")
    .map((item, index) => {
      const start = num(item.start);
      const end = num(item.end);
      const severity = item.severity === "error" ? "error" : "info";
      const label = DEFECT_LABELS[text(item.code)] || text(item.code) || "缺陷";
      const detail = text(item.detail);
      return {
        index,
        code: text(item.code) || "unknown",
        label,
        severity,
        severityWord: severity === "error" ? "硬缺陷" : "提示",
        start,
        end,
        range: start === null ? "—" : `${timecode(start)}–${timecode(end)}`,
        duration: start === null || end === null ? null : round3(Math.max(0, end - start)),
        detail,
        text: detail.includes(label) ? detail : [label, detail].filter(Boolean).join(" · "),
      };
    })
    .sort((a, b) => {
      const weight = (SEVERITY_WEIGHT[a.severity] ?? 9) - (SEVERITY_WEIGHT[b.severity] ?? 9);
      if (weight) return weight;
      return (a.start ?? -1) - (b.start ?? -1);
    })
    .map((row, order) => ({ ...row, order }));
}

export function seamSummary(report) {
  const expect = report?.expect;
  if (!expect || typeof expect !== "object") return null;
  const missing = Array.isArray(expect.cuts_missing) ? expect.cuts_missing.length : 0;
  const extra = Array.isArray(expect.cuts_extra) ? expect.cuts_extra.length : 0;
  return { checked: num(expect.cuts_checked) ?? 0, missing, extra };
}

export function reviewSummary(report) {
  const checks = report?.checks;
  if (!checks || typeof checks !== "object") {
    return {
      state: "empty",
      verdict: "尚未检查",
      checked: 0,
      passed: 0,
      failed: 0,
      unknown: 0,
      errors: 0,
      notes: 0,
      ratio: null,
    };
  }
  const rows = checkRows(report);
  const checked = rows.filter((row) => typeof checks[row.key]?.ok === "boolean").length;
  const passed = rows.filter((row) => checks[row.key]?.ok === true).length;
  const failed = rows.filter((row) => checks[row.key]?.ok === false).length;
  const unknown = rows.filter(
    (row) => checks[row.key]?.ok === null && !ADVISORY.has(row.key),
  ).length;
  const defects = defectRows(report);
  const errors = defects.filter((row) => row.severity === "error").length;
  const notes = defects.length - errors;
  const seam = seamSummary(report);
  const seamOpen = seam ? seam.missing + seam.extra : 0;
  const unreadable = report?.probe === null && checks.probe?.ok === false;
  let state = "pass";
  if (unreadable) state = "blocked";
  else if (failed || errors) state = "fail";
  else if (unknown || notes || seamOpen) state = "warn";
  const verdicts = { pass: "通过", warn: "待复核", fail: "有硬缺陷", blocked: "无法读取" };
  return {
    state,
    verdict: verdicts[state],
    checked,
    passed,
    failed,
    unknown,
    errors,
    notes,
    ratio: checked ? passed / checked : null,
  };
}

// 时间 → 片段序号与片段内偏移；切点未知时返回 null，不做猜测。
export function locateTime(seconds, cuts, total) {
  const at = num(seconds);
  if (at === null || !Array.isArray(cuts) || !cuts.length) return null;
  const bounds = [0, ...cuts.map((cut) => num(cut)).filter((cut) => cut !== null)];
  let index = 0;
  for (let i = 1; i < bounds.length; i += 1) {
    if (at >= bounds[i]) index = i;
  }
  const start = bounds[index];
  const end = num(total);
  let offset = at - start;
  if (end !== null && end > start) offset = Math.min(offset, end - start);
  return { index, offset: round3(Math.max(0, offset)) };
}
