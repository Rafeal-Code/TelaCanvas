// Round 18 连续性: extract the tail frame of a shot's selected archived take (local FFmpeg, read-only
// on the original), keep preview candidates under frames/tc_*.png + .storydesk/continuity.json, and
// materialize a chosen tail frame into assets/ only when the user confirms. Applying it to the next
// shot is a normal undoable project commit; changing the source take never rewrites the next shot.
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { adjacentShots, episodeShotSequence, takeVersionOf } from '../core/continuity';
import type { TailFrameApplyResult, TailFrameCandidateView } from '../core/continuity';
import type { Asset, Project } from '../core/types';
import { ensureDir, readJson, writeJsonAtomic } from './env';
import { probeImageSize } from './assets';
import { findRenderTake, loadRenderTakes, resolveTakeSource, withRenderLock } from './render';
import type { MediaRun, MediaRunResult } from './media';

const CONTINUITY_DIR = '.storydesk';
const CONTINUITY_FILE = 'continuity.json';
const FRAMES_DIR = 'frames';
const TAIL_READ_MAX = 24 * 1024 * 1024;
const TAIL_TIMEOUT_MS = 20_000;

interface StoredTailFrame {
  id: string;
  projectId: string;
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  takeId: string;
  takeVersion: number | null;
  takeDuration: number | null;
  width?: number;
  height?: number;
  bytes: number;
  file: string;
  createdAt: string;
}

interface ContinuityStore {
  version: 1;
  tails: StoredTailFrame[];
}

export class ContinuityError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface ContinuityDeps {
  /** test seam: FFmpeg runner (defaults to a real local ffmpeg process) */
  run?: MediaRun;
  ffmpeg?: string;
  now?: () => number;
}

function continuityFile(projectDir: string): string {
  return join(projectDir, CONTINUITY_DIR, CONTINUITY_FILE);
}

function framesDir(projectDir: string): string {
  return join(projectDir, FRAMES_DIR);
}

function loadStore(projectDir: string): ContinuityStore {
  const raw = readJson<Partial<ContinuityStore>>(continuityFile(projectDir));
  if (!raw || typeof raw !== 'object') return { version: 1, tails: [] };
  return {
    version: 1,
    tails: Array.isArray(raw.tails) ? (raw.tails.filter((t) => t && typeof t === 'object') as StoredTailFrame[]) : [],
  };
}

function saveStore(projectDir: string, store: ContinuityStore): void {
  ensureDir(join(projectDir, CONTINUITY_DIR));
  writeJsonAtomic(continuityFile(projectDir), store);
}

function nowIso(nowFn?: () => number): string {
  return new Date((nowFn ?? (() => Date.now()))()).toISOString();
}

