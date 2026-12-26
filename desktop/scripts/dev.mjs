// Development runner: three processes, one Ctrl+C.
//   1. esbuild watch      -> dist-server/server.mjs
//   2. supervisor         -> restarts the host on 127.0.0.1:17880 whenever the bundle changes
//   3. vite dev server    -> the renderer on 127.0.0.1:17879 (proxies /rpc /events /media /healthz)
// It opens nothing; both URLs are printed.
import { spawn, execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { context } from 'esbuild';
import { bundleOptions, outfile, root } from './build-server.mjs';

const HOST_PORT = 17880;
const UI_PORT = 17879;
const RESTART_DEBOUNCE_MS = 200;
const CRASH_BACKOFF_MS = 1500;
const MAX_QUICK_CRASHES = 5;

const log = (scope, message) => console.log(`[dev:${scope}] ${message}`);

/** PIDs that currently LISTEN on `port` (Windows only; other platforms return []). */
export async function pidsOnPort(port) {
  if (process.platform !== 'win32') return [];
  let stdout = '';
  try {
    ({ stdout } = await execFile('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }));
  } catch {
    return [];
  }
  const pids = new Set();
  const pattern = new RegExp(`^\\s*TCP\\s+\\S+:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)\\s*$`);
  for (const line of stdout.split(/\r?\n/)) {
    const m = pattern.exec(line);
    if (m && m[1] !== '0' && m[1] !== String(process.pid)) pids.add(m[1]);
  }
  return [...pids];
}

function taskkill(pid) {
  return new Promise((done) => {
    execFile('taskkill', ['/PID', pid, '/F', '/T'], { windowsHide: true }, () => done());
  });
}

/**
 * Make sure the host port is free. The only process it will ever stop is a TelaCanvas host this
 * project started itself (the pid it wrote to .cache/server.json); anything else on the port is
 * left alone and reported.
 */
export async function freePort(port) {
  const file = join(root, '.cache', 'server.json');
  let stale = null;
  try {
    const info = JSON.parse(readFileSync(file, 'utf8'));
    if (info?.port === port && Number.isInteger(info.pid) && info.pid > 0 && info.pid !== process.pid) stale = info;
  } catch {
    /* no record: nothing of ours is known to be running */
  }
  if (!stale) {
    const others = await pidsOnPort(port);
    if (others.length) log('host', `port ${port} is used by another program (pid ${others.join(', ')}); the host will pick the next port`);
    return true;
  }
  log('host', `stopping the stale TelaCanvas host from last time (pid ${stale.pid})`);
  await taskkill(stale.pid);
  for (let i = 0; i < 10; i++) {
    if (!(await pidsOnPort(port)).length) return true;
    await new Promise((done) => setTimeout(done, 400));
  }
  return false;
}

export class Supervisor {
  constructor() {
    this.child = null;
    this.stopping = false;
    this.restartTimer = null;
    this.quickCrashes = 0;
  }

  /** Called whenever the bundle changed. */
  bundleChanged() {
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => void this.restart(), RESTART_DEBOUNCE_MS);
  }

  async killChild() {
    const child = this.child;
    if (!child) return;
    this.child = null;
    if (child.exitCode !== null) return;
    await new Promise((done) => {
      const timer = setTimeout(done, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        done();
      });
      child.kill();
    });
  }

  async restart() {
    if (this.stopping) return;
    await this.killChild();
    if (!(await freePort(HOST_PORT))) {
      log('host', `could not free port ${HOST_PORT}; will retry on the next change`);
      return;
    }
    this.spawn();
  }

  spawn() {
    const child = spawn(process.execPath, [outfile, `--port=${HOST_PORT}`, '--no-open'], {
      cwd: root,
      stdio: 'inherit',
      detached: false,
    });
    this.child = child;
    const started = Date.now();
    log('host', `started pid ${child.pid} on http://127.0.0.1:${HOST_PORT}`);
    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      if (this.stopping) return;
      const quick = Date.now() - started < 4000;
      this.quickCrashes = quick ? this.quickCrashes + 1 : 1;
      log('host', `exited (code ${code ?? signal ?? '?'})`);
      if (this.quickCrashes >= MAX_QUICK_CRASHES) {
        log('host', 'crashing repeatedly; fix the code, the next successful build restarts it');
        return;
      }
      setTimeout(() => void this.restart(), CRASH_BACKOFF_MS);
    });
  }

  async stop() {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    await this.killChild();
  }
}

async function readHostUrl() {
  const file = join(root, '.cache', 'server.json');
  for (let i = 0; i < 40; i++) {
    if (existsSync(file)) {
      try {
        const info = JSON.parse(readFileSync(file, 'utf8'));
        if (info?.port && info?.token) return `http://127.0.0.1:${info.port}/#k=${info.token}`;
      } catch {
        /* half-written; retry */
      }
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  return null;
}

async function main() {
  const supervisor = new Supervisor();
  const restartPlugin = {
    name: 'telacanvas-restart',
    setup(b) {
      b.onEnd((result) => {
        if (result.errors.length === 0) supervisor.bundleChanged();
        else log('host', `bundle has ${result.errors.length} error(s); keeping the previous build`);
      });
    },
  };
  const watchCtx = await context({ ...bundleOptions, plugins: [restartPlugin] });
  await watchCtx.watch();

  const vite = await createViteServer({
    configFile: join(root, 'vite.config.ts'),
    server: { port: UI_PORT, strictPort: false, open: false },
  });
  await vite.listen();
  const uiUrl = vite.resolvedUrls?.local?.[0] ?? `http://127.0.0.1:${UI_PORT}/`;
  const hostUrl = await readHostUrl();
  const token = hostUrl ? hostUrl.split('#k=')[1] : null;

  console.log('');
  console.log(`  UI    ${uiUrl}${token ? `#k=${token}` : ''}`);
  console.log(`  host  ${hostUrl ?? `http://127.0.0.1:${HOST_PORT}/ (still starting...)`}`);
  console.log('  Ctrl+C stops everything');
  console.log('');

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log('\n[dev] shutting down...');
    await supervisor.stop();
    await watchCtx.dispose().catch(() => undefined);
    await vite.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isCli = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isCli) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
