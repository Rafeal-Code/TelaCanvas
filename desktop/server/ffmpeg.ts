// FFmpeg / ffprobe helpers: tool resolution, metadata probing and the two local operations the
// canvas performs itself (extracting a frame, concatenating clips). Inputs are only ever read.

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export interface FfmpegTools {
  ffmpeg: string;
  ffprobe: string;
}

export interface ProbeInfo {
  ok: boolean;
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
  pixFmt?: string;
}

export interface RunResult {
  code: number;
  stderr: string;
  /** the executable was not found at all */
  unavailable: boolean;
}

export interface RunOptions {
  timeoutMs?: number;
  /** receives the child so the caller may abort its own FFmpeg on shutdown */
  onChild?: (child: ChildProcess) => void;
}

/** `ffmpegPath` may be null (PATH), a full path to ffmpeg(.exe), or a folder holding it. */
export function resolveTools(setting: string | null | undefined): FfmpegTools {
  if (!setting || !setting.trim()) return { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
  const raw = setting.trim().replace(/^"|"$/g, '');
  const exe = process.platform === 'win32' ? '.exe' : '';
  if (/ffmpeg(\.exe)?$/i.test(raw) && isAbsolute(raw)) {
    return { ffmpeg: raw, ffprobe: raw.replace(/ffmpeg(\.exe)?$/i, `ffprobe$1`) };
  }
  return { ffmpeg: join(raw, `ffmpeg${exe}`), ffprobe: join(raw, `ffprobe${exe}`) };
}

export function toolsLabel(tools: FfmpegTools): string {
  return tools.ffmpeg === 'ffmpeg' ? 'FFmpeg' : `FFmpeg（${tools.ffmpeg}）`;
}

function exec(file: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolveExec, rejectExec) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        const e = err as NodeJS.ErrnoException & { killed?: boolean };
        rejectExec(Object.assign(new Error(e.message), { code: e.code, killed: e.killed, stderr: String(stderr ?? '') }));
        return;
      }
      resolveExec({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

/** First line of `ffmpeg -version`, e.g. "9.0.2-full_build-www.gyan.dev". */
export async function ffmpegVersion(tools: FfmpegTools): Promise<{ ok: boolean; version: string | null }> {
  try {
    const { stdout } = await exec(tools.ffmpeg, ['-version'], 8_000);
    const m = /ffmpeg version\s+(\S+)/i.exec(stdout);
    return { ok: true, version: m?.[1] ?? (stdout.split(/\r?\n/)[0]?.trim() || null) };
  } catch {
    return { ok: false, version: null };
  }
}

function parseRate(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const [a, b] = raw.trim().split('/');
  const n = Number(a);
  const d = b === undefined ? 1 : Number(b);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0 || n <= 0) return undefined;
  const fps = n / d;
  return Number.isFinite(fps) && fps > 0 && fps < 500 ? Math.round(fps * 1000) / 1000 : undefined;
}

/** Read width / height / duration / fps / audio with ffprobe (images too). Never throws. */
export async function probeFile(path: string, tools: FfmpegTools): Promise<ProbeInfo> {
  try {
    const { stdout } = await exec(tools.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path], 15_000);
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; duration?: string; pix_fmt?: string }>;
      format?: { duration?: string };
    };
    const video = parsed.streams?.find((s) => s.codec_type === 'video');
    const audio = parsed.streams?.find((s) => s.codec_type === 'audio');
    if (!video) return { ok: false, hasAudio: !!audio };
    const durationRaw = Number(parsed.format?.duration ?? video.duration);
    const info: ProbeInfo = {
      ok: true,
      width: Number.isFinite(video.width) && video.width! > 0 ? video.width : undefined,
      height: Number.isFinite(video.height) && video.height! > 0 ? video.height : undefined,
      durationSec: Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw * 1000) / 1000 : undefined,
      fps: parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate),
      hasAudio: !!audio,
      videoCodec: video.codec_name,
      audioCodec: audio?.codec_name,
      pixFmt: video.pix_fmt,
    };
    return info;
  } catch {
    return { ok: false, hasAudio: false };
  }
}

