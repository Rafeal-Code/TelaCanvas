// Tela Studio: is it there, is it the right version, can we start it, and what is it doing.
// The only Studio route read here is GET /api/status, and only a whitelist of its fields ever
// leaves this file (EngineStatus). Secrets such as config.llm_api_key / mcp_lan_token are
// never copied, cached or logged. Nothing here stops a Studio process.

import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { EngineOpenResult, EngineState, EngineStatus, HostEvent } from '../core/contract';
import { normalizeBaseUrl, nowIso, sleep } from './fsx';
import { logInfo, logWarn } from './log';
import { RpcFailure } from './rpc';
import type { SettingsStore } from './settings';
import { installedAccelOf } from '../core/studio-recipes';
import { windowsShell } from './shell';
import { scrubStudioText, TelaClient, TelaUnreachable, describeFetchError, type FetchImpl, type StatusProbe } from './tela-client';

const CACHE_MS = 2_000;
const ACTIVE_POLL_MS = 5_000;
const IDLE_POLL_MS = 20_000;
/**
 * /api/status makes Studio run an engine self-check (a tela.exe process, CPU and a CUDA context)
 * every single time. While Studio is generating, only the cheap /api/task is read; the full status
 * is refreshed at most this often when idle, and whenever the user asks for it.
 */
const FULL_STATUS_MS = 60_000;
const START_POLL_MS = 2_000;
const START_TIMEOUT_MS = 120_000;
/** What Studio prints while it starts, kept for the "why did it not come up" message. One start per file. */
const START_LOG_FILE = 'studio-start.log';

export type Spawner = (command: string, args: string[], opts: SpawnOptions) => ChildProcess;

