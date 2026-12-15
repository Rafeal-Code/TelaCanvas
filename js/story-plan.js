// Zero-DOM long-form planning: act budget, shot count and batch/render segmentation.
// Pure functions only; UI and DirectorEngine consume these results.

export const SHOT_SECONDS = { min: 2, max: 10, default: 5 };

// McKee three-act split (25% / 60% / 15%), cross-checked against the 3:7:2 retelling.
export const ACT_RATIO = [0.25, 0.6, 0.15];
export const ACT_NAMES = ["建置", "对抗", "结局"];

// Hard limits taken from the current code, not from taste:
// rememberStoryboard (8), createShotNodes (32), build_render_plan (32).
export const STORYBOARD_SHOT_LIMIT = 8;
export const MANUAL_SHOT_LIMIT = 32;
export const RENDER_CLIP_LIMIT = 32;

export const MIN_TARGET_SECONDS = 60;
export const MAX_TARGET_SECONDS = 4 * 60 * 60;

function toNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function splitByRatio(total, ratio) {
  const raw = ratio.map((r) => total * r);
  const parts = raw.map((v) => Math.floor(v));
  let rest = total - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => [v - parts[i], i])
    .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k += 1, rest -= 1) parts[order[k % order.length][1]] += 1;
  return parts;
}

function ensureAtLeastOne(parts) {
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] >= 1) continue;
    let max = 0;
    for (let j = 1; j < parts.length; j += 1) if (parts[j] > parts[max]) max = j;
    if (parts[max] <= 1) break;
    parts[max] -= 1;
    parts[i] = 1;
  }
  return parts;
}

/**
 * Plan a long-form piece from a target duration.
 * Returns null for unusable input so callers can simply hide the summary.
 * @param {{ targetSeconds?: number, shotSeconds?: number }} [options]
 */
export function planLongVideo({ targetSeconds, shotSeconds = SHOT_SECONDS.default } = {}) {
  const total = toNumber(targetSeconds);
  const per = toNumber(shotSeconds);
  if (total == null || total < MIN_TARGET_SECONDS || total > MAX_TARGET_SECONDS) return null;
  if (per == null || per < SHOT_SECONDS.min || per > SHOT_SECONDS.max) return null;

  const shots = Math.ceil(total / per);
  const actSeconds = splitByRatio(Math.round(total), ACT_RATIO);
  const actShots = ensureAtLeastOne(splitByRatio(shots, ACT_RATIO));
  const acts = ACT_NAMES.map((name, i) => ({
    index: i + 1,
    name,
    seconds: actSeconds[i],
    shots: actShots[i],
  }));

  return {
    seconds: total,
    shotSeconds: per,
    shots,
    acts,
    plannedSeconds: shots * per,
    driftSeconds: +(shots * per - total).toFixed(1),
    storyboardBatches: Math.ceil(shots / STORYBOARD_SHOT_LIMIT),
    manualBatches: Math.ceil(shots / MANUAL_SHOT_LIMIT),
    renderSegments: Math.ceil(shots / RENDER_CLIP_LIMIT),
    fitsOneStoryboard: shots <= STORYBOARD_SHOT_LIMIT,
  };
}

/** One-line Chinese briefing reused by prompts and the story node UI. */
export function storyboardBriefing(plan) {
  if (!plan) return "";
  const minutes = (plan.seconds / 60).toFixed(plan.seconds % 60 ? 1 : 0);
  const acts = plan.acts.map((a) => `${a.name} ${a.seconds} 秒/${a.shots} 镜`).join("、");
  return (
    `目标总时长 ${Math.round(plan.seconds)} 秒（约 ${minutes} 分钟），按 ${plan.shotSeconds} 秒/镜规划 ${plan.shots} 镜：${acts}。` +
    `单次 AI 分镜上限 ${STORYBOARD_SHOT_LIMIT} 镜（约 ${STORYBOARD_SHOT_LIMIT * plan.shotSeconds} 秒），需 ${plan.storyboardBatches} 批；` +
    `单次合成上限 ${RENDER_CLIP_LIMIT} 段，需 ${plan.renderSegments} 段中间片再拼接。规划总长 ${plan.plannedSeconds} 秒，与目标相差 ${plan.driftSeconds} 秒。`
  );
}

/** Prompt clause appended to the storyboard task when a target duration exists. */
export function storyboardBudgetClause(plan) {
  if (!plan) return "";
  return (
    `\n本次输出属于长篇规划，全片：${storyboardBriefing(plan)}` +
    `本次只交付最多 ${STORYBOARD_SHOT_LIMIT} 镜（约 ${STORYBOARD_SHOT_LIMIT * plan.shotSeconds} 秒），` +
    "请写同一幕内相邻、可直接衔接的镜头，并在镜尾保留可续写的落点。"
  );
}
