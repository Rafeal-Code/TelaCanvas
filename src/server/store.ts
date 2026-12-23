// ProjectStore: every way a project file gets created, opened, committed, replaced or rolled back.
// project.json is the source of truth (atomic writes); script.md is a regenerated mirror; snapshots
// are full copies under snapshots/.
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { applyOps, OpError, remapUnknownIdsWithMap, applyIdAliases } from '../core/ops';
import { createProject, defaultSettings } from '../core/defaults';
import { SCHEMA_VERSION, MAX_SHOT_SECONDS, MIN_SHOT_SECONDS } from '../core/types';
import { toScriptMarkdown } from '../core/markdown';
import { newId } from '../core/ids';
import { isRenderMode, normalizeRefItems } from '../core/refs';
import type { Asset, Custom, Episode, Project, Scene } from '../core/types';
import type { Paths } from './env';
import { ApiError, asciiSlug, displayPath, ensureDir, readJson, stamp, writeJsonAtomic } from './env';
import { assetAbsolutePath, kindOf } from './assets';
import { withFileLockSync } from './fileLock';
import { checkSelectedTakeRefs, loadRenderTakes } from './render';

export interface ProjectListItem {
  name: string;
  path: string;
  title: string;
  updatedAt: string;
  revision: number;
  episodes: number;
  scenes: number;
}

export interface SnapshotInfo {
  id: string;
  note: string;
  savedAt: string;
  revision: number;
  bytes: number;
}

export interface OpenResult {
  project: Project;
  path: string;
}

