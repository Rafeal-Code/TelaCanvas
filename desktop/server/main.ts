// Entry point of the TelaCanvas host service.
// One Node process, one loopback port: static renderer build + /rpc + /events + /media + /healthz.
// A fresh random token is minted at every start; the printed URL carries it in the fragment so
// the renderer can authenticate without the token ever appearing in a request log.

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostApp } from './app';
import { createHttpServer, type HostHttpServer } from './http';
import { logError, logInfo, setVerbose } from './log';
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
  --verbose          打印详细日志`;

/** The desktop folder: server/ and dist-server/ both sit one level below it. */
export function projectRoot(metaUrl = import.meta.url): string {
  return resolve(dirname(fileURLToPath(metaUrl)), '..');
}

export function newToken(): string {
  return randomBytes(16).toString('hex');
}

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
  /** where `.cache/server.json` is written (default: `<desktop>/.cache`) */
  rootDir?: string;
  /** print the URL line (default: yes) */
  announce?: boolean;
  out?: (line: string) => void;
}

export async function startHost(args: CliArgs, opts: StartOptions = {}): Promise<RunningHost> {
  setVerbose(args.verbose);
  const token = newToken();
  const app = new HostApp({ dataDir: args.dataDir ?? undefined, openUrl: opts.openUrl });
  const host: HostHttpServer = createHttpServer({ app, token, staticDir: args.staticDir });
  const port = await listenOn(host.server, args.port);
  const url = `http://${HOST}:${port}/#k=${token}`;

  const root = opts.rootDir ?? projectRoot();
  try {
    mkdirSync(join(root, '.cache'), { recursive: true });
    writeFileSync(join(root, '.cache', 'server.json'), `${JSON.stringify({ port, token, pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`);
  } catch (err) {
    logError('main', 'could not write .cache/server.json', err);
  }

  const out = opts.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  if (opts.announce !== false) out(`TELACANVAS_URL=${url}`);
  logInfo('main', `listening on ${HOST}:${port} pid ${process.pid}`);

  if (args.project) app.openAtStart(args.project);
  app.startEnginePolling();
  if (args.open) (opts.openUrl ?? ((u: string) => windowsShell.openUrl(u)))(url);

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      logInfo('main', 'shutting down');
      await app.shutdown();
      await host.close();
      logInfo('main', 'bye');
    })();
    return closing;
  };
  return { server: host.server, port, token, url, close };
}

/** Run from the command line; resolves with the process exit code. */
export async function main(argv: string[] = process.argv.slice(2), env: Record<string, string | undefined> = process.env): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(argv, env);
  } catch (err) {
    const message = err instanceof Help ? USAGE : `参数不对：${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`;
    process.stderr.write(`${message}\n`);
    return err instanceof Help ? 0 : 2;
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
    host = await startHost(args);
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
