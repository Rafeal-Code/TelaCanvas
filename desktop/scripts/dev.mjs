// Development runner: three processes, one Ctrl+C.
//   1. esbuild watch      -> dist-server/server.mjs
//   2. supervisor         -> restarts the host on 127.0.0.1:17880 whenever the bundle changes
//   3. vite dev server    -> the renderer on 127.0.0.1:17879 (proxies /rpc /events /media /healthz)
// It opens nothing; both URLs are printed.
// The dev host gets its own data folder (.cache/dev-data), so it never shares a record, settings
// or a port takeover with the TelaCanvas the user runs on this machine.
import { spawn, execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';
import { context } from 'esbuild';
import { bundleOptions, outfile, root } from './build-server.mjs';

// execFile on its own hands back the child process; only the promisified form resolves with its output.
const run = promisify(execFile);

const HOST_PORT = 17880;
const UI_PORT = 17879;
const RESTART_DEBOUNCE_MS = 200;
const CRASH_BACKOFF_MS = 1500;
const MAX_QUICK_CRASHES = 5;
const DEV_DATA = join(root, '.cache', 'dev-data');
const RECORD_FILE = join(DEV_DATA, 'host.json');

const log = (scope, message) => console.log(`[dev:${scope}] ${message}`);

/** PIDs that currently LISTEN on `port` (Windows only; other platforms return []). */
export async function pidsOnPort(port) {
  if (process.platform !== 'win32') return [];
  let stdout = '';
  try {
    ({ stdout } = await run('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }));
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

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** What answers /healthz on `port`: the body, or null when nothing usable does. */
async function probe(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500), redirect: 'error' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Whether the recorded host is the one this dev setup started and it is still up: it answers
 * /healthz with its own instance id and its pid holds the recorded port.
 */
async function isOurHost(record) {
  const body = await probe(record.port);
  if (body?.app !== 'telacanvas' || body.instance !== record.instance) return false;
  return (await pidsOnPort(record.port)).includes(String(record.pid));
}

function taskkill(pid) {
  // No /T on purpose: a process tree kill would reach the engine that host launched, and
  // that engine is never ours to stop.
  return new Promise((done) => {
    execFile('taskkill', ['/PID', pid, '/F'], { windowsHide: true }, () => done());
  });
}

/**
 * Make sure the host port is free. The only process it will ever stop is the dev host from an
 * earlier run, and only once it has proved to be just that (same instance id, still holding the
 * port). A record whose pid now belongs to something else is left alone. When anything else
 * holds the port the dev host is not started at all, so the vite proxy never points at a stranger.
 */
export async function freePort(port) {
  let record = null;
  try {
    record = JSON.parse(readFileSync(RECORD_FILE, 'utf8'));
  } catch {
    /* no record: nothing of ours is known to be running */
  }
  const pid = record?.pid;
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid)) {
    if (record.port !== port) {
      log('host', `the dev host from last time is on port ${record.port} (pid ${pid}); leaving it alone`);
    } else if (typeof record.instance !== 'string' || !(await isOurHost(record))) {
      log('host', `pid ${pid} holds port ${port} but is not the dev host we started; leaving it alone`);
    } else {
      log('host', `stopping the dev host from last time (pid ${pid})`);
      await taskkill(pid);
      for (let i = 0; i < 10; i++) {
        if (!(await pidsOnPort(port)).length) return true;
        await new Promise((done) => setTimeout(done, 400));
      }
    }
  }
  const others = await pidsOnPort(port);
  if (others.length) {
    const who = (await probe(port))?.app === 'telacanvas' ? 'another TelaCanvas host' : 'another program';
    log('host', `port ${port} is used by ${who} (pid ${others.join(', ')}); the dev host is not started until it is free`);
    return false;
  }
  return true;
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
    const child = spawn(process.execPath, [outfile, `--port=${HOST_PORT}`, `--data=${DEV_DATA}`, '--no-open'], {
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

/** The address of the host this run started; only its own pid in the record counts. */
async function readHostUrl(supervisor) {
  for (let i = 0; i < 40; i++) {
    const pid = supervisor.child?.pid;
    if (pid) {
      try {
        const info = JSON.parse(readFileSync(RECORD_FILE, 'utf8'));
        if (info?.pid === pid && info?.port && info?.token) return `http://127.0.0.1:${info.port}/#k=${info.token}`;
      } catch {
        /* not written yet, or half-written; retry */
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
  const hostUrl = await readHostUrl(supervisor);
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
