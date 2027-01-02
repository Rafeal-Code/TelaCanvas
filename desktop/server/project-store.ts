// One open project at a time. A project is a folder with canvas.json, runs/ and outputs/.
// The file carries its own `revision`; saves only bump it when nodes or edges really changed
// and refuse to overwrite a file somebody else edited in the meantime.

import { existsSync, readdirSync, readFileSync, statSync, watch, type FSWatcher, type Stats } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { createDocument, parseDocument } from '../core/graph';
import type { CanvasDocument } from '../core/graph';
import type { HostEvent, ProjectOpened, ProjectSummary } from '../core/contract';
import type { MediaRef } from '../core/media';
import { asciiSlug } from '../core/ids';
import { pathKey, readJson, stableJson, writeFileAtomic, writeJsonAtomic, type FileFingerprint } from './fsx';
import { logWarn } from './log';
import { RpcFailure, badRequest, notFound } from './rpc';
import { RunStore } from './run-store';
import { SettingsStore } from './settings';
import { windowsShell } from './shell';

export const CANVAS_FILE = 'canvas.json';
export const FIRST_REVISION = 1;
const WATCH_DEBOUNCE_MS = 400;
const MAX_LISTED = 40;

export interface OpenProject {
  dir: string;
  file: string;
  doc: CanvasDocument;
  revision: number;
  fp: FileFingerprint;
  runs: RunStore;
}

export interface SaveResult {
  revision: number;
  savedAt: string;
  dir: string;
  docId: string;
}

export interface ProjectStoreOptions {
  settings: SettingsStore;
  emit: (event: HostEvent) => void;
  /** Reason why the open project may not be switched right now, or null when it may. */
  canSwitch?: () => string | null;
  /** test seam: shows canvas.json in Explorer */
  reveal?: (file: string) => void;
  /** test seam: debounce for external canvas.json edits (default 400 ms) */
  watchDebounceMs?: number;
}

/** Revision stored inside canvas.json (parseDocument strips it, so it is read from the raw JSON). */
export function readRevision(raw: unknown): number {
  const value = (raw as { revision?: unknown } | null)?.revision;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : FIRST_REVISION;
}

