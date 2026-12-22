// Round 16 粗剪导出: build an inspectable checklist from selected archived takes, check frame
// size/orientation/fps/audio/duration/missing shots, then copy (single clip) or concatenate
// (multiple clips) into <project>/exports/. Originals under takes/ are only read — never changed.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from '../core/types';
import { buildReviewPlan } from '../core/review';
import type { RoughcutClipView, RoughcutExportFile, RoughcutExportResult, RoughcutIssue, RoughcutMissingView, RoughcutOrientation, RoughcutPlanView } from '../core/roughcut';
import { formatFps, roughcutAspectLabel, roughcutFrameLabel } from '../core/roughcut';
import { asciiSlug, displayPath, stamp } from './env';
import { renderTakeView, resolveTakeSource, type StoredRenderTake } from './render';
import type { MediaRun, MediaRunResult } from './media';

export interface VideoProbeMeta {
  ok: boolean;
  width: number | null;
  height: number | null;
  duration: number | null;
  fps: number | null;
  hasAudio: boolean | null;
  videoCodec: string | null;
  audioCodec: string | null;
}

export interface RoughcutDeps {
  /** test seam: metadata probe for one clip */
  probe?: (absPath: string) => VideoProbeMeta;
  /** test seam: FFmpeg runner for multi-clip concatenation */
  run?: MediaRun;
  ffmpeg?: string;
  now?: () => number;
}

export class RoughcutError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const EMPTY_META: VideoProbeMeta = { ok: false, width: null, height: null, duration: null, fps: null, hasAudio: null, videoCodec: null, audioCodec: null };

function parseRate(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const [a, b] = s.split('/');
  const n = Number(a);
  const d = b == null ? 1 : Number(b);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0 || n <= 0) return null;
  const fps = n / d;
  return Number.isFinite(fps) && fps > 0 && fps < 500 ? Math.round(fps * 1000) / 1000 : null;
}

/** Read video stream metadata with ffprobe (read-only). Never returns or logs file paths. */
export function probeVideoFile(absPath: string): VideoProbeMeta {
  try {
    const ffprobe = process.env.STORYDESK_FFPROBE || 'ffprobe';
    const out = execFileSync(
      ffprobe,
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', absPath],
      { timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const parsed = JSON.parse(String(out)) as {
      streams?: { codec_type?: string; codec_name?: string; width?: unknown; height?: unknown; avg_frame_rate?: unknown; r_frame_rate?: unknown; duration?: unknown }[];
      format?: { duration?: unknown };
    };
    const streams = parsed.streams ?? [];
    const video = streams.find((s) => s.codec_type === 'video');
    if (!video) return { ...EMPTY_META };
    const audio = streams.find((s) => s.codec_type === 'audio');
    const width = Number(video.width);
    const height = Number(video.height);
    const durationRaw = Number(parsed.format?.duration ?? video.duration);
    const fps = parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate);
    return {
      ok: true,
      width: Number.isFinite(width) && width > 0 ? Math.round(width) : null,
      height: Number.isFinite(height) && height > 0 ? Math.round(height) : null,
      duration: Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw * 1000) / 1000 : null,
      fps,
      hasAudio: !!audio,
      videoCodec: video.codec_name ? String(video.codec_name) : null,
      audioCodec: audio?.codec_name ? String(audio.codec_name) : null,
    };
  } catch {
    return { ...EMPTY_META };
  }
}

function orientationOf(width: number | null, height: number | null): RoughcutOrientation | null {
  if (!width || !height) return null;
  if (height > width) return 'portrait';
  if (width > height) return 'landscape';
  return 'square';
}