export interface EngineOptions {
  settings: SettingsStore;
  emit: (event: HostEvent) => void;
  /** SSE listeners right now; polling pauses while nobody is listening. */
  listenerCount: () => number;
  fetchImpl?: FetchImpl;
  /** test seam: process launcher for engine.start() */
  spawnImpl?: Spawner;
  /** test seam: opens the Studio page in a browser */
  openUrl?: (url: string) => void;
  /** test seam: opens a folder in Explorer */
  openDir?: (dir: string) => void;
  /** test seam: pauses used while waiting for the engine to come up */
  sleep?: (ms: number) => Promise<void>;
  /** test seam: how long start() waits for Studio (default 120 s) */
  startTimeoutMs?: number;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Studio versions this canvas is known to work with. */
export function isCompatibleStudioVersion(version: string | null): boolean {
  return !!version && version.startsWith('0.5.');
}

/** Does `dir` look like a Tela Studio install we know how to launch? */
export function looksLikeStudioInstall(dir: string | null): boolean {
  return !!dir && existsSync(join(dir, 'studio', 'app.py'));
}

/**
 * Project Studio's status down to the fields the UI may see. This is the single place the raw
 * body is read; everything not listed here (secrets, other paths, model lists) is dropped. The one
 * exception is the acceleration LoRA list, reduced to "line:family" tokens for the recipe picker.
 */
export function projectStatus(baseUrl: string, status: Record<string, unknown>, canLaunch: boolean): EngineStatus {
  const env = obj(status.env);
  const doctor = obj(env.doctor);
  const gpus = Array.isArray(env.gpus) ? env.gpus.map(obj) : [];
  const activeIdx = num(env.active_gpu_device);
  const gpuRaw = gpus[activeIdx !== null && activeIdx >= 0 && activeIdx < gpus.length ? activeIdx : 0];
  const queue = obj(status.queue);
  const task = obj(status.task);
  const models = obj(status.models);
  const installed = installedAccelOf(Array.isArray(models.available_loras) ? models.available_loras.map(obj) : [], Array.isArray(models.available_dwd_adapters) ? models.available_dwd_adapters : []);
  const version = str(status.version) || null;
  const compatible = isCompatibleStudioVersion(version);
  const progressText = str(task.progress_text) || str(obj(queue.active).progress_text) || null;
  const pendingRaw = num(queue.pending_count);
  const ffmpegOk = env.ffmpeg_ok;
  let message = `引擎就绪 · Studio ${version ?? '未知版本'}`;
  let detail: string | null = null;
  if (!compatible) {
    message = `Studio 版本是 ${version ?? '未知'}，画布目前只配合 0.5.x 使用，请把 Studio 升级到 0.5.x`;
    detail = '在 Tela 文件夹里运行 Studio 自带的更新，或者到「设置」里确认选的是最新的安装文件夹。';
  } else if (ffmpegOk === false) {
    message = `${message}（Studio 没检测到 FFmpeg，生成会失败）`;
    detail = '到「设置」里填 FFmpeg 的位置，或者在 Tela 文件夹里重新运行一次安装脚本。';
  }
  return {
    state: compatible ? 'connected' : 'incompatible',
    baseUrl,
    studioVersion: version,
    engineVersion: str(doctor.tela_version) || null,
    compatible,
    systemBusy: queue.system_busy === true,
    pending: pendingRaw !== null && pendingRaw > 0 ? Math.round(pendingRaw) : 0,
    active: !!queue.active || task.running === true,
    progressText,
    gpu:
      gpuRaw && (str(gpuRaw.name) || num(gpuRaw.vram_total_gb) !== null)
        ? { name: str(gpuRaw.name) || '未知显卡', vramTotalGb: round2(num(gpuRaw.vram_total_gb) ?? 0), vramFreeGb: round2(num(gpuRaw.vram_free_gb) ?? 0) }
        : null,
    modelsDir: str(obj(status.config).models_dir) || null,
    canLaunch,
    message,
    detail,
    accelLoras: installed.loras,
    dwdAdapter: installed.dwdAdapter,
    checkedAt: nowIso(),
  };
}

/** The last lines of a console log, as one line: colour codes, keys and local paths removed. */
export function logTail(text: string, maxLines = 4): string | null {
  const lines = text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    // A path in a log line usually runs to the end of the line, spaces included; so does its mask.
    .map((line) => line.replace(/[A-Za-z]:[\\/].*$/, '[本机路径]'))
    .map((line) => scrubStudioText(line, 160))
    .filter((line) => line && !/^=+$/.test(line));
  return lines.length ? lines.slice(-maxLines).join(' ⏎ ') : null;
}

export class Engine {
  private readonly settings: SettingsStore;
  private readonly emit: (event: HostEvent) => void;
  private readonly listenerCount: () => number;
  private hasActiveRuns: () => boolean = () => false;
  private readonly fetchImpl: FetchImpl | undefined;
  private readonly spawnImpl: Spawner;
  private readonly openUrl: (url: string) => void;
  private readonly openDir: ((dir: string) => void) | undefined;
  private readonly pause: (ms: number) => Promise<void>;
  private readonly startTimeoutMs: number;
  private cache: { at: number; status: EngineStatus } | null = null;
  private starting: Promise<EngineStatus> | null = null;
  /** The start call in flight, whoever asked for it. */
  private startCall: Promise<EngineStatus> | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private lastSignature = '';
  private stopped = false;
  /** Why the launch command itself failed, when it did (arrives a tick after spawn). */
  private launchError: string | null = null;

  constructor(opts: EngineOptions) {
    this.settings = opts.settings;
    this.emit = opts.emit;
    this.listenerCount = opts.listenerCount;
    this.fetchImpl = opts.fetchImpl;
    this.spawnImpl = opts.spawnImpl ?? defaultSpawn;
    this.openUrl = opts.openUrl ?? ((url) => windowsShell.openUrl(url));
    this.openDir = opts.openDir;
    this.pause = opts.sleep ?? sleep;
    this.startTimeoutMs = opts.startTimeoutMs ?? START_TIMEOUT_MS;
    // Only a change of address or install folder can make the known status wrong; the recent-project
    // bookkeeping that is written whenever a project opens must not throw it away.
    let watched = `${this.settings.current.studioBaseUrl}|${this.settings.current.studioDir ?? ''}`;
    this.settings.onChange((next) => {
      const now = `${next.studioBaseUrl}|${next.studioDir ?? ''}`;
      if (now === watched) return;
      watched = now;
      this.invalidate();
    });
  }

  /** While any run is queued or running the status is polled more often. */
  setActiveRunsProvider(fn: () => boolean): void {
    this.hasActiveRuns = fn;
  }

  get baseUrl(): string {
    return normalizeBaseUrl(this.settings.current.studioBaseUrl) || this.settings.current.studioBaseUrl;
  }

  get canLaunch(): boolean {
    return looksLikeStudioInstall(this.settings.current.studioDir);
  }

