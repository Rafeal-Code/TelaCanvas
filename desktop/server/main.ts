// Entry point of the TelaCanvas host service.
// One Node process, one loopback port: static renderer build + /rpc + /events + /media + /healthz.
// A fresh random token is minted at every start; the printed URL carries it in the fragment so
// the renderer can authenticate without the token ever appearing in a request log.
// One data folder has at most one host: a start that finds the host from last time still alive
// just opens it, and stops nothing.

import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import { isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RPC } from '../core/contract';
import { HostApp } from './app';
import { createHttpServer, type HostHttpServer } from './http';
import { clearHostRecord, hostUrl, newInstanceId, runningHost, writeHostRecord, type HostRecord } from './instance';
import { logError, logInfo, setVerbose } from './log';
import { defaultDataDir } from './settings';
import { windowsShell } from './shell';

export const DEFAULT_PORT = 17880;
export const HOST = '127.0.0.1';
const PORT_ATTEMPTS = 20;

export interface CliArgs {
  port: number;
  dataDir: string | null;
  staticDir: string;
  project: string | null;
  open: boolean;
  verbose: boolean;
}

export function parseArgs(argv: string[], env: Record<string, string | undefined> = process.env): CliArgs {
  const args: CliArgs = {
    port: DEFAULT_PORT,
    dataDir: null,
    staticDir: 'dist',
    project: null,
    open: env.TELCANVAS_NO_OPEN !== '1',
    verbose: false,
  };
  const take = (inline: string | undefined, next: string | undefined): string | undefined => {
    if (inline !== undefined) return inline;
    return next !== undefined && !next.startsWith('--') ? next : undefined;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf('=');
    const name = eq >= 0 ? a.slice(0, eq) : a;
    const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
    switch (name) {
      case '--port': {
        const raw = take(inline, argv[i + 1]);
        if (raw === undefined) throw new Error('--port 后面要跟一个数字');
        if (inline === undefined) i++;
        const port = Number(raw);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`端口不对：${raw}`);
        args.port = port;
        break;
      }
      case '--data':
      case '--data-dir': {
        const raw = take(inline, argv[i + 1]);
        if (!raw) throw new Error('--data 后面要跟一个文件夹');
        if (inline === undefined) i++;
        args.dataDir = resolve(raw);
        break;
      }
      case '--static': {
        const raw = take(inline, argv[i + 1]);
        if (!raw) throw new Error('--static 后面要跟一个文件夹');
        if (inline === undefined) i++;
        args.staticDir = resolve(raw);
        break;
      }
      case '--project': {
        const raw = take(inline, argv[i + 1]);
        if (!raw || !isAbsolute(raw)) throw new Error('--project 后面要跟工程文件夹的完整路径');
        if (inline === undefined) i++;
        args.project = resolve(raw);
        break;
      }
      case '--no-open':
        args.open = false;
        break;
      case '--verbose':
      case '-v':
        args.verbose = true;
        break;
      case '--help':
      case '-h':
        throw new Help();
      default:
        throw new Error(`不认识的参数：${a}`);
    }
  }
  return args;
}

class Help extends Error {}

export const USAGE = `TelaCanvas 宿主服务
用法：node server [选项]
  --port=<端口>      监听端口（默认 ${DEFAULT_PORT}，被占用时自动往后找）
  --data=<文件夹>    设置文件的存放位置（默认 %APPDATA%\\TelaCanvas）
  --static=<文件夹>  界面构建产物（默认 dist）
  --project=<文件夹> 启动时打开的工程
  --no-open          不自动打开浏览器
  --verbose          打印详细日志

同一个数据文件夹同一时间只会有一个服务：上一次启动的那个还在运行时，这次启动只会打开它。`;

