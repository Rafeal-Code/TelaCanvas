// Round 22 旧作迁入 — read-only scan of a TelaCanvas backup JSON + explicit import into the active
// project. The old backup and its media are never written or moved. Import adds one scene per
// source board: prompts/durations/modes/first frames/params map to real fields; existing clips are
// copied into takes/ as candidate takes (never auto-selected); anything ambiguous stays in
// .storydesk/legacy.json under 待认领; repeat imports are deduped by content fingerprint.
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { LEGACY_DIR, LEGACY_FILENAME, legacyMediaKind, legacyShotNote, parseLegacyBackup } from '../core/legacyImport';
import type {
  LegacyClipDraft,
  LegacyClipView,
  LegacyImportedRecord,
  LegacyImportResult,
  LegacyLedgerView,
  LegacyMediaDraft,
  LegacyMediaView,
  LegacyScanView,
  LegacyShotDraft,
  LegacyShotView,
  LegacyUnclaimedDraft,
  LegacyUnclaimedView,
} from '../core/legacyImport';
import { newId } from '../core/ids';
import { resolvedAudioMode } from '../core/shotPreflight';
import type { RenderInputStored } from '../core/render';
import type { Asset, Project, Shot } from '../core/types';
import { ApiError, ensureDir, readJson, writeJsonAtomic } from './env';
import { linkFile, probeImageSize, probeVideoMeta } from './assets';
import { loadRenderTakes, saveRenderTakes, takesDir, withRenderLock } from './render';
import type { StoredRenderTake } from './render';
import { loadLocalPrefs } from './prefs';
import type { Paths } from './env';
import type { ProjectStore } from './store';

export const LEGACY_SCAN_TTL_MS = 30 * 60 * 1000;
const MAX_SOURCE_BYTES = 60 * 1024 * 1024;

interface StoredLegacyLedger {
  version: 1;
  /** contentKey → imported record */
  imported: Record<string, LegacyImportedRecord>;
  /** stable unclaimed id → record (pending or claimed) */
  unclaimed: Record<string, LegacyUnclaimedView>;
  updatedAt: string | null;
}