  createClient(): TelaClient {
    return new TelaClient(this.baseUrl, { fetchImpl: this.fetchImpl });
  }

  /** A status with everything not known set to "no"; `over` supplies what is known. */
  private statusOf(state: EngineState, over: Partial<EngineStatus> = {}): EngineStatus {
    return {
      state,
      baseUrl: this.baseUrl,
      studioVersion: null,
      engineVersion: null,
      compatible: false,
      systemBusy: false,
      pending: 0,
      active: false,
      progressText: null,
      gpu: null,
      modelsDir: null,
      canLaunch: this.canLaunch,
      message: '',
      detail: null,
      checkedAt: nowIso(),
      ...over,
    };
  }

  /**
   * Current status. `fresh` reads the full status from Studio (which starts an engine
   * self-check there). Otherwise a recent value is reused, and an older one that says Studio is
   * up is only confirmed with the cheap /api/task before it is trusted; the full status is read
   * when there is nothing known yet or Studio stopped answering.
   */
  async getStatus(fresh = false): Promise<EngineStatus> {
    if (this.starting) return this.startingStatus();
    const known = this.cache;
    if (!fresh && known && Date.now() - known.at < CACHE_MS) return known.status;
    if (!fresh && known?.status.state === 'connected') {
      try {
        await this.light();
        return known.status;
      } catch {
        /* Studio stopped answering: read the real status below */
      }
    }
    const status = await this.probe();
    this.cache = { at: Date.now(), status };
    return status;
  }

  /** Drop the cached status (after a settings change) so the next read re-probes. */
  invalidate(): void {
    this.cache = null;
  }

  private startingStatus(): EngineStatus {
    return this.statusOf('starting', {
      message: '正在启动引擎…第一次启动要加载模型，最多等 2 分钟',
      detail: '通常半分钟到两分钟。等的时候可以继续编辑画布，引擎好了这里会变成「引擎就绪」。',
    });
  }

  private offline(baseUrl: string, detail: string): EngineStatus {
    logInfo('engine', `studio offline: ${detail}`);
    const canLaunch = this.canLaunch;
    return this.statusOf(canLaunch ? 'not-running' : 'not-found', {
      baseUrl,
      message: canLaunch ? '引擎没在运行，点「启动引擎」' : '没有找到 Tela Studio 的安装目录，请到设置里选择',
      detail: canLaunch ? '也可以直接去生成：画布会自动帮你启动引擎。' : '到「设置」里选 Tela 的安装文件夹（里面要有 studio 文件夹和 启动TelaStudio.bat）。',
    });
  }

  private conflict(baseUrl: string, detail: string): EngineStatus {
    logInfo('engine', `port conflict: ${detail}`);
    return this.statusOf('port-conflict', {
      baseUrl,
      message: '这个端口上跑的不是 Tela Studio，可能被别的程序占用了',
      detail: '到「设置」里把 Studio 地址换成别的端口，或者关掉占用它的程序，再点「重新检测」。',
    });
  }

  /** Studio did not answer in time, or the launch command failed: say which, and what Studio itself printed. */
  private startFailed(baseUrl: string): EngineStatus {
    const lines: string[] = [];
    if (this.launchError) lines.push(`启动命令没能执行：${this.launchError}`);
    const tail = this.readStartLog();
    if (tail) lines.push(`Studio 自己停在：${tail}`);
    lines.push(`等了 ${Math.round(this.startTimeoutMs / 1000)} 秒 Studio 还没准备好。可以打开 Tela 文件夹，双击「启动TelaStudio.bat」看它报什么错；它启动好以后回到这里点「重新检测」。`);
    return this.statusOf(this.canLaunch ? 'not-running' : 'not-found', { baseUrl, message: '引擎没能启动起来', detail: lines.join('\n') });
  }

  private async probe(): Promise<EngineStatus> {
    const baseUrl = this.baseUrl;
    let client: TelaClient;
    try {
      client = this.createClient();
    } catch {
      return this.offline(baseUrl, '地址无效');
    }
    const probe: StatusProbe = await client.status();
    if (probe.kind === 'studio') return projectStatus(baseUrl, probe.status, this.canLaunch);
    if (probe.kind === 'conflict') return this.conflict(baseUrl, probe.detail);
    return this.offline(baseUrl, probe.detail);
  }