function secondsLabel(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function pickTakeLabel(shotTakes: StoredRenderTake[], takeId: string): string {
  const sorted = [...shotTakes].sort((a, b) => a.archivedAt.localeCompare(b.archivedAt) || a.id.localeCompare(b.id));
  const at = sorted.findIndex((t) => t.id === takeId);
  return at >= 0 ? `V${at + 1}` : 'V?';
}

export function buildRoughcutPlan(project: Project, episodeId: string, projectDir: string, takes: StoredRenderTake[], deps: RoughcutDeps = {}): RoughcutPlanView {
  const probe = deps.probe ?? probeVideoFile;
  const takeViews = takes.map((t) => renderTakeView(t, projectDir));
  const review = buildReviewPlan(project, episodeId, takeViews);
  const episode = project.episodes.find((e) => e.id === review.episodeId) ?? project.episodes[0] ?? null;
  const storedById = new Map(takes.map((t) => [t.id, t]));
  const takesByShot = new Map<string, StoredRenderTake[]>();
  for (const t of takes) {
    const list = takesByShot.get(t.shotId) ?? [];
    list.push(t);
    takesByShot.set(t.shotId, list);
  }

  const clips: RoughcutClipView[] = [];
  const missing: RoughcutMissingView[] = [];

  for (const item of review.items) {
    if (item.kind === 'video' && item.take) {
      const stored = storedById.get(item.take.id);
      const src = stored ? resolveTakeSource(projectDir, stored) : null;
      if (!stored || !src || !existsSync(src)) {
        missing.push({
          shotId: item.shotId,
          sceneId: item.sceneId,
          sceneNo: item.sceneNo,
          sceneLabel: item.sceneLabel,
          shotNo: item.shotNo,
          displayNo: item.displayNo,
          title: item.title,
          plannedSeconds: item.plannedSeconds,
          reason: 'source_missing',
          message: '已选版本的原片文件不在了，无法导出这一镜',
        });
        continue;
      }
      const meta = probe(src);
      const width = meta.width ?? stored.width ?? null;
      const height = meta.height ?? stored.height ?? null;
      const actual = meta.duration ?? item.actualSeconds ?? stored.duration ?? item.plannedSeconds;
      clips.push({
        shotId: item.shotId,
        sceneId: item.sceneId,
        sceneNo: item.sceneNo,
        sceneLabel: item.sceneLabel,
        shotNo: item.shotNo,
        displayNo: item.displayNo,
        title: item.title,
        takeId: stored.id,
        takeLabel: pickTakeLabel(takesByShot.get(item.shotId) ?? [], stored.id),
        plannedSeconds: item.plannedSeconds,
        actualSeconds: actual,
        width,
        height,
        orientation: orientationOf(width, height),
        fps: meta.fps,
        hasAudio: meta.hasAudio,
        videoCodec: meta.videoCodec,
        audioCodec: meta.audioCodec,
        probeOk: meta.ok,
        file: stored.file,
      });
    } else {
      missing.push({
        shotId: item.shotId,
        sceneId: item.sceneId,
        sceneNo: item.sceneNo,
        sceneLabel: item.sceneLabel,
        shotNo: item.shotNo,
        displayNo: item.displayNo,
        title: item.title,
        plannedSeconds: item.plannedSeconds,
        reason: item.missingReason ?? 'no_take',
        message: item.missingMessage ?? '这一镜还没有可用的选用版本',
      });
    }
  }

  const plannedSeconds = round2(review.plannedSeconds);
  const actualSeconds = round2(clips.reduce((n, c) => n + c.actualSeconds, 0));
  const missingSeconds = round2(missing.reduce((n, m) => n + m.plannedSeconds, 0));
  const first = clips[0] ?? null;
  const targetWidth = first?.width ?? null;
  const targetHeight = first?.height ?? null;
  const targetFps = clips.find((c) => c.fps != null)?.fps ?? null;
  const issues: RoughcutIssue[] = [];

  if (!clips.length) {
    issues.push({ code: 'empty', severity: 'warn', message: '没有可导出的已选版本：先到审片或出片区为镜头选用已归档候选。', shotIds: [] });
  }
  if (missing.length) {
    const names = missing.slice(0, 6).map((m) => m.shotNo).join('、');
    const more = missing.length > 6 ? ' 等' : '';
    issues.push({
      code: 'missing_shots',
      severity: 'warn',
      message: `缺 ${missing.length} 镜（约 ${secondsLabel(missingSeconds)} 秒）：第 ${names}${more} 镜没有可用的选用版本，导出时不会包含它们。`,
      shotIds: missing.map((m) => m.shotId),
    });
  }
  const probeFailed = clips.filter((c) => !c.probeOk);
  if (probeFailed.length) {
    issues.push({
      code: 'probe_failed',
      severity: 'warn',
      message: `有 ${probeFailed.length} 镜读不到视频参数（帧率/音轨可能判断不准）：第 ${probeFailed.map((c) => c.shotNo).join('、')} 镜。`,
      shotIds: probeFailed.map((c) => c.shotId),
    });
  }
  if (clips.length > 1) {
    const orientations = new Map<RoughcutOrientation, RoughcutClipView[]>();
    for (const c of clips) {
      if (!c.orientation) continue;
      const list = orientations.get(c.orientation) ?? [];
      list.push(c);
      orientations.set(c.orientation, list);
    }
    if (orientations.size > 1) {
      const parts = [...orientations.entries()].map(([o, list]) => `${roughcutFrameLabel(list[0].width, list[0].height, o)} ${list.length} 镜`);
      const firstO = first?.orientation;
      const diff = clips.filter((c) => c.orientation && c.orientation !== firstO);
      issues.push({
        code: 'mixed_orientation',
        severity: 'warn',
        message: `混横竖屏：${parts.join(' / ')}。多镜拼接会按第一镜的画幅 ${targetWidth && targetHeight ? `${targetWidth}×${targetHeight}` : '尺寸未知'} 缩放并加黑边，想保留各自画幅请先调整选用。`,
        shotIds: diff.map((c) => c.shotId),
      });
    }
    const sizes = new Map<string, RoughcutClipView[]>();
    for (const c of clips) {
      if (!c.width || !c.height) continue;
      const key = `${c.width}×${c.height}`;
      const list = sizes.get(key) ?? [];
      list.push(c);
      sizes.set(key, list);
    }
    if (sizes.size > 1) {
      const desc = [...sizes.entries()].map(([k, list]) => `${k}（${list.length} 镜）`).join(' / ');
      issues.push({
        code: 'mixed_size',
        severity: 'warn',
        message: `画面尺寸不一致：${desc}。多镜拼接会统一到第一镜的 ${targetWidth && targetHeight ? `${targetWidth}×${targetHeight}` : '尺寸'}。`,
        shotIds: clips.filter((c) => c.width && c.height && `${c.width}×${c.height}` !== `${targetWidth}×${targetHeight}`).map((c) => c.shotId),
      });
    }
    const fpsValues = [...new Set(clips.map((c) => (c.fps != null ? c.fps : null)).filter((v): v is number => v != null).map((v) => Math.round(v * 100) / 100))];
    if (fpsValues.length > 1) {
      const desc = [...new Set(clips.filter((c) => c.fps != null).map((c) => formatFps(c.fps)))].join(' / ');
      issues.push({
        code: 'mixed_fps',
        severity: 'warn',
        message: `帧率不一致：${desc}。拼接时会统一按第一镜的 ${formatFps(targetFps)} 处理。`,
        shotIds: clips.filter((c) => c.fps != null && Math.round(c.fps * 100) / 100 !== (fpsValues[0] ?? c.fps)).map((c) => c.shotId),
      });
    }
    const withAudio = clips.filter((c) => c.hasAudio === true);
    const withoutAudio = clips.filter((c) => c.hasAudio === false);
    if (withAudio.length > 0 && withoutAudio.length > 0) {
      issues.push({
        code: 'mixed_audio',
        severity: 'warn',
        message: `音轨不一致：${withAudio.length} 镜有声音、${withoutAudio.length} 镜没有声音（第 ${withoutAudio.map((c) => c.shotNo).join('、')} 镜）。没有声音的镜头拼接时会补静音。`,
        shotIds: withoutAudio.map((c) => c.shotId),
      });
    } else if (withAudio.length === 0 && withoutAudio.length > 0) {
      issues.push({
        code: 'no_audio',
        severity: 'info',
        message: '所选片段都没有音轨，导出的是无声视频。',
        shotIds: [],
      });
    }
  } else if (clips.length === 1) {
    if (clips[0].hasAudio === false) {
      issues.push({ code: 'no_audio', severity: 'info', message: '这一镜没有音轨，导出的是无声视频。', shotIds: [clips[0].shotId] });
    }
  }
  const diffCount = clips.filter((c) => Math.abs(c.actualSeconds - c.plannedSeconds) > 0.25).length;
  if (diffCount > 0) {
    const clipPlan = round2(clips.reduce((n, c) => n + c.plannedSeconds, 0));
    issues.push({
      code: 'duration_diff',
      severity: 'info',
      message: `有 ${diffCount} 镜实片时长和计划不同（这些已选镜头计划 ${secondsLabel(clipPlan)} 秒，实片 ${secondsLabel(actualSeconds)} 秒）。`,
      shotIds: clips.filter((c) => Math.abs(c.actualSeconds - c.plannedSeconds) > 0.25).map((c) => c.shotId),
    });
  }

  return {
    episodeId: review.episodeId,
    episodeTitle: episode?.title ?? '',
    clips,
    missing,
    plannedSeconds,
    actualSeconds,
    missingSeconds,
    targetWidth,
    targetHeight,
    targetFps,
    targetOrientation: first?.orientation ?? null,
    issues,
    hasWarnings: issues.some((i) => i.severity === 'warn'),
    canExport: clips.length > 0,
    singleClip: clips.length === 1,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function mdCell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function checklistMarkdown(project: Project, plan: RoughcutPlanView, videoName: string, when: Date): string {
  const lines: string[] = [];
  lines.push('# 粗剪选版清单');
  lines.push('');
  lines.push(`- 项目：${project.title || '未命名'}`);
  lines.push(`- 集：${plan.episodeTitle || '本集'}`);
  lines.push(`- 生成时间：${when.toISOString()}`);
  lines.push(`- 成片副本：${videoName}`);
  lines.push(`- 计划总长：${secondsLabel(plan.plannedSeconds)} 秒`);
  lines.push(`- 实片总长：${secondsLabel(plan.actualSeconds)} 秒`);
  lines.push(`- 缺镜：${plan.missing.length} 镜${plan.missing.length ? `（占 ${secondsLabel(plan.missingSeconds)} 秒）` : ''}`);
  lines.push(`- 方式：${plan.singleClip ? '单镜直接复制原片' : `多镜拼接（统一到第一镜 ${plan.targetWidth ?? '?'}×${plan.targetHeight ?? '?'}，${formatFps(plan.targetFps)}）`}`);
  lines.push('');
  if (plan.issues.length) {
    lines.push('## 提醒');
    lines.push('');
    for (const issue of plan.issues) {
      lines.push(`- [${issue.severity === 'warn' ? '提醒' : '说明'}] ${issue.message}`);
    }
    lines.push('');
  } else {
    lines.push('## 提醒');
    lines.push('');
    lines.push('- 没有发现缺镜、混横竖屏、帧率、音轨或尺寸问题。');
    lines.push('');
  }
  lines.push('## 镜头清单');
  lines.push('');
  lines.push('| 顺序 | 镜号 | 状态 | 选用版本 | 计划(秒) | 实片(秒) | 画幅 | 帧率 | 音轨 | 画面 |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  let order = 0;
  const rows: { key: string; sceneNo: number; shotNo: string; cells: string[] }[] = [];
  for (const c of plan.clips) {
    rows.push({
      key: c.shotId,
      sceneNo: c.sceneNo,
      shotNo: c.shotNo,
      cells: [
        String(++order),
        `第 ${c.shotNo} 镜`,
        '已选',
        c.takeLabel,
        secondsLabel(c.plannedSeconds),
        secondsLabel(c.actualSeconds),
        `${roughcutFrameLabel(c.width, c.height, c.orientation)}${c.width && c.height ? `（${roughcutAspectLabel(c.width, c.height)}）` : ''}`,
        formatFps(c.fps),
        c.hasAudio === true ? '有声' : c.hasAudio === false ? '无声' : '未知',
        mdCell(c.title),
      ],
    });
  }
  rows.sort((a, b) => a.sceneNo - b.sceneNo || a.shotNo.localeCompare(b.shotNo));
  for (const r of rows) lines.push(`| ${r.cells.join(' | ')} |`);
  for (const m of plan.missing) {
    lines.push(`| — | 第 ${m.shotNo} 镜 | 缺镜 | — | ${secondsLabel(m.plannedSeconds)} | — | — | — | — | ${mdCell(`${m.title}（${m.message}）`)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function tempSafeError(stderr: string): string {
  const clean = String(stderr || '')
    .replace(/[A-Za-z]:\\[^\s"'，。；]+/g, '[本机路径]')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.slice(-200) || 'FFmpeg 没有返回具体原因';
}

async function runFfmpeg(deps: RoughcutDeps, args: string[], timeoutMs: number): Promise<MediaRunResult> {
  if (deps.run) return deps.run(deps.ffmpeg ?? process.env.STORYDESK_FFMPEG ?? 'ffmpeg', args, timeoutMs);
  const { execFile } = await import('node:child_process');
  const ffmpeg = deps.ffmpeg ?? process.env.STORYDESK_FFMPEG ?? 'ffmpeg';
  return new Promise((resolveRun) => {
    execFile(ffmpeg, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024 }, (error, _stdout, stderr) => {
      if (!error) {
        resolveRun({ code: 0, stderr: '' });
        return;
      }
      const err = error as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        resolveRun({ code: -1, stderr: '', unavailable: true });
        return;
      }
      resolveRun({ code: typeof err.code === 'number' ? err.code : 1, stderr: String(stderr ?? '').slice(-300) });
    });
  });
}

export interface RoughcutExportOptions {
  acknowledgeWarnings?: boolean;
}

/** Copy one selected take or concatenate several into exports/; originals stay untouched. */
export async function exportRoughcut(
  project: Project,
  episodeId: string,
  projectDir: string,
  takes: StoredRenderTake[],
  opts: RoughcutExportOptions = {},
  deps: RoughcutDeps = {},
): Promise<RoughcutExportResult> {
  const plan = buildRoughcutPlan(project, episodeId, projectDir, takes, deps);
  if (!plan.canExport) {
    throw new RoughcutError('empty', '没有可导出的已选版本：先到审片或出片区为镜头选用已归档候选。');
  }
  if (plan.hasWarnings && !opts.acknowledgeWarnings) {
    throw new RoughcutError('needs_confirm', '粗剪清单里有提醒（缺镜或画幅/帧率/音轨不一致），请先确认提醒再导出。');
  }
  const episodeIndex = Math.max(0, project.episodes.findIndex((e) => e.id === plan.episodeId));
  const scope = `ep${episodeIndex + 1}`;
  const base = asciiSlug(project.title, 'storydesk');
  const when = new Date(deps.now ? deps.now() : Date.now());
  const fileStem = `${stamp(when)}_${base}-${scope}`;
  const outDir = join(projectDir, 'exports');
  mkdirSync(outDir, { recursive: true });

  const listFile = join(outDir, `${fileStem}_roughcut-list.md`);
  const videoFile = join(outDir, `${fileStem}_roughcut.mp4`);
  const takenById = new Map(takes.map((t) => [t.id, t]));
  const clipsWithPath = plan.clips.map((c) => {
    const stored = takenById.get(c.takeId);
    const src = stored ? resolveTakeSource(projectDir, stored) : null;
    if (!src || !existsSync(src)) throw new RoughcutError('source_missing', `第 ${c.shotNo} 镜的原片文件不在了，无法导出。`);
    return { clip: c, src };
  });

  // "先生成可检查的选版清单，再做成片副本": the checklist is written before any video work.
  writeFileSync(listFile, checklistMarkdown(project, plan, `${fileStem}_roughcut.mp4`, when), 'utf8');

  let copied = false;
  if (plan.clips.length === 1) {
    copyFileSync(clipsWithPath[0].src, videoFile);
    copied = true;
  } else {
    const targetW = plan.targetWidth;
    const targetH = plan.targetHeight;
    if (!targetW || !targetH) {
      throw new RoughcutError('probe_failed', '读不到第一镜的画面尺寸，无法拼接多镜；可以先检查 FFprobe，或只保留一镜导出。');
    }
    const w = Math.max(2, targetW - (targetW % 2));
    const h = Math.max(2, targetH - (targetH % 2));
    const fps = Math.max(1, Math.round((plan.targetFps && plan.targetFps > 0 ? plan.targetFps : 24) * 1000) / 1000);
    const anyAudio = plan.clips.some((c) => c.hasAudio === true);
    const inputArgs: string[] = [];
    const filters: string[] = [];
    const concatParts: string[] = [];
    let inputCount = 0;
    plan.clips.forEach((c, i) => {
      inputArgs.push('-i', clipsWithPath[i].src);
      const vIdx = inputCount++;
      let aIdx = -1;
      if (anyAudio) {
        if (c.hasAudio === true) {
          aIdx = vIdx;
        } else {
          const dur = Math.max(0.1, c.actualSeconds || c.plannedSeconds || 1);
          inputArgs.push('-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=48000:cl=stereo');
          aIdx = inputCount++;
        }
      }
      const dur = Math.max(0.1, c.actualSeconds || c.plannedSeconds || 1);
      filters.push(
        `[${vIdx}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},trim=duration=${dur},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`,
      );
      if (anyAudio) {
        filters.push(`[${aIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${dur},asetpts=PTS-STARTPTS[a${i}]`);
        concatParts.push(`[v${i}][a${i}]`);
      } else {
        concatParts.push(`[v${i}]`);
      }
    });
    filters.push(`${concatParts.join('')}concat=n=${plan.clips.length}:v=1:a=${anyAudio ? 1 : 0}[vout]${anyAudio ? '[aout]' : ''}`);
    const args = [
      '-v',
      'error',
      '-nostdin',
      '-y',
      '-threads',
      '2',
      ...inputArgs,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[vout]',
      ...(anyAudio ? ['-map', '[aout]', '-c:a', 'aac', '-b:a', '160k'] : ['-an']),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      videoFile,
    ];
    const res = await runFfmpeg(deps, args, 300_000);
    if (res.unavailable) throw new RoughcutError('ffmpeg_unavailable', '这台电脑没有可用的 FFmpeg，无法拼接粗剪；原片没有改动。');
    if (res.code !== 0) {
      throw new RoughcutError('ffmpeg_failed', `粗剪拼接失败（原片没有改动）：${tempSafeError(res.stderr)}`);
    }
    if (!existsSync(videoFile) || statSync(videoFile).size === 0) {
      throw new RoughcutError('ffmpeg_failed', '粗剪拼接没有产出视频文件（原片没有改动）。');
    }
  }

  const files: RoughcutExportFile[] = [
    { format: 'roughcut-list', path: displayPath(listFile), bytes: statSync(listFile).size, name: `${fileStem}_roughcut-list.md` },
    { format: 'roughcut', path: displayPath(videoFile), bytes: statSync(videoFile).size, name: `${fileStem}_roughcut.mp4` },
  ];
  return { files, plan, copied };
}

/** Exposed for tests that only need to check the generated markdown name/content shape. */
export function roughcutChecklistPreview(project: Project, plan: RoughcutPlanView, when = new Date()): string {
  return checklistMarkdown(project, plan, 'roughcut.mp4', when);
}
