// The one-click install: precheck → engine package → Studio package → Python environment →
// launch Studio → let Studio fix its CUDA/FFmpeg runtime → base models → verify. Every step
// looks at what is already on disk before doing anything, so a run that was interrupted (host
// closed, network gone, user cancel) continues where it stopped instead of starting over.
// Nothing here touches an existing install's files, and the only processes it ever ends are
// the ones it started itself (by handle, never by image name).

import type { ChildProcess } from 'node:child_process';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { HostEvent, SetupRequest, SetupRun, SetupStep } from '../core/contract';
import { logWarn } from './log';
import { conflict, RpcFailure } from './rpc';
import { writeJsonAtomic, readJson, nowIso, sleep } from './fsx';
import type { Engine, Spawner } from './engine';
import type { SettingsStore } from './settings';
import { describeInstall, planInstallDir, hardwareReport, judgeHardware, MIN_FREE_GB, freeGbOf, type PathExists, type RunProcess } from './tela-setup';
import { systemReport } from './models';
import { StudioBusy, TelaUnreachable, scrubStudioText, type SystemTask } from './tela-client';
import { candidateUrls, DownloadError, downloadFile, type DownloadFetch } from './download';
import { extractZip, readZipEntries, singleTopFolder, ZipError } from './zip';

export const ENGINE_REPO = 'sfumato-ai/tela';
export const STUDIO_REPO = 'panxxpan/Tela-H3-Studio';
/** The canvas works with Studio 0.5.x (see isCompatibleStudioVersion); a newer major is not picked blindly. */
const STUDIO_TAG = /^v?0\.5\.\d+$/;
/** What bootstrap.ps1 installs before it starts Studio. */
const STUDIO_DEPS = ['fastapi', 'uvicorn', 'python-multipart', 'requests', 'pillow>=10.0.0'];
const PIP_MIRROR = 'https://pypi.tuna.tsinghua.edu.cn/simple';
const PIP_IMPORT_CHECK = 'import fastapi, uvicorn, multipart, requests, PIL';
const TASK_POLL_MS = 2_000;
const ENVFIX_TIMEOUT_MS = 30 * 60_000;
const MODELS_TIMEOUT_MS = 24 * 60 * 60_000;
const VENV_TIMEOUT_MS = 5 * 60_000;
const PIP_TIMEOUT_MS = 30 * 60_000;
const BOOTSTRAP_TIMEOUT_MS = 25 * 60_000;

const STEPS: SetupStep[] = ['precheck', 'engine', 'studio', 'python', 'launch', 'envfix', 'models', 'verify'];
/** Where each step starts, in percent of the whole run. */
const STEP_START: Record<SetupStep, number> = { precheck: 0, engine: 3, studio: 35, python: 40, launch: 50, envfix: 55, models: 60, verify: 97 };

export interface ReleaseAsset {
  name: string;
  size: number;
  url: string;
  /** Hex sha256 from the release, when it published one. */
  sha256: string | null;
}

export interface ResolvedRelease {
  tag: string;
  asset: ReleaseAsset;
}

/** Why a step stopped, in plain words; `detail` carries the log tail when there is one. */
export class SetupStepError extends Error {
  constructor(message: string, readonly detail: string | null = null) {
    super(message);
    this.name = 'SetupStepError';
  }
}

// ---------------------------------------------------------------------------
// Release metadata
// ---------------------------------------------------------------------------

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function semver(tag: string): number[] {
  return tag.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10)).map((n) => (Number.isFinite(n) ? n : 0));
}

