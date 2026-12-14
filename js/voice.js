// Zero-DOM voice table: line parsing, sentence timeline and per-shot duration write-back.
// Pure functions only; the canvas UI and DirectorEngine consume these results.

export const VOICE_GAP = 0.5;

const CN_DIGITS = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const RATE_PATTERN = /^[+-]?\d+(?:\.\d+)?\s*%?$/;

function round3(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

/** Accepts "3", "镜头 3", "第3镜", "三" and returns a shot number (0 when unknown). */
export function shotNumberOf(value) {
  const text = String(value ?? "").trim();
  if (!text) return 0;
  const digits = text.match(/\d+/);
  if (digits) return Number(digits[0]);
  const chinese = text.match(/[零〇一二两三四五六七八九十]{1,4}/);
  if (!chinese) return 0;
  const raw = chinese[0];
  if (raw === "十") return 10;
  const [tens, ones] = raw.split("十");
  if (ones !== undefined) {
    const t = tens ? CN_DIGITS[tens] : 1;
    const o = ones ? CN_DIGITS[ones] : 0;
    return (t ?? 0) * 10 + (o ?? 0);
  }
  return CN_DIGITS[raw] ?? 0;
}

function parseRate(cell) {
  const text = String(cell ?? "").trim();
  if (!text) return { rate: 0, bad: false };
  if (!RATE_PATTERN.test(text)) return { rate: 0, bad: true };
  const n = Number(text.replace("%", "").trim());
  return { rate: Number.isFinite(n) ? n : 0, bad: !Number.isFinite(n) };
}

/**
 * Parse `镜号｜说话人｜台词｜音色｜语速｜音频路径` rows.
 * Tolerates blank/comment lines, full-width pipes, missing optional columns and
 * duplicate shot numbers. Never throws: problems land in `errors`.
 */
export function parseVoiceLines(source = "") {
  const lines = [];
  const errors = [];
  const seen = new Map();
  String(source ?? "")
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const row = raw.trim();
      if (!row || row.startsWith("#") || row.startsWith("//")) return;
      const at = `第 ${i + 1} 行`;
      let cells = row.split(/[｜|]/).map((c) => c.trim());
      if (cells.length > 6) {
        cells = [...cells.slice(0, 5), cells.slice(5).join("｜")];
        errors.push(`${at}超过 6 列，多余内容已并入音频路径`);
      }
      const shot = shotNumberOf(cells[0]);
      if (!shot) {
        errors.push(`${at}镜号「${cells[0] || ""}」无法识别，已跳过`);
        return;
      }
      if (cells.length < 2) {
        errors.push(`${at}镜头 ${shot} 缺少台词，已跳过`);
        return;
      }
      const two = cells.length === 2;
      const speaker = two ? "" : cells[1];
      const text = two ? cells[1] : cells[2];
      if (!text) {
        errors.push(`${at}镜头 ${shot} 缺少台词，已跳过`);
        return;
      }
      if (seen.has(shot)) {
        errors.push(`${at}镜头 ${shot} 重复，已忽略本行`);
        return;
      }
      const { rate, bad } = parseRate(two ? "" : cells[4]);
      if (bad) errors.push(`${at}语速「${cells[4]}」无法识别，已按 0 处理`);
      seen.set(shot, lines.length);
      lines.push({
        index: lines.length + 1,
        lineId: `v${shot}`,
        shot,
        speaker: speaker || "",
        text,
        voice: two ? "" : cells[3] || "",
        rate,
        path: two ? "" : cells[5] || "",
      });
    });
  return { lines, errors };
}

/**
 * Lay sentences on a single time axis. A missing duration keeps the cue at zero
 * length but still advances the cursor by `gap`, so later cues never overlap.
 */
export function voiceTimeline(lines = [], { gap = VOICE_GAP } = {}) {
  const step = Number.isFinite(Number(gap)) && Number(gap) >= 0 ? Number(gap) : VOICE_GAP;
  const cues = [];
  const perShot = {};
  let cursor = 0;
  (Array.isArray(lines) ? lines : []).forEach((line, i) => {
    const shot = Number(line?.shot) || i + 1;
    const duration = Math.max(0, round3(line?.duration));
    const start = round3(cursor);
    const end = round3(start + duration);
    cues.push({
      index: i + 1,
      lineId: String(line?.lineId || `v${shot}`),
      shot,
      speaker: String(line?.speaker ?? ""),
      text: String(line?.text ?? ""),
      path: String(line?.path ?? ""),
      start,
      end,
      duration,
    });
    if (duration > 0) perShot[shot] = round3((perShot[shot] || 0) + duration);
    cursor = end + step;
  });
  return { cues, gap: step, total: cues.length ? cues.at(-1).end : 0, perShot };
}

/** Subtitle/narration cues; drops empty text and zero-length spans. */
export function cuesFromTimeline(timeline = {}) {
  return (Array.isArray(timeline?.cues) ? timeline.cues : [])
    .filter((c) => Number(c.end) > Number(c.start) && String(c.text ?? "").trim())
    .map((c) => ({
      start: round3(c.start),
      end: round3(c.end),
      text: String(c.text).trim(),
      speaker: String(c.speaker ?? ""),
      lineId: String(c.lineId ?? ""),
      shot: Number(c.shot) || 0,
      path: String(c.path ?? ""),
    }));
}

/**
 * Write measured durations back onto shot pairs.
 * `entries` is `[{ shot, target, video }]`; validates every shot first, then writes
 * `v.p.seconds` and `s.voice`. Over-limit shots throw instead of being truncated.
 */
export function applyVoiceDurations(
  entries = [],
  timeline = {},
  { min = 2, max = 10 } = {},
) {
  const cues = Array.isArray(timeline?.cues) ? timeline.cues : [];
  const byShot = new Map();
  for (const cue of cues) {
    const shot = Number(cue.shot);
    if (!byShot.has(shot)) byShot.set(shot, cue);
  }
  const gap =
    Number.isFinite(Number(timeline?.gap)) && Number(timeline.gap) >= 0
      ? Number(timeline.gap)
      : VOICE_GAP;
  const plan = [];
  const skipped = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const shot = Number(entry?.shot) || 0;
    const cue = byShot.get(shot);
    const duration = Math.max(0, round3(cue?.duration));
    if (!cue || !(duration > 0)) {
      skipped.push({ shot, reason: cue ? "未测时长" : "无配音行" });
      continue;
    }
    const wanted = round3(duration + gap);
    if (wanted > max) {
      throw Error(
        `第 ${cue.index || 1} 句（镜头 ${shot}）配音 ${duration} 秒 + 停顿 ${gap} 秒 = ${wanted} 秒，` +
          `超过单镜上限 ${max} 秒，请拆句或改写`,
      );
    }
    plan.push({ entry, cue, shot, duration, wanted });
  }
  const applied = plan.map(({ entry, cue, shot, duration, wanted }) => {
    const seconds = Math.min(max, Math.max(min, Math.round(wanted)));
    if (entry?.video?.p) entry.video.p.seconds = seconds;
    if (entry?.target) {
      entry.target.voice = {
        lineId: cue.lineId,
        path: cue.path,
        duration,
        start: round3(cue.start),
        end: round3(cue.end),
      };
    }
    return {
      shot,
      lineId: cue.lineId,
      duration,
      start: round3(cue.start),
      end: round3(cue.end),
      seconds,
    };
  });
  return { applied, skipped };
}