  /** True when something already answers on the port: launching another Studio would not help. */
  private answered(status: EngineStatus): boolean {
    return status.state === 'connected' || status.state === 'incompatible' || status.state === 'port-conflict';
  }

  /**
   * Launch Tela Studio and wait (up to 2 minutes) until it answers. Emits engine.status on the
   * way. Resolves with the status even when Studio never came up; only "there is nothing to
   * launch" is an error. Calls that overlap are one launch: the first one is awaited by all.
   */
  async start(): Promise<EngineStatus> {
    // Claimed before the first await, so two calls in the same tick cannot both get past it.
    this.startCall ??= this.startOnce().finally(() => {
      this.startCall = null;
    });
    return this.startCall;
  }

  private async startOnce(): Promise<EngineStatus> {
    const current = await this.getStatus(true);
    if (this.answered(current)) return current;
    if (!this.canLaunch) throw new RpcFailure('unavailable', '没有找到 Tela Studio 的安装目录，请到设置里选择');
    this.launchError = null;
    this.starting = this.launchAndWait();
    try {
      return await this.starting;
    } finally {
      this.starting = null;
    }
  }

  /**
   * Show Studio's page in the default browser, bringing Studio up first when it is down. A page
   * nothing would answer is never opened: when Studio could not be made ready, `opened` is false
   * and the status says why.
   */
  async open(): Promise<EngineOpenResult> {
    let status: EngineStatus;
    try {
      status = await this.start();
    } catch (err) {
      // Nothing to launch from: tell the page instead of throwing at it.
      return { status: await this.getStatus(), opened: false, reason: err instanceof RpcFailure ? err.message : String(err) };
    }
    if (!this.answered(status) || status.state === 'port-conflict') return { status, opened: false, reason: status.message };
    this.openUrl(`${this.baseUrl}/`);
    return { status, opened: true, reason: null };
  }

  private async launchAndWait(): Promise<EngineStatus> {
    this.emitStatus(this.startingStatus());
    this.launchStudio();
    const deadline = Date.now() + this.startTimeoutMs;
    let status: EngineStatus = this.startingStatus();
    while (!this.stopped && Date.now() < deadline) {
      await this.pause(START_POLL_MS);
      if (this.stopped) break;
      status = await this.probe();
      if (this.answered(status)) {
        this.cache = { at: Date.now(), status };
        this.emitStatus(status);
        return status;
      }
    }
    status = this.stopped ? status : await this.probe();
    if (!this.stopped) {
      // Something answered, but not a usable Studio: that is its own message. Otherwise it never came up.
      const final = this.answered(status) ? status : this.startFailed(status.baseUrl);
      this.cache = { at: Date.now(), status: final };
      this.emitStatus(final);
      return final;
    }
    return status;
  }