/** Deterministic candidate id for one archived take (takes are immutable). */
export function tailCandidateId(takeId: string): string {
  const raw = takeId.replace(/^tk_/, '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || randomBytes(4).toString('hex');
  return `tc_${raw}`;
}

function resolveTailSource(projectDir: string, stored: StoredTailFrame): string | null {
  const root = resolve(projectDir);
  const framesRoot = resolve(root, FRAMES_DIR);
  const abs = resolve(root, stored.file);
  if (abs === root || !abs.startsWith(root + sep)) return null;
  if (!abs.startsWith(framesRoot + sep)) return null;
  return abs;
}

function episodeIdForShot(project: Project, shotId: string): string | null {
  const shot = project.shots[shotId];
  if (!shot) return null;
  for (const ep of project.episodes) {
    if (ep.scenes.some((sceneId) => project.scenes[sceneId]?.shots.includes(shotId))) return ep.id;
  }
  return null;
}

function candidateView(projectDir: string, project: Project, stored: StoredTailFrame): TailFrameCandidateView | null {
  const shot = project.shots[stored.shotId];
  if (!shot) return null;
  const episodeId = episodeIdForShot(project, stored.shotId) ?? stored.episodeId;
  const { next } = adjacentShots(project, episodeId, stored.shotId);
  if (!next) return null;
  const targetFirst = next.shot.firstFrame ? project.assets[next.shot.firstFrame] : undefined;
  const src = resolveTailSource(projectDir, stored);
  return {
    id: stored.id,
    shotId: stored.shotId,
    sceneId: stored.sceneId,
    episodeId,
    displayNo: stored.displayNo,
    takeId: stored.takeId,
    takeVersion: stored.takeVersion ?? takeVersionOf(loadRenderTakes(projectDir), stored.takeId),
    takeDuration: stored.takeDuration ?? null,
    ...(stored.width != null ? { width: stored.width } : {}),
    ...(stored.height != null ? { height: stored.height } : {}),
    bytes: stored.bytes,
    file: stored.file,
    available: !!src && existsSync(src),
    createdAt: stored.createdAt,
    targetShotId: next.shotId,
    targetSceneId: next.sceneId,
    targetDisplayNo: next.displayNo,
    targetTitle: next.title,
    targetVisual: next.shot.visual,
    targetHasFirstFrame: !!next.shot.firstFrame,
    targetFirstFrameLabel: targetFirst ? targetFirst.label || targetFirst.name || targetFirst.id : null,
  };
}

function pngMagic(bytes: Buffer): boolean {
  return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

async function runFfmpeg(deps: ContinuityDeps, args: string[]): Promise<MediaRunResult> {
  const ffmpeg = deps.ffmpeg ?? process.env.STORYDESK_FFMPEG ?? 'ffmpeg';
  if (deps.run) return deps.run(ffmpeg, args, TAIL_TIMEOUT_MS);
  const { execFile } = await import('node:child_process');
  return new Promise((resolveRun) => {
    execFile(ffmpeg, args, { timeout: TAIL_TIMEOUT_MS, windowsHide: true, maxBuffer: 512 * 1024 }, (error, _stdout, stderr) => {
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

function fileSize(path: string): number {
  try {
    const st = statSync(path);
    return st.isFile() && st.size > 0 ? st.size : 0;
  } catch {
    return 0;
  }
}

/**
 * Extract (or reuse) the tail frame candidate for the current selected take of a shot.
 * The original take file is only read; FFmpeg writes a PNG preview under frames/.
 */
export async function extractTailFrameCandidate(
  projectDir: string,
  project: Project,
  shotId: string,
  deps: ContinuityDeps = {},
): Promise<TailFrameCandidateView> {
  const shot = project.shots[shotId];
  if (!shot) throw new ContinuityError('not_found', '找不到这个镜头');
  const episodeId = episodeIdForShot(project, shotId);
  if (!episodeId) throw new ContinuityError('not_found', '找不到这个镜头所在的集');
  const { next } = adjacentShots(project, episodeId, shotId);
  if (!next) throw new ContinuityError('no_next_shot', '这已经是本集最后一镜，没有下一镜可以接。');
  const takeId = (shot.selectedTakeId ?? '').trim();
  if (!takeId) throw new ContinuityError('no_selection', '这一镜还没有选用版本；先在出片区选用一版，再取它的尾帧。');
  const take = findRenderTake(projectDir, takeId);
  if (!take) throw new ContinuityError('no_selection', '当前选用的版本不在候选记录里；请重新选用一版。');
  if (take.shotId !== shotId || (take.projectId && take.projectId !== project.id)) {
    throw new ContinuityError('params', '当前选用的版本不属于这一镜');
  }
  const src = resolveTakeSource(projectDir, take);
  if (!src || !existsSync(src)) throw new ContinuityError('source_missing', '当前选用版本的原片文件已不在工程目录里，无法取尾帧。');

  const candidateId = tailCandidateId(take.id);
  const existing = await withRenderLock(projectDir, () => loadStore(projectDir).tails.find((t) => t.id === candidateId) ?? null);
  if (existing && existing.projectId === project.id && existing.takeId === take.id && existing.shotId === shotId) {
    const abs = resolveTailSource(projectDir, existing);
    if (abs && fileSize(abs) > 0) {
      const view = candidateView(projectDir, project, existing);
      if (view) return view;
    }
  }

  const folder = framesDir(projectDir);
  const target = join(folder, `${candidateId}.png`);
  const temp = join(folder, `.tmp-${candidateId}-${randomBytes(4).toString('hex')}.png`);
  try {
    mkdirSync(folder, { recursive: true });
  } catch {
    throw new ContinuityError('io', '无法创建尾帧预览目录');
  }
  const baseArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin'];
  const stage1 = [...baseArgs, '-sseof', '-1.0', '-i', src, '-vf', 'reverse', '-frames:v', '1', temp];
  const stage2 = [...baseArgs, '-i', src, '-vf', 'reverse', '-frames:v', '1', temp];
  let res: MediaRunResult;
  try {
    res = await runFfmpeg(deps, stage1);
  } catch {
    res = { code: 1, stderr: '' };
  }
  if (res.unavailable) {
    rmSync(temp, { force: true });
    throw new ContinuityError('ffmpeg_unavailable', '这台电脑没有可用的 FFmpeg，无法提取尾帧。');
  }
  if (res.code !== 0 || fileSize(temp) === 0) {
    rmSync(temp, { force: true });
    try {
      res = await runFfmpeg(deps, stage2);
    } catch {
      res = { code: 1, stderr: '' };
    }
    if (res.unavailable) {
      rmSync(temp, { force: true });
      throw new ContinuityError('ffmpeg_unavailable', '这台电脑没有可用的 FFmpeg，无法提取尾帧。');
    }
    if (res.code !== 0 || fileSize(temp) === 0) {
      rmSync(temp, { force: true });
      throw new ContinuityError('ffmpeg_failed', '提取视频尾帧失败；原片没有改动。');
    }
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(temp);
  } catch {
    rmSync(temp, { force: true });
    throw new ContinuityError('ffmpeg_failed', '读取提取出的尾帧文件失败；原片没有改动。');
  }
  if (!pngMagic(bytes)) {
    rmSync(temp, { force: true });
    throw new ContinuityError('ffmpeg_failed', '提取出的文件不是可识别的 PNG 图片；原片没有改动。');
  }
  const dims = probeImageSize(new Uint8Array(bytes));
  try {
    rmSync(target, { force: true });
    renameSync(temp, target);
  } catch {
    rmSync(temp, { force: true });
    throw new ContinuityError('io', '保存尾帧预览失败（可能是磁盘空间不足）；原片没有改动。');
  }
  const bytesOnDisk = fileSize(target);
  if (!bytesOnDisk) {
    rmSync(target, { force: true });
    throw new ContinuityError('io', '保存后的尾帧预览文件为空；原片没有改动。');
  }
  const takes = loadRenderTakes(projectDir);
  const sourceDisplayNo = episodeShotSequence(project, episodeId).find((s) => s.shotId === shotId)?.displayNo ?? '';
  const stored: StoredTailFrame = {
    id: candidateId,
    projectId: project.id,
    shotId,
    sceneId: shot.sceneId,
    episodeId,
    displayNo: sourceDisplayNo,
    takeId: take.id,
    takeVersion: takeVersionOf(takes, take.id),
    takeDuration: take.duration ?? null,
    ...(dims?.width ? { width: dims.width } : take.width != null ? { width: take.width } : {}),
    ...(dims?.height ? { height: dims.height } : take.height != null ? { height: take.height } : {}),
    bytes: bytesOnDisk,
    file: `${FRAMES_DIR}/${candidateId}.png`,
    createdAt: nowIso(deps.now),
  };
  const saved = await withRenderLock(projectDir, () => {
    const store = loadStore(projectDir);
    const idx = store.tails.findIndex((t) => t.id === candidateId);
    if (idx >= 0) store.tails[idx] = stored;
    else store.tails.push(stored);
    saveStore(projectDir, store);
    return stored;
  });
  const view = candidateView(projectDir, project, saved);
  if (!view) throw new ContinuityError('not_found', '找不到下一镜，无法为尾帧预览准备目标');
  return view;
}

function validCandidateId(id: string): string {
  const cid = id.trim();
  if (!/^tc_[A-Za-z0-9_-]{1,77}$/.test(cid)) throw new ContinuityError('params', '尾帧预览编号无效');
  return cid;
}

export function readTailFrameImage(projectDir: string, id: string): { dataBase64: string; mime: string; bytes: number } {
  const cid = validCandidateId(id);
  const stored = loadStore(projectDir).tails.find((t) => t.id === cid);
  if (!stored) throw new ContinuityError('not_found', `找不到尾帧预览 ${cid}`);
  const src = resolveTailSource(projectDir, stored);
  if (!src || !existsSync(src)) throw new ContinuityError('source_missing', '尾帧预览图片已不在工程目录里，请重新取尾帧。');
  const size = fileSize(src);
  if (size > TAIL_READ_MAX) throw new ContinuityError('too_large', '尾帧预览图片太大，无法在面板内显示。');
  const bytes = readFileSync(src);
  if (!pngMagic(bytes)) throw new ContinuityError('not_found', '尾帧预览图片无法识别');
  return { dataBase64: bytes.toString('base64'), mime: 'image/png', bytes: size };
}

/**
 * Copy a confirmed tail-frame candidate into assets/ and return the Asset to commit with
 * add_asset + update_shot(firstFrame). Refuses when the source shot has switched take since the
 * preview so an old preview can never silently overwrite the next shot.
 */
export function materializeTailFrameCandidate(projectDir: string, project: Project, id: string): TailFrameApplyResult {
  const cid = validCandidateId(id);
  const stored = loadStore(projectDir).tails.find((t) => t.id === cid);
  if (!stored) throw new ContinuityError('not_found', `找不到尾帧预览 ${cid}`);
  if (stored.projectId && stored.projectId !== project.id) throw new ContinuityError('params', '这个尾帧不属于当前工程');
  const sourceShot = project.shots[stored.shotId];
  if (!sourceShot) throw new ContinuityError('not_found', '来源镜头已经不在工程里了');
  if ((sourceShot.selectedTakeId ?? '') !== stored.takeId) {
    throw new ContinuityError('stale', '上一镜已换版，请重新取当前选用版本的尾帧再给下一镜。');
  }
  const episodeId = episodeIdForShot(project, stored.shotId) ?? stored.episodeId;
  const { next } = adjacentShots(project, episodeId, stored.shotId);
  if (!next) throw new ContinuityError('no_next_shot', '现在没有下一镜可以接这个尾帧了。');
  const src = resolveTailSource(projectDir, stored);
  if (!src || !existsSync(src)) throw new ContinuityError('source_missing', '尾帧预览图片已不在工程目录里，请重新取尾帧。');
  const assetId = `a_${cid}`;
  const assetFile = `assets/${cid}.png`;
  const assetsRoot = join(projectDir, 'assets');
  const dest = join(assetsRoot, `${cid}.png`);
  try {
    mkdirSync(assetsRoot, { recursive: true });
    if (!existsSync(dest)) copyFileSync(src, dest);
  } catch {
    throw new ContinuityError('io', '复制尾帧到素材目录失败（可能是磁盘空间不足）；原片没有改动。');
  }
  const bytes = fileSize(dest);
  if (!bytes) throw new ContinuityError('io', '保存后的尾帧素材文件为空；原片没有改动。');
  const takeVersion = stored.takeVersion ?? takeVersionOf(loadRenderTakes(projectDir), stored.takeId);
  const asset: Asset = {
    id: assetId,
    file: assetFile,
    name: `${cid}.png`,
    kind: 'image',
    label: `尾帧 ${stored.displayNo || '上一镜'} · V${takeVersion ?? '?'}`,
    tags: ['尾帧续接'],
    bytes,
    ...(stored.width ? { width: stored.width } : {}),
    ...(stored.height ? { height: stored.height } : {}),
    sourceShotId: stored.shotId,
    sourceTakeId: stored.takeId,
  };
  return { asset, targetShotId: next.shotId, targetDisplayNo: next.displayNo };
}
