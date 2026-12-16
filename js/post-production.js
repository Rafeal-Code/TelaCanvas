// Post-production workflow: export budget & rendering, voice timing, SRT subtitles, audio mixing, and full-cut review.

import {
  checkRows,
  defectRows,
  describeProbe,
  expectedCuts,
  locateTime,
  reviewSummary,
  seamSummary,
  timecode,
} from "./review.js";
import { clipListWithTakes, takeRefOf } from "./takes.js";
import {
  applyVoiceDurations,
  cuesFromTimeline,
  parseVoiceLines,
  shotNumberOf,
  voiceTimeline,
} from "./voice.js";

// The estimate and the render request must use the same cuts and version choices.
export function exportClips(cut, getNode) {
  const list = clipListWithTakes(cut, getNode);
  if (!list.length) throw Error("请先连接视频片段");
  return list.map(({ id, start, end, path, take }, i) => {
    const pinned = takeRefOf(cut, id);
    if (pinned !== null && pinned !== take) throw Error("第 " + (i + 1) + " 段所选版本已失效，请重新选择");
    if (!path) throw Error("第 " + (i + 1) + " 段没有视频，请完成生成或重新关联");
    return { id, start, end, path };
  });
}

function gib(bytes) {
  return (bytes / (1024 ** 3)).toFixed(2) + "\u00a0GiB";
}

export function describeBudget(budget) {
  const { unreadable_clips: missing, disk_free_bytes: free, required_bytes: needed } = budget;
  if (missing?.length) {
    const reasons = budget.unreadable_reasons;
    if (reasons?.length) return missing.map((i, j) => "第 " + i + " 段 · " + reasons[j]).join("\n");
    return "第 " + missing.join("、") + " 段无法读取，请检查文件位置和视频格式";
  }
  if (budget.degraded || !Number.isFinite(needed) || !Number.isFinite(budget.duration)) {
    return "未能核实全部片段，请检查视频后重试";
  }
  const space = "需要 " + gib(needed) + (Number.isFinite(free) ? "，可用 " + gib(free) : "，可用空间未知");
  if (Number.isFinite(free) && free < needed) return "空间不足 · " + space;
  return budget.clips + " 段 · 预计时长 " + Number(budget.duration.toFixed(2)) + " 秒\n" + space;
}

const fmtSec = (v) => `${Number(Number(v).toFixed(2))} 秒`;
const gainOf = (raw, fallback) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const voiceTotal = (lines) =>
  lines.reduce((sum, line) => sum + (Number(line.duration) || 0), 0);