  /** Spawn Studio detached: we never own that process, so we can never stop it either. */
  private launchStudio(): void {
    const dir = this.settings.current.studioDir;
    if (!dir) return;
    const port = new URL(this.baseUrl).port || '80';
    // PYTHONUNBUFFERED: what Studio prints reaches the log as it happens, so a start that hangs
    // still leaves its last words there.
    const env = { ...process.env, TELA_NO_BROWSER: '1', TELA_PORT: port, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' };
    // Studio starts without a console window; what it would have printed goes to a log instead.
    const logFd = this.openStartLog();
    const opts: SpawnOptions = { cwd: dir, detached: true, stdio: logFd === null ? 'ignore' : ['ignore', logFd, logFd], windowsHide: true, env };
    const python = join(dir, 'studio', '.venv', 'Scripts', 'python.exe');
    try {
      const child = existsSync(python) ? this.spawnImpl(python, ['-m', 'studio.app'], opts) : this.spawnImpl('cmd.exe', ['/c', `"${join(dir, '启动TelaStudio.bat')}"`], opts);
      child.on('error', (err) => {
        this.launchError = err.message;
        logWarn('engine', `launch failed: ${err.message}`);
      });
      child.unref();
    } catch (err) {
      this.launchError = err instanceof Error ? err.message : String(err);
      logWarn('engine', `launch failed: ${this.launchError}`);
    } finally {
      // The child has its own handle now; ours is only needed for the spawn.
      if (logFd !== null) closeSync(logFd);
    }
  }

  private startLogFile(): string {
    return join(this.settings.dir, 'logs', START_LOG_FILE);
  }

  private openStartLog(): number | null {
    try {
      mkdirSync(join(this.settings.dir, 'logs'), { recursive: true });
      // "w": the file always describes the latest start.
      return openSync(this.startLogFile(), 'w');
    } catch {
      return null;
    }
  }

  /** The last lines of the newest start log (secrets and paths removed), or null when there is none. */
  readStartLog(): string | null {
    let text: string;
    try {
      const file = this.startLogFile();
      const fd = openSync(file, 'r');
      try {
        const size = statSync(file).size;
        const start = Math.max(0, size - 4000);
        const buf = Buffer.alloc(size - start);
        const read = readSync(fd, buf, 0, buf.length, start);
        text = buf.subarray(0, read).toString('utf8');
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
    return logTail(text);
  }

  /** Show the Tela install folder in Explorer, where 启动TelaStudio.bat lives; the folder, or null when none is set. */
  reveal(): string | null {
    const dir = this.settings.current.studioDir;
    if (!dir) return null;
    (this.openDir ?? ((d: string) => windowsShell.openFile(d)))(dir);
    return dir;
  }

  // -------------------------------------------------------------------------
  // Background polling
  // -------------------------------------------------------------------------

  startPolling(): void {
    if (this.pollTimer) return;
    const schedule = () => {
      this.pollTimer = setTimeout(async () => {
        this.pollTimer = null;
        await this.tick();
        if (!this.stopped) schedule();
      }, this.hasActiveRuns() ? ACTIVE_POLL_MS : IDLE_POLL_MS);
    };
    schedule();
  }

  /** Stop background polling and abort a pending start wait. Never touches Studio itself. */
  shutdown(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.stopped = true;
  }

  /** Queue and progress only (GET /api/task). Throws TelaUnreachable when Studio does not answer. */
  async light(): Promise<{ active: boolean; pending: number; systemBusy: boolean; progressText: string | null }> {
    try {
      const t = await this.createClient().taskState();
      return { active: t.running || !!t.activeId, pending: t.pendingIds.length, systemBusy: t.systemBusy, progressText: t.progressText };
    } catch (err) {
      throw new TelaUnreachable(err instanceof Error ? err.message : describeFetchError(err));
    }
  }

  /**
   * The background tick. While anything is generating, or when the full status was read recently,
   * only queue and progress are refreshed and folded into the status already known; otherwise
   * (idle, and due) the full status is read.
   */
  async refresh(): Promise<EngineStatus> {
    if (this.listenerCount() <= 0) return this.getStatus();
    const known = this.cache;
    let light: Awaited<ReturnType<Engine['light']>>;
    try {
      light = await this.light();
    } catch {
      // /api/task not answering: Studio may have gone away, so find out properly.
      const status = await this.getStatus(true);
      this.emitIfChanged(status);
      return status;
    }
    const busy = light.active || this.hasActiveRuns();
    if (known?.status.state === 'connected' && (busy || Date.now() - known.at < FULL_STATUS_MS)) {
      const status: EngineStatus = { ...known.status, active: light.active, pending: light.pending, systemBusy: light.systemBusy, progressText: light.progressText, checkedAt: nowIso() };
      this.cache = { at: known.at, status };
      this.emitIfChanged(status);
      return status;
    }
    const status = await this.getStatus(true);
    this.emitIfChanged(status);
    return status;
  }

  private emitIfChanged(status: EngineStatus): void {
    const signature = statusSignature(status);
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.emit({ event: 'engine.status', data: { status } });
  }

  private async tick(): Promise<void> {
    try {
      await this.refresh();
    } catch (err) {
      logWarn('engine', `status poll failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private emitStatus(status: EngineStatus): void {
    this.lastSignature = statusSignature(status);
    this.emit({ event: 'engine.status', data: { status } });
  }
}

/** What counts as "the status changed" (VRAM numbers move constantly and are not part of it). */
export function statusSignature(status: EngineStatus): string {
  return [status.state, status.studioVersion, status.compatible, status.systemBusy, status.pending, status.active, status.progressText, status.canLaunch].join('|');
}

function defaultSpawn(command: string, args: string[], opts: SpawnOptions): ChildProcess {
  return spawn(command, args, opts);
}