function readRaw(file: string): unknown {
  const text = readFileSync(file, 'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
}

/** Full-precision mtime: two stats of an untouched file compare equal, our own writes do not. */
function fingerprintOf(file: string): FileFingerprint {
  const st = statSync(file);
  return { mtimeMs: st.mtimeMs, size: st.size };
}

function normaliseDir(dir: unknown): string {
  if (typeof dir !== 'string' || !isAbsolute(dir.trim())) throw badRequest('工程目录应该是完整的绝对路径');
  return resolve(dir.trim());
}

function summarize(dir: string): ProjectSummary | null {
  const file = join(dir, CANVAS_FILE);
  try {
    const st = statSync(file);
    if (!st.isFile()) return null;
    const raw = readJson<Record<string, unknown>>(file);
    if (!raw) return null;
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : basename(dir);
    return { dir, title, updatedAt: st.mtime.toISOString(), revision: readRevision(raw) };
  } catch {
    return null;
  }
}

/** Every media path a document refers to (sources, versions, posters). */
export function mediaPathsOf(doc: CanvasDocument): string[] {
  const out = new Set<string>();
  const add = (ref: MediaRef | null | undefined) => {
    if (!ref) return;
    if (ref.path) out.add(ref.path);
    if (ref.poster) out.add(ref.poster);
  };
  for (const node of doc.nodes) {
    add((node.data as { source?: MediaRef | null }).source);
    for (const v of node.data.versions) add(v.media);
  }
  return [...out];
}

export class ProjectStore {
  private current: OpenProject | null = null;
  private watcher: FSWatcher | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private readonly settings: SettingsStore;
  private readonly emit: (event: HostEvent) => void;
  private readonly canSwitch: () => string | null;
  private readonly revealImpl: (file: string) => void;
  private readonly debounceMs: number;

  constructor(opts: ProjectStoreOptions) {
    this.settings = opts.settings;
    this.emit = opts.emit;
    this.canSwitch = opts.canSwitch ?? (() => null);
    this.revealImpl = opts.reveal ?? ((file: string) => windowsShell.revealInExplorer(file));
    this.debounceMs = opts.watchDebounceMs ?? WATCH_DEBOUNCE_MS;
  }

  get open(): OpenProject | null {
    return this.current;
  }

  create(params: Record<string, unknown>): ProjectOpened {
    const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : '未命名画布';
    const projectsDir = this.settings.current.projectsDir;
    const parent = params.parentDir === undefined || params.parentDir === null ? resolve(projectsDir) : normaliseDir(params.parentDir);
    if (!existsSync(parent)) throw notFound('找不到存放工程的文件夹', parent);
    const base = asciiSlug(title, 'project');
    let dir = join(parent, base);
    for (let n = 2; existsSync(dir) && n < 1000; n++) dir = join(parent, `${base}-${n}`);
    const document = createDocument(title);
    writeJsonAtomic(join(dir, CANVAS_FILE), { ...document, revision: FIRST_REVISION });
    return this.openByDir(dir);
  }

  openProject(params: Record<string, unknown>): ProjectOpened {
    return this.openByDir(normaliseDir(params.dir));
  }

  private openByDir(dir: string): ProjectOpened {
    const file = join(dir, CANVAS_FILE);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw notFound('找不到这个工程文件夹', dir);
    if (!existsSync(file)) throw notFound('这个文件夹里没有 canvas.json，不是 TelaCanvas 工程', dir);
    const same = this.current?.dir.toLowerCase() === dir.toLowerCase();
    if (!same) {
      const reason = this.canSwitch();
      if (reason) throw new RpcFailure('conflict', reason);
    }
    let raw: unknown;
    let parsed: ReturnType<typeof parseDocument>;
    try {
      raw = readRaw(file);
      parsed = parseDocument(raw);
    } catch (err) {
      throw new RpcFailure('io', `canvas.json 读不出来，不是一个正常的画布文件：${basename(dir)}`, err instanceof Error ? err.message : String(err));
    }
    if (!parsed.ok) throw new RpcFailure('io', `canvas.json 的内容和画布格式对不上：${parsed.error}`, dir);

    const previous = this.current;
    this.stopWatcher();
    this.current = {
      dir,
      file,
      doc: parsed.doc,
      revision: readRevision(raw),
      fp: fingerprintOf(file),
      // reopening the same project keeps the live run store so an in-flight run stays visible
      runs: same && previous ? previous.runs : new RunStore(dir),
    };
    this.startWatcher();
    this.settings.rememberProject(dir);
    const cur = this.current;
    return { dir, title: cur.doc.title, doc: cur.doc, revision: cur.revision, runs: cur.runs.list() };
  }

  /**
   * The open project as the host holds it in memory. Reads no file, restarts no watcher, resumes
   * nothing: the way for the agent (or a page that only wants to look) to see what is open.
   */
  snapshot(): ProjectOpened {
    const cur = this.current;
    if (!cur) throw badRequest('还没有打开工程，先新建或打开一个');
    return { dir: cur.dir, title: cur.doc.title, doc: cur.doc, revision: cur.revision, runs: cur.runs.list() };
  }

  save(params: Record<string, unknown>): SaveResult {
    const cur = this.current;
    if (!cur) throw badRequest('还没有打开工程，先新建或打开一个');
    const expected = params.expectedRevision;
    if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) throw badRequest('缺少「expectedRevision」');
    const incoming = parseDocument(params.doc);
    if (!incoming.ok) throw badRequest(`画布内容格式不对：${incoming.error}`);
    // A save only ever lands in the project it was written for. A page or agent still holding
    // project A after the host moved on to B must never see A's nodes written into B's file.
    const claimed = params.dir;
    if (typeof claimed === 'string' && claimed.trim() && pathKey(resolve(claimed.trim())) !== pathKey(cur.dir)) {
      throw new RpcFailure(
        'project_mismatch',
        `画布服务现在打开的是「${cur.doc.title}」，这份画布属于另一个工程「${basename(claimed)}」，没有保存。请先打开原来的工程再保存。`,
        cur.dir,
      );
    }
    // Always compare against what is on disk right now, not against memory: the watcher may
    // not have delivered an external edit yet.
    let raw: unknown = null;
    let diskParsed: ReturnType<typeof parseDocument> = { ok: false, error: 'unreadable' };
    try {
      raw = readRaw(cur.file);
      diskParsed = parseDocument(raw);
    } catch {
      diskParsed = { ok: false, error: 'unreadable' };
    }
    const diskOk = diskParsed.ok;
    const diskRevision = diskOk ? readRevision(raw) : expected;
    if (diskOk && diskRevision !== expected) {
      throw new RpcFailure(
        'revision_conflict',
        `画布文件已经被别处改过了（文件里是第 ${diskRevision} 版，这里是第 ${expected} 版），请重新打开工程再保存`,
        cur.dir,
      );
    }
    if (incoming.doc.id !== cur.doc.id) {
      throw new RpcFailure(
        'project_mismatch',
        `这份画布（${incoming.doc.title}）不是当前打开的工程「${cur.doc.title}」，没有保存。请先打开原来的工程再保存。`,
        cur.dir,
      );
    }
    // A damaged file on disk is the one case we overwrite blindly: the renderer holds the last good copy.
    const graphChanged =
      !diskOk ||
      stableJson(incoming.doc.nodes) !== stableJson(diskParsed.ok ? diskParsed.doc.nodes : null) ||
      stableJson(incoming.doc.edges) !== stableJson(diskParsed.ok ? diskParsed.doc.edges : null);
    const revision = graphChanged ? diskRevision + 1 : diskRevision;
    const savedAt = new Date().toISOString();
    const outgoing = { ...incoming.doc, updatedAt: savedAt, revision };
    if (diskOk) {
      outgoing.id = diskParsed.ok ? diskParsed.doc.id : incoming.doc.id;
      outgoing.createdAt = diskParsed.ok ? diskParsed.doc.createdAt : incoming.doc.createdAt;
    }
    writeFileAtomic(cur.file, `${JSON.stringify(outgoing, null, 2)}\n`);
    cur.doc = incoming.doc;
    cur.revision = revision;
    cur.fp = fingerprintOf(cur.file);
    // The watcher skips our own write (same fingerprint), so this is the only way a page learns
    // that the agent (or another tab) saved: tell everyone the file is newer.
    this.emit({ event: 'project.changed', data: { dir: cur.dir, docId: cur.doc.id, revision } });
    return { revision, savedAt, dir: cur.dir, docId: cur.doc.id };
  }

  close(): void {
    this.stopWatcher();
    this.current = null;
  }

  /** Folders under projectsDir that hold a canvas.json, plus recently opened ones, newest first. */
  list(): ProjectSummary[] {
    const projectsDir = this.settings.current.projectsDir;
    const candidates: string[] = [];
    try {
      if (statSync(projectsDir).isDirectory()) {
        for (const name of readdirSync(projectsDir)) candidates.push(join(projectsDir, name));
      }
    } catch {
      /* no projects folder yet: the recent list still applies */
    }
    for (const recent of this.settings.current.recentProjects) if (isAbsolute(recent)) candidates.push(recent);
    const byKey = new Map<string, ProjectSummary>();
    for (const dir of candidates) {
      const key = pathKey(dir);
      if (byKey.has(key)) continue;
      const summary = summarize(dir);
      if (summary) byKey.set(key, summary);
    }
    return [...byKey.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_LISTED);
  }

  reveal(): void {
    const cur = this.current;
    if (!cur) throw badRequest('还没有打开工程');
    this.revealImpl(cur.file);
  }

  // -------------------------------------------------------------------------
  // External edits (debounced fs.watch on canvas.json)
  // -------------------------------------------------------------------------

  private startWatcher(): void {
    const cur = this.current;
    if (!cur) return;
    try {
      this.watcher = watch(cur.file, { persistent: false }, () => this.scheduleExternalCheck());
      this.watcher.on('error', () => this.stopWatcher());
    } catch {
      this.watcher = null;
    }
  }

  private stopWatcher(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.debounce) {
      clearTimeout(this.debounce);
      this.debounce = null;
    }
  }

  private scheduleExternalCheck(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      this.checkExternalChange();
    }, this.debounceMs);
  }

  private checkExternalChange(): void {
    const cur = this.current;
    if (!cur) return;
    let st: Stats;
    try {
      st = statSync(cur.file);
    } catch {
      return; // deleted or locked: keep what we have in memory
    }
    const fp = { mtimeMs: st.mtimeMs, size: st.size };
    if (fp.mtimeMs === cur.fp.mtimeMs && fp.size === cur.fp.size) return; // our own write
    let raw: unknown;
    try {
      raw = readRaw(cur.file);
    } catch {
      logWarn('project', 'canvas.json changed on disk but is not valid JSON; keeping the in-memory copy');
      return;
    }
    const parsed = parseDocument(raw);
    if (!parsed.ok) {
      logWarn('project', `canvas.json changed on disk but does not parse (${parsed.error}); keeping the in-memory copy`);
      return;
    }
    cur.doc = parsed.doc;
    cur.revision = readRevision(raw);
    cur.fp = fp;
    this.emit({ event: 'project.changed', data: { dir: cur.dir, docId: cur.doc.id, revision: cur.revision } });
  }
}
