// HostApp: everything the renderer can ask for, in one place. `handle(method, params)` maps an
// RPC name to its result; failures are RpcFailure (code + plain message) and become the
// `{ ok: false, error }` envelope in http.ts. HostApp also owns the event fan-out.

import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePlan } from '../core/contract';
import { RPC } from '../core/contract';
import type { AppSettings, Bootstrap, HostEvent, Json, PreflightResult, ProjectOpened, RunPlan } from '../core/contract';
import { recipeByParams } from '../core/studio-recipes';
import { fileExists, isAbsPath, safeBasename } from './fsx';
import { describeFfmpeg, MediaAllowlist, MediaService } from './media';
import { systemReport, applyModels } from './models';
import { systemStats } from './stats';
import { Engine, type Spawner } from './engine';
import { resolveTools } from './ffmpeg';
import { listLibrary } from './library';
import { logError, logInfo } from './log';
import { Pickers, type PickerRunner } from './pickers';
import { mediaPathsOf, ProjectStore } from './project-store';
import { Runner } from './runner';
import { asRecord, badRequest, optBoolean, optString, reqString, RpcFailure } from './rpc';
import { SettingsStore, settingsEvent } from './settings';
import { studioFindings } from './studio-findings';
import { windowsShell, type Shell } from './shell';
import type { FetchImpl } from './tela-client';

export const APP_VERSION_FALLBACK = '0.1.0';

export interface HostAppOptions {
  dataDir?: string;
  /** test seam: settings defaults (otherwise computed for this machine) */
  defaults?: AppSettings;
  fetchImpl?: FetchImpl;
  shell?: Shell;
  pickerRunner?: PickerRunner;
  spawnImpl?: Spawner;
  openUrl?: (url: string) => void;
  sleep?: (ms: number) => Promise<void>;
  pollSeconds?: () => number;
  unreachableLimitMs?: number;
  watchDebounceMs?: number;
}

/** Version from package.json (the bundle sits one folder below it, just like server/). */
export function readAppVersion(): string {
  try {
    const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : APP_VERSION_FALLBACK;
  } catch {
    return APP_VERSION_FALLBACK;
  }
}

/** One or two plain lines describing a Tela plan (mode, size, length, versions). */
export function describeTelaPlan(plan: Extract<RunPlan, { kind: 'tela' }>): string[] {
  const q = plan.params;
  const s = (v: Json | undefined): string => (typeof v === 'string' ? v : '');
  const n = (v: Json | undefined): number => (typeof v === 'number' ? v : 0);
  // A named Studio recipe reads better than its raw fields, so the mode line carries its name.
  const recipe = plan.task === 'image' || plan.task === 'video' ? recipeByParams(plan.task, q) : undefined;
  const withRecipe = (mode: string): string => (recipe ? `${mode} · ${recipe.name}` : mode);
  const lines: string[] = [];
  if (plan.task === 'video') {
    const sub = s(q.video_submode);
    const mode =
      sub === 'multiref'
        ? '多参考'
        : sub === 'fl2va'
          ? q.first_frame && q.last_frame
            ? '首尾帧生视频'
            : '首帧生视频'
          : sub === 'shots'
            ? `多镜头 · ${Array.isArray(q.shots) ? q.shots.length : 0} 个镜头`
            : sub === 'extend'
              ? '视频延长'
              : sub === 'dub'
                ? '视频配音'
                : sub === 'inpaint'
                  ? '视频局部重绘'
                  : q.ref_image
                    ? '图生视频'
                    : '文生视频';
    lines.push(withRecipe(mode), `${s(q.aspect) || '自动'} 画幅 · ${s(q.mp) || '默认'} 清晰度 · ${n(q.seconds) || 5} 秒`);
  } else if (plan.task === 'image') {
    lines.push(withRecipe(s(q.image_submode) === 'inpaint' ? '局部重绘' : '生图'), `${s(q.aspect)} 画幅 · ${s(q.megapixels)}`);
  } else if (plan.task === 'swap') {
    lines.push('替换人物', s(q.duration_mode) === 'full' ? '完整时长' : '预览 5 秒');
  } else {
    lines.push(`高清放大 · ${s(q.upscaler)} × ${n(q.scale) || 2}`);
  }
  if (plan.versions > 1) lines.push(`${plan.versions} 个版本`);
  return lines;
}

