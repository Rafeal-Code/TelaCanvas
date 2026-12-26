// Media on this machine. Assets are linked by absolute path and never copied or moved on
// import (the user's rule: read originals in place, copy only on an explicit export).
// The /media endpoint only serves paths that are in the in-memory allowlist populated here.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, renameSync, statSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import type { MediaKind, MediaRef } from '../core/media';
import { mediaKindFromPath } from '../core/media';
import { ensureDir, fileExists, isAbsPath, pathKey, safeBasename } from './fsx';
import { ffmpegVersion, posterArgs, probeFile, resolveTools, runFfmpeg, stderrTail, type FfmpegTools } from './ffmpeg';
import { badRequest, notFound } from './rpc';
import type { Pickers } from './pickers';
import type { Shell } from './shell';

export const MAX_IMPORT_PATHS = 64;

/** Paths the host has handed to the renderer and may therefore stream back over /media. */
export class MediaAllowlist {
  private readonly paths = new Map<string, string>();

  add(path: string): void {
    if (path) this.paths.set(pathKey(path), path);
  }

  addMany(paths: Array<string | undefined | null>): void {
    for (const p of paths) if (p) this.add(p);
  }

  has(path: string): boolean {
    return this.paths.has(pathKey(path));
  }

  get size(): number {
    return this.paths.size;
  }

  clear(): void {
    this.paths.clear();
  }
}

export interface MediaDeps {
  /** resolves the ffmpeg/ffprobe binaries for the current settings */
  tools: () => FfmpegTools;
  /** the open project, if any (posters live in its .cache folder) */
  currentProject: () => { dir: string } | null;
  allowlist: MediaAllowlist;
  pickers: Pickers;
  shell: Shell;
}

/** Probe a file and describe it as a MediaRef; null when it does not exist (or is not a file). */
export async function buildMediaRef(path: string, tools: FfmpegTools): Promise<MediaRef | null> {
  const kind = mediaKindFromPath(path);
  if (!kind) return null;
  let size: number;
  try {
    const st = statSync(path);
    if (!st.isFile()) return null;
    size = st.size;
  } catch {
    return null;
  }
  const ref: MediaRef = { path, kind, bytes: size };
  if (kind !== 'audio') {
    const info = await probeFile(path, tools);
    if (info.ok) {
      if (info.width) ref.width = info.width;
      if (info.height) ref.height = info.height;
      if (kind === 'video') {
        if (info.durationSec !== undefined) ref.durationSec = info.durationSec;
        if (info.fps !== undefined) ref.fps = info.fps;
        ref.hasAudio = info.hasAudio;
      }
    }
  } else {
    const info = await probeFile(path, tools);
    if (info.ok && info.durationSec !== undefined) ref.durationSec = info.durationSec;
  }
  return ref;
}

export function outputFolder(projectDir: string, kind: 'images' | 'videos' | 'swaps' | 'upscales'): string {
  const dir = join(projectDir, 'outputs', kind);
  ensureDir(dir);
  return dir;
}

export class MediaService {
  private readonly deps: MediaDeps;

  constructor(deps: MediaDeps) {
    this.deps = deps;
  }

  /** Link files by path. Unknown extensions are rejected; files that are gone come back as `missing`. */
  async import(paths: string[]): Promise<MediaRef[]> {
    if (!Array.isArray(paths) || !paths.length) throw badRequest('没有选择任何文件');
    if (paths.length > MAX_IMPORT_PATHS) throw badRequest(`一次最多导入 ${MAX_IMPORT_PATHS} 个文件`);
    for (const p of paths) {
      if (typeof p !== 'string' || !isAbsPath(p)) throw badRequest('素材路径应该是完整的绝对路径');
      if (!mediaKindFromPath(p)) throw badRequest(`不支持的文件类型：${safeBasename(p)}`);
    }
    const tools = this.deps.tools();
    const items: MediaRef[] = [];
    for (const p of paths) {
      const kind = mediaKindFromPath(p) as MediaKind;
      const ref = await buildMediaRef(p, tools);
      if (ref) {
        this.deps.allowlist.add(p);
        items.push(ref);
      } else {
        items.push({ path: p, kind, missing: true });
      }
    }
    return items;
  }

