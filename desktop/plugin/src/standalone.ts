// Standalone launcher: open TelaCanvas without any AI harness (ZCode, Claude, Cursor...).
// Uses the same data folder and singleton rule as the plugin, so starting it twice just opens
// the already-running canvas in the browser — never a second service writing the same project.

import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostUrl, runningHost, type HostRecord } from '../../server/instance';
import { defaultDataDir } from './host';
import { callRpc } from './canvas';
import { openBrowserUrl } from './browser';

export const DEFAULT_STANDALONE_PORT = 17880;

export interface StandaloneOptions {
  appDir: string | null;
  dataDir: string;
  port: number;
  projectDir: string | null;
  open: boolean;
  stop: boolean;
  force: boolean;
  foreground: boolean;
  timeoutMs: number;
}

export function parseStandaloneArgs(argv: string[], env: Record<string, string | undefined> = process.env): StandaloneOptions {
  const opts: StandaloneOptions = {
    appDir: null,
    dataDir: defaultDataDir(env),
    port: DEFAULT_STANDALONE_PORT,
    projectDir: null,
    open: true,
    stop: false,
    force: false,
    foreground: false,
    timeoutMs: 20_000,
  };
  let skipNext = false;
  for (let i = 0; i < argv.length; i++) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    const a = argv[i];
    const eq = a.indexOf('=');
    const name = eq >= 0 ? a.slice(0, eq) : a;
    const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
    const value = (label: string): string => {
      const v = inline ?? (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined);
      if (v === undefined || !v.trim()) throw new Error(`${label} 后面要跟一个值`);
      if (inline === undefined) skipNext = true;
      return v;
    };
    switch (name) {
      case '--app':
        opts.appDir = resolve(value('--app'));
        break;
      case '--data':
      case '--data-dir':
        opts.dataDir = resolve(value('--data'));
        break;
      case '--port': {
        const raw = value('--port');
        const port = Number(raw);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`端口不对：${raw}`);
        opts.port = port;
        break;
      }
      case '--project':
        opts.projectDir = resolve(value('--project'));
        break;
      case '--no-open':
        opts.open = false;
        break;
      case '--open':
        opts.open = true;
        break;
      case '--stop':
        opts.stop = true;
        break;
      case '--force':
        opts.force = true;
        break;
      case '--foreground':
        opts.foreground = true;
        break;
      case '--help':
      case '-h':
        throw new StandaloneHelp();
      default:
        throw new Error(`不认识的参数：${a}`);
    }
  }
  return opts;
}

export class StandaloneHelp extends Error {}

export const STANDALONE_USAGE = `TelaCanvas 独立启动器（不依赖任何 AI 工具）
用法：node standalone.mjs [选项]
  --project=<文件夹>  启动后打开指定工程（可选；不填沿用上次打开的工程）
  --port=<端口>       端口（默认 ${DEFAULT_STANDALONE_PORT}，被占用自动顺延；已经在跑的服务会直接复用）
  --data=<文件夹>     设置与 host.json 所在目录（默认与插件相同：%APPDATA%\\TelaCanvas 或 TELACANVAS_DATA_DIR）
  --app=<文件夹>      画布构建目录（含 dist 和 dist-server；默认自动找旁边的 app/）
  --no-open           只启动后台服务，不自动打开浏览器
  --foreground        前台运行并打印日志（Ctrl+C 停止服务）
  --stop              停止当前画布服务（有正在生成的任务时会拒绝，除非再加 --force）
  --help              显示帮助`;

/** Find the folder holding `dist/` and `dist-server/` relative to where this script sits. */
export function findStandaloneAppDir(hereDir: string, explicit?: string | null): string | null {
  const complete = (dir: string) => existsSync(join(dir, 'dist-server', 'server.mjs')) && existsSync(join(dir, 'dist', 'index.html'));
  const candidates = [
    ...(explicit ? [resolve(explicit)] : []),
    join(hereDir, 'app'),
    hereDir,
    resolve(hereDir, '..'),
    resolve(hereDir, '..', '..'),
  ];
  return candidates.find(complete) ?? null;
}

export interface StandaloneDeps {
  /** directory this script lives in (defaults to the bundled file's own directory) */
  hereDir?: string;
  findRunning?: (dataDir: string) => Promise<HostRecord | null>;
  startProcess?: (appDir: string, extraArgs: string[], foreground: boolean, onExit: (code: number | null) => void) => void;
  openBrowser?: (url: string) => void;
  stopProcess?: (pid: number) => void;
  countActiveRuns?: (record: HostRecord) => Promise<number>;
  openProject?: (record: HostRecord, dir: string) => Promise<unknown>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  out?: (line: string) => void;
  errOut?: (line: string) => void;
}