export function createPostProduction(ports) {
  const {
    getNode,
    getNodes,
    el,
    prod,
    callTool,
    setNodeNote,
    toast,
    draw,
    esc,
    icon,
    icons,
    actionBtn,
    mediaHtml,
    shotSeconds = { min: 1, max: 12, default: 5 },
  } = ports;

  // 审片结果只留在内存：报告与成片路径、时间线绑定，写入画布会随改动变成假结论。
  const reviews = new Map();
  const inspectedClips = new WeakMap();

  // Measured durations live on the story node keyed by lineId; text edits invalidate them.
  function voiceLinesFor(n) {
    const stale = Boolean(n.voiceSource) && n.voiceSource !== String(n.voiceLines ?? "");
    const parsed = parseVoiceLines(n.voiceLines ?? "");
    const lines = parsed.lines.map((line) => {
      const item = stale ? null : n.voiceItems?.[line.lineId];
      return {
        ...line,
        sourcePath: line.path,
        path: String(item?.path || ""),
        duration: Number(item?.duration) || 0,
      };
    });
    return { lines, errors: parsed.errors, stale };
  }

  function voicePanelHtml(n, id) {
    const { lines, errors, stale } = voiceLinesFor(n);
    const measured = lines.filter((line) => line.duration > 0);
    const head = !measured.length
      ? ""
      : measured.length === lines.length
        ? ` · ${fmtSec(voiceTotal(measured))}`
        : ` · 已测 ${measured.length}/${lines.length} 句 · ${fmtSec(voiceTotal(measured))}`;
    const rows = lines
      .map(
        (line) =>
          `<div class="voiceRow"><b>第 ${line.index} 句</b><span>镜头 ${line.shot}${line.speaker ? " · " + esc(line.speaker) : ""}</span><div class="sp"></div><span>${line.duration > 0 ? fmtSec(line.duration) : line.sourcePath ? "未测" : "缺音频"}</span></div>`,
      )
      .join("");
    return `<details class="castPanel voicePanel" ${n.voiceLines ? "open" : ""}><summary>配音表${lines.length ? ` · ${lines.length} 句` : ""}${head}</summary>
    <label>配音表<textarea rows="4" placeholder="镜头 1｜林默｜列车进站了。｜男声·低沉｜0｜D:\\audio\\line1.wav" data-input="node-prop" data-node="${id}" data-prop="voiceLines"></textarea></label>
    <div class="workBtns">${actionBtn("voice-measure", "测时长", "timer", { node: id })}</div>
    <small>每行「镜号｜说话人｜台词｜音色｜语速｜音频路径」。语速写 -5% 或 5；路径留空的行不计时长。仅读取已有音频，不合成、不上传。</small>
    ${stale ? '<small class="voiceWarn">配音表已修改，旧时长不再写镜，请重新「测时长」。</small>' : ""}
    ${errors.length ? `<ul class="voiceErrors">${errors.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${rows ? `<div class="voiceRows">${rows}</div>` : ""}
  </details>`;
  }

  // /tools/stage copies out-of-root audio into outputs/uploads; already-staged files are returned as-is.
  async function stageAudio(paths) {
    try {
      const map = await callTool("stage", { files: [...new Set(paths.filter(Boolean))] });
      const out = {};
      for (const [key, value] of Object.entries(map || {})) {
        if (typeof value === "string" && value) out[key] = value;
      }
      return out;
    } catch {
      return {};
    }
  }

  async function measureVoice(n) {
    const { lines } = voiceLinesFor(n);
    if (!lines.length) throw Error("配音表为空，请按「镜号｜说话人｜台词」写至少一行");
    const usable = lines.filter((line) => line.sourcePath);
    const missing = lines.filter((line) => !line.sourcePath).map((line) => line.index);
    if (!usable.length) throw Error("没有填写音频路径的行，无法测时长");
    const request = (staged) =>
      prod("tts", {
        engine: "external",
        lines: usable.map((line) => ({
          id: line.lineId,
          path: staged[line.sourcePath] || line.sourcePath,
        })),
      });
    // Never keep old numbers once a new measurement starts.
    delete n.voiceItems;
    n.voiceSource = "";
    let result;
    try {
      result = await request({});
    } catch (e) {
      if (!/不在允许目录|不在已接入的目录|素材不存在/.test(e.message)) throw e;
      const staged = await stageAudio(usable.map((line) => line.sourcePath));
      if (!Object.keys(staged).length) throw e;
      result = await request(staged);
    }
    n.voiceItems = Object.fromEntries(
      (result.items || []).map((item) => [
        String(item.id),
        { path: item.path, url: item.url, duration: Number(item.duration) || 0 },
      ]),
    );
    n.voiceSource = String(n.voiceLines ?? "");
    const total = Number(result.total) || 0;
    const skipped = missing.length ? `；第 ${missing.join("、")} 句未提供音频，已跳过` : "";
    setNodeNote(n, `已测 ${(result.items || []).length} 句 · 合计 ${fmtSec(total)}${skipped}`);
    toast(`配音时长已更新 · ${fmtSec(total)}`);
    draw();
  }

  function applyStoryVoice(n, pairs) {
    const { lines, stale } = voiceLinesFor(n);
    if (!lines.length) return null;
    if (stale) return { note: "配音表已修改，未写镜；请重新测时长后再拆分。" };
    if (!lines.some((line) => line.duration > 0)) return null;
    const timeline = voiceTimeline(lines);
    const entries = pairs.map(([s, v]) => ({ shot: shotNumberOf(s.shot), target: s, video: v }));
    try {
      const { applied, skipped } = applyVoiceDurations(entries, timeline, {
        min: shotSeconds.min,
        max: shotSeconds.max,
      });
      const parts = [];
      if (applied.length) parts.push(`已按配音时长写 ${applied.length} 镜（合计 ${fmtSec(timeline.total)}）`);
      if (skipped.length) parts.push(`${skipped.length} 镜未测时长，保持默认 ${shotSeconds.default} 秒`);
      return { applied, skipped, note: parts.length ? `${parts.join("；")}。` : "" };
    } catch (e) {
      toast(e.message);
      return { error: e.message, note: `配音未写镜：${e.message}` };
    }
  }

  function storyForCut(n) {
    for (const id of n.links || []) {
      const clip = getNode(id);
      const shot = (clip?.links || []).map(getNode).find((x) => x?.owner);
      const story = shot ? getNode(shot.owner) : null;
      if (story?.k === "story") return story;
    }
    return null;
  }

  function cutTimeline(n) {
    const story = storyForCut(n);
    if (!story) return null;
    const { lines, stale } = voiceLinesFor(story);
    if (stale || !lines.some((line) => line.duration > 0)) return null;
    return { story, timeline: voiceTimeline(lines) };
  }

  function cutCues(n) {
    if (Array.isArray(n.subCues)) return n.subCues;
    const found = cutTimeline(n);
    return found ? cuesFromTimeline(found.timeline) : [];
  }

  function subtitlePanelHtml(n, id) {
    const cues = cutCues(n);
    const audio = getNodes().filter(
      (x) => x.k === "file" && /\.(mp3|wav|m4a|flac|ogg)$/i.test(x.path || ""),
    );
    const rows = cues
      .map(
        (cue, i) =>
          `<div class="subRow"><b>${i + 1}</b><input type="number" min="0" step="0.1" title="开始（秒）" value="${esc(cue.start)}" data-change="sub-cue" data-node="${id}" data-idx="${i}" data-prop="start"><input type="number" min="0" step="0.1" title="结束（秒）" value="${esc(cue.end)}" data-change="sub-cue" data-node="${id}" data-idx="${i}" data-prop="end"><input class="subText" maxlength="200" title="字幕文本" value="${esc(cue.text)}" data-change="sub-cue" data-node="${id}" data-idx="${i}" data-prop="text"><button title="删除此条" data-action="sub-cue-remove" data-node="${id}" data-idx="${i}">${icon("x")}</button></div>`,
      )
      .join("");
    const bgmOptions = audio
      .map((a) => {
        const name = String(a.path).split(/[\\/]/).at(-1);
        return `<option value="${esc(a.path)}" ${a.path === n.bgmPath ? "selected" : ""}>${esc(name || a.path)}</option>`;
      })
      .join("");
    return `<details class="subPanel" ${cues.length ? "open" : ""}><summary>字幕与混音 · ${cues.length} 条</summary>
    <div class="workBtns">${actionBtn("subtitle-gen", "从配音表生成", "captions", { node: id })}${actionBtn("subtitle-export", "导出 SRT", "download", { node: id })}</div>
    <div class="subTable">${rows || "<small>还没有字幕。先在上游创作节点的「配音表」测时长，再点「从配音表生成」。</small>"}</div>
    <small>时间按配音表句序累计（含句间停顿），需与剪辑顺序一致；改动 start / end / text 会写回本节点。</small>
    <div class="mixRow"><label>BGM<select data-change="mix-bgm" data-node="${id}"><option value="">不使用</option>${bgmOptions}</select></label><input placeholder="或手填 BGM 路径" value="${esc(n.bgmPath)}" data-input="node-prop" data-node="${id}" data-prop="bgmPath"></div>
    <div class="mixRow"><label>旁白<input type="number" min="0" max="2" step="0.05" value="${esc(n.narrationGain ?? 0.8)}" data-input="node-prop" data-node="${id}" data-prop="narrationGain"></label><label>BGM<input type="number" min="0" max="2" step="0.05" value="${esc(n.bgmGain ?? 0.25)}" data-input="node-prop" data-node="${id}" data-prop="bgmGain"></label><label><input type="checkbox" ${n.ducking ? "checked" : ""} data-change="node-bool" data-node="${id}" data-prop="ducking"> ducking</label></div>
    <div class="workBtns">${actionBtn("mix-export", "混音导出", "audio-lines", { node: id })}</div>
    <small>混音读取已导出的 MP4，另存为 mix_*.mp4，不改动本节点成片路径。硬字幕未启用；旁白与 BGM 都不填时不会提交。</small>
    ${n.subPath ? `<small>字幕 · ${esc(n.subPath)}${n.subUrl ? ` · ${esc(n.subUrl)}` : ""}</small>` : ""}
    ${n.mixPath ? `<small>混音 · ${esc(n.mixPath)}</small>` : ""}${n.mixUrl ? mediaHtml(n.mixUrl) : ""}
  </details>`;
  }

  function reviewSignature(n) {
    const clips = clipListWithTakes(n, getNode).map(({ id, start, end }) => [id, start ?? "", end ?? ""]);
    return JSON.stringify([n.path || "", clips]);
  }

  function reviewState(n) {
    const found = reviews.get(n.id);
    if (!found) return { phase: "idle" };
    return found.signature && found.signature !== reviewSignature(n)
      ? { ...found, stale: true }
      : found;
  }

  function reviewHeadline(n, st) {
    if (st.phase === "running") return "全片审片 · 检查中";
    if (st.phase === "error") return "全片审片 · 检查失败";
    if (st.report) {
      const summary = reviewSummary(st.report);
      const total = summary.errors + summary.notes;
      return `全片审片 · ${summary.verdict}${total ? ` · ${total} 条` : ""}${st.stale ? "（旧）" : ""}`;
    }
    return "全片审片 · 未检查";
  }

  function reviewStatusText(n, st, cuts, clips) {
    if (st.phase === "running") return "正在检查成片，长片可能需要数十秒；期间可以继续编辑，结果只读。";
    if (st.phase === "error") return `检查失败 · ${st.error || "请稍后重试"}`;
    if (st.stale) return "成片或时间线已变更，下面是上一次检查的结果，请重新检查。";
    if (!n.path) return "先点「导出 MP4」，再检查成片。";
    if (!clips.length) return "先把已生成的视频连入左侧端口。";
    if (cuts.missing.length) {
      const list = cuts.missing.map((i) => i + 1).join("、");
      return `第 ${list} 段没有出点，服务端会按源片时长补足；本次不推算切点，接缝与帧数只报告不对账。`;
    }
    if (st.located) {
      const where =
        st.located.segment === null
          ? timecode(st.located.t)
          : `${timecode(st.located.t)} · 片段 ${st.located.segment + 1} · 片段内 ${st.located.offset.toFixed(2)} 秒`;
      return `已定位 · ${where}`;
    }
    return "";
  }

  function reviewInnerHtml(n, id, st) {
    const clips = clipListWithTakes(n, getNode);
    const cuts = expectedCuts(clips);
    const busy = st.phase === "running";
    const canRun = Boolean(n.path) && clips.length && !busy;
    const report = st.report;
    const summary = report ? reviewSummary(report) : null;
    const rows = report ? checkRows(report) : [];
    const defects = report ? defectRows(report) : [];
    const seam = report ? seamSummary(report) : null;
    const status = reviewStatusText(n, st, cuts, clips);
    const meta = report
      ? [describeProbe(report), Number.isFinite(st.elapsed) ? `检查用时 ${st.elapsed} 秒` : ""]
          .filter(Boolean)
          .join(" · ")
      : "";
    const counts = summary
      ? [
          summary.checked ? `${summary.passed}/${summary.checked} 项通过` : "无可判定项",
          summary.errors ? `硬缺陷 ${summary.errors}` : "",
          summary.notes ? `提示 ${summary.notes}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
    const meter =
      summary?.ratio === null || summary?.ratio === undefined
        ? ""
        : `<span class="reviewMeter" role="img" aria-label="${esc(counts)}"><i style="width:${Math.round(summary.ratio * 100)}%"></i></span>`;
    const seamText = seam
      ? seam.checked
        ? `接缝 · 对账 ${seam.checked} 个切点 · 缺 ${seam.missing} / 多 ${seam.extra}`
        : "接缝 · 本次未提交预期切点"
      : "";
    const checkList = rows.length
      ? `<dl class="reviewChecks">${rows
          .map(
            (row) =>
              `<div class="reviewRow ${row.state}"><dt>${esc(row.label)}</dt><dd><b>${esc(row.word)}</b><span>${esc(row.value)}</span>${row.note ? `<small>${esc(row.note)}</small>` : ""}</dd></div>`,
          )
          .join("")}</dl>`
      : "";
    const defectList = report
      ? defects.length
        ? `<ul class="reviewDefects">${defects
            .map(
              (row) =>
                `<li class="reviewDefect ${row.severity}"><b>${esc(row.range)}</b><span>${esc(row.text)}</span>${
                  row.start === null
                    ? ""
                    : `<button title="在成片预览中定位 ${esc(row.range)}" aria-label="定位到 ${esc(row.range)}" data-action="review-locate" data-node="${id}" data-arg="${row.start}">${icon("crosshair")}定位</button>`
                }</li>`,
            )
            .join("")}</ul>`
        : `<p class="reviewHint">未发现黑场、冻帧、帧数或音画异常。</p>`
      : "";
    return `<div class="reviewHead"><button class="reviewRun" data-action="review-run" data-node="${id}" ${
      canRun ? "" : "disabled"
    }>${icon("scan-search")}${report ? "重新检查" : "检查成片"}</button>${
      meta ? `<small>${esc(meta)}</small>` : ""
    }</div><p class="reviewStatus" role="status">${esc(status)}</p>${
      summary
        ? `<div class="reviewCard ${summary.state}"><div class="reviewHero"><b>${esc(summary.verdict)}</b>${meter}<small>${esc(counts)}</small></div>${checkList}${seamText ? `<small class="reviewSeam">${esc(seamText)}</small>` : ""}</div>`
        : ""
    }${defectList}`;
  }

  function reviewPanelHtml(n, id) {
    const st = reviewState(n);
    return `<details class="reviewPanel" ${st.phase === "idle" ? "" : "open"}><summary>${esc(reviewHeadline(n, st))}</summary><div class="reviewBody" data-review="${id}" aria-busy="${st.phase === "running"}">${reviewInnerHtml(n, id, st)}</div></details>`;
  }

  // 局部重绘：不重建整张卡片，避免检查前后丢失焦点与展开状态。
  function paintReview(id, focus) {
    const n = getNode(id);
    const card = n && el(n);
    const body = card?.querySelector(`[data-review="${id}"]`);
    if (!body) return;
    const st = reviewState(n);
    body.innerHTML = reviewInnerHtml(n, id, st);
    body.setAttribute("aria-busy", String(st.phase === "running"));
    const detailsEl = body.closest("details");
    const summary = detailsEl?.querySelector("summary");
    if (summary) summary.textContent = reviewHeadline(n, st);
    if (detailsEl && st.phase !== "idle") detailsEl.open = true;
    icons();
    const target = focus
      ? focus === "summary"
        ? summary
        : body.querySelector(focus)
      : null;
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  }

  async function runReview(id) {
    const n = getNode(id);
    if (!n) return;
    if (!n.path) return toast("请先「导出 MP4」，再检查成片");
    const clips = clipListWithTakes(n, getNode);
    if (!clips.length) return toast("请先连接视频片段");
    if (reviewState(n).phase === "running") return;
    const expect = expectedCuts(clips);
    const draft = {
      phase: "running",
      signature: reviewSignature(n),
      startedAt: Date.now(),
      report: null,
      elapsed: null,
      error: "",
      located: null,
    };
    reviews.set(id, draft);
    paintReview(id, "summary");
    /** @type {{ path: string, expect: { fps: number, cuts?: Array<{ t: number, clip: number }>, duration?: number | null } }} */
    const payload = { path: n.path, expect: { fps: 24 } };
    if (expect.cuts.length) {
      payload.expect.cuts = expect.cuts;
      payload.expect.duration = expect.total;
    }
    try {
      const report = await prod("check", payload);
      if (getNode(id) !== n) return;
      reviews.set(id, {
        ...draft,
        phase: "done",
        report,
        elapsed: Number(report?.elapsed) || null,
      });
    } catch (error) {
      if (getNode(id) !== n) return;
      reviews.set(id, { ...draft, phase: "error", error: error?.message || "检查失败" });
    }
    paintReview(id, '[data-action="review-run"]');
  }

  function locateReview(id, seconds) {
    const n = getNode(id);
    if (!n) return;
    if (!reviewState(n).report) return;
    const at = Math.max(0, Number(seconds) || 0);
    const found = locateTime(at, expectedCuts(clipListWithTakes(n, getNode)).cuts, null);
    reviews.set(id, {
      ...(reviews.get(id) || {}),
      located: { t: at, segment: found ? found.index : null, offset: found ? found.offset : 0 },
    });
    paintReview(id, `[data-action="review-locate"][data-arg="${seconds}"]`);
    const video = el(n)?.querySelector("video");
    if (!(video instanceof HTMLVideoElement)) return toast("没有成片预览，请重新导出后再定位");
    try {
      video.currentTime = at;
      const playing = video.play();
      if (playing?.catch) playing.catch(() => {});
    } catch {
      toast("该成片暂不能定位，请检查文件是否可播放");
    }
  }

  function subtitleCues(n) {
    const cues = cutCues(n).filter((cue) => String(cue.text ?? "").trim());
    cues.forEach((cue, i) => {
      if (!(Number(cue.end) > Number(cue.start))) {
        throw Error(`第 ${i + 1} 条字幕时间无效（结束需大于开始）`);
      }
    });
    return cues.map((cue) => ({
      start: Number(cue.start),
      end: Number(cue.end),
      text: String(cue.text).trim(),
      speaker: String(cue.speaker ?? "").trim() || undefined,
    }));
  }

  async function exportSubtitle(n, quiet = false) {
    const cues = subtitleCues(n);
    if (!cues.length) throw Error("字幕为空，请先生成或填写");
    const result = await prod("subtitle", { cues, format: "srt" });
    n.subPath = result.path;
    n.subUrl = result.url;
    if (!quiet) {
      setNodeNote(n, "已导出字幕 · " + result.path);
      draw();
      toast("字幕已写入 " + result.path);
    }
    return result;
  }

  async function mixCut(n) {
    if (!n.path) throw Error("请先「导出 MP4」，混音需要生成目录内的成片");
    const found = cutTimeline(n);
    const narration = found
      ? cuesFromTimeline(found.timeline)
          .filter((cue) => cue.path)
          .map((cue) => ({ path: cue.path, start: cue.start }))
      : [];
    const bgm = String(n.bgmPath || "").trim();
    if (!narration.length && !bgm) throw Error("没有旁白音频或 BGM，混音没有内容");
    /** @type {{ video: string, narration?: { cues: Array<{ path: string, start: number }>, gain: number }, bgm?: { path: string, gain: number, loop: boolean }, ducking?: { threshold: number, ratio: number, attack: number, release: number }, subtitle?: string }} */
    const payload = { video: n.path };
    if (narration.length) payload.narration = { cues: narration, gain: gainOf(n.narrationGain, 0.8) };
    if (bgm) payload.bgm = { path: bgm, gain: gainOf(n.bgmGain, 0.25), loop: true };
    if (n.ducking) payload.ducking = { threshold: 0.02, ratio: 10, attack: 20, release: 400 };
    if (cutCues(n).some((cue) => String(cue.text ?? "").trim())) {
      const sub = await exportSubtitle(n, true);
      // HEAD 服务端 _mix_subtitle 只接受字幕文件名或绝对路径字符串；burn 固定不传（默认 false）。
      payload.subtitle = sub.path;
    }
    setNodeNote(n, "正在混音…");
    const result = await prod("mix", payload);
    n.mixPath = result.path;
    n.mixUrl = result.url;
    setNodeNote(n, "已混音 · " + result.path);
    draw();
    toast("混音完成 · " + (result.url || result.path));
  }

  function syncExportCheck(card, cut) {
    const report = card.querySelector(".exportCheck");
    if (inspectedClips.has(report) && inspectedClips.get(report) !== JSON.stringify(clipListWithTakes(cut, getNode))) {
      report.textContent = "";
      inspectedClips.delete(report);
    }
  }

  async function checkExport(cut, button) {
    const report = el(cut).querySelector(".exportCheck");
    const before = JSON.stringify(clipListWithTakes(cut, getNode));
    inspectedClips.set(report, before);
    report.textContent = "正在检查片段和可用空间…";
    button.disabled = true;
    try {
      const budget = await prod("budget", { clips: exportClips(cut, getNode) });
      if (report.isConnected && inspectedClips.get(report) === before) {
        report.textContent = describeBudget(budget);
      }
    } catch (error) {
      if (inspectedClips.get(report) === before) report.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function renderCut(n, check) {
    const clips = exportClips(n, getNode);
    const original = JSON.stringify(clipListWithTakes(n, getNode));
    setNodeNote(n, "正在合成…");
    const result = await prod("render", { clips });
    check();
    if (original !== JSON.stringify(clipListWithTakes(n, getNode))) {
      throw Error("时间线已变更，原剪辑已另存至 " + result.path + "，请按当前剪辑重新导出");
    }
    Object.assign(n, result);
    setNodeNote(n, "已导出 · 24 fps · MP4");
    draw();
  }

  return {
    voicePanelHtml,
    measureVoice,
    applyStoryVoice,
    cutTimeline,
    cutCues,
    generateCuesFromTimeline: cuesFromTimeline,
    subtitlePanelHtml,
    reviewState,
    reviewPanelHtml,
    runReview,
    locateReview,
    exportSubtitle,
    mixCut,
    syncExportCheck,
    checkExport,
    renderCut,
  };
}