export interface CommitResult extends OpenResult {
  changes: string[];
  /** values that were dropped because they are not an existing id (refs / cast / frames) */
  warnings: string[];
  /** only for remapped commits: invented id → the id it was saved under */
  ids?: Record<string, string>;
  /** only when a shot was split in the batch: first-half id → the new second-half id */
  splits?: Record<string, string>;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strList = (v: unknown): string[] => arr(v).map((x) => str(x)).filter(Boolean);
const optStr = (v: unknown): string | undefined => (v == null ? undefined : str(v));
const optNum = (v: unknown): number | undefined => (v == null ? undefined : num(v));
/** mtime + size stamp of a file; empty when it cannot be read. */
function fileStamp(file: string): string {
  try {
    const st = statSync(file);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '';
  }
}

const SHOT_STATUSES = ['draft', 'ready', 'generating', 'done', 'rework'] as const;
const ASSET_KINDS = ['image', 'video', 'audio', 'text'] as const;
const SETTINGS = ['内', '外', '内外'] as const;

/** Turn anything JSON-ish into a safe Project; throws when the shape is hopeless. */
export function normalizeProject(value: unknown): Project {
  const raw = obj(value);
  if (raw.schema !== undefined && raw.schema !== SCHEMA_VERSION) {
    throw new ApiError('params', `不支持的工程格式（schema ${String(raw.schema)}，需要 ${SCHEMA_VERSION}）`);
  }
  const now = new Date().toISOString();
  const project: Project = {
    schema: SCHEMA_VERSION,
    id: str(raw.id) || newId('project'),
    title: str(raw.title, '未命名'),
    createdAt: str(raw.createdAt, now),
    updatedAt: str(raw.updatedAt, now),
    revision: Math.max(0, Math.round(num(raw.revision))),
    logline: str(raw.logline),
    genre: str(raw.genre),
    format: str(raw.format, '短剧'),
    settings: { ...defaultSettings(), ...cleanSettings(raw.settings) },
    characters: {},
    locations: {},
    assets: {},
    scenes: {},
    shots: {},
    episodes: [],
  };

  for (const [id, c] of Object.entries(obj(raw.characters))) {
    const character = obj(c);
    project.characters[id] = {
      id,
      name: str(character.name, '未命名'),
      aliases: strList(character.aliases),
      look: str(character.look),
      wardrobe: str(character.wardrobe),
      personality: str(character.personality),
      voice: str(character.voice),
      refs: strList(character.refs),
    };
  }
  for (const [id, l] of Object.entries(obj(raw.locations))) {
    const location = obj(l);
    project.locations[id] = {
      id,
      name: str(location.name, '未命名'),
      look: str(location.look),
      mood: str(location.mood),
      refs: strList(location.refs),
    };
  }
  for (const [id, a] of Object.entries(obj(raw.assets))) {
    const asset = obj(a);
    const file = str(asset.file);
    const kind = ASSET_KINDS.includes(asset.kind as Asset['kind']) ? (asset.kind as Asset['kind']) : 'image';
    // direct references keep an absolute original path with a supported extension; copied assets stay project-relative
    const linked = asset.linked === true && isAbsolute(file) && kindOf(file) === kind;
    project.assets[id] = {
      id,
      file,
      name: str(asset.name, id),
      kind,
      label: str(asset.label),
      tags: strList(asset.tags),
      bytes: Math.max(0, Math.round(num(asset.bytes))),
      width: optNum(asset.width),
      height: optNum(asset.height),
      duration: optNum(asset.duration),
      text: optStr(asset.text),
      // Round 18: optional provenance for first frames taken from another shot's take tail
      ...(optStr(asset.sourceShotId) ? { sourceShotId: optStr(asset.sourceShotId) } : {}),
      ...(optStr(asset.sourceTakeId) ? { sourceTakeId: optStr(asset.sourceTakeId) } : {}),
      ...(linked ? { linked: true } : {}),
    };
  }
  for (const [id, s] of Object.entries(obj(raw.shots))) {
    const shot = obj(s);
    project.shots[id] = {
      id,
      sceneId: str(shot.sceneId),
      duration: Math.max(MIN_SHOT_SECONDS, Math.min(MAX_SHOT_SECONDS, num(shot.duration, 5))),
      size: str(shot.size),
      angle: str(shot.angle),
      movement: str(shot.movement),
      visual: str(shot.visual),
      dialogue: str(shot.dialogue),
      dialogueBlockId: optStr(shot.dialogueBlockId),
      sfx: str(shot.sfx),
      music: str(shot.music),
      transition: str(shot.transition),
      prompt: str(shot.prompt),
      negative: str(shot.negative),
      refs: strList(shot.refs),
      // Round 19: ordered ordinary reference images (only existing image assets survive reload)
      ...(() => {
        const items = normalizeRefItems(shot.refItems).filter((it) => project.assets[it.assetId]?.kind === 'image');
        return items.length ? { refItems: items } : {};
      })(),
      ...(isRenderMode(shot.renderMode) ? { renderMode: shot.renderMode } : {}),
      ...(shot.audioMode === 'generate' || shot.audioMode === 'none' ? { audioMode: shot.audioMode } : {}),
      firstFrame: optStr(shot.firstFrame),
      lastFrame: optStr(shot.lastFrame),
      // Round 14: optional; old projects without it still open. Validity is checked against the
      // take ledger + original files by ProjectStore (sanitize / snapshot / restore).
      ...(str(shot.selectedTakeId).trim() ? { selectedTakeId: str(shot.selectedTakeId).trim() } : {}),
      status: SHOT_STATUSES.includes(shot.status as Project['shots'][string]['status'])
        ? (shot.status as Project['shots'][string]['status'])
        : 'draft',
      notes: str(shot.notes),
    };
  }
  for (const [id, s] of Object.entries(obj(raw.scenes))) {
    const scene = obj(s);
    project.scenes[id] = {
      id,
      title: str(scene.title),
      setting: SETTINGS.includes(scene.setting as Scene['setting']) ? (scene.setting as Scene['setting']) : '内',
      locationId: optStr(scene.locationId),
      locationText: str(scene.locationText),
      time: str(scene.time, '日') || '日',
      tag: str(scene.tag),
      synopsis: str(scene.synopsis),
      cast: strList(scene.cast),
      // optional in the type: keep it absent rather than storing an empty list on every scene
      ...(arr(scene.refs).length ? { refs: strList(scene.refs) } : {}),
      blocks: arr(scene.blocks).map((b) => {
        const block = obj(b);
        return {
          id: str(block.id) || newId('block'),
          type: str(block.type, 'action') || 'action',
          text: str(block.text),
          speaker: optStr(block.speaker),
          speakerLabel: optStr(block.speakerLabel),
          aside: optStr(block.aside),
          note: optStr(block.note),
        };
      }),
      shots: strList(scene.shots),
    };
  }
  for (const e of arr(raw.episodes)) {
    const episode = obj(e);
    const layoutRaw = obj(episode.layout);
    const nodes: Episode['layout']['nodes'] = {};
    for (const [nodeId, box] of Object.entries(obj(layoutRaw.nodes))) {
      const b = obj(box);
      nodes[nodeId] = {
        x: num(b.x),
        y: num(b.y),
        w: optNum(b.w),
        h: optNum(b.h),
        text: optStr(b.text),
        sceneId: optStr(b.sceneId),
      };
    }
    const viewportRaw = obj(layoutRaw.viewport);
    project.episodes.push({
      id: str(episode.id) || newId('episode'),
      title: str(episode.title, '未命名'),
      synopsis: str(episode.synopsis),
      hook: str(episode.hook),
      scenes: strList(episode.scenes),
      layout: {
        nodes,
        viewport: {
          x: num(viewportRaw.x, 60),
          y: num(viewportRaw.y, 40),
          zoom: Math.max(0.1, Math.min(4, num(viewportRaw.zoom, 1))),
        },
      },
    });
  }
  if (!project.episodes.length) {
    throw new ApiError('params', '工程里没有任何集（episodes）——不是有效的 StoryDesk 工程');
  }
  return project;
}

function cleanSettings(value: unknown): Partial<Project['settings']> {
  const raw = obj(value);
  const out: Partial<Project['settings']> = {};
  if (raw.presetId != null) out.presetId = str(raw.presetId);
  if (raw.maxShotSeconds != null) out.maxShotSeconds = Math.max(MIN_SHOT_SECONDS, Math.min(MAX_SHOT_SECONDS, num(raw.maxShotSeconds, 5)));
  if (raw.speechRate != null) out.speechRate = Math.max(1, Math.min(12, num(raw.speechRate, 4)));
  if (raw.padSeconds != null) out.padSeconds = Math.max(0, Math.min(5, num(raw.padSeconds)));
  if (raw.targetSeconds != null) out.targetSeconds = Math.max(0, num(raw.targetSeconds));
  if (raw.aspect != null) out.aspect = str(raw.aspect);
  return out;
}

/** Accept either a folder or a direct path to project.json. */
export function projectFileOf(path: string): string {
  const abs = resolve(path.trim());
  return basename(abs).toLowerCase() === 'project.json' ? abs : join(abs, 'project.json');
}

export function isAbsolutePath(path: string): boolean {
  return isAbsolute(path);
}

/**
 * Round 14: drop selectedTakeId values that no longer point to an archived take of the same shot
 * with an existing original file (e.g. a hand-edited project.json or a take file removed outside).
 * Returns the dropped `shotId:takeId` entries so callers/tests can report them if needed.
 */
export function sanitizeSelectedTakes(project: Project, projectDir: string): string[] {
  const problems = checkSelectedTakeRefs(project, projectDir);
  for (const p of problems) {
    const shot = project.shots[p.shotId];
    if (shot && shot.selectedTakeId === p.takeId) delete shot.selectedTakeId;
  }
  return problems.map((p) => `${p.shotId}:${p.takeId}`);
}

export class ProjectStore {
  private activePathValue: string | null = null;
  private activeProjectValue: Project | null = null;
  /** mtime of project.json as this process last wrote it; anything newer on disk came from another process */
  private diskStamp = '';
  /** ids the agent invented for the active project → the real ids they were saved under */
  private idAliases = new Map<string, string>();