/** Listen on `preferred`, or the next free port when it is taken. */
export async function listenOn(server: Server, preferred: number): Promise<number> {
  let lastError: unknown = null;
  for (let i = 0; i < PORT_ATTEMPTS; i++) {
    const port = preferred === 0 ? 0 : preferred + i;
    if (port > 65535) break;
    try {
      return await new Promise<number>((resolveListen, rejectListen) => {
        const onError = (err: Error & { code?: string }) => {
          server.off('listening', onListening);
          rejectListen(err);
        };
        const onListening = () => {
          server.off('error', onError);
          const address = server.address();
          resolveListen(typeof address === 'object' && address ? address.port : port);
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen({ port, host: HOST, exclusive: true });
      });
    } catch (err) {
      lastError = err;
      const code = (err as { code?: string }).code;
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw err;
      if (preferred === 0) break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('没有找到可以用的端口');
}

export interface RunningHost {
  server: Server;
  port: number;
  token: string;
  url: string;
  close(): Promise<void>;
}

export interface StartOptions {
  /** test seam: opens the browser */
  openUrl?: (url: string) => void;
  /** test seam: fetch, for the engine and for nothing else here */
  fetchImpl?: typeof fetch;
  /** test seam: this run's instance id (default: random) */
  instance?: string;
  /** print the URL line (default: yes) */
  announce?: boolean;
  out?: (line: string) => void;
}

export function newToken(): string {
  return randomBytes(16).toString('hex');
}

/**
 * Isolated test runs (e2e/setup.mjs) keep every Studio-related file lookup inside one throwaway
 * folder: as far as install detection, install planning and launching are concerned, nothing
 * outside it exists, so a real install on the machine can be neither adopted nor started.
 */
function scopedExists(root: string): (p: string) => boolean {
  const prefix = `${resolve(root).toLowerCase()}${sep}`;
  return (p) => `${resolve(p).toLowerCase()}${sep}`.startsWith(prefix) && existsSync(p);
}

export async function startHost(args: CliArgs, opts: StartOptions = {}): Promise<RunningHost> {
  setVerbose(args.verbose);
  const token = newToken();
  const instance = opts.instance ?? newInstanceId();
  // Isolated test runs point the one-click install at a local stand-in for GitHub through these; unset means the real thing.
  const githubApiBase = process.env.TELACANVAS_SETUP_GITHUB_API || undefined;
  const githubBase = process.env.TELACANVAS_SETUP_GITHUB || undefined;
  const existsRoot = process.env.TELACANVAS_EXISTS_ROOT || undefined;
  const app = new HostApp({ dataDir: args.dataDir ?? undefined, openUrl: opts.openUrl, fetchImpl: opts.fetchImpl, githubApiBase, githubBase, exists: existsRoot ? scopedExists(existsRoot) : undefined });
  const host: HostHttpServer = createHttpServer({ app, token, staticDir: args.staticDir, instance });
  const port = await listenOn(host.server, args.port);
  const url = hostUrl({ port, token });

  const record: HostRecord = { port, token, pid: process.pid, startedAt: new Date().toISOString(), instance };
  const recordError = writeHostRecord(app.settings.dir, record);
  if (recordError) logError('main', 'could not write the host record', recordError);

  const out = opts.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  if (opts.announce !== false) out(`TELACANVAS_URL=${url}`);
  logInfo('main', `listening on ${HOST}:${port} pid ${process.pid}`);

  if (args.project) app.openAtStart(args.project);
  app.startEnginePolling();
  app.loadSetupState();
  // The one place "start Studio with the canvas" is honoured: here, not in any panel or plugin.
  app.autoStartStudioOnce();
  if (args.open) (opts.openUrl ?? ((u: string) => windowsShell.openUrl(u)))(url);

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      logInfo('main', 'shutting down');
      await app.shutdown();
      await host.close();
      clearHostRecord(app.settings.dir, instance);
      logInfo('main', 'bye');
    })();
    return closing;
  };
  return { server: host.server, port, token, url, close };
}

export interface MainOptions {
  /** test seams */
  fetchImpl?: typeof fetch;
  openUrl?: (url: string) => void;
  out?: (line: string) => void;
}

/** Ask the running host to open a project; a refusal goes to the console and changes nothing else. */
async function askToOpen(record: HostRecord, dir: string, opts: MainOptions): Promise<void> {
  const warn = (message: string) => process.stderr.write(`${message}\n`);
  try {
    const res = await (opts.fetchImpl ?? fetch)(`http://127.0.0.1:${record.port}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${record.token}` },
      body: JSON.stringify({ method: RPC.projectOpen, params: { dir } }),
      signal: AbortSignal.timeout(30_000),
      redirect: 'error',
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
    if (!res.ok || !body?.ok) warn(`没能打开工程：${body?.error?.message ?? `服务没有答应（${res.status}）`}`);
  } catch (err) {
    warn(`没能打开工程：${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Run from the command line; resolves with the process exit code. */
export async function main(argv: string[] = process.argv.slice(2), env: Record<string, string | undefined> = process.env, opts: MainOptions = {}): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(argv, env);
  } catch (err) {
    const message = err instanceof Help ? USAGE : `参数不对：${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`;
    process.stderr.write(`${message}\n`);
    return err instanceof Help ? 0 : 2;
  }
  const out = opts.out ?? ((line: string) => process.stdout.write(`${line}\n`));

  // The host from last time is still running on this data folder: bring it forward. Nothing is
  // stopped to make room, so a generation in flight there keeps going.
  const running = await runningHost(args.dataDir ?? defaultDataDir(env), { fetchImpl: opts.fetchImpl });
  if (running) {
    if (args.project) await askToOpen(running, args.project, opts);
    if (args.open) (opts.openUrl ?? ((u: string) => windowsShell.openUrl(u)))(hostUrl(running));
    out(`TELACANVAS_URL=${hostUrl(running)}`);
    out('TelaCanvas 已经在运行，打开的就是那一个。');
    return 0;
  }

  let host: RunningHost | null = null;
  let forced = false;
  const shutdown = (signal: string) => {
    if (forced) process.exit(1);
    if (!host) return process.exit(0);
    forced = true;
    logInfo('main', `received ${signal}`);
    void host
      .close()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        logError('main', 'shutdown failed', err);
        process.exit(1);
      });
    // never keep the console waiting on a stuck stream
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => logError('main', 'unhandled rejection', reason));
  process.on('uncaughtException', (err) => {
    logError('main', 'uncaught exception', err);
    void shutdown('uncaught');
  });
  try {
    host = await startHost(args, { fetchImpl: opts.fetchImpl, openUrl: opts.openUrl, out });
  } catch (err) {
    logError('main', 'could not start', err);
    process.stderr.write(`启动失败：${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
  return new Promise<number>(() => undefined);
}

const entry = process.argv[1] ? resolve(process.argv[1]) : '';
if (entry && entry === resolve(fileURLToPath(import.meta.url))) {
  void main();
}