export async function runStandalone(opts: StandaloneOptions, deps: StandaloneDeps = {}): Promise<number> {
  const findRunning = deps.findRunning ?? ((dir: string) => runningHost(dir));
  const openBrowser = deps.openBrowser ?? openBrowserUrl;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = deps.now ?? Date.now;
  const out = deps.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  const errOut = deps.errOut ?? ((line: string) => process.stderr.write(`${line}\n`));

  if (opts.stop) {
    const record = await findRunning(opts.dataDir);
    if (!record) {
      out('TelaCanvas 画布服务当前没有在运行。');
      return 0;
    }
    if (!opts.force) {
      const countActive =
        deps.countActiveRuns ??
        (async (rec: HostRecord) => {
          const res = await callRpc(rec, 'run.list', {});
          return res.runs.filter((r) => r.state === 'queued' || r.state === 'running').length;
        });
      try {
        const active = await countActive(record);
        if (active > 0) {
          errOut(`有 ${active} 个生成任务正在排队或运行，已取消停止。确认要强行停止请再加 --force。`);
          return 3;
        }
      } catch (err) {
        errOut(`没能确认生成任务状态（${err instanceof Error ? err.message : String(err)}），为安全起见未停止服务。`);
        return 3;
      }
    }
    (deps.stopProcess ?? ((pid: number) => process.kill(pid, 'SIGTERM')))(record.pid);
    const deadline = now() + 8000;
    while (now() < deadline) {
      if (!(await findRunning(opts.dataDir))) {
        out('TelaCanvas 画布服务已停止。');
        return 0;
      }
      await sleep(200);
    }
    errOut('已发送停止信号，但服务还在退出收尾，稍后可再检查。');
    return 1;
  }

  const appDir = findStandaloneAppDir(deps.hereDir ?? dirname(fileURLToPath(import.meta.url)), opts.appDir);
  if (!appDir) {
    errOut('没有找到画布程序（dist/index.html 和 dist-server/server.mjs）。请先用 --app 指定，或在 desktop 目录跑过 npm run build。');
    return 2;
  }

  const openProject =
    deps.openProject ??
    (async (rec: HostRecord, dir: string) => {
      const cur = await callRpc(rec, 'project.current', {}).catch(() => null);
      if (cur && cur.dir.toLowerCase() === dir.toLowerCase()) return cur;
      return callRpc(rec, 'project.open', { dir });
    });

  const already = await findRunning(opts.dataDir);
  if (already) {
    if (opts.projectDir) {
      try {
        await openProject(already, opts.projectDir);
      } catch (err) {
        errOut(`画布服务在运行，但打开工程 ${opts.projectDir} 时被拒绝：${err instanceof Error ? err.message : String(err)}`);
        return 4;
      }
    }
    const url = hostUrl(already);
    out(`TELACANVAS_URL=${url}`);
    out(`TelaCanvas 已经在运行，直接打开它：${url}`);
    if (opts.open) openBrowser(url);
    return 0;
  }

  const logDir = join(opts.dataDir, 'logs');
  let logFile: string | null = null;
  try {
    mkdirSync(logDir, { recursive: true });
    logFile = join(logDir, 'standalone-host.log');
  } catch {
    logFile = null;
  }

  const startProcess =
    deps.startProcess ??
    ((dirApp: string, extraArgs: string[], fg: boolean, onExit: (code: number | null) => void) => {
      let logFd: number | null = null;
      if (!fg && logFile) {
        try {
          logFd = openSync(logFile, 'a');
        } catch {
          logFd = null;
        }
      }
      let closed = false;
      const closeLog = () => {
        if (closed || logFd === null) return;
        closed = true;
        try {
          closeSync(logFd);
        } catch {
          /* already closed */
        }
      };
      const child = spawn(
        process.execPath,
        [join(dirApp, 'dist-server', 'server.mjs'), ...extraArgs],
        fg
          ? { cwd: dirApp, stdio: 'inherit', env: { ...process.env, TELCANVAS_NO_OPEN: '1' } }
          : { cwd: dirApp, detached: true, stdio: ['ignore', logFd ?? 'ignore', logFd ?? 'ignore'], windowsHide: true },
      );
      child.once('spawn', closeLog);
      child.once('error', () => {
        closeLog();
        onExit(-1);
      });
      child.once('exit', (code) => onExit(code));
      if (!fg) child.unref();
    });

  const exitState: { code: number | null } = { code: null };
  startProcess(appDir, [`--port=${opts.port}`, `--data=${opts.dataDir}`, `--static=${join(appDir, 'dist')}`, '--no-open'], opts.foreground, (code) => {
    exitState.code = code ?? -1;
  });

  const deadline = now() + opts.timeoutMs;
  for (;;) {
    const record = await findRunning(opts.dataDir);
    if (record) {
      if (opts.projectDir) {
        try {
          await openProject(record, opts.projectDir);
        } catch (err) {
          errOut(`画布服务已启动，但打开工程 ${opts.projectDir} 失败：${err instanceof Error ? err.message : String(err)}`);
          return 4;
        }
      }
      const url = hostUrl(record);
      out(`TELACANVAS_URL=${url}`);
      out(`TelaCanvas 已启动：${url}`);
      out(opts.foreground ? '按 Ctrl+C 停止画布服务。' : '画布服务在后台运行（无窗口），关闭本窗口不影响使用。');
      if (opts.open) openBrowser(url);
      if (opts.foreground) {
        await new Promise<void>((done) => {
          const tick = () => {
            if (exitState.code !== null) done();
            else setTimeout(tick, 300);
          };
          tick();
        });
      }
      return 0;
    }
    if (exitState.code !== null) {
      errOut(`画布服务启动失败（退出码 ${exitState.code}）。${logFile ? `启动日志：${logFile}` : '请用 --foreground 查看报错。'}`);
      return 1;
    }
    if (now() >= deadline) {
      errOut(`画布服务没能及时启动（等了 ${Math.round(opts.timeoutMs / 1000)} 秒）。${logFile ? `启动日志：${logFile}` : ''}`);
      return 1;
    }
    await sleep(250);
  }
}

async function main(): Promise<void> {
  let opts: StandaloneOptions;
  try {
    opts = parseStandaloneArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof StandaloneHelp) {
      process.stdout.write(`${STANDALONE_USAGE}\n`);
      process.exitCode = 0;
      return;
    }
    process.stderr.write(`参数不对：${err instanceof Error ? err.message : String(err)}\n\n${STANDALONE_USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  process.exitCode = await runStandalone(opts);
}

const entry = process.argv[1] ? resolve(process.argv[1]) : '';
if (entry && entry === resolve(fileURLToPath(import.meta.url))) {
  void main();
}