function byNewest(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const va = semver(str(a.tag_name));
  const vb = semver(str(b.tag_name));
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const d = (vb[i] ?? 0) - (va[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

function assetOf(release: Record<string, unknown>, asset: Record<string, unknown>, repo: string, githubBase: string): ReleaseAsset {
  const name = str(asset.name);
  const tag = str(release.tag_name);
  const digest = str(asset.digest).replace(/^sha256:/i, '');
  const browser = str(asset.browser_download_url);
  return {
    name,
    size: Number(asset.size) || 0,
    url: browser.startsWith('https://github.com/') ? browser : `${githubBase}/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`,
    sha256: /^[0-9a-f]{64}$/i.test(digest) ? digest.toLowerCase() : null,
  };
}

/**
 * The tela package for this machine: newest release that is not a pre-release, Windows x86_64
 * build for the CUDA the driver can run (cu134 for 580+, cu128 for 572+).
 */
export function pickEngineRelease(releases: unknown, cudaPackage: 'cu128' | 'cu134', githubBase = 'https://github.com'): ResolvedRelease | null {
  const wanted = `tela-windows-x86_64-${cudaPackage}.zip`;
  for (const release of (Array.isArray(releases) ? releases : []).map(rec).filter((r) => str(r.tag_name) && r.draft !== true && r.prerelease !== true).sort(byNewest)) {
    const assets = (Array.isArray(release.assets) ? release.assets : []).map(rec);
    const asset = assets.find((a) => str(a.name).toLowerCase() === wanted);
    if (asset) return { tag: str(release.tag_name), asset: assetOf(release, asset, ENGINE_REPO, githubBase) };
  }
  return null;
}

/** The newest Studio 0.5.x release with a platform zip (the unified archive; a Linux-only one is skipped). */
export function pickStudioRelease(releases: unknown, githubBase = 'https://github.com'): ResolvedRelease | null {
  for (const release of (Array.isArray(releases) ? releases : []).map(rec).filter((r) => STUDIO_TAG.test(str(r.tag_name)) && r.draft !== true && r.prerelease !== true).sort(byNewest)) {
    const assets = (Array.isArray(release.assets) ? release.assets : []).map(rec).filter((a) => {
      const low = str(a.name).toLowerCase();
      return low.startsWith('tela-h3-studio-') && low.endsWith('.zip');
    });
    const asset = assets.find((a) => !/linux|macos|darwin/.test(str(a.name).toLowerCase())) ?? assets[0];
    if (asset) return { tag: str(release.tag_name), asset: assetOf(release, asset, STUDIO_REPO, githubBase) };
  }
  return null;
}

/** `"<hash>  <name>"` lines from a SHA256SUMS file, as GitHub releases attach. */
export function sha256FromSums(text: string, assetName: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2 && /^[0-9a-f]{64}$/i.test(parts[0]!) && parts[parts.length - 1]!.replace(/^\*/, '').split('/').pop() === assetName) return parts[0]!.toLowerCase();
  }
  return null;
}

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

export interface SetupRunnerOptions {
  dataDir: string;
  settings: SettingsStore;
  engine: Engine;
  emit: (event: HostEvent) => void;
  spawnImpl: Spawner;
  exists?: PathExists;
  gpuRun?: RunProcess;
  /** Fetch for GitHub (release metadata and files); the loopback-only Studio fetch is the engine's. */
  downloadFetch?: DownloadFetch;
  sleep?: (ms: number) => Promise<void>;
  githubApiBase?: string;
  githubBase?: string;
  /** Test seam: the platform the install logic assumes. */
  platform?: NodeJS.Platform;
}

interface PersistedState {
  request: SetupRequest;
  dir: string;
  done: SetupStep[];
  resolved: { engine: ResolvedRelease | null; studio: ResolvedRelease | null };
  engineVersion: string | null;
  studioVersion: string | null;
  startedAt: string;
}

const EMPTY_RUN = (): SetupRun => ({
  state: 'running', request: null, step: 'precheck', done: [], percent: 0, message: '', error: null, detail: null,
  dir: null, engineVersion: null, studioVersion: null, startedAt: null, updatedAt: null,
});

export class SetupRunner {
  private readonly settings: SettingsStore;
  private readonly engineSvc: Engine;
  private readonly emit: (event: HostEvent) => void;
  private readonly spawnImpl: Spawner;
  private readonly exists: PathExists;
  private readonly gpuRun: RunProcess | undefined;
  private readonly downloadFetch: DownloadFetch;
  private readonly pause: (ms: number) => Promise<void>;
  private readonly githubApiBase: string;
  private readonly githubBase: string;
  private readonly platform: NodeJS.Platform;
  private readonly dataDir: string;
  private readonly stateFile: string;
  private readonly downloadsDir: string;
  private run: SetupRun = { ...EMPTY_RUN(), state: 'done', step: 'done' };
  private persisted: PersistedState | null = null;
  private controller: AbortController | null = null;
  /** A short command this runner is waiting on (a Python check, venv, pip); ended on cancel. */
  private child: ChildProcess | null = null;
  /** The official bootstrap, which keeps running while it starts Studio; ended only on cancel, before Studio is up. */
  private bootstrapChild: ChildProcess | null = null;
  private executing: Promise<void> | null = null;

  constructor(opts: SetupRunnerOptions) {
    this.settings = opts.settings;
    this.engineSvc = opts.engine;
    this.emit = opts.emit;
    this.spawnImpl = opts.spawnImpl;
    this.exists = opts.exists ?? existsSync;
    this.gpuRun = opts.gpuRun;
    this.downloadFetch = opts.downloadFetch ?? fetch;
    this.pause = opts.sleep ?? sleep;
    this.githubApiBase = opts.githubApiBase ?? 'https://api.github.com';
    this.githubBase = opts.githubBase ?? 'https://github.com';
    this.platform = opts.platform ?? process.platform;
    this.dataDir = opts.dataDir;
    this.stateFile = join(opts.dataDir, 'setup-state.json');
    this.downloadsDir = join(opts.dataDir, 'setup', 'downloads');
  }

  current(): SetupRun {
    return this.run;
  }

  get busy(): boolean {
    return this.run.state === 'running';
  }

  private publish(): void {
    this.run.updatedAt = nowIso();
    this.emit({ event: 'setup.progress', data: { run: { ...this.run, done: [...this.run.done] } } });
  }

  private save(): void {
    if (!this.persisted) return;
    try {
      writeJsonAtomic(this.stateFile, this.persisted);
    } catch (err) {
      logWarn('setup', `could not write the install state: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Called once when the host starts: an install that was running when the host went away is offered to continue, not resumed on its own. */
  load(): void {
    const saved = readJson<PersistedState>(this.stateFile);
    if (!saved || !saved.request || !saved.dir) return;
    this.persisted = saved;
    const done = (Array.isArray(saved.done) ? saved.done : []).filter((s) => STEPS.includes(s));
    const next = STEPS.find((s) => !done.includes(s)) ?? 'verify';
    this.run = {
      ...EMPTY_RUN(),
      state: 'interrupted',
      request: saved.request,
      step: next,
      done,
      percent: STEP_START[next],
      message: `上次装到「${this.stepTitle(next)}」时画布关掉了`,
      error: '画布上次关闭时安装还没跑完。点「继续安装」从断点接着来，已经下好的部分不会重下。',
      dir: saved.dir,
      engineVersion: saved.engineVersion,
      studioVersion: saved.studioVersion,
      startedAt: saved.startedAt,
      updatedAt: nowIso(),
    };
  }

  start(request: SetupRequest): SetupRun {
    if (this.busy) throw conflict('安装正在进行中', '等它结束，或者先点「取消」');
    this.persisted = { request, dir: request.dir, done: [], resolved: { engine: null, studio: null }, engineVersion: null, studioVersion: null, startedAt: nowIso() };
    this.begin();
    return this.run;
  }

  /** Continue the interrupted or failed install with the request it was started with. */
  retry(): SetupRun {
    if (this.busy) throw conflict('安装正在进行中', '等它结束，或者先点「取消」');
    if (!this.persisted) throw new RpcFailure('bad_request', '没有可以继续的安装');
    this.begin();
    return this.run;
  }

  /** Drop the saved install (after success, or when the user gives up); never touches the install folder. */
  dismiss(): SetupRun {
    if (this.busy) throw conflict('安装正在进行中', '先点「取消」，再清除记录');
    this.persisted = null;
    try {
      rmSync(this.stateFile, { force: true });
    } catch {
      /* best effort */
    }
    this.run = { ...EMPTY_RUN(), state: 'done', step: 'done' };
    this.publish();
    return this.run;
  }

  private begin(): void {
    const p = this.persisted!;
    this.controller = new AbortController();
    const done = [...p.done];
    const next = STEPS.find((s) => !done.includes(s)) ?? 'verify';
    this.run = { ...EMPTY_RUN(), request: p.request, step: next, done, percent: STEP_START[next], message: '准备开始…', dir: p.dir, engineVersion: p.engineVersion, studioVersion: p.studioVersion, startedAt: p.startedAt, updatedAt: nowIso() };
    this.save();
    this.publish();
    this.executing = this.execute().catch((err) => {
      logWarn('setup', `install run crashed: ${err instanceof Error ? err.message : String(err)}`);
      this.fail('安装程序自己出了个错', err instanceof Error ? err.message : String(err));
    }).finally(() => {
      this.executing = null;
    });
  }

  cancel(): SetupRun {
    if (!this.busy) return this.run;
    this.controller?.abort();
    // Only processes this runner started are ended, each by its own handle.
    if (this.child) this.endChild(this.child);
    if (this.bootstrapChild) this.endChild(this.bootstrapChild);
    this.run = { ...this.run, state: 'cancelled', error: '已取消。已经下载的部分留着，下次继续时接着下。', message: '已取消' };
    this.save();
    this.publish();
    return this.run;
  }

  /** True once nothing is running any more (for tests and shutdown). */
  idle(): Promise<void> {
    return this.executing ?? Promise.resolve();
  }

  private stepTitle(step: SetupStep): string {
    switch (step) {
      case 'precheck': return '检查显卡和磁盘';
      case 'engine': return '下载引擎';
      case 'studio': return '下载 Studio 界面';
      case 'python': return '准备 Python 环境';
      case 'launch': return '启动 Studio';
      case 'envfix': return '补齐运行库和 FFmpeg';
      case 'models': return '下载基础模型';
      case 'verify': return '验收';
    }
  }

  private phase(step: SetupStep, fraction: number, message: string): void {
    const index = STEPS.indexOf(step);
    const start = STEP_START[step];
    const end = index + 1 < STEPS.length ? STEP_START[STEPS[index + 1]!] : 100;
    this.run = { ...this.run, state: 'running', step, percent: Math.min(100, Math.round(start + (end - start) * Math.max(0, Math.min(1, fraction)))), message, error: null, detail: null };
    this.publish();
  }

  private stepDone(step: SetupStep): void {
    if (!this.run.done.includes(step)) this.run.done = STEPS.filter((s) => s === step || this.run.done.includes(s));
    if (this.persisted) {
      this.persisted.done = [...this.run.done];
      this.save();
    }
  }

  private fail(message: string, detail: string | null): void {
    // A cancelled run keeps its own words: a step that notices the abort a moment later must not overwrite them.
    if (this.controller?.signal.aborted && this.run.state === 'cancelled') return;
    this.run = { ...this.run, state: 'failed', error: message, detail, message: `${this.stepTitle(this.run.step as SetupStep)}没完成` };
    this.save();
    this.publish();
  }

  private checkAbort(): void {
    if (this.controller?.signal.aborted) throw new SetupStepError('已取消');
  }

  private async execute(): Promise<void> {
    for (const step of STEPS) {
      if (this.run.done.includes(step)) continue;
      this.checkAbort();
      this.phase(step, 0, `${this.stepTitle(step)}…`);
      try {
        await this[step]();
        this.stepDone(step);
      } catch (err) {
        if (this.controller?.signal.aborted || (err instanceof SetupStepError && err.message === '已取消')) return; // cancel() already told the page
        const message = err instanceof SetupStepError || err instanceof RpcFailure ? err.message : err instanceof DownloadError || err instanceof ZipError ? err.message : `出了个没想到的错：${err instanceof Error ? err.message : String(err)}`;
        const detail = err instanceof SetupStepError ? err.detail : null;
        logWarn('setup', `${step} failed: ${message}${detail ? ` — ${detail}` : ''}`);
        this.fail(message, detail);
        return;
      }
    }
    this.run = { ...this.run, state: 'done', step: 'done', percent: 100, message: '引擎就绪，可以回画布生成了', error: null, detail: null };
    this.persisted = null;
    try {
      rmSync(this.stateFile, { force: true });
      // The whole scratch folder (downloads and anything else the run left), not an empty shell.
      rmSync(join(this.dataDir, 'setup'), { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    this.publish();
  }

  // -------------------------------------------------------------------------
  // Steps
  // -------------------------------------------------------------------------

  private async precheck(): Promise<void> {
    const p = this.persisted!;
    this.phase('precheck', 0, '检查显卡、驱动和磁盘…');
    if (this.platform !== 'win32') throw new SetupStepError('一键安装目前只支持 Windows；Linux 请按 Tela 官方说明手动安装');
    const hw = await hardwareReport(this.gpuRun);
    const judge = judgeHardware(hw);
    if (!judge.ok || !judge.cudaPackage) throw new SetupStepError(`这台电脑现在不能一键装：${judge.blockers.join(' ') || '显卡驱动太旧'}`);
    let plan;
    try {
      plan = planInstallDir(p.request.dir, { exists: this.exists });
    } catch (err) {
      throw new SetupStepError(err instanceof RpcFailure ? err.message : '安装目录不对');
    }
    p.dir = plan.dir;
    this.run = { ...this.run, dir: plan.dir };
    const free = freeGbOf(plan.dir);
    const reuse = plan.kind === 'reuse';
    if (!reuse && free !== null && free < MIN_FREE_GB) throw new SetupStepError(`${plan.dir} 所在的盘只剩 ${free} GB，连引擎和界面两个安装包（约 ${(MIN_FREE_GB / 2).toFixed(0)} GB）都放不下。换一个盘，或者先清点空间。`);
    this.phase('precheck', 0.5, '查 GitHub 上最新的引擎和 Studio 版本…');
    if (!p.resolved.engine || !p.resolved.studio) {
      const [engineReleases, studioReleases] = await Promise.all([this.githubReleases(ENGINE_REPO), this.githubReleases(STUDIO_REPO)]);
      const engine = pickEngineRelease(engineReleases, judge.cudaPackage, this.githubBase);
      const studio = pickStudioRelease(studioReleases, this.githubBase);
      if (!engine) throw new SetupStepError(`GitHub 上没找到适合这张显卡的引擎包（tela-windows-x86_64-${judge.cudaPackage}.zip）`);
      if (!studio) throw new SetupStepError('GitHub 上没找到 Studio 0.5.x 的发布包（Tela-H3-Studio-*.zip）');
      p.resolved = { engine, studio };
    }
    if (!p.resolved.engine!.asset.sha256) p.resolved.engine!.asset.sha256 = await this.shaFromSums(ENGINE_REPO, p.resolved.engine!);
    if (!p.resolved.studio!.asset.sha256) p.resolved.studio!.asset.sha256 = await this.shaFromSums(STUDIO_REPO, p.resolved.studio!);
    this.run = {
      ...this.run,
      dir: plan.dir,
      engineVersion: p.resolved.engine!.tag.replace(/^v/, ''),
      studioVersion: p.resolved.studio!.tag.replace(/^v/, ''),
    };
    p.engineVersion = this.run.engineVersion;
    p.studioVersion = this.run.studioVersion;
    this.save();
    // A folder that already is a Tela is adopted, never downloaded over: the three install steps are done.
    if (reuse) {
      for (const step of ['engine', 'studio', 'python'] as SetupStep[]) this.stepDone(step);
      this.phase('precheck', 1, plan.message);
    } else {
      const gb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);
      this.phase('precheck', 1, `装到 ${plan.dir}：引擎 ${this.run.engineVersion}（${gb(p.resolved.engine!.asset.size)}）+ Studio ${this.run.studioVersion}（${gb(p.resolved.studio!.asset.size)}）`);
    }
  }

  private downloads(file: string): string {
    mkdirSync(this.downloadsDir, { recursive: true });
    return join(this.downloadsDir, file);
  }

  /** Fetch a release file over the configured routes, unless a finished copy is already there (a resumed run). */
  private async fetchAsset(release: ResolvedRelease, step: SetupStep, from: number, to: number): Promise<string> {
    const dest = this.downloads(release.asset.name);
    if (existsSync(dest) && release.asset.size > 0 && statSync(dest).size === release.asset.size) return dest;
    const routes = candidateUrls(release.asset.url, this.settings.current.githubMirror);
    try {
      await downloadFile({
        urls: routes,
        dest,
        expectedBytes: release.asset.size || null,
        sha256: release.asset.sha256,
        fetchImpl: this.downloadFetch,
        signal: this.controller?.signal,
        onProgress: ({ done, total, url }) => {
          const fraction = total ? done / total : 0;
          const speed = this.lastSpeed(done);
          this.phase(step, from + (to - from) * fraction, `从 ${new URL(url).host} 下载 ${release.asset.name}：${total ? `${Math.round(fraction * 100)}%` : `${Math.round(done / 1024 ** 2)} MB`}${speed ? ` · ${speed}` : ''}`);
        },
      });
    } catch (err) {
      if (this.controller?.signal.aborted) throw new SetupStepError('已取消');
      throw new SetupStepError(err instanceof Error ? err.message : '下载失败', '可以点「重试本步」：已经下好的部分会接着下。也可以到「设置」里换一条 GitHub 下载路线。');
    }
    return dest;
  }

  private lastDone = { at: 0, bytes: 0, text: '' };

  private lastSpeed(done: number): string {
    const now = Date.now();
    const dt = now - this.lastDone.at;
    if (dt > 1000) {
      const bps = ((done - this.lastDone.bytes) * 1000) / dt;
      this.lastDone = { at: now, bytes: done, text: bps > 0 ? `${bps > 1024 ** 2 ? `${(bps / 1024 ** 2).toFixed(1)} MB/s` : `${Math.max(1, Math.round(bps / 1024))} KB/s`}` : '' };
    }
    return this.lastDone.text;
  }

  /**
   * Extract a release zip into a staging folder next to the target (same drive, so the move is a
   * rename), check that it holds what it should (`need`: groups of alternative paths, at least one
   * of each), then move it in. A single wrapper folder is dropped when the things it must hold
   * sit inside it.
   */
  private async unpack(zip: string, target: string, need: string[][], step: SetupStep, from: number, to: number): Promise<void> {
    const staging = join(dirname(target), `.tela-setup-${process.pid}`);
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    try {
      const entries = readZipEntries(zip);
      const top = singleTopFolder(entries);
      const under = (prefix: string, path: string) => entries.some((e) => e.name === `${prefix}/${path}` || e.name.startsWith(`${prefix}/${path}/`));
      const strip = top && need.every((group) => group.some((m) => under(top, m))) ? top : null;
      this.phase(step, from, `解压 ${basename(zip)}…`);
      try {
        await extractZip(zip, staging, {
          stripFolder: strip,
          signal: this.controller?.signal,
          onProgress: (done, total, current) => this.phase(step, from + (to - from) * (total ? done / total : 0), `解压 ${basename(current)}… ${total ? Math.round((done / total) * 100) : 0}%`),
        });
      } catch (err) {
        if (this.controller?.signal.aborted) throw new SetupStepError('已取消');
        throw new SetupStepError(err instanceof ZipError ? `${err.message}。压缩包可能没下完整，点「重试本步」会重新校验下载。` : `解压失败：${err instanceof Error ? err.message : String(err)}`);
      }
      const missing = need.filter((group) => !group.some((m) => existsSync(join(staging, ...m.split('/')))));
      if (missing.length) throw new SetupStepError(`${basename(zip)} 解压后没有 ${missing.map((g) => g[0]).join('、')}，这个包的结构和官方说明对不上。`);
      this.moveInto(staging, target);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }

  /** Move every top-level entry of `from` into `to` (created when missing). An entry that already exists is merged over; nothing in `to` is deleted. */
  private moveInto(from: string, to: string): void {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) {
      const src = join(from, name);
      const dst = join(to, name);
      if (!existsSync(dst)) renameSync(src, dst);
      else {
        cpSync(src, dst, { recursive: true, force: true });
        rmSync(src, { recursive: true, force: true });
      }
    }
  }

  private async engine(): Promise<void> {
    const p = this.persisted!;
    const dir = p.dir;
    if (describeInstall(dir, { exists: this.exists }).enginePath) {
      this.phase('engine', 1, '引擎已经在目标文件夹里，跳过下载');
      return;
    }
    const release = p.resolved.engine!;
    const zip = await this.fetchAsset(release, 'engine', 0, 0.8);
    await this.unpack(zip, dir, [['bin/tela.exe', 'tela/tela.exe'], ['assets']], 'engine', 0.8, 1);
    this.phase('engine', 1, `引擎 ${release.tag} 已就位`);
  }

  private async studio(): Promise<void> {
    const p = this.persisted!;
    const dir = p.dir;
    if (this.exists(join(dir, 'studio', 'app.py'))) {
      this.phase('studio', 1, 'Studio 界面已经在目标文件夹里，跳过下载');
      return;
    }
    const release = p.resolved.studio!;
    const zip = await this.fetchAsset(release, 'studio', 0, 0.6);
    await this.unpack(zip, dir, [['studio/app.py']], 'studio', 0.6, 1);
    this.phase('studio', 1, `Studio ${release.tag} 已就位`);
  }

  // -------------------------------------------------------------------------
  // Python: an isolated venv (never the system interpreter), or the official bootstrap when there is no Python at all
  // -------------------------------------------------------------------------

  /** Run a command to the end and collect what it printed; ends only the process it started. */
  private runCaptured(command: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs: number; onLine?: (line: string) => void }): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const signal = this.controller?.signal;
      if (signal?.aborted) {
        reject(new SetupStepError('已取消'));
        return;
      }
      const child = this.spawnImpl(command, args, { cwd: opts.cwd, env: opts.env ?? process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child;
      let stdout = '';
      let stderr = '';
      let line = '';
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (this.child === child) this.child = null;
        fn();
      };
      const onAbort = () => {
        this.endChild(child);
        finish(() => reject(new SetupStepError('已取消')));
      };
      const timer = setTimeout(() => {
        this.endChild(child);
        finish(() => reject(new SetupStepError(`「${basename(command)} ${args[0] ?? ''}」跑了 ${Math.round(opts.timeoutMs / 60000)} 分钟还没结束`)));
      }, opts.timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stdout += text;
        if (stdout.length > 400_000) stdout = stdout.slice(-200_000);
        line += text;
        const cut = line.lastIndexOf('\n');
        if (cut >= 0 && opts.onLine) for (const l of line.slice(0, cut).split('\n')) if (l.trim()) opts.onLine(l.trim());
        line = cut >= 0 ? line.slice(cut + 1) : line;
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
        if (stderr.length > 100_000) stderr = stderr.slice(-50_000);
      });
      child.on('error', (err) => finish(() => reject(new SetupStepError(`没能运行 ${basename(command)}：${err.message}`))));
      child.on('close', (code) => {
        if (opts.onLine && line.trim()) opts.onLine(line.trim());
        finish(() => resolve({ code, stdout, stderr }));
      });
    });
  }

  /** End a process this runner started: by its own PID, together with its children, never by image name. */
  private endChild(child: ChildProcess): void {
    if (this.platform === 'win32' && child.pid) {
      try {
        this.spawnImpl('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        return;
      } catch {
        /* fall through to the direct kill */
      }
    }
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }

  private async depsImportable(python: string): Promise<boolean> {
    try {
      const r = await this.runCaptured(python, ['-c', PIP_IMPORT_CHECK], { timeoutMs: 30_000 });
      return r.code === 0;
    } catch {
      return false;
    }
  }

  /** A Python 3.9+ the venv can be made from: the py launcher, then python / python3 on PATH. Never the Store alias. */
  private async findBasePython(): Promise<string | null> {
    const candidates: Array<{ command: string; args: string[] }> = [
      { command: 'py.exe', args: ['-3', '-c', 'import sys; print(sys.executable)'] },
      { command: 'python.exe', args: ['-c', 'import sys; print(sys.executable)'] },
      { command: 'python3.exe', args: ['-c', 'import sys; print(sys.executable)'] },
    ];
    for (const c of candidates) {
      try {
        const r = await this.runCaptured(c.command, c.args, { timeoutMs: 20_000 });
        const exe = r.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => /^[A-Za-z]:[\\/]/.test(l) || l.startsWith('/'));
        if (r.code === 0 && exe && !/\\WindowsApps\\/i.test(exe) && this.exists(exe)) return exe;
      } catch {
        /* this candidate did not run; try the next */
      }
    }
    return null;
  }

  private async python(): Promise<void> {
    const p = this.persisted!;
    const dir = p.dir;
    const venvPython = join(dir, 'studio', '.venv', 'Scripts', 'python.exe');
    const embedded = join(dir, 'python_embeded', 'python.exe');
    this.phase('python', 0, '找可用的 Python…');
    if (this.exists(venvPython) && (await this.depsImportable(venvPython))) {
      this.phase('python', 1, 'studio\\.venv 已经准备好了，跳过');
      return;
    }
    if (this.exists(embedded)) {
      // The official portable Python from an earlier bootstrap run: Studio starts from it as is.
      this.phase('python', 0.5, '检查官方便携 Python 的依赖…');
      if (await this.depsImportable(embedded)) {
        this.phase('python', 1, 'python_embeded 已经准备好了，跳过');
        return;
      }
      const r = await this.runCaptured(embedded, ['-m', 'pip', 'install', '-U', ...STUDIO_DEPS, '-i', PIP_MIRROR, '--no-warn-script-location', '--progress-bar', 'off'], { cwd: dir, timeoutMs: PIP_TIMEOUT_MS, onLine: (l) => this.phase('python', 0.7, l) });
      if (r.code !== 0) throw new SetupStepError('给便携 Python 装依赖失败了', this.tail(r.stderr || r.stdout));
      return;
    }
    const base = await this.findBasePython();
    if (base) {
      this.phase('python', 0.2, `用 ${base} 建一个独立的 studio\\.venv（不会动系统里的 Python）…`);
      let made: { code: number | null; stdout: string; stderr: string };
      try {
        made = await this.runCaptured(base, ['-m', 'venv', join(dir, 'studio', '.venv')], { timeoutMs: VENV_TIMEOUT_MS });
      } catch (err) {
        made = { code: 1, stdout: '', stderr: err instanceof Error ? err.message : String(err) };
      }
      if (made.code === 0 && this.exists(venvPython)) {
        this.phase('python', 0.5, '安装 Studio 需要的几个 Python 包（清华源）…');
        let pip = await this.runCaptured(venvPython, ['-m', 'pip', 'install', '-U', ...STUDIO_DEPS, '-i', PIP_MIRROR, '--no-warn-script-location', '--progress-bar', 'off'], { cwd: dir, timeoutMs: PIP_TIMEOUT_MS, onLine: (l) => this.phase('python', 0.7, l) });
        if (pip.code !== 0) {
          this.phase('python', 0.7, '清华源没装上，换官方 PyPI 再试…');
          pip = await this.runCaptured(venvPython, ['-m', 'pip', 'install', '-U', ...STUDIO_DEPS, '--no-warn-script-location', '--progress-bar', 'off'], { cwd: dir, timeoutMs: PIP_TIMEOUT_MS, onLine: (l) => this.phase('python', 0.7, l) });
        }
        if (pip.code !== 0 || !(await this.depsImportable(venvPython))) throw new SetupStepError('Studio 的 Python 依赖没装上（清华源和官方 PyPI 都试过了）', this.tail(pip.stderr || pip.stdout));
        this.phase('python', 1, 'studio\\.venv 准备好了');
        return;
      }
      this.phase('python', 0.3, '建不了独立环境，改用官方引导脚本…');
    }
    await this.bootstrap(dir);
  }

  /**
   * The official studio/bootstrap.ps1: finds or downloads a portable Python, installs the
   * dependencies, then starts Studio itself (in front, blocking). It is run hidden with the
   * browser and the port under our control; its output goes to a log. Because it launches
   * Studio, the launch step only waits for it.
   */
  private async bootstrap(dir: string): Promise<void> {
    const script = join(dir, 'studio', 'bootstrap.ps1');
    if (!this.exists(script)) throw new SetupStepError(`${dir}\\studio\\bootstrap.ps1 不存在，官方引导脚本没法跑`);
    mkdirSync(join(dirname(this.stateFile), 'logs'), { recursive: true });
    const logFile = join(dirname(this.stateFile), 'logs', 'setup-bootstrap.log');
    const port = new URL(this.engineSvc.baseUrl).port || '80';
    this.phase('python', 0.4, '官方引导脚本：准备便携 Python 并安装依赖（它最后会自己启动 Studio）…');
    const logFd = openSync(logFile, 'w');
    let child: ChildProcess;
    try {
      child = this.spawnImpl('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
        cwd: dir,
        env: { ...process.env, TELA_NO_BROWSER: '1', TELA_PORT: port, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
        windowsHide: true,
        stdio: ['ignore', logFd, logFd],
      });
    } finally {
      // The child has its own handle now; ours is only needed for the spawn.
      closeSync(logFd);
    }
    child.on('error', (err) => logWarn('setup', `bootstrap could not start: ${err.message}`));
    this.bootstrapChild = child;
    const startedAt = Date.now();
    const embedded = join(dir, 'python_embeded', 'python.exe');
    while (Date.now() - startedAt < BOOTSTRAP_TIMEOUT_MS) {
      this.checkAbort();
      if (child.exitCode !== null && !this.exists(embedded)) {
        throw new SetupStepError('官方引导脚本没跑完就退出了', this.readTail(logFile));
      }
      if (this.exists(embedded) && (await this.depsImportable(embedded))) {
        this.phase('python', 1, '便携 Python 和依赖准备好了');
        return;
      }
      await this.pause(5_000);
    }
    throw new SetupStepError(`官方引导脚本跑了 ${Math.round(BOOTSTRAP_TIMEOUT_MS / 60000)} 分钟还没准备好 Python`, this.readTail(logFile));
  }

  private async launch(): Promise<void> {
    const p = this.persisted!;
    this.settings.patch({ studioDir: p.dir });
    this.engineSvc.invalidate();
    const status = await this.engineSvc.getStatus(true);
    if (status.state === 'connected') {
      this.phase('launch', 1, `Studio ${status.studioVersion ?? ''} 已经在运行`);
      return;
    }
    if (status.state === 'port-conflict') throw new SetupStepError('这个端口上跑的不是 Tela Studio（可能被别的程序占了）', '到「设置」里把 Studio 地址换个端口，再点「重试本步」。');
    const bootstrap = this.bootstrapChild;
    if (bootstrap && bootstrap.exitCode === null) {
      // The official bootstrap is still working (it installs dependencies before it starts Studio): give it time.
      this.phase('launch', 0, '等官方引导脚本把 Studio 拉起来…');
      const deadline = Date.now() + BOOTSTRAP_TIMEOUT_MS;
      while (Date.now() < deadline) {
        this.checkAbort();
        await this.pause(3_000);
        const now = await this.engineSvc.getStatus(true);
        if (now.state === 'connected') {
          this.phase('launch', 1, `Studio ${now.studioVersion ?? ''} 起来了`);
          return;
        }
        if (bootstrap.exitCode !== null) break;
      }
    }
    this.phase('launch', 0.3, '启动 Studio（第一次启动要加载模型，最多等 2 分钟）…');
    const result = await this.engineSvc.start();
    if (result.state !== 'connected') {
      const lines = [result.detail, result.message].filter(Boolean).join('\n');
      throw new SetupStepError('Studio 没能启动起来', lines || this.engineSvc.readStartLog());
    }
    this.run = { ...this.run, studioVersion: result.studioVersion ?? this.run.studioVersion };
    this.phase('launch', 1, `Studio ${result.studioVersion ?? ''} 已启动`);
  }

  /** Ask Studio to start a maintenance task; a busy Studio (409) is waited for, not fought. */
  private async startStudioTask(step: SetupStep, from: number, start: () => Promise<unknown>): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      this.checkAbort();
      try {
        await start();
        return;
      } catch (err) {
        if (err instanceof StudioBusy && attempt < 60) {
          this.phase(step, from, `Studio 正忙着（${err.message}），等它做完再继续…`);
          await this.pause(TASK_POLL_MS);
          continue;
        }
        if (err instanceof TelaUnreachable) throw new SetupStepError(`Studio 没有接受这个请求：${err.message}`);
        throw err;
      }
    }
  }

  /** Follow the maintenance task just started until Studio says it is over; Studio's own error text is the failure. */
  private async followStudioTask(type: 'env_fix' | 'download', step: SetupStep, from: number, to: number, timeoutMs: number, describe: (t: { progressText: string | null; title: string; items: SystemTask['items'] }) => string): Promise<void> {
    const client = this.engineSvc.createClient();
    const startedAt = Date.now();
    let seenRunning = false;
    let lastText = '';
    while (true) {
      this.checkAbort();
      if (Date.now() - startedAt > timeoutMs) throw new SetupStepError(`${this.stepTitle(step)}等了 ${Math.round(timeoutMs / 60000)} 分钟还没结束`, lastText || null);
      let task: SystemTask;
      try {
        task = await client.systemTask();
      } catch (err) {
        throw new SetupStepError(`读不到 Studio 的进度：${err instanceof Error ? err.message : String(err)}`);
      }
      if (task.running && task.taskType === type) seenRunning = true;
      lastText = describe(task);
      const fraction = task.items.length ? task.items.filter((i) => /done|completed|finished|installed/i.test(i.state)).length / task.items.length : 0;
      this.phase(step, from + (to - from) * Math.min(0.95, fraction), lastText || task.title || this.stepTitle(step));
      // Studio keeps the last task's type and error after it ends, so "not running, this type" is how a finished task looks;
      // a task that ends before the first look is still recognised after a moment.
      if (!task.running && (seenRunning || Date.now() - startedAt > 2_000)) {
        if (task.lastError) throw new SetupStepError(task.lastError, '可以点「重试本步」；已经下好的模型不会重下。');
        return;
      }
      await this.pause(TASK_POLL_MS);
    }
  }

  private async envfix(): Promise<void> {
    const client = this.engineSvc.createClient();
    this.phase('envfix', 0, '让 Studio 补齐 CUDA 运行库和 FFmpeg…');
    await this.startStudioTask('envfix', 0, () => client.fixAllEnv());
    await this.followStudioTask('env_fix', 'envfix', 0, 1, ENVFIX_TIMEOUT_MS, (t) => t.progressText ?? t.title ?? '');
    this.phase('envfix', 1, '运行库和 FFmpeg 已检查');
  }

  private async models(): Promise<void> {
    const client = this.engineSvc.createClient();
    const dir = this.persisted!.dir;
    const modelsDir = join(dir, 'models');
    const playstyles = this.persisted!.request.models === 'image-video' ? ['image', 'video'] : ['image'];
    this.phase('models', 0, '让 Studio 按显卡推荐精度下载基础模型…');
    let queued = 0;
    let precision = '';
    await this.startStudioTask('models', 0, async () => {
      const r = await client.downloadBundle({ path: modelsDir, playstyles, downloadSource: this.persisted!.request.source });
      queued = r.queued;
      precision = r.precision.toUpperCase();
    });
    if (queued === 0) {
      this.phase('models', 1, '基础模型已经在了，不用再下');
      return;
    }
    await this.followStudioTask('download', 'models', 0, 1, MODELS_TIMEOUT_MS, (t) => {
      const active = t.items.find((i) => i.state === 'downloading' || i.state === 'verifying');
      const finished = t.items.filter((i) => /done|completed|finished|installed/i.test(i.state)).length;
      const count = t.items.length ? `（${finished}/${t.items.length} 项）` : '';
      if (active && active.percent !== null) return `${precision} · ${active.label} ${Math.round(active.percent)}% ${count}`;
      return `${precision} · ${t.progressText ?? t.title} ${count}`;
    });
    this.phase('models', 1, `基础模型（${precision}）下载完成`);
  }

  private async verify(): Promise<void> {
    const p = this.persisted!;
    this.phase('verify', 0, '验收：Studio、引擎、FFmpeg、模型都就绪了吗…');
    const client = this.engineSvc.createClient();
    const [status, report] = await Promise.all([this.engineSvc.getStatus(true), systemReport(client)]);
    if (status.state !== 'connected') throw new SetupStepError('验收时 Studio 没在运行', status.detail ?? null);
    const notes: string[] = [];
    if (!report.ffmpeg) notes.push('FFmpeg 还没配好（在 Studio 里点「修 FFmpeg」，或重试本步）');
    if (!report.image && !report.video) {
      throw new SetupStepError('模型下载完了但 Studio 还说没准备好生成', `Studio 报告：出图 ${report.image ? '就绪' : '未就绪'}、出视频 ${report.video ? '就绪' : '未就绪'}。到 Studio 的「模型」页看一眼，或者点「重试本步」。`);
    }
    if (!report.blas) notes.push('CUDA 运行库还没确认（在 Studio 里点「环境检测」看一下）');
    this.settings.patch({ studioDir: p.dir, autoStartStudio: p.request.autoStart });
    this.engineSvc.invalidate();
    this.run = { ...this.run, studioVersion: status.studioVersion ?? this.run.studioVersion, engineVersion: status.engineVersion ?? this.run.engineVersion };
    this.phase('verify', 1, notes.length ? `引擎就绪（提醒：${notes.join('；')}）` : '引擎就绪，可以回画布生成了');
  }

  // -------------------------------------------------------------------------
  // Small helpers
  // -------------------------------------------------------------------------

  private tail(text: string): string {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return scrubStudioText(lines.slice(-8).join(' ⏎ '), 600);
  }

  private readTail(file: string): string | null {
    let fd: number;
    try {
      fd = openSync(file, 'r');
    } catch {
      return null;
    }
    try {
      const size = statSync(file).size;
      const start = Math.max(0, size - 4000);
      const buf = Buffer.alloc(size - start);
      const n = readSync(fd, buf, 0, buf.length, start);
      return this.tail(buf.subarray(0, n).toString('utf8'));
    } catch {
      return null;
    } finally {
      closeSync(fd);
    }
  }

  private async githubReleases(repo: string): Promise<unknown> {
    const url = `${this.githubApiBase}/repos/${repo}/releases?per_page=30`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await this.downloadFetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'TelaCanvas-setup' }, signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      throw new SetupStepError(`连不上 GitHub 查 ${repo} 的版本（${err instanceof Error && err.name !== 'AbortError' ? err.message : '超时'}）`, '检查一下网络（需要代理的话先开），或者在「设置」里换一条 GitHub 下载路线后点「重试本步」。');
    } finally {
      clearTimeout(timer);
    }
  }

  /** The official SHA256SUMS.txt of a release, over the same routes as the packages; null when there is none. */
  private async shaFromSums(repo: string, release: ResolvedRelease): Promise<string | null> {
    const url = `${this.githubBase}/${repo}/releases/download/${release.tag}/SHA256SUMS.txt`;
    for (const route of candidateUrls(url, this.settings.current.githubMirror).slice(0, 2)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const res = await this.downloadFetch(route, { signal: controller.signal, headers: { 'user-agent': 'TelaCanvas-setup' } });
        if (res.ok) {
          const hash = sha256FromSums(await res.text(), release.asset.name);
          if (hash) return hash;
        }
      } catch {
        /* next route */
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }
}