export interface LegacyScanRecord {
  id: string;
  projectPath: string;
  projectId: string;
  revision: number;
  sourcePath: string;
  sourceSha: string;
  createdAt: number;
  expiresAt: number;
  drafts: Map<string, LegacyShotDraft>;
  contentKeys: Map<string, string>;
  unclaimed: LegacyUnclaimedDraft[];
  unclaimedIds: Map<string, string>;
  view: LegacyScanView;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const hash = (s: string, len = 16): string => createHash('sha1').update(s).digest('hex').slice(0, len);
const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

function ledgerFile(projectDir: string): string {
  return join(projectDir, LEGACY_DIR, LEGACY_FILENAME);
}

function emptyLedger(): StoredLegacyLedger {
  return { version: 1, imported: {}, unclaimed: {}, updatedAt: null };
}

function loadLedger(projectDir: string): StoredLegacyLedger {
  const raw = readJson<Partial<StoredLegacyLedger>>(ledgerFile(projectDir));
  const ledger = emptyLedger();
  if (!raw || typeof raw !== 'object') return ledger;
  if (raw.imported && typeof raw.imported === 'object') {
    for (const [key, rec] of Object.entries(raw.imported)) {
      if (!rec || typeof rec !== 'object') continue;
      const r = rec as LegacyImportedRecord;
      ledger.imported[key] = {
        at: str(r.at),
        sourcePath: str(r.sourcePath),
        sourceName: str(r.sourceName),
        boardTitle: str(r.boardTitle),
        shotNo: typeof r.shotNo === 'number' ? r.shotNo : null,
        title: str(r.title),
        sceneId: str(r.sceneId),
        shotId: str(r.shotId),
        takeIds: Array.isArray(r.takeIds) ? r.takeIds.map(str).filter(Boolean) : [],
        ...(str(r.firstFrameAssetId) ? { firstFrameAssetId: str(r.firstFrameAssetId) } : {}),
        refAssetIds: Array.isArray(r.refAssetIds) ? r.refAssetIds.map(str).filter(Boolean) : [],
      };
    }
  }
  if (raw.unclaimed && typeof raw.unclaimed === 'object') {
    for (const [id, rec] of Object.entries(raw.unclaimed)) {
      if (!rec || typeof rec !== 'object') continue;
      const u = rec as Partial<LegacyUnclaimedView>;
      ledger.unclaimed[id] = {
        id,
        kind: u.kind && ['missing-media', 'unbound-file', 'unbound-text', 'unrecognized-node', 'empty-shot'].includes(u.kind) ? u.kind : 'unrecognized-node',
        label: str(u.label),
        reason: str(u.reason),
        ...(str(u.filePath) ? { filePath: str(u.filePath) } : {}),
        ...(str(u.fileName) ? { fileName: str(u.fileName) } : {}),
        exists: u.exists === true,
        ...(str(u.boardTitle) ? { boardTitle: str(u.boardTitle) } : {}),
        ...(str(u.nodeId) ? { nodeId: str(u.nodeId) } : {}),
        status: u.status === 'imported' ? 'imported' : 'pending',
        ...(str(u.assetId) ? { assetId: str(u.assetId) } : {}),
        ...(str(u.importedAt) ? { importedAt: str(u.importedAt) } : {}),
      };
    }
  }
  if (typeof raw.updatedAt === 'string') ledger.updatedAt = raw.updatedAt;
  return ledger;
}

function saveLedger(projectDir: string, ledger: StoredLegacyLedger): void {
  ensureDir(join(projectDir, LEGACY_DIR));
  ledger.updatedAt = new Date().toISOString();
  writeJsonAtomic(ledgerFile(projectDir), ledger);
}

export function legacyLedgerView(projectDir: string): LegacyLedgerView {
  const ledger = loadLedger(projectDir);
  const pending: LegacyUnclaimedView[] = [];
  const claimed: LegacyUnclaimedView[] = [];
  for (const item of Object.values(ledger.unclaimed)) {
    const exists = item.filePath ? existsSync(resolve(item.filePath)) : item.exists;
    const view = { ...item, exists };
    if (item.status === 'imported') claimed.push(view);
    else pending.push(view);
  }
  pending.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  claimed.sort((a, b) => b.label.localeCompare(a.label, 'zh-CN'));
  return {
    pendingUnclaimed: pending,
    claimedUnclaimed: claimed,
    imported: Object.values(ledger.imported).sort((a, b) => b.at.localeCompare(a.at)),
    updatedAt: ledger.updatedAt,
  };
}

function resolveMediaPath(rawPath: string, sourceDir: string): string {
  const p = rawPath.trim();
  if (isAbsolute(p)) return resolve(p);
  return resolve(sourceDir, p);
}

function mediaFacts(abs: string, kindHint?: string): { exists: boolean; bytes?: number; width?: number; height?: number; duration?: number } {
  if (!existsSync(abs)) return { exists: false };
  let st;
  try {
    st = statSync(abs);
  } catch {
    return { exists: false };
  }
  if (!st.isFile()) return { exists: false };
  const out: { exists: boolean; bytes?: number; width?: number; height?: number; duration?: number } = { exists: true, bytes: st.size };
  const kind = kindHint || legacyMediaKind(abs);
  if (kind === 'image') {
    try {
      const size = Math.min(256 * 1024, st.size);
      if (size > 0) {
        const bytes = readFileSync(abs).subarray(0, size);
        const dims = probeImageSize(bytes);
        if (dims && dims.width > 0 && dims.height > 0) {
          out.width = dims.width;
          out.height = dims.height;
        }
      }
    } catch {
      /* dimensions are best effort */
    }
  } else if (kind === 'video') {
    const meta = probeVideoMeta(abs);
    if (meta.width) out.width = meta.width;
    if (meta.height) out.height = meta.height;
    if (meta.duration) out.duration = meta.duration;
  } else if (kind === 'audio') {
    const meta = probeVideoMeta(abs);
    if (meta.duration) out.duration = meta.duration;
  }
  return out;
}

function enrichMedia(ref: LegacyMediaDraft, sourceDir: string): LegacyMediaView {
  const abs = resolveMediaPath(ref.path, sourceDir);
  const facts = mediaFacts(abs);
  return {
    path: abs,
    name: basename(abs),
    exists: facts.exists,
    ...(facts.bytes != null ? { bytes: facts.bytes } : {}),
    ...(facts.width != null ? { width: facts.width } : {}),
    ...(facts.height != null ? { height: facts.height } : {}),
    ...(facts.duration != null ? { duration: facts.duration } : {}),
  };
}

function enrichClip(ref: LegacyClipDraft, sourceDir: string): LegacyClipView {
  const abs = resolveMediaPath(ref.path, sourceDir);
  const facts = mediaFacts(abs, 'video');
  return {
    path: abs,
    name: basename(abs),
    exists: facts.exists,
    ...(facts.bytes != null ? { bytes: facts.bytes } : {}),
    ...(facts.width != null ? { width: facts.width } : {}),
    ...(facts.height != null ? { height: facts.height } : {}),
    ...(facts.duration != null ? { duration: facts.duration } : {}),
    takeIndex: ref.takeIndex,
    isCurrent: ref.isCurrent,
  };
}

function contentKeyOf(d: LegacyShotDraft, sourceDir: string): string {
  const norm = (p?: string) => (p ? resolveMediaPath(p, sourceDir).toLowerCase() : '');
  const payload = {
    board: d.boardTitle,
    shotNo: d.shotNo,
    prompt: d.prompt.trim(),
    duration: d.duration,
    aspect: d.aspect ?? '',
    mode: d.renderMode ?? '',
    first: norm(d.firstFrame?.path),
    last: norm(d.lastFrame?.path),
    refs: d.refs.map((r) => norm(r.path)),
    clips: d.clips.map((c) => `${norm(c.path)}@${c.takeIndex}`),
    params: d.params.map((p) => `${p.label}=${p.value}`),
  };
  return hash(JSON.stringify(payload), 20);
}

function unclaimedId(key: string): string {
  return `lu_${hash(key, 12)}`;
}

function enrichUnclaimed(u: LegacyUnclaimedDraft, sourceDir: string, ledger?: StoredLegacyLedger): LegacyUnclaimedView {
  const id = unclaimedId(u.key);
  const existing = ledger?.unclaimed[id];
  const abs = u.filePath ? resolveMediaPath(u.filePath, sourceDir) : '';
  const facts = abs ? mediaFacts(abs) : { exists: false };
  return {
    id,
    kind: u.kind,
    label: u.label,
    reason: u.reason,
    ...(abs ? { filePath: abs, fileName: basename(abs) } : {}),
    exists: facts.exists,
    ...(u.boardTitle ? { boardTitle: u.boardTitle } : {}),
    ...(u.nodeId ? { nodeId: u.nodeId } : {}),
    status: existing?.status === 'imported' ? 'imported' : 'pending',
    ...(existing?.assetId ? { assetId: existing.assetId } : {}),
    ...(existing?.importedAt ? { importedAt: existing.importedAt } : {}),
  };
}

export interface LegacyScanDeps {
  paths: Paths;
  projectDir: string;
  project: Project;
  sourcePath: string;
}

/** Read-only scan: no project write, no ledger write, source file opened read-only. */
export function scanLegacySource(deps: LegacyScanDeps): { scan: LegacyScanRecord; view: LegacyScanView } {
  const sourcePath = resolve(deps.sourcePath);
  if (!existsSync(sourcePath)) throw new ApiError('not_found', '找不到这个旧作备份文件');
  let st;
  try {
    st = statSync(sourcePath);
  } catch {
    throw new ApiError('io', '读不到这个旧作备份文件');
  }
  if (!st.isFile()) throw new ApiError('params', '请选择旧作备份 JSON 文件（不是文件夹）');
  if (st.size > MAX_SOURCE_BYTES) throw new ApiError('params', '这个备份文件太大（超过 60 MB），无法扫描');
  let bytes: Buffer;
  try {
    bytes = readFileSync(sourcePath);
  } catch {
    throw new ApiError('io', '读不到这个旧作备份文件');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new ApiError('params', '这个文件不是有效的 JSON，无法扫描');
  }
  const parsed = parseLegacyBackup(raw);
  if (!parsed.ok) throw new ApiError('params', parsed.error);
  const sourceDir = dirname(sourcePath);
  const sourceSha = sha256(bytes);
  const ledger = loadLedger(deps.projectDir);

  const seenKeys = new Map<string, string>();
  const drafts = new Map<string, LegacyShotDraft>();
  const contentKeys = new Map<string, string>();
  const unclaimed: LegacyUnclaimedDraft[] = [...parsed.parsed.unclaimed];
  const shots: LegacyShotView[] = [];
  const notes: string[] = [...parsed.parsed.warnings];
  let idx = 0;

  for (const draft of parsed.parsed.shots) {
    idx += 1;
    const contentKey = contentKeyOf(draft, sourceDir);
    const media: {
      firstFrame?: LegacyMediaView;
      lastFrame?: LegacyMediaView;
      refs: LegacyMediaView[];
      clips: LegacyClipView[];
    } = { refs: [], clips: [] };
    const warnings = [...draft.warnings];
    const missing = (label: string, m: LegacyMediaView | LegacyClipView) => {
      warnings.push(`${label}原文件不存在：${m.path}`);
      unclaimed.push({
        key: `board:${draft.boardIndex}:missing:${label}:${m.path}`,
        kind: 'missing-media',
        label: `${draft.boardTitle} · ${label} ${m.name}`,
        reason: `原文件不存在，无法导入这项${label}`,
        filePath: m.path,
        boardIndex: draft.boardIndex,
        boardTitle: draft.boardTitle,
      });
    };
    if (draft.firstFrame) {
      media.firstFrame = enrichMedia(draft.firstFrame, sourceDir);
      if (!media.firstFrame.exists) missing('首帧', media.firstFrame);
    }
    if (draft.lastFrame) {
      media.lastFrame = enrichMedia(draft.lastFrame, sourceDir);
      if (!media.lastFrame.exists) missing('尾帧', media.lastFrame);
    }
    for (const r of draft.refs) {
      const v = enrichMedia(r, sourceDir);
      if (!v.exists || legacyMediaKind(v.path) !== 'image') missing('参考图', v);
      else media.refs.push(v);
    }
    for (const c of draft.clips) {
      const v = enrichClip(c, sourceDir);
      if (!v.exists) missing('片段', v);
      else media.clips.push(v);
    }
    const currentClip = media.clips.find((c) => c.isCurrent);
    if (!media.clips.length) {
      // clip entries whose path didn't point to a video file are unclaimed, not silently dropped
      for (const c of draft.clips) {
        if (!c.path) continue;
        unclaimed.push({
          key: `board:${draft.boardIndex}:clip:${c.path}:${c.takeIndex}`,
          kind: 'missing-media',
          label: `${draft.boardTitle} · 片段 ${basename(c.path)}`,
          reason: '旧作记录里的片段路径无法读取为视频文件，无法导入',
          filePath: resolveMediaPath(c.path, sourceDir),
          boardIndex: draft.boardIndex,
          boardTitle: draft.boardTitle,
        });
      }
    }
    void currentClip;

    let skipReason: LegacyShotView['skipReason'];
    let skipLabel: string | undefined;
    if (ledger.imported[contentKey]) {
      skipReason = 'already_imported';
      const rec = ledger.imported[contentKey];
      skipLabel = `已经导入过（${rec.at ? new Date(rec.at).toLocaleString() : '之前'} → 镜头 ${rec.shotId}）`;
    } else if (seenKeys.has(contentKey)) {
      skipReason = 'duplicate';
      skipLabel = `与本次的「${seenKeys.get(contentKey)}」内容相同，自动去重`;
    } else {
      seenKeys.set(contentKey, `${draft.boardTitle}${draft.shotNo != null ? ` · 镜头 ${draft.shotNo}` : ` · ${draft.title}`}`);
    }
    const canMap = draft.prompt.trim().length > 0 || media.clips.length > 0 || !!media.firstFrame?.exists;
    const viewId = `ls_${idx}_${hash(draft.key, 8)}`;
    drafts.set(viewId, draft);
    contentKeys.set(viewId, contentKey);
    shots.push({
      id: viewId,
      boardIndex: draft.boardIndex,
      boardTitle: draft.boardTitle,
      shotNo: draft.shotNo,
      title: draft.title,
      prompt: draft.prompt,
      visual: draft.visual,
      duration: draft.duration,
      aspect: draft.aspect,
      ...(draft.renderMode ? { renderMode: draft.renderMode } : {}),
      params: draft.params,
      ...(draft.refsText ? { refsText: draft.refsText } : {}),
      ...(media.firstFrame ? { firstFrame: media.firstFrame } : {}),
      ...(media.lastFrame ? { lastFrame: media.lastFrame } : {}),
      refs: media.refs,
      clips: media.clips,
      sourceNodeIds: draft.sourceNodeIds,
      warnings,
      notes: legacyShotNote(draft),
      selectable: canMap && !skipReason,
      defaultSelected: canMap && !skipReason,
      ...(skipReason ? { skipReason, skipLabel } : {}),
    });
    if (!canMap) {
      notes.push(`《${draft.boardTitle}》有一条内容无法映射（没有画面描述、首帧或片段），已归入待认领`);
      unclaimed.push({
        key: draft.key,
        kind: 'empty-shot',
        label: `${draft.boardTitle} · ${draft.title}`,
        reason: '没有可确认的画面描述、首帧或片段，无法生成镜头',
        boardIndex: draft.boardIndex,
        boardTitle: draft.boardTitle,
      });
    }
  }

  const unclaimedViews: LegacyUnclaimedView[] = [];
  const seenUnclaimed = new Set<string>();
  for (const u of unclaimed) {
    const v = enrichUnclaimed(u, sourceDir, ledger);
    // the same unbound file/text repeated across duplicated boards is one pending item
    const dedupeKey = v.kind === 'unbound-file' ? `${v.kind}|${(v.filePath ?? '').toLowerCase()}` : v.kind === 'unbound-text' ? `${v.kind}|${v.label}` : [v.kind, v.filePath ?? '', v.label, v.reason].join('|');
    if (seenUnclaimed.has(dedupeKey)) continue;
    seenUnclaimed.add(dedupeKey);
    unclaimedViews.push(v);
  }
  const unclaimedIds = new Map<string, string>();
  for (const u of unclaimed) unclaimedIds.set(unclaimedId(u.key), u.key);

  const importable = shots.filter((s) => s.selectable);
  const summary = {
    shots: shots.length,
    selectable: importable.length,
    alreadyImported: shots.filter((s) => s.skipReason === 'already_imported').length,
    duplicates: shots.filter((s) => s.skipReason === 'duplicate').length,
    withFirstFrame: importable.filter((s) => s.firstFrame?.exists).length,
    withClips: importable.filter((s) => s.clips.length > 0).length,
    withPrompt: importable.filter((s) => s.prompt.trim().length > 0 && !s.prompt.startsWith('（旧作')).length,
    unclaimed: unclaimedViews.filter((u) => u.status === 'pending').length,
    totalDuration: Math.round(importable.reduce((n, s) => n + s.duration, 0) * 10) / 10,
  };
  if (!shots.length) notes.push('这份备份里没有可映射的镜头；无法确认的内容都在待认领列表里。');
  const scanId = `lscan_${randomBytes(8).toString('hex')}`;
  const now = Date.now();
  const view: LegacyScanView = {
    scanId,
    sourcePath,
    sourceName: basename(sourcePath),
    sourceKind: 'tela-canvas-backup',
    sourceBytes: bytes.length,
    exportedAt: parsed.parsed.exportedAt,
    boards: parsed.parsed.boards,
    shots,
    unclaimed: unclaimedViews,
    summary,
    notes,
  };
  const scan: LegacyScanRecord = {
    id: scanId,
    projectPath: resolve(deps.projectDir),
    projectId: deps.project.id,
    revision: deps.project.revision,
    sourcePath,
    sourceSha,
    createdAt: now,
    expiresAt: now + LEGACY_SCAN_TTL_MS,
    drafts,
    contentKeys,
    unclaimed,
    unclaimedIds,
    view,
  };
  return { scan, view };
}


function ensureLinkedAsset(project: Project, cache: Map<string, Asset>, absPath: string, label: string): Asset | null {
  const key = resolve(absPath).toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  for (const a of Object.values(project.assets)) {
    if (a.linked && a.file && resolve(a.file).toLowerCase() === key) {
      cache.set(key, a);
      return a;
    }
  }
  try {
    const made = linkFile(absPath, newId('asset')).asset;
    made.label = label;
    made.tags = ['旧作迁入'];
    cache.set(key, made);
    return made;
  } catch {
    return null;
  }
}

function frozenFrame(project: Project, cache: Map<string, string>, asset: Asset): NonNullable<RenderInputStored['firstFrame']> {
  const key = asset.id;
  let hashValue = cache.get(key);
  if (!hashValue) {
    try {
      hashValue = asset.linked ? sha256(readFileSync(asset.file)) : '';
    } catch {
      hashValue = '';
    }
    cache.set(key, hashValue);
  }
  return {
    assetId: asset.id,
    name: asset.name || asset.label || asset.id,
    bytes: asset.bytes,
    ...(asset.width != null ? { width: asset.width } : {}),
    ...(asset.height != null ? { height: asset.height } : {}),
    file: asset.file,
    sha256: hashValue ?? '',
  };
}

function takeIdFor(contentKey: string, clipPath: string, takeIndex: number): string {
  return `tk_legacy_${hash(`${contentKey}:${resolve(clipPath).toLowerCase()}:${takeIndex}`, 12)}`;
}

function saveLegacyTakes(
  projectDir: string,
  project: Project,
  shot: Shot,
  sceneId: string,
  episodeId: string,
  displayNo: string,
  draft: LegacyShotDraft,
  clips: LegacyClipView[],
  assets: { firstFrame?: Asset; lastFrame?: Asset; refs: Asset[] },
  baseInput: Omit<RenderInputStored, 'firstFrame' | 'lastFrame' | 'refs'>,
  contentKey: string,
  now: string,
): Promise<{ takeIds: string[]; skipped: number }> {
  return withRenderLock(projectDir, async () => {
    const takes = loadRenderTakes(projectDir);
    const takeIds: string[] = [];
    let skipped = 0;
    const dir = takesDir(projectDir);
    ensureDir(dir);
    for (const clip of clips) {
      if (!clip.exists || !existsSync(clip.path)) {
        skipped += 1;
        continue;
      }
      const takeId = takeIdFor(contentKey, clip.path, clip.takeIndex);
      const existing = takes.find((t) => t.id === takeId);
      if (existing) {
        takeIds.push(takeId);
        skipped += 1;
        continue;
      }
      const target = join(dir, `${takeId}.mp4`);
      const temp = join(dir, `.tmp-${takeId}.mp4`);
      try {
        copyFileSync(clip.path, temp);
        renameSync(temp, target);
      } catch {
        try {
          rmSync(temp, { force: true });
        } catch {
          /* best effort */
        }
        skipped += 1;
        continue;
      }
      let bytes = 0;
      try {
        bytes = statSync(target).size;
      } catch {
        bytes = 0;
      }
      if (!bytes) {
        skipped += 1;
        continue;
      }
      const meta = probeVideoMeta(target);
      const seedParam = draft.params.find((p) => p.label === 'seed');
      const seedNum = seedParam && /^-?\d+$/.test(seedParam.value) && Number(seedParam.value) >= 0 ? Number(seedParam.value) : null;
      const modeParam = draft.params.find((p) => p.label === 'video_submode' || p.label === 'mode');
      const input: RenderInputStored = {
        ...baseInput,
        firstFrame: assets.firstFrame ? frozenFrame(project, new Map(), assets.firstFrame) : null,
        ...(assets.lastFrame ? { lastFrame: frozenFrame(project, new Map(), assets.lastFrame) } : {}),
        ...(assets.refs.length
          ? {
              refs: assets.refs.slice(0, 9).map((a) => ({
                assetId: a.id,
                name: a.name || a.label || a.id,
                slot: 'scene' as const,
                bytes: a.bytes,
                ...(a.width != null ? { width: a.width } : {}),
                ...(a.height != null ? { height: a.height } : {}),
                file: a.file,
                sha256: frozenFrame(project, new Map(), a).sha256,
              })),
            }
          : {}),
      };
      const take: StoredRenderTake = {
        id: takeId,
        jobId: `legacy_${contentKey.slice(0, 14)}_${clip.takeIndex}`,
        taskId: null,
        shotId: shot.id,
        projectId: project.id,
        file: `takes/${takeId}.mp4`,
        bytes,
        ...(meta.width ? { width: meta.width } : {}),
        ...(meta.height ? { height: meta.height } : {}),
        duration: meta.duration ?? draft.duration,
        seed: seedNum,
        modelLabel: `旧作迁入${modeParam ? ` · ${modeParam.value}` : ''}`,
        studioVersion: null,
        outputRel: null,
        input,
        needsReview: false,
        reviewNote: null,
        createdAt: now,
        archivedAt: now,
      };
      takes.push(take);
      takeIds.push(takeId);
    }
    if (takeIds.length) saveRenderTakes(projectDir, takes);
    void shot;
    void sceneId;
    void episodeId;
    void displayNo;
    return { takeIds, skipped };
  });
}

export async function importLegacyScan(opts: {
  store: ProjectStore;
  paths: Paths;
  scan: LegacyScanRecord;
  shotIds: string[];
  expectedRevision?: number;
}): Promise<LegacyImportResult> {
  const { store, paths, scan } = opts;
  const projectDir = store.projectDir();
  const active = store.activeProject;
  const activePath = store.activePath;
  if (!projectDir || !active || !activePath) throw new ApiError('no-project', '请先打开一个项目');
  if (resolve(projectDir) !== scan.projectPath || active.id !== scan.projectId) {
    throw new ApiError('stale', '这份扫描属于另一个工程；请重新扫描，不会把旧作导进别的工程。');
  }
  if (opts.expectedRevision !== undefined && Math.round(opts.expectedRevision) !== active.revision) {
    throw new ApiError('stale', `工程已经更新到第 ${active.revision} 版（你核对时是第 ${opts.expectedRevision} 版），请重新扫描后再导入。`);
  }
  if (active.revision !== scan.revision) {
    throw new ApiError('stale', `工程在扫描后改动过（现在是第 ${active.revision} 版，扫描时是第 ${scan.revision} 版），请重新扫描后再导入。`);
  }
  if (!existsSync(scan.sourcePath)) throw new ApiError('not_found', '旧作备份文件已被移动或删除，请重新选择');
  let nowSha = '';
  try {
    nowSha = sha256(readFileSync(scan.sourcePath));
  } catch {
    throw new ApiError('io', '读不到旧作备份文件，请重新选择');
  }
  if (nowSha !== scan.sourceSha) throw new ApiError('stale', '旧作备份文件在扫描后发生了变化，请重新扫描。');

  const selected: { id: string; draft: LegacyShotDraft; contentKey: string }[] = [];
  const skipped: LegacyImportResult['skipped'] = [];
  const ledger = loadLedger(projectDir);
  for (const id of opts.shotIds) {
    const draft = scan.drafts.get(id);
    const contentKey = scan.contentKeys.get(id);
    if (!draft || !contentKey) continue;
    if (ledger.imported[contentKey]) {
      skipped.push({ id, reason: 'already_imported', label: `${draft.boardTitle} · ${draft.shotNo != null ? `镜头 ${draft.shotNo}` : draft.title}` });
      continue;
    }
    selected.push({ id, draft, contentKey });
  }
  if (!selected.length) {
    if (skipped.length) throw new ApiError('duplicate', '所选镜头都已经导入过，不会重复导入。');
    throw new ApiError('params', '至少勾选一个可映射的镜头');
  }

  const sourceDir = dirname(scan.sourcePath);
  // Validate media paths and build linked asset records before mutating the project.
  const assetCache = new Map<string, Asset>();
  const planned = selected.map(({ draft, contentKey }) => {
    const toAsset = (m?: LegacyMediaView): Asset | null => {
      if (!m || !m.exists) return null;
      return ensureLinkedAsset(active, assetCache, m.path, m.name);
    };
    const firstFrame = toAsset(draft.firstFrame ? enrichMedia(draft.firstFrame, sourceDir) : undefined);
    const lastFrame = toAsset(draft.lastFrame ? enrichMedia(draft.lastFrame, sourceDir) : undefined);
    const refs: Asset[] = [];
    for (const r of draft.refs) {
      const v = enrichMedia(r, sourceDir);
      const a = v.exists ? ensureLinkedAsset(active, assetCache, v.path, v.name) : null;
      if (a && !refs.some((x) => x.id === a.id)) refs.push(a);
    }
    const clips = draft.clips
      .map((c) => enrichClip(c, sourceDir))
      .filter((c) => c.exists && existsSync(c.path));
    return { draft, contentKey, firstFrame, lastFrame, refs, clips };
  });
  const newAssets = [...assetCache.values()].filter((a) => !active.assets[a.id]);
  if (newAssets.length) store.addAssets(newAssets);
  let project = store.activeProject!;
  if (newAssets.length) {
    // refresh cache references to the persisted project so refs are not stale objects
    for (const [key, asset] of assetCache) assetCache.set(key, project.assets[asset.id] ?? asset);
  }

  const episode = project.episodes[0];
  if (!episode) throw new ApiError('not_ready', '这个工程还没有集，无法导入');
  const existingTitles = new Set(Object.values(project.scenes).map((s) => s.title));
  const boardGroups = new Map<number, typeof planned>();
  for (const item of planned) {
    const list = boardGroups.get(item.draft.boardIndex) ?? [];
    list.push(item);
    boardGroups.set(item.draft.boardIndex, list);
  }
  type PlannedItem = (typeof planned)[number];
  type PlannedShot = PlannedItem & { shotId: string };
  const sceneIds: string[] = [];
  const ops: Record<string, unknown>[] = [];
  const sceneMeta: { sceneId: string; boardIndex: number; boardTitle: string; items: PlannedShot[] }[] = [];
  for (const [boardIndex, items] of [...boardGroups.entries()].sort((a, b) => a[0] - b[0])) {
    const rawTitle = items[0].draft.boardTitle || `旧作迁入 ${boardIndex + 1}`;
    let title = rawTitle;
    let n = 2;
    while (existingTitles.has(title)) title = `${rawTitle}（旧作迁入 ${n++}）`;
    existingTitles.add(title);
    const sceneId = newId('scene');
    const plannedShots: PlannedShot[] = items.map((item) => {
      const shotId = newId('shot');
      return { ...item, shotId };
    });
    sceneMeta.push({ sceneId, boardIndex, boardTitle: title, items: plannedShots });
    ops.push({
      op: 'add_scene',
      episodeId: episode.id,
      scene: {
        id: sceneId,
        title,
        setting: '内',
        time: '日',
        synopsis: `由旧作备份迁入 · 原画布《${rawTitle}》 · ${items.length} 镜`,
        shots: plannedShots.map((it) => ({
          id: it.shotId,
          duration: it.draft.duration,
          visual: it.draft.visual,
          prompt: it.draft.prompt,
          notes: legacyShotNote(it.draft),
          ...(it.draft.renderMode ? { renderMode: it.draft.renderMode } : {}),
          ...(it.firstFrame ? { firstFrame: it.firstFrame.id } : {}),
          ...(it.lastFrame ? { lastFrame: it.lastFrame.id } : {}),
          refs: it.refs.map((a) => a.id),
        })),
      },
    });
    sceneIds.push(sceneId);
  }
  const committed = store.commit(ops);
  project = committed.project;
  const prefs = loadLocalPrefs(paths);
  const now = new Date().toISOString();
  const imported: LegacyImportResult['imported'] = [];
  let takesAdded = 0;
  const warnings = [...committed.warnings];
  // Attach candidate takes + imported ledger records per shot.
  for (const meta of sceneMeta) {
    const scene = project.scenes[meta.sceneId];
    if (!scene) continue;
    const epIdx = project.episodes.findIndex((e) => e.scenes.includes(scene.id));
    const episodeId = project.episodes[epIdx]?.id ?? episode.id;
    for (let i = 0; i < meta.items.length; i++) {
      const it = meta.items[i];
      const shotId = scene.shots[i] ?? it.shotId;
      const shot = project.shots[shotId];
      if (!shot) continue;
      const displayNo = `${Math.max(1, epIdx + 1)}-${scene.shots.indexOf(shotId) + 1}`;
      const firstAsset = it.firstFrame ? project.assets[it.firstFrame.id] ?? it.firstFrame : undefined;
      const lastAsset = it.lastFrame ? project.assets[it.lastFrame.id] ?? it.lastFrame : undefined;
      const refAssets = it.refs.map((a) => project.assets[a.id] ?? a);
      const mpParam = it.draft.params.find((p) => p.label === 'mp' || p.label === 'megapixels');
      const modeParam = it.draft.params.find((p) => p.label === 'video_submode' || p.label === 'mode');
      const baseInput: Omit<RenderInputStored, 'firstFrame' | 'lastFrame' | 'refs'> = {
        shotId,
        sceneId: scene.id,
        episodeId,
        displayNo,
        projectId: project.id,
        prompt: it.draft.prompt,
        promptNeg: '',
        promptSource: 'manual',
        duration: it.draft.duration,
        aspect: it.draft.aspect || project.settings.aspect,
        audioMode: resolvedAudioMode(shot, prefs),
        mp: mpParam?.value || '0.5',
        size: null,
        frames: Math.round(it.draft.duration * 24),
        model: modeParam ? { checkpoint: '', lora: '', label: `旧作迁入 · ${modeParam.value}`, size: null, frames: Math.round(it.draft.duration * 24) } : null,
        ...(it.draft.renderMode ? { renderMode: it.draft.renderMode } : {}),
        versionCount: 1,
      };
      let takeIds: string[] = [];
      let clipsSkipped = 0;
      if (it.clips.length) {
        try {
          const res = await saveLegacyTakes(
            projectDir,
            project,
            shot,
            scene.id,
            episodeId,
            displayNo,
            it.draft,
            it.clips,
            { firstFrame: firstAsset, lastFrame: lastAsset, refs: refAssets },
            baseInput,
            it.contentKey,
            now,
          );
          takeIds = res.takeIds;
          clipsSkipped += res.skipped;
          takesAdded += res.takeIds.length;
        } catch (e) {
          warnings.push(`片段复制失败（${it.draft.boardTitle} · ${it.draft.title}）：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const rec: LegacyImportedRecord = {
        at: now,
        sourcePath: scan.sourcePath,
        sourceName: basename(scan.sourcePath),
        boardTitle: meta.boardTitle,
        shotNo: it.draft.shotNo,
        title: it.draft.title,
        sceneId: scene.id,
        shotId,
        takeIds,
        ...(firstAsset ? { firstFrameAssetId: firstAsset.id } : {}),
        refAssetIds: refAssets.map((a) => a.id),
      };
      ledger.imported[it.contentKey] = rec;
      imported.push({
        shotId,
        sceneId: scene.id,
        displayNo,
        boardTitle: meta.boardTitle,
        shotNo: it.draft.shotNo,
        title: it.draft.title,
        ...(firstAsset ? { firstFrameAssetId: firstAsset.id } : {}),
        refAssetIds: refAssets.map((a) => a.id),
        takeIds,
        clipsSkipped,
      });
    }
  }
  const overLimit = imported.filter((it) => (project.shots[it.shotId]?.duration ?? 0) > project.settings.maxShotSeconds).length;
  if (overLimit > 0) {
    warnings.push(`有 ${overLimit} 个旧作镜头的时长超过当前工程单镜上限（${project.settings.maxShotSeconds} 秒）；没有自动改时长，可在镜头里调整或拆分。`);
  }
  // All unclaimed items from this scan are persisted (deduped by content + id) for later claim/dismiss.
  let unclaimedStored = 0;
  const seenUnclaimed = new Set<string>();
  for (const draftU of scan.unclaimed) {
    const view = enrichUnclaimed(draftU, sourceDir, ledger);
    const dedupeKey = view.kind === 'unbound-file' ? `${view.kind}|${(view.filePath ?? '').toLowerCase()}` : view.kind === 'unbound-text' ? `${view.kind}|${view.label}` : [view.kind, view.filePath ?? '', view.label, view.reason].join('|');
    if (seenUnclaimed.has(dedupeKey)) continue;
    seenUnclaimed.add(dedupeKey);
    if (ledger.unclaimed[view.id]) continue;
    ledger.unclaimed[view.id] = view;
    unclaimedStored += 1;
  }
  saveLedger(projectDir, ledger);
  return {
    imported,
    skipped,
    sceneIds,
    assetsAdded: newAssets.length,
    takesAdded,
    unclaimedStored,
    project: store.activeProject!,
    path: store.activePath!,
    changes: committed.changes,
    warnings,
  };
}

export function legacyClaimUnclaimed(store: ProjectStore, id: string): { asset: Asset; ledger: LegacyLedgerView; project: Project; path: string } {
  const projectDir = store.projectDir();
  const active = store.activeProject;
  if (!projectDir || !active) throw new ApiError('no-project', '请先打开一个项目');
  const ledger = loadLedger(projectDir);
  const item = ledger.unclaimed[id];
  if (!item) throw new ApiError('not_found', '找不到这条待认领记录');
  if (item.status === 'imported') throw new ApiError('params', '这条已经在工程里了');
  if (!item.filePath) throw new ApiError('params', '这条待认领没有可引用的文件，可以直接移除');
  const abs = resolve(item.filePath);
  if (!existsSync(abs)) throw new ApiError('not_found', '原文件已不在（可能被移动或删除），无法认领');
  if (!legacyMediaKind(abs)) throw new ApiError('params', '这个文件不是支持的素材类型（图片 / 视频 / 音频 / 文本）');
  const assetCache = new Map<string, Asset>();
  const asset = ensureLinkedAsset(active, assetCache, abs, item.fileName || basename(abs));
  if (!asset) throw new ApiError('io', '无法引用这个文件');
  if (!active.assets[asset.id]) store.addAssets([asset]);
  item.status = 'imported';
  item.assetId = asset.id;
  item.importedAt = new Date().toISOString();
  ledger.unclaimed[id] = item;
  saveLedger(projectDir, ledger);
  return { asset: store.activeProject!.assets[asset.id] ?? asset, ledger: legacyLedgerView(projectDir), project: store.activeProject!, path: store.activePath! };
}

export function legacyDismissUnclaimed(store: ProjectStore, id: string): LegacyLedgerView {
  const projectDir = store.projectDir();
  if (!projectDir || !store.activeProject) throw new ApiError('no-project', '请先打开一个项目');
  const ledger = loadLedger(projectDir);
  if (!ledger.unclaimed[id]) throw new ApiError('not_found', '找不到这条待认领记录');
  delete ledger.unclaimed[id];
  saveLedger(projectDir, ledger);
  return legacyLedgerView(projectDir);
}

/** Native single-file picker for backup JSON (read-only selection; does not open or modify the file). */
export async function pickLegacyBackupFile(): Promise<string | null> {
  if (process.platform !== 'win32') throw new ApiError('picker', '当前系统不能打开本机文件选择框，请直接粘贴备份 JSON 的路径');
  const { execFile } = await import('node:child_process');
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
    '$d = New-Object System.Windows.Forms.OpenFileDialog',
    "$d.Title = '选择 TelaCanvas 旧作备份 JSON（只读扫描）'",
    "$d.Filter = 'TelaCanvas 画布备份 (*.json)|*.json|所有文件|*.*'",
    'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { @($d.FileName) | ConvertTo-Json -Compress }',
  ].join('; ');
  return new Promise((resolvePick, rejectPick) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`],
      { timeout: 300_000, windowsHide: false, maxBuffer: 256 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        if (error) {
          rejectPick(new ApiError('picker', '没能打开本机文件选择框，请直接粘贴备份 JSON 的路径'));
          return;
        }
        const text = String(stdout || '').trim();
        if (!text) {
          resolvePick(null);
          return;
        }
        try {
          const parsed = JSON.parse(text);
          resolvePick(Array.isArray(parsed) ? str(parsed[0]) || null : str(parsed) || null);
        } catch {
          resolvePick(text.split(/\r?\n/)[0]?.trim() || null);
        }
      },
    );
  });
}