/** Run ffmpeg once. Failure comes back as a non-zero code plus the tail of stderr. */
export function runFfmpeg(tools: FfmpegTools, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolveRun) => {
    let child: ChildProcess;
    try {
      child = spawn(tools.ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch {
      resolveRun({ code: -1, stderr: '', unavailable: true });
      return;
    }
    let stderr = '';
    let settled = false;
    const finish = (result: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveRun(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: -1, stderr: `${stderr}\nFFmpeg 超时被中止`.trim(), unavailable: false });
    }, opts.timeoutMs ?? 10 * 60_000);
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr = (stderr + String(chunk)).slice(-64_000);
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      finish({ code: -1, stderr: '', unavailable: err.code === 'ENOENT' });
    });
    child.on('close', (code) => finish({ code: code ?? -1, stderr: stderr.trim(), unavailable: false }));
    opts.onChild?.(child);
  });
}

/** Last lines of ffmpeg's stderr for an error detail (paths are kept: they are the user's own files). */
export function stderrTail(stderr: string, lines = 30): string {
  return stderr
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim())
    .slice(-lines)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export type FramePosition = 'first' | 'last' | 'time';

/** ffmpeg arguments for pulling one frame out of a video as PNG. */
export function extractFrameArgs(input: string, position: FramePosition, at: number, out: string): string[] {
  const common = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  if (position === 'last') return [...common, '-sseof', '-0.08', '-i', input, '-frames:v', '1', '-update', '1', out];
  return [...common, '-ss', position === 'first' ? '0' : String(Math.max(0, at)), '-i', input, '-frames:v', '1', '-update', '1', out];
}

/**
 * ffmpeg arguments for cutting `input` down to `start`..`end` seconds (end 0 = to the last frame),
 * picture and sound alike. It is re-encoded so the cut lands on the exact frame. `cropTop` /
 * `cropBottom` shave strips off the picture (a watermark, burned-in subtitles) and keep the sound.
 */
export function trimArgs(input: string, start: number, end: number, out: string, cropTop = 0, cropBottom = 0): string[] {
  const common = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  const from = Math.max(0, start);
  // Whole milliseconds: 8.57 - 3.7 is otherwise "4.870000000000001" on the command line.
  const span = end > 0 ? String(Math.round(Math.max(0, end - from) * 1000) / 1000) : '';
  const top = Math.max(0, Math.round(cropTop));
  const bottom = Math.max(0, Math.round(cropBottom));
  // The height is rounded back to an even number of rows, which yuv420p needs.
  const crop = top + bottom > 0 ? ['-vf', `crop=iw:ih-${top}-${bottom}:0:${top},scale=trunc(iw/2)*2:trunc(ih/2)*2`] : [];
  return [
    ...common,
    '-ss', String(from),
    '-i', input,
    ...(span ? ['-t', span] : []),
    ...crop,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-c:v', 'libx264',
    '-crf', '16',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', '+faststart',
    out,
  ];
}

/**
 * ffmpeg arguments for blurring every frame of a clip heavily, so that only motion and layout
 * remain for the engine to follow; the sound is copied untouched.
 */