  /** A 640px JPEG preview of an image or a video frame, cached per file version inside the project. */
  async poster(path: string): Promise<MediaRef | null> {
    const project = this.deps.currentProject();
    if (!project) throw badRequest('还没有打开工程，先新建或打开一个');
    if (typeof path !== 'string' || !isAbsPath(path)) throw badRequest('素材路径应该是完整的绝对路径');
    const kind = mediaKindFromPath(path);
    if (!kind) throw badRequest(`不支持的文件类型：${safeBasename(path)}`);
    if (kind === 'audio') return null;
    let st: Stats;
    try {
      st = statSync(path);
    } catch {
      return { path, kind, missing: true };
    }
    const tools = this.deps.tools();
    const ref = await buildMediaRef(path, tools);
    if (!ref) return { path, kind, missing: true };
    const key = createHash('sha1').update(`${pathKey(path)}|${Math.round(st.mtimeMs)}|${st.size}`).digest('hex').slice(0, 20);
    const posters = join(project.dir, '.cache', 'posters');
    const out = join(posters, `${key}.jpg`);
    if (!fileExists(out)) {
      // One poster at a time: a library folder can ask for hundreds at once.
      const release = await posterSlot();
      try {
        if (!fileExists(out)) {
          ensureDir(posters);
          const tmp = join(posters, `.${key}.${process.pid}.tmp.jpg`);
          let result = await runFfmpeg(tools, posterArgs(path, kind, tmp), { timeoutMs: 30_000 });
          // a clip shorter than 0.4 s has no frame at that offset: fall back to the first frame
          if (result.code !== 0 && kind === 'video' && !result.unavailable) result = await runFfmpeg(tools, posterArgs(path, kind, tmp, '0'), { timeoutMs: 30_000 });
          if (result.unavailable) throw badRequest('这台电脑没有可用的 FFmpeg，无法生成预览图');
          if (result.code !== 0 || !fileExists(tmp) || statSync(tmp).size === 0) {
            throw badRequest('没能生成预览图（原文件没有改动）', stderrTail(result.stderr, 5));
          }
          renameSync(tmp, out);
        }
      } finally {
        release();
      }
    }
    ref.poster = out;
    this.deps.allowlist.add(path);
    this.deps.allowlist.add(out);
    return ref;
  }

  /** Ask where to save, then copy (the one place a copy is made). */
  async export(path: string, suggestedName: string): Promise<string | null> {
    this.assertAllowed(path);
    if (!fileExists(path)) throw notFound('文件已经不在原来的位置了', path);
    const dest = await this.deps.pickers.pickSaveFile({ suggestedName: safeBasename(suggestedName, safeBasename(path)) });
    if (!dest) return null;
    copyFileSync(path, dest);
    return dest;
  }

  reveal(path: string): void {
    this.assertAllowed(path);
    this.deps.shell.revealInExplorer(path);
  }

  open(path: string): void {
    this.assertAllowed(path);
    this.deps.shell.openFile(path);
  }

  /** Only files the host itself handed out may be opened, revealed or exported. */
  private assertAllowed(path: string): void {
    if (typeof path !== 'string' || !isAbsPath(path) || !this.deps.allowlist.has(path)) throw notFound('这个文件不是画布里的素材');
  }
}

/** `{ok, version}` for the bootstrap call. */
export async function describeFfmpeg(setting: string | null): Promise<{ ok: boolean; version: string | null }> {
  const tools = resolveTools(setting);
  if (tools.ffmpeg !== 'ffmpeg' && !existsSync(tools.ffmpeg)) return { ok: false, version: null };
  return ffmpegVersion(tools);
}

// Poster generation is serialised process-wide: requests for the same file wait for each other
// (and then find the poster already there) instead of each starting their own FFmpeg.
let posterTail: Promise<void> = Promise.resolve();

/** Resolves once every earlier poster job is finished, with the function that lets the next one start. */
function posterSlot(): Promise<() => void> {
  let release: () => void = () => undefined;
  const turn = new Promise<void>((resolveTurn) => {
    release = resolveTurn;
  });
  const previous = posterTail;
  posterTail = previous.then(() => turn);
  return previous.then(() => release);
}