  constructor(
    paths: Paths,
    private readonly getProjectsRoot: () => string,
    private readonly getCustom: () => Custom,
    private readonly onActive: (path: string | null) => void = () => {},
    /** Round 14: app-level validation (e.g. select_take must point at this shot's archived take) */
    private readonly validateOps?: (project: Project, ops: unknown[], projectDir: string) => void,
  ) {}

  get activePath(): string | null {
    return this.activePathValue;
  }

  get activeProject(): Project | null {
    return this.activeProjectValue;
  }

  get custom(): Custom {
    return this.getCustom();
  }

  /** Folder that holds the active project.json (assets/, exports/, snapshots/ live beside it). */
  projectDir(): string | null {
    return this.activePathValue ? dirname(this.activePathValue) : null;
  }

  /** Resolve an asset id to an absolute file path for exports and agent answers. */
  assetAbsolutePath(id: string): string | null {
    const asset = this.activeProjectValue?.assets[id];
    if (!asset || !this.activePathValue) return null;
    return assetAbsolutePath(dirname(this.activePathValue), asset);
  }

  list(): ProjectListItem[] {
    const root = this.getProjectsRoot();
    const items: ProjectListItem[] = [];
    let entries: string[] = [];
    try {
      entries = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
    for (const name of entries) {
      const file = join(root, name, 'project.json');
      if (!existsSync(file)) continue;
      const data = readJson<Record<string, unknown>>(file);
      if (!data) continue;
      const episodes = arr(data.episodes);
      let scenes = 0;
      for (const e of episodes) scenes += arr(obj(e).scenes).length;
      items.push({
        name,
        path: displayPath(file),
        title: str(data.title, name),
        updatedAt: str(data.updatedAt) || new Date(statSync(file).mtimeMs).toISOString(),
        revision: Math.round(num(data.revision)),
        episodes: episodes.length,
        scenes,
      });
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  create(name: string, title?: string): OpenResult {
    const root = this.getProjectsRoot();
    ensureDir(root);
    const fallback = `${stamp()}-${newId('project').slice(-4)}`;
    const folder = asciiSlug(name, fallback);
    let attempt = folder;
    let n = 2;
    while (existsSync(join(root, attempt))) attempt = `${folder}-${n++}`;
    const dir = join(root, attempt);
    ensureDir(dir);
    const project = createProject(title?.trim() || name.trim() || '未命名');
    this.setActive(project, join(dir, 'project.json'));
    return { project, path: this.activePathValue! };
  }

  /** Open a project.json (or its folder) and make it active. */
  open(path: string): OpenResult {
    const file = projectFileOf(path);
    const data = readJson<unknown>(file);
    if (!data) throw new ApiError('not_found', `打不开工程文件：${file}`);
    const project = normalizeProject(data);
    sanitizeSelectedTakes(project, dirname(file));
    this.setActive(project, file);
    // echo the real (long) active path — a caller may have passed an 8.3 short form
    return { project, path: this.activePathValue! };
  }

  /** Re-read the active project from disk (another panel may have written it). */
  load(): OpenResult {
    if (!this.activePathValue) throw new ApiError('no-project', '请先打开一个项目');
    return this.open(this.activePathValue);
  }

  /** Load a project.json from anywhere the user picked — no copying, it stays where it is. */
  importFile(path: string): OpenResult {
    return this.open(path);
  }

  /**
   * Replace the whole project (undo / redo / sample loads). Minimal shape validation, revision bumped
   * so watching panels notice. `expectedRevision` guards against stale writes.
   */
  replace(value: unknown, expectedRevision?: number): OpenResult {
    if (!this.activePathValue) throw new ApiError('no-project', '请先打开一个项目');
    const file = this.activePathValue;
    return withFileLockSync(`${file}.lock`, () => {
      this.refreshFromDisk(file);
      const current = this.activeProjectValue!;
      if (expectedRevision !== undefined && Math.round(num(expectedRevision, -1)) !== current.revision) {
        throw new ApiError(
          'conflict',
          `版本冲突：另一个窗口/进程已经保存到第 ${current.revision} 版（你基于第 ${expectedRevision} 版）。这一步没有写入，也没有覆盖对方，请核对最新内容后再改。`,
        );
      }
      const project = normalizeProject(value);
      sanitizeSelectedTakes(project, dirname(file));
      project.revision = current.revision + 1;
      project.updatedAt = new Date().toISOString();
      this.setActive(project, file);
      return { project, path: file };
    });
  }

  /** Apply operations to the active project and persist. `remap` rewrites AI-invented ids first. */
  commit(ops: unknown[], opts: { remap?: boolean; expectedRevision?: number } = {}): CommitResult {
    if (!this.activePathValue || !this.activeProjectValue) {
      throw new ApiError('no-project', '请先打开一个项目（open_board）；还没有工程时，请让用户在面板里点「新建工程」');
    }
    if (!Array.isArray(ops)) throw new OpError('操作列表必须是数组', -1);
    const file = this.activePathValue;
    return withFileLockSync(`${file}.lock`, () => {
      // inside the lock the on-disk copy is authoritative: re-read before validating/applying
      this.refreshFromDisk(file);
      const current = this.activeProjectValue!;
      if (opts.expectedRevision !== undefined) {
        const expected = Math.round(num(opts.expectedRevision, -1));
        if (expected !== current.revision) {
          throw new ApiError(
            'conflict',
            `版本冲突：另一个窗口/进程已经保存到第 ${current.revision} 版（你基于第 ${expected} 版）。这一步没有写入，也没有覆盖对方，请核对最新内容后再改。`,
          );
        }
      }
      const custom = this.getCustom();
      let prepared = ops;
      let ids: Record<string, string> | undefined;
      if (opts.remap) {
        const remapped = remapUnknownIdsWithMap(current, applyIdAliases(ops, this.idAliases));
        prepared = remapped.ops;
        ids = remapped.ids;
        for (const [invented, real] of Object.entries(ids)) this.idAliases.set(invented, real);
      }
      this.validateOps?.(current, prepared, dirname(file));
      const { project, changes, warnings, splits } = applyOps(current, prepared, {
        blockTypes: custom.blockTypes,
        presets: custom.presets,
      });
      // Round 14 safety net for direct store callers: a selection must still resolve to an archived
      // take of the same shot with an existing original before this commit is persisted.
      if (Object.values(project.shots).some((s) => !!s.selectedTakeId)) {
        const problems = checkSelectedTakeRefs(project, dirname(file));
        if (problems.length) throw new ApiError('params', `选版失败：${problems[0].message}`);
      }
      this.setActive(project, file);
      return { project, path: file, changes, warnings, ...(ids ? { ids } : {}), ...(splits ? { splits } : {}) };
    });
  }

  /** Assets have no op (their bytes live on disk); the record is added directly and saved. */
  addAsset(asset: Asset): OpenResult {
    return this.addAssets([asset]);
  }

  /** Batch form of addAsset — one save, one revision bump for any number of files. */
  addAssets(assets: Asset[]): OpenResult {
    if (!this.activePathValue || !this.activeProjectValue) throw new ApiError('no-project', '请先打开一个项目');
    if (!assets.length) return { project: this.activeProjectValue, path: this.activePathValue };
    const file = this.activePathValue;
    return withFileLockSync(`${file}.lock`, () => {
      this.refreshFromDisk(file);
      const project = structuredClone(this.activeProjectValue!);
      for (const asset of assets) project.assets[asset.id] = asset;
      project.updatedAt = new Date().toISOString();
      project.revision += 1;
      this.setActive(project, file);
      return { project, path: file };
    });
  }

  /** Replace existing asset records in place (e.g. a linked asset copied into the project), one save. */
  updateAssets(assets: Asset[]): OpenResult {
    if (!this.activePathValue || !this.activeProjectValue) throw new ApiError('no-project', '请先打开一个项目');
    if (!assets.length) return { project: this.activeProjectValue, path: this.activePathValue };
    const file = this.activePathValue;
    return withFileLockSync(`${file}.lock`, () => {
      this.refreshFromDisk(file);
      const project = structuredClone(this.activeProjectValue!);
      for (const asset of assets) {
        if (project.assets[asset.id]) project.assets[asset.id] = asset;
      }
      project.updatedAt = new Date().toISOString();
      project.revision += 1;
      this.setActive(project, file);
      return { project, path: file };
    });
  }

  /** Drop the active project without writing (used when its folder is deleted). */
  forgetActive(): void {
    this.activePathValue = null;
    this.activeProjectValue = null;
    this.onActive(null);
  }

  setActive(project: Project, path: string): void {
    // the active path is kept in its real (long) form so users never see Windows 8.3 short
    // names like TRAEWO~1 — every echo (open / check / list) then shows the same real path.
    // The *directory* is resolved because project.json itself may not exist yet (create).
    const file = resolve(path);
    const real = resolve(displayPath(dirname(file)), basename(file));
    if (this.activePathValue !== real) this.idAliases.clear();
    this.activeProjectValue = project;
    this.activePathValue = real;
    writeJsonAtomic(this.activePathValue, project);
    this.diskStamp = fileStamp(this.activePathValue);
    this.writeMirror();
    this.onActive(this.activePathValue);
  }

  /**
   * Adopt the on-disk copy when another process (a second ZCode session, the panel's web mode)
   * has written since our last save. Every change is written at once, so a newer file is always
   * ahead of memory; an unreadable or half-replaced file is simply left alone until the next check.
   */
  refreshIfStale(): boolean {
    if (!this.activePathValue || !this.activeProjectValue) return false;
    const stamp = fileStamp(this.activePathValue);
    if (!stamp || stamp === this.diskStamp) return false;
    const disk = readJson<unknown>(this.activePathValue);
    if (!disk) return false;
    this.activeProjectValue = normalizeProject(disk);
    this.diskStamp = fileStamp(this.activePathValue);
    return true;
  }

  /** Round 12: re-read the project file unconditionally (call only while holding the file lock). */
  private refreshFromDisk(file: string): void {
    const disk = readJson<unknown>(file);
    if (!disk) {
      this.diskStamp = fileStamp(file);
      return;
    }
    const project = normalizeProject(disk);
    sanitizeSelectedTakes(project, dirname(file));
    this.activeProjectValue = project;
    this.diskStamp = fileStamp(file);
  }

  /** Regenerate the human-readable script.md mirror next to project.json. */
  writeMirror(): void {
    if (!this.activePathValue || !this.activeProjectValue) return;
    const project = this.activeProjectValue;
    const text = toScriptMarkdown(project, project.episodes, this.getCustom().blockTypes);
    const file = join(dirname(this.activePathValue), 'script.md');
    ensureDir(dirname(file));
    writeFileSync(file, text, 'utf8');
  }

  // ---------------------------------------------------------------------------
  // Snapshots
  // ---------------------------------------------------------------------------

  private snapshotsDir(): string {
    return join(dirname(this.activePathValue!), 'snapshots');
  }

  createSnapshot(note?: string): SnapshotInfo {
    if (!this.activePathValue || !this.activeProjectValue) throw new ApiError('no-project', '请先打开一个项目');
    const id = `${stamp()}-${asciiSlug(note ?? '手动快照', 'snapshot')}-${newId('asset').slice(-4)}`;
    const dir = dirname(this.activePathValue);
    const takes = loadRenderTakes(dir);
    // Round 14: check file references before snapshotting; store the take ledger copy with it
    const problems = checkSelectedTakeRefs(this.activeProjectValue, dir, takes);
    if (problems.length) {
      throw new ApiError('params', `快照前检查文件引用未通过：${problems[0].message}；没有创建快照`);
    }
    const file = join(this.snapshotsDir(), `${id}.json`);
    const payload = {
      savedAt: new Date().toISOString(),
      note: note ?? '',
      revision: this.activeProjectValue.revision,
      project: this.activeProjectValue,
      takes,
    };
    writeJsonAtomic(file, payload);
    return { id, note: note ?? '', savedAt: payload.savedAt, revision: payload.revision, bytes: statSync(file).size };
  }

  listSnapshots(): SnapshotInfo[] {
    if (!this.activePathValue) return [];
    const dir = this.snapshotsDir();
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.json'));
    } catch {
      return [];
    }
    const out: SnapshotInfo[] = [];
    for (const name of names) {
      const file = join(dir, name);
      const data = readJson<Record<string, unknown>>(file);
      if (!data) continue;
      out.push({
        id: name.slice(0, -'.json'.length),
        note: str(data.note),
        savedAt: str(data.savedAt),
        revision: Math.round(num(data.revision)),
        bytes: statSync(file).size,
      });
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt) || b.id.localeCompare(a.id));
  }

  restoreSnapshot(id: string): OpenResult {
    if (!this.activePathValue) throw new ApiError('no-project', '请先打开一个项目');
    const safe = basename(id);
    const file = join(this.snapshotsDir(), `${safe}.json`);
    const data = readJson<Record<string, unknown>>(file);
    if (!data) throw new ApiError('not_found', `找不到快照：${id}`);
    const activeFile = this.activePathValue;
    const projectDir = dirname(activeFile);
    const snapshotProject = normalizeProject(data.project);
    // Round 14: verify the snapshot's selected-take references before touching anything. A snapshot
    // from before this field (or an old snapshots/*.json without a takes copy) restores normally;
    // a snapshot whose selected original is gone is refused without changing or deleting files.
    const problems = checkSelectedTakeRefs(snapshotProject, projectDir);
    if (problems.length) {
      throw new ApiError('params', `恢复前检查文件引用未通过：${problems[0].message}；当前工程没有改动，也没有删除任何文件`);
    }
    return withFileLockSync(`${activeFile}.lock`, () => {
      this.refreshFromDisk(activeFile);
      const current = this.activeProjectValue!;
      const project = structuredClone(snapshotProject);
      project.revision = current.revision + 1;
      project.updatedAt = new Date().toISOString();
      this.setActive(project, activeFile);
      return { project, path: activeFile };
    });
  }
}