export function blurArgs(input: string, out: string): string[] {
  const common = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  return [...common, '-i', input, '-vf', 'boxblur=luma_radius=36:luma_power=2:chroma_radius=36:chroma_power=2', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', out];
}

export interface ConcatPlan {
  args: string[];
  mode: 'copy' | 'reencode';
  listFile: string | null;
}

export interface ConcatInput {
  path: string;
  probe: ProbeInfo;
}

/**
 * Decide between a lossless stream copy (all clips already share size, codec, fps, pixel format
 * and audio layout) and a re-encode that scales everything to the first clip. Returns null when
 * a clip's parameters could not be read.
 */
export async function planConcat(inputs: ConcatInput[], normalizeAudio: boolean, out: string): Promise<ConcatPlan | null> {
  if (inputs.some((c) => !c.probe.ok || !c.probe.width || !c.probe.height)) return null;
  const first = inputs[0].probe;
  const fps = first.fps ?? 24;
  const uniform =
    first.videoCodec === 'h264' &&
    inputs.every(
      (c) =>
        c.probe.videoCodec === first.videoCodec &&
        c.probe.width === first.width &&
        c.probe.height === first.height &&
        c.probe.pixFmt === first.pixFmt &&
        c.probe.audioCodec === first.audioCodec &&
        c.probe.hasAudio === first.hasAudio &&
        Math.abs((c.probe.fps ?? fps) - fps) <= 0.01,
    );
  const common = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  if (uniform && !normalizeAudio) {
    const listFile = `${out}.list.txt`;
    const lines = inputs.map((c) => `file '${c.path.replace(/'/g, `'\\''`)}'`).join('\n');
    writeFileSync(listFile, `${lines}\n`, 'utf8');
    return { mode: 'copy', listFile, args: [...common, '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', out] };
  }
  const w = first.width!;
  const h = first.height!;
  const pixFmt = first.pixFmt || 'yuv420p';
  const anyAudio = inputs.some((c) => c.probe.hasAudio);
  const inputArgs: string[] = [];
  const filters: string[] = [];
  const pairs: string[] = [];
  let idx = 0;
  inputs.forEach((c, i) => {
    inputArgs.push('-i', c.path);
    const v = idx++;
    const dur = c.probe.durationSec && c.probe.durationSec > 0 ? c.probe.durationSec : 0;
    const trim = dur > 0 ? `,trim=duration=${dur}` : '';
    const trimA = dur > 0 ? `,atrim=duration=${dur}` : '';
    filters.push(
      `[${v}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps}${trim},setpts=PTS-STARTPTS,format=${pixFmt}[v${i}]`,
    );
    if (anyAudio) {
      let a = v;
      if (!c.probe.hasAudio) {
        inputArgs.push('-f', 'lavfi', '-t', String(dur || 1), '-i', 'anullsrc=r=48000:cl=stereo');
        a = idx++;
      }
      filters.push(`[${a}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${trimA},asetpts=PTS-STARTPTS[a${i}]`);
      pairs.push(`[v${i}][a${i}]`);
    } else {
      pairs.push(`[v${i}]`);
    }
  });
  filters.push(`${pairs.join('')}concat=n=${inputs.length}:v=1:a=${anyAudio ? 1 : 0}[vout]${anyAudio ? '[aout]' : ''}`);
  let audioLabel = '[aout]';
  if (anyAudio && normalizeAudio) {
    // loudnorm runs after the concat so the whole piece gets one loudness target; it emits 192 kHz, so resample.
    filters.push(`${audioLabel}loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[anorm]`);
    audioLabel = '[anorm]';
  }
  const args = [
    ...common,
    ...inputArgs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[vout]',
    ...(anyAudio ? ['-map', audioLabel, '-c:a', 'aac', '-b:a', '192k'] : ['-an']),
    '-c:v',
    'libx264',
    '-crf',
    '16',
    '-pix_fmt',
    pixFmt,
    '-movflags',
    '+faststart',
    out,
  ];
  return { mode: 'reencode', listFile: null, args };
}

/** Arguments for a 640px-wide JPEG poster of an image or a video (frame at `seek` seconds). */
export function posterArgs(input: string, kind: 'image' | 'video', out: string, seek = '0.4'): string[] {
  const common = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  if (kind === 'image') return [...common, '-i', input, '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '4', out];
  return [...common, '-ss', seek, '-i', input, '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '4', out];
}