export class HostApp {
  readonly appVersion: string;
  readonly settings: SettingsStore;
  readonly allowlist = new MediaAllowlist();
  readonly engine: Engine;
  readonly projects: ProjectStore;
  readonly runner: Runner;
  readonly media: MediaService;
  readonly pickers: Pickers;
  readonly shell: Shell;
  private readonly events = new Set<(event: HostEvent) => void>();
  private sseListeners = 0;
  private closed = false;

  constructor(opts: HostAppOptions = {}) {
    this.appVersion = readAppVersion();
    this.shell = opts.shell ?? windowsShell;
    this.settings = new SettingsStore({ dataDir: opts.dataDir, defaults: opts.defaults });
    // The first project needs somewhere to live; an existing folder is never touched.
    try {
      mkdirSync(this.settings.current.projectsDir, { recursive: true });
    } catch {
      /* listed later as missing when the user creates a project */
    }
    this.pickers = new Pickers({ dataDir: this.settings.dir, run: opts.pickerRunner });
    const emit = (event: HostEvent) => this.emit(event);
    this.engine = new Engine({
      settings: this.settings,
      emit,
      listenerCount: () => this.sseListeners,
      fetchImpl: opts.fetchImpl,
      spawnImpl: opts.spawnImpl,
      openUrl: opts.openUrl,
      sleep: opts.sleep,
    });
    this.projects = new ProjectStore({
      settings: this.settings,
      emit,
      canSwitch: () => this.runner.switchBlocker(),
      reveal: (file) => this.shell.revealInExplorer(file),
      watchDebounceMs: opts.watchDebounceMs,
    });
    this.runner = new Runner({
      settings: this.settings,
      engine: this.engine,
      clientFactory: () => this.engine.createClient(),
      context: () => {
        const open = this.projects.open;
        return open ? { projectDir: open.dir, runs: open.runs, allowlist: this.allowlist } : null;
      },
      emit,
      sleep: opts.sleep,
      pollSeconds: opts.pollSeconds,
      unreachableLimitMs: opts.unreachableLimitMs,
      tools: () => resolveTools(this.settings.current.ffmpegPath),
    });
    this.engine.setActiveRunsProvider(() => this.runner.hasActive());
    this.media = new MediaService({
      tools: () => resolveTools(this.settings.current.ffmpegPath),
      currentProject: () => this.projects.open,
      allowlist: this.allowlist,
      pickers: this.pickers,
      shell: this.shell,
    });
    this.settings.onChange((settings) => this.emit(settingsEvent(settings)));
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  onEvent(fn: (event: HostEvent) => void): () => void {
    this.events.add(fn);
    return () => {
      this.events.delete(fn);
    };
  }

  emit(event: HostEvent): void {
    for (const fn of this.events) {
      try {
        fn(event);
      } catch (err) {
        logError('app', 'event listener failed', err);
      }
    }
  }

  /** Called by the HTTP layer whenever the number of SSE connections changes. */
  setSseListenerCount(n: number): void {
    this.sseListeners = Math.max(0, Math.floor(n));
    if (this.sseListeners > 0) void this.engine.refresh();
  }

  get listenerCount(): number {
    return this.sseListeners;
  }

  // -------------------------------------------------------------------------
  // RPC dispatch
  // -------------------------------------------------------------------------

  async handle(method: string, params: unknown): Promise<unknown> {
    try {
      return await this.dispatch(method, params);
    } catch (err) {
      if (!(err instanceof RpcFailure)) logError('app', `rpc ${method} failed`, err);
      throw err;
    }
  }

  private async dispatch(method: string, params: unknown): Promise<unknown> {
    const p = asRecord(params);
    switch (method) {
      // -- app / settings ---------------------------------------------------
      case RPC.appBootstrap:
        return this.bootstrap();
      case RPC.settingsSet:
        return { settings: this.settings.patch(p.patch) };

      // -- projects -----------------------------------------------------------
      case RPC.projectList:
        return { items: this.projects.list() };
      case RPC.projectCreate:
        return this.afterOpen(this.projects.create(p));
      case RPC.projectOpen:
        return this.afterOpen(this.projects.openProject(p));
      case RPC.projectSave:
        return this.projects.save(p);
      case RPC.projectClose: {
        const blocker = this.runner.switchBlocker();
        if (blocker) throw new RpcFailure('conflict', blocker);
        this.projects.close();
        return {};
      }
      case RPC.projectReveal:
        this.projects.reveal();
        return {};

      // -- dialogs ------------------------------------------------------------
      case RPC.dialogPickFiles: {
        const kinds = p.kinds;
        if (kinds !== undefined && (!Array.isArray(kinds) || kinds.some((k) => k !== 'image' && k !== 'video' && k !== 'audio'))) throw badRequest('「kinds」格式不对');
        return { paths: await this.pickers.pickFiles({ kinds: kinds as Array<'image' | 'video' | 'audio'> | undefined, multiple: optBoolean(p, 'multiple') }) };
      }
      case RPC.dialogPickFolder:
        return { path: await this.pickers.pickFolder({ title: optString(p, 'title') }) };

      // -- media ----------------------------------------------------------------
      case RPC.mediaImport: {
        if (!Array.isArray(p.paths)) throw badRequest('「paths」应该是一组路径');
        return { items: await this.media.import(p.paths as string[]) };
      }
      case RPC.mediaPoster:
        return { ref: await this.media.poster(reqString(p, 'path')) };
      case RPC.mediaExport: {
        const path = reqString(p, 'path');
        return { savedAs: await this.media.export(path, optString(p, 'suggestedName') ?? safeBasename(path)) };
      }
      case RPC.mediaReveal:
        this.media.reveal(reqString(p, 'path'));
        return {};
      case RPC.mediaOpen:
        this.media.open(reqString(p, 'path'));
        return {};

      // -- library --------------------------------------------------------------
      case RPC.libraryList:
        return listLibrary(p, { allowlist: this.allowlist });

      // -- engine -----------------------------------------------------------------
      case RPC.modelProgress: {
        const t = await this.engine.light();
        return {active:t.active || t.systemBusy || t.pending > 0, progressText:t.progressText};
      }
      case RPC.systemReport:
        return systemReport(this.engine.createClient());
      case RPC.systemStats:
        return systemStats();
      case RPC.modelApply:
        return applyModels(this.engine.createClient(), p, () => this.runner.hasActive());
      case RPC.engineStatus:
        return { status: await this.engine.getStatus(optBoolean(p, 'fresh') ?? false) };
      case RPC.engineStart:
        return { status: await this.engine.start() };
      case RPC.engineOpen:
        return this.engine.open();
      case RPC.engineReveal:
        return { dir: this.engine.reveal() };

      // -- runs ---------------------------------------------------------------------
      case RPC.nodePreflight:
        return this.preflight(p.plan);
      case RPC.runSubmit:
        return { run: this.runner.submit(p.plan) };
      case RPC.runList:
        return { runs: this.projects.open?.runs.list() ?? [] };
      case RPC.runRetryArchive:
        return { run: this.runner.retryArchive(reqString(p, 'runId')) };
      case RPC.runDiscard:
        this.runner.discard(reqString(p, 'runId'));
        return {};
      case RPC.runLinkTask:
        return { run: await this.runner.linkTask(reqString(p, 'runId'), reqString(p, 'taskId')) };

      default:
        throw badRequest(`未知的请求：${String(method).slice(0, 60)}`);
    }
  }

  private async bootstrap(): Promise<Bootstrap> {
    return {
      appVersion: this.appVersion,
      settings: this.settings.snapshot(),
      engine: await this.engine.getStatus(),
      ffmpeg: await describeFfmpeg(this.settings.current.ffmpegPath),
      pickers: process.platform === 'win32',
    };
  }

  /** Register the project's media for /media and continue unfinished runs. */
  private afterOpen(opened: ProjectOpened): ProjectOpened {
    const open = this.projects.open;
    if (open) {
      this.allowlist.clear();
      this.allowlist.addMany(this.settings.current.favorites?.map(item => item.path) ?? []);
      this.allowlist.addMany(mediaPathsOf(open.doc));
      for (const run of open.runs.list()) for (const v of run.versions) this.allowlist.addMany([v.media.path, v.media.poster]);
      this.runner.resume();
    }
    return opened;
  }

  /** What will happen if the user presses generate: blockers, warnings, a summary and the command. */
  private async preflight(planRaw: unknown): Promise<PreflightResult> {
    const parsed = parsePlan(planRaw);
    if (!parsed.ok) return { ready: false, blockers: [`生成方案格式不对：${parsed.error}`], warnings: [], summary: [], command: null };
    const plan = parsed.plan;
    const blockers: string[] = [];
    const warnings: string[] = [];
    const summary: string[] = [];
    let command: string | null = null;
    if (plan.kind === 'av') {
      const { checkAV } = await import('./av');
      blockers.push(...checkAV(plan, this.settings.current.studioDir));
      summary.push(plan.op === 'decodeAV' ? '连续解码 · '+plan.inputs.length+' 段' : 'H3 · '+plan.frames+' 帧 · 保存预览和潜变量');
      return {ready: !blockers.length, blockers, warnings, summary, command};
    }
    if (plan.kind === 'ffmpeg') {
      if (!(await describeFfmpeg(this.settings.current.ffmpegPath)).ok) blockers.push('这台电脑没有可用的 FFmpeg，无法处理视频');
      const inputs = plan.op === 'extractFrame' ? [plan.input] : plan.inputs;
      for (const input of inputs) if (!fileExists(input)) blockers.push(`素材文件找不到：${safeBasename(input)}`);
      if (plan.op === 'extractFrame') {
        summary.push(plan.position === 'first' ? '抽取首帧' : plan.position === 'last' ? '抽取尾帧' : `抽取第 ${plan.at} 秒的画面`, '输出一张 PNG 图片');
        const seek = plan.position === 'last' ? '-sseof -0.08' : `-ss ${plan.position === 'first' ? '0' : plan.at}`;
        command = `ffmpeg ${seek} -i "${plan.input}" -frames:v 1 -update 1 <输出>.png`;
      } else {
        summary.push(`拼接 ${plan.inputs.length} 段视频`, plan.normalizeAudio ? '统一音量（响度 -16 LUFS）' : '保留原音量', '输出一条 MP4 视频');
        if (plan.normalizeAudio) warnings.push('统一音量需要重新编码，会多花一点时间');
        command = `ffmpeg -i "第 1 段" -i "第 2 段" … concat=n=${plan.inputs.length} -c:v libx264 -crf 16 <输出>.mp4`;
      }
      return { ready: blockers.length === 0, blockers, warnings, summary, command };
    }
    const status = await this.engine.getStatus();
    if (status.state !== 'connected') blockers.push(`引擎还没准备好：${status.message}`);
    for (const u of plan.uploads) if (!fileExists(u.path)) blockers.push(`素材文件找不到：${safeBasename(u.path)}`);
    summary.push(...describeTelaPlan(plan));
    if (status.state === 'connected') {
      try {
        // Studio's preview only compiles the command and tolerates missing files, so the local
        // paths stand in for the uploaded ones: preflight uploads nothing.
        const client = this.engine.createClient();
        const local = new Map(plan.uploads.map((u) => [u.key, u.path] as const));
        const preview = await client.previewCmd(plan.task, client.resolvePlaceholders(plan.params, local));
        command = preview.cmdDisplay;
        if (!preview.ready) blockers.push(...preview.reasons);
        const recipe = plan.task === 'image' || plan.task === 'video' ? recipeByParams(plan.task, plan.params) : undefined;
        const found = studioFindings(preview, recipe, blockers);
        blockers.push(...found.blockers);
        warnings.push(...found.warnings);
      } catch (err) {
        warnings.push(`暂时没法向引擎确认参数：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { ready: blockers.length === 0, blockers, warnings, summary, command };
  }

  // -------------------------------------------------------------------------
  // /media support and lifecycle
  // -------------------------------------------------------------------------

  /** Resolve a path for the /media endpoint: only allowlisted, existing files. */
  mediaFile(path: string): { allowed: false; reason: 'forbidden' | 'missing' } | { allowed: true; file: string; size: number } {
    if (typeof path !== 'string' || !isAbsPath(path) || !this.allowlist.has(path)) return { allowed: false, reason: 'forbidden' };
    try {
      const st = statSync(path);
      return st.isFile() && st.size > 0 ? { allowed: true, file: path, size: st.size } : { allowed: false, reason: 'missing' };
    } catch {
      return { allowed: false, reason: 'missing' };
    }
  }

  /** Open a project by folder at start-up (`--project=`); failures are logged, never fatal. */
  openAtStart(dir: string): void {
    try {
      this.afterOpen(this.projects.openProject({ dir }));
      logInfo('app', `opened project ${dir}`);
    } catch (err) {
      logError('app', `could not open --project ${dir}`, err);
    }
  }

  startEnginePolling(): void {
    this.engine.startPolling();
  }

  async shutdown(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.runner.shutdown();
    this.engine.shutdown();
    this.projects.close();
  }
}
