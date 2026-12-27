// The TelaCanvas host as the panel needs it: the one already running on this machine, or a fresh
// one started here and waited for. Nothing is ever stopped on this path, and the record in the
// data folder is never taken on trust (server/instance.ts checks /healthz every time).

import { spawn, type StdioOptions } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { hostUrl, runningHost, type HostRecord } from '../../server/instance';

const POLL_MS = 250;
const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * The data folder the host keeps its settings and its record in: `TELACANVAS_DATA_DIR` when that
 * is set, otherwise `%APPDATA%\TelaCanvas` (or `~/.telacanvas` without APPDATA), which is the
 * app's own default (server/settings.ts). A host started from here is told the same folder with
 * --data, so the two sides always agree.
 */
export function defaultDataDir(env: Record<string, string | undefined> = process.env): string {
  const own = (env.TELACANVAS_DATA_DIR ?? '').trim();
  if (own) return resolve(own);
  const base = (env.APPDATA ?? '').trim();
  return base ? join(base, 'TelaCanvas') : join(homedir(), '.telacanvas');
}

/** The built app: `app/` inside the installed plugin, the desktop folder itself while developing. Null when there is none. */
export function findAppDir(pluginRoot: string): string | null {
  const complete = (dir: string) => existsSync(join(dir, 'dist-server', 'server.mjs')) && existsSync(join(dir, 'dist', 'index.html'));
  return [join(pluginRoot, 'app'), join(pluginRoot, '..')].find(complete) ?? null;
}

/** Where a host started from here writes its log, or null when the folder cannot be made. */
export function hostLogPath(dataDir: string): string | null {
  try {
    const dir = join(dataDir, 'logs');
    mkdirSync(dir, { recursive: true });
    return join(dir, 'host.log');
  } catch {
    return null;
  }
}

/** The host could not be found or started; the message is meant for the user as it is. */
export class HostUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HostUnavailable';
  }
}

export interface Host {
  record: HostRecord;
  /** The address the panel frames; the key travels in the fragment */
  url: string;
  /** True when this call started the host instead of finding it */
  started: boolean;
}

export interface HostOptions {
  /** test seam: the data folder the record lives in (default: the app's own default) */
  dataDir?: string;
  /** test seam: fetch, for /healthz and nothing else */
  fetchImpl?: typeof fetch;
  /** test seam: starts the host process; `onLaunchError` is called when it cannot even be launched */
  startHost?: (appDir: string, dataDir: string, logFile: string | null, onLaunchError: (err: Error) => void) => void;
  /** test seams: the clock and the pause between checks */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** how long a fresh host gets to answer before the panel gives up */
  timeoutMs?: number;
}

/** The running host for `dataDir`, started first if there is none. */
export async function ensureHost(appDir: string, opts: HostOptions = {}): Promise<Host> {
  const dataDir = opts.dataDir ?? defaultDataDir();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const found = await runningHost(dataDir, { fetchImpl });
  if (found) return { record: found, url: hostUrl(found), started: false };

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const logFile = hostLogPath(dataDir);
  const where = logFile ? `启动日志：${logFile}` : '没有留下启动日志';
  let launchError: Error | null = null;
  (opts.startHost ?? startHostDetached)(appDir, dataDir, logFile, (err) => {
    launchError = err;
  });
  // The callback above runs between two checks; a function keeps the compiler from assuming it never ran.
  const launchFailure = (): Error | null => launchError;

  const deadline = now() + timeoutMs;
  for (;;) {
    const record = await runningHost(dataDir, { fetchImpl, timeoutMs: 1000 });
    if (record) return { record, url: hostUrl(record), started: true };
    const failure = launchFailure();
    if (failure) throw new HostUnavailable(`画布服务没能启动：${failure.message}。${where}`);
    if (now() >= deadline) throw new HostUnavailable(`画布服务没能及时启动（等了 ${Math.round(timeoutMs / 1000)} 秒）。${where}`);
    await sleep(POLL_MS);
  }
}

/**
 * `node dist-server/server.mjs --no-open`, detached and without a window, so it outlives this
 * plugin process; its stderr goes to `logFile`. A host already on that data folder stays the one
 * in charge: the newcomer notices, prints the address and leaves.
 */
function startHostDetached(appDir: string, dataDir: string, logFile: string | null, onLaunchError: (err: Error) => void): void {
  const logFd = logFile ? openSync(logFile, 'a') : null;
  const stdio: StdioOptions = ['ignore', 'ignore', logFd ?? 'ignore'];
  const child = spawn(
    process.execPath,
    [join(appDir, 'dist-server', 'server.mjs'), '--no-open', `--data=${dataDir}`, `--static=${join(appDir, 'dist')}`],
    { cwd: appDir, detached: true, stdio, windowsHide: true },
  );
  // The child owns its copy of the log handle from here on; only a failed launch comes back to this end.
  const letGo = () => {
    if (logFd !== null) closeSync(logFd);
  };
  child.once('spawn', letGo);
  child.once('error', (err) => {
    letGo();
    onLaunchError(err);
  });
  child.unref();
}
