// The one-click install end to end on a temporary folder, with a local stand-in for GitHub
// (random port, loopback), a fake Studio behind the engine's fetch seam and a fake process
// spawner that plays Python. No real Studio, no real GitHub, no real download.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import type { ChildProcess } from 'node:child_process';
import type { HostEvent, SetupRequest, SetupRun } from '../core/contract';
import { crc32 } from './zip';
import { Engine, type Spawner } from './engine';
import { SettingsStore } from './settings';
import { SetupRunner, pickEngineRelease, pickStudioRelease, sha256FromSums } from './setup-runner';
import { tempDir } from './testing';

// ---------------------------------------------------------------------------
// A tiny zip writer (store/deflate, optional wrapper folder), the same layout the reader tests use
// ---------------------------------------------------------------------------

function zipOf(files: Array<{ name: string; data: Buffer; deflate?: boolean }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  const offsets: number[] = [];
  let pos = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = f.deflate ? deflateRawSync(f.data) : f.data;
    const crc = crc32(f.data);
    offsets.push(pos);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(f.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    pos += 30 + name.length + data.length;
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(f.deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offsets[offsets.length - 1]!, 42);
    centrals.push(central, name);
  }
  const cd = Buffer.concat(centrals);
  const body = Buffer.concat(locals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cd, eocd]);
}

/** Incompressible bytes, the same for every run: a "binary" that does not shrink to nothing. */
function noise(bytes: number, seed = 7): Buffer {
  const out = Buffer.alloc(bytes);
  let x = seed >>> 0;
  for (let i = 0; i < bytes; i++) {
    x = (x * 1664525 + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

const engineBytes = zipOf([
  { name: 'tela-0.6.3/', data: Buffer.alloc(0) },
  { name: 'tela-0.6.3/bin/tela.exe', data: noise(256 * 1024) },
  { name: 'tela-0.6.3/assets/presets.json', data: Buffer.from('{"a":1}'), deflate: true },
  { name: 'tela-0.6.3/presets/readme.txt', data: Buffer.from('presets') },
]);
const studioBytes = zipOf([
  { name: 'studio/', data: Buffer.alloc(0) },
  { name: 'studio/app.py', data: Buffer.from('print("studio")\n') },
  { name: 'studio/bootstrap.ps1', data: Buffer.from('Write-Host bootstrap\n') },
  { name: 'run_tela.py', data: Buffer.from('import studio.app\n') },
  { name: '启动Tela创作中台.bat', data: Buffer.from('@echo off\r\n') },
]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

// ---------------------------------------------------------------------------
// The stand-in GitHub
// ---------------------------------------------------------------------------

interface GithubState {
  failEngine: boolean;
  stallEngine: boolean;
  fileRequests: number;
  apiRequests: number;
}
const github: GithubState = { failEngine: false, stallEngine: false, fileRequests: 0, apiRequests: 0 };
let server: Server;
let apiBase = '';
let filesBase = '';
const stalled = new Set<ServerResponse>();

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const json = (body: unknown) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/api/repos/sfumato-ai/tela/releases') {
      github.apiRequests++;
      return json([
        { tag_name: 'v0.6.3', prerelease: false, draft: false, assets: [
          { name: 'tela-windows-x86_64-cu134.zip', size: engineBytes.length, digest: `sha256:${sha(engineBytes)}`, browser_download_url: `${filesBase}/sfumato-ai/tela/releases/download/v0.6.3/tela-windows-x86_64-cu134.zip` },
          { name: 'tela-windows-x86_64-cu128.zip', size: 10, digest: 'sha256:' + '0'.repeat(64) },
        ] },
        { tag_name: 'v0.6.4', prerelease: true, draft: false, assets: [{ name: 'tela-windows-x86_64-cu134.zip', size: 1, digest: null }] },
      ]);
    }
    if (url.pathname === '/api/repos/panxxpan/Tela-H3-Studio/releases') {
      github.apiRequests++;
      return json([
        { tag_name: 'v0.6.0', prerelease: false, draft: false, assets: [{ name: 'Tela-H3-Studio-v0.6.0.zip', size: 1, digest: null }] },
        { tag_name: 'v0.5.9', prerelease: false, draft: false, assets: [{ name: 'Tela-H3-Studio-v0.5.9.zip', size: studioBytes.length, digest: `sha256:${sha(studioBytes)}` }] },
      ]);
    }
    if (url.pathname.endsWith('tela-windows-x86_64-cu134.zip')) {
      github.fileRequests++;
      if (github.failEngine) {
        res.writeHead(404);
        return res.end('no such file');
      }
      if (github.stallEngine) {
        res.writeHead(200, { 'content-length': String(engineBytes.length) });
        res.write(engineBytes.subarray(0, 1000));
        stalled.add(res);
        return;
      }
      res.writeHead(200, { 'content-length': String(engineBytes.length) });
      return res.end(engineBytes);
    }
    if (url.pathname.endsWith('Tela-H3-Studio-v0.5.9.zip')) {
      github.fileRequests++;
      res.writeHead(200, { 'content-length': String(studioBytes.length) });
      return res.end(studioBytes);
    }
    if (url.pathname.endsWith('SHA256SUMS.txt')) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  apiBase = `http://127.0.0.1:${port}/api`;
  filesBase = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  for (const r of stalled) r.destroy();
  await new Promise<void>((done) => server.close(() => done()));
});

// ---------------------------------------------------------------------------
// The fake Studio (through the engine's fetch seam) and the fake processes
// ---------------------------------------------------------------------------

interface FakeStudio {
  up: boolean;
  fixAllCalls: number;
  bundleBodies: Array<Record<string, unknown>>;
  downloadFails: boolean;
  readyImage: boolean;
  /** polls left before the current task ends */
  left: number;
  running: boolean;
  taskType: string;
  lastError: string;
  items: Array<{ id: string; state: string; name: string; percent: number }>;
}

class FakeChild extends EventEmitter {
  pid = 4242 + Math.floor(Math.random() * 1000);
  exitCode: null | number = null;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  unref() {}
  kill() {
    this.exitCode = 1;
    return true;
  }
  say(text: string) {
    for (const line of text.split('\n')) this.stdout.emit('data', Buffer.from(`${line}\n`));
  }
  end(code: number) {
    this.exitCode = code;
    setImmediate(() => this.emit('close', code));
  }
  /** print something, then exit 0 */
  end2(text: string) {
    if (text) this.say(text);
    this.end(0);
  }
}

interface Harness {
  runner: SetupRunner;
  settings: SettingsStore;
  studio: FakeStudio;
  spawns: Array<{ command: string; args: string[] }>;
  tmp: string;
  target: string;
  events: SetupRun[];
}

const dirs: string[] = [];

function harness(opts: { gpu?: string; preinstalled?: boolean; request?: Partial<SetupRequest> } = {}): Harness {
  const tmp = tempDir('telacanvas-setup');
  dirs.push(tmp);
  const data = join(tmp, 'data');
  const target = join(tmp, 'AI', 'Tela');
  if (opts.preinstalled) {
    // What a hand-built install looks like: engine package, Studio checkout, its own venv, the old launcher name.
    mkdirSync(join(target, 'studio', '.venv', 'Scripts'), { recursive: true });
    mkdirSync(join(target, 'bin'), { recursive: true });
    writeFileSync(join(target, 'studio', 'app.py'), '# the user\'s own install\n');
    writeFileSync(join(target, 'studio', '.venv', 'Scripts', 'python.exe'), '');
    writeFileSync(join(target, 'studio', '.venv', 'Scripts', 'pythonw.exe'), '');
    writeFileSync(join(target, 'bin', 'tela.exe'), 'user engine');
    writeFileSync(join(target, '启动TelaStudio.bat'), '@echo off\r\n');
    writeFileSync(join(target, 'notes.txt'), 'do not touch');
  }
  const pythonHome = join(tmp, 'py');
  mkdirSync(pythonHome, { recursive: true });
  const basePython = join(pythonHome, 'python.exe');
  writeFileSync(basePython, '');
  const studio: FakeStudio = { up: false, fixAllCalls: 0, bundleBodies: [], downloadFails: false, readyImage: false, left: 0, running: false, taskType: '', lastError: '', items: [] };
  const spawns: Harness['spawns'] = [];
  const events: SetupRun[] = [];
  const settings = new SettingsStore({
    dataDir: data,
    defaults: {
      ...new SettingsStore({ dataDir: join(tmp, 'defaults-only') }).current,
      projectsDir: join(tmp, 'projects'),
      studioDir: null,
      studioBaseUrl: 'http://127.0.0.1:17899',
      githubMirror: 'off',
    },
  });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.pathname === '/api/status') {
      if (!studio.up) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      return new Response(JSON.stringify({
        version: '0.5.9',
        env: { ffmpeg_ok: true, cublas_ok: true, doctor: { tela_version: '0.6.3' } },
        models: { ready_for_image: studio.readyImage, ready_for_video: false },
        config: { models_dir: join(target, 'models'), model_download_source: 'auto' },
        queue: {},
        task: {},
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname === '/api/task') {
      if (studio.running && studio.left > 0 && --studio.left === 0) {
        studio.running = false;
        if (studio.taskType === 'download') {
          studio.items = studio.items.map((i) => ({ ...i, state: 'done', percent: 100 }));
          if (studio.downloadFails) studio.lastError = '模型 X 下载失败：连接被重置';
          else studio.readyImage = true;
        }
      }
      return new Response(JSON.stringify({ running: studio.running, task_type: studio.taskType, title: studio.taskType === 'download' ? '一键配齐' : '补齐环境', progress_text: studio.running ? '进行中…' : '总耗时 1 秒', last_error: studio.lastError, download_items: studio.items, queue: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (method === 'POST' && url.pathname === '/api/fix-all-env') {
      studio.fixAllCalls++;
      studio.running = true;
      studio.taskType = 'env_fix';
      studio.lastError = '';
      studio.left = 2;
      return new Response('{"ok":true}', { status: 200 });
    }
    if (method === 'POST' && url.pathname === '/api/download-bundle') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      studio.bundleBodies.push(body);
      studio.running = true;
      studio.taskType = 'download';
      studio.lastError = '';
      studio.left = 3;
      studio.items = ['dit_image_int4', 'qwen3vl_int4'].map((id) => ({ id, state: 'downloading', name: id, percent: 10 }));
      return new Response(JSON.stringify({ ok: true, models_dir: body.path, precision: 'int4', queued_models: 2, download_source: body.download_source }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 200 });
  };

  const spawnImpl: Spawner = (command, args) => {
    spawns.push({ command, args });
    const child = new FakeChild();
    const last = args[args.length - 1] ?? '';
    setImmediate(() => {
      if (command === 'py.exe' && last.includes('sys.executable')) return child.end2(basePython);
      if (args.includes('venv')) {
        mkdirSync(join(last, 'Scripts'), { recursive: true });
        writeFileSync(join(last, 'Scripts', 'python.exe'), '');
        writeFileSync(join(last, 'Scripts', 'pythonw.exe'), '');
        return child.end2('');
      }
      if (args.includes('pip')) return child.end2('Collecting fastapi\nInstalling collected packages: fastapi\n');
      if (last.includes('import fastapi')) return child.end2('');
      if (last === 'studio.app' || command === 'cmd.exe') {
        // A Studio that comes up a moment later and stays up.
        setTimeout(() => (studio.up = true), 10);
        return child;
      }
      return child.end2('');
    });
    return child as unknown as ChildProcess;
  };

  const emit = (event: HostEvent) => {
    if (event.event === 'setup.progress') events.push(event.data.run);
  };
  const sleep = (ms: number): Promise<void> => new Promise<void>((done) => setTimeout(done, Math.min(ms, 3)));
  const gpuRun = async () => opts.gpu ?? 'NVIDIA GeForce RTX 4060 Laptop GPU, 8188, 6000, 591.86, 8.9';
  const engine = new Engine({ settings, emit, listenerCount: () => 1, fetchImpl, spawnImpl, sleep, exists: (p: string) => existsSync(p), env: {}, drives: [], gpuRun });
  const runner = new SetupRunner({
    dataDir: data,
    settings,
    engine,
    emit,
    spawnImpl,
    exists: existsSync,
    gpuRun,
    sleep,
    githubApiBase: apiBase,
    githubBase: filesBase,
    platform: 'win32',
  });
  return { runner, settings, studio, spawns, tmp, target, events };
}

async function until(check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((done) => setTimeout(done, 10));
  }
}

const settled = (h: Harness) => until(() => h.runner.current().state !== 'running');

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  github.failEngine = false;
  github.stallEngine = false;
  github.fileRequests = 0;
  github.apiRequests = 0;
  for (const r of stalled) r.destroy();
  stalled.clear();
});

const fresh = (h: Harness, over: Partial<SetupRequest> = {}): SetupRequest => ({ dir: join(h.tmp, 'AI'), models: 'image', source: 'auto', autoStart: true, ...over });

describe('the one-click install', () => {
  it('takes an empty folder all the way to "engine ready": packages, venv, launch, env fix, models, verify', async () => {
    const h = harness();
    h.runner.start(fresh(h));
    await settled(h);
    const run = h.runner.current();
    expect(run.state, run.error ?? run.message).toBe('done');
    expect(run).toMatchObject({ step: 'done', percent: 100, dir: h.target, engineVersion: '0.6.3', studioVersion: '0.5.9', error: null });
    expect(run.done).toEqual(['precheck', 'engine', 'studio', 'python', 'launch', 'envfix', 'models', 'verify']);
    // The engine package lost its wrapper folder; the Studio files sit beside bin.
    expect(existsSync(join(h.target, 'bin', 'tela.exe'))).toBe(true);
    expect(existsSync(join(h.target, 'assets', 'presets.json'))).toBe(true);
    expect(existsSync(join(h.target, 'tela-0.6.3'))).toBe(false);
    expect(readFileSync(join(h.target, 'studio', 'app.py'), 'utf8')).toBe('print("studio")\n');
    expect(existsSync(join(h.target, 'run_tela.py'))).toBe(true);
    expect(existsSync(join(h.target, '启动Tela创作中台.bat'))).toBe(true);
    expect(existsSync(join(h.target, 'studio', '.venv', 'Scripts', 'python.exe'))).toBe(true);
    // Python: the py launcher found, a venv made from it, pip run inside it, Studio launched from it.
    const commands = h.spawns.map((s) => `${s.command} ${s.args[0] ?? ''} ${s.args[1] ?? ''}`);
    expect(commands.some((c) => c.startsWith('py.exe -3'))).toBe(true);
    expect(commands.some((c) => /python\.exe -m venv/.test(c))).toBe(true);
    expect(commands.some((c) => /python\.exe -m pip/.test(c))).toBe(true);
    expect(h.spawns[h.spawns.length - 1]).toMatchObject({ args: ['-m', 'studio.app'] });
    expect(h.spawns[h.spawns.length - 1]!.command).toBe(join(h.target, 'studio', '.venv', 'Scripts', 'pythonw.exe'));
    // Studio was asked to fix its runtime and to fetch the image bundle at the recommended precision.
    expect(h.studio.fixAllCalls).toBe(1);
    expect(h.studio.bundleBodies).toEqual([{ path: join(h.target, 'models'), precision: 'auto', playstyles: ['image'], download_source: 'auto' }]);
    expect(h.studio.readyImage).toBe(true);
    // Settings now point at the install, with "start with the canvas" as requested; the leftovers are gone.
    expect(h.settings.current).toMatchObject({ studioDir: h.target, autoStartStudio: true });
    expect(existsSync(join(h.tmp, 'data', 'setup-state.json'))).toBe(false);
    expect(existsSync(join(h.tmp, 'data', 'setup'))).toBe(false);
    expect(readdirSync(join(h.tmp, 'AI')).sort()).toEqual(['Tela']);
    // Progress was published along the way, monotonically.
    expect(h.events.length).toBeGreaterThan(10);
    expect(h.events[h.events.length - 1]).toMatchObject({ state: 'done', percent: 100 });
    expect(h.events.map((e) => e.percent)).toEqual(h.events.map((e) => e.percent).sort((a, b) => a - b));
  });

  it('asks Studio for the image and video bundle when that was chosen, with the chosen download source', async () => {
    const h = harness();
    h.runner.start(fresh(h, { models: 'image-video', source: 'modelscope', autoStart: false }));
    await settled(h);
    expect(h.runner.current().state).toBe('done');
    expect(h.studio.bundleBodies[0]).toMatchObject({ playstyles: ['image', 'video'], download_source: 'modelscope' });
    expect(h.settings.current.autoStartStudio).toBe(false);
  });

  it('a folder that already is a Tela is adopted, not downloaded over: its files stay, only the runtime check and models follow', async () => {
    const h = harness({ preinstalled: true });
    h.runner.start(fresh(h));
    await settled(h);
    const run = h.runner.current();
    expect(run.state, run.error ?? '').toBe('done');
    // The three install steps count as done because the install was already there: nothing was fetched or built.
    expect(run.done).toEqual(['precheck', 'engine', 'studio', 'python', 'launch', 'envfix', 'models', 'verify']);
    expect(h.events.some((e) => e.message.includes('已经是一套 Tela'))).toBe(true);
    expect(github.fileRequests).toBe(0);
    expect(readFileSync(join(h.target, 'bin', 'tela.exe'), 'utf8')).toBe('user engine');
    expect(readFileSync(join(h.target, 'studio', 'app.py'), 'utf8')).toBe('# the user\'s own install\n');
    expect(existsSync(join(h.target, 'notes.txt'))).toBe(true);
    // Nothing was built or installed: Studio was simply launched from the venv that install already has.
    expect(h.spawns).toHaveLength(1);
    expect(h.spawns[0]).toMatchObject({ command: join(h.target, 'studio', '.venv', 'Scripts', 'pythonw.exe'), args: ['-m', 'studio.app'] });
    expect(h.settings.current.studioDir).toBe(h.target);
  });

  it('stops before downloading anything when the GPU cannot run the prebuilt engine', async () => {
    const h = harness({ gpu: 'NVIDIA GeForce GTX 1080 Ti, 11264, 9000, 572.01, 6.1' });
    h.runner.start(fresh(h));
    await settled(h);
    const run = h.runner.current();
    expect(run.state).toBe('failed');
    expect(run.step).toBe('precheck');
    expect(run.error).toContain('sm_61');
    expect(github.apiRequests).toBe(0);
    expect(h.spawns).toHaveLength(0);
    expect(existsSync(join(h.tmp, 'AI'))).toBe(false);
  });

  it('a download that fails stops the run with the reason and a retry hint; retry continues and finishes', async () => {
    const h = harness();
    github.failEngine = true;
    h.runner.start(fresh(h));
    await settled(h);
    const failed = h.runner.current();
    expect(failed.state).toBe('failed');
    expect(failed.step).toBe('engine');
    expect(failed.error).toContain('HTTP 404');
    expect(failed.detail).toContain('重试本步');
    expect(existsSync(join(h.tmp, 'data', 'setup-state.json'))).toBe(true);
    github.failEngine = false;
    h.runner.retry();
    await settled(h);
    expect(h.runner.current()).toMatchObject({ state: 'done', percent: 100 });
    expect(existsSync(join(h.target, 'bin', 'tela.exe'))).toBe(true);
  });

  it('a Studio model download that ends with an error fails the models step with Studio\'s own words, and a retry re-queues only what is missing', async () => {
    const h = harness();
    h.studio.downloadFails = true;
    h.runner.start(fresh(h));
    await settled(h);
    const failed = h.runner.current();
    expect(failed.state).toBe('failed');
    expect(failed.step).toBe('models');
    expect(failed.error).toContain('模型 X 下载失败');
    expect(failed.done).toContain('envfix');
    h.studio.downloadFails = false;
    h.runner.retry();
    await settled(h);
    expect(h.runner.current().state).toBe('done');
    expect(h.studio.bundleBodies).toHaveLength(2);
    expect(h.studio.fixAllCalls).toBe(1);
  });

  it('cancel during a download ends the run without touching Studio; what arrived stays for the next attempt', async () => {
    const h = harness();
    github.stallEngine = true;
    h.runner.start(fresh(h));
    // The route sent its first 1000 bytes and then fell silent; the page has seen that much at least.
    await until(() => h.events.some((e) => e.step === 'engine' && e.message.includes('tela-windows-x86_64-cu134.zip')));
    expect(h.runner.current()).toMatchObject({ state: 'running', step: 'engine' });
    const cancelled = h.runner.cancel();
    expect(cancelled.state).toBe('cancelled');
    await h.runner.idle();
    expect(h.runner.current().state).toBe('cancelled');
    expect(h.runner.current().error).toContain('已取消');
    expect(h.spawns).toHaveLength(0);
    const part = join(h.tmp, 'data', 'setup', 'downloads', 'tela-windows-x86_64-cu134.zip.part');
    expect(existsSync(part)).toBe(true);
    expect(statSync(part).size).toBeGreaterThan(0);
    expect(statSync(part).size).toBeLessThanOrEqual(1000);
    expect(existsSync(join(h.tmp, 'AI'))).toBe(false);
    for (const r of stalled) r.destroy();
    stalled.clear();
    github.stallEngine = false;
    h.runner.retry();
    await settled(h);
    expect(h.runner.current().state, h.runner.current().error ?? '').toBe('done');
    expect(existsSync(join(h.target, 'bin', 'tela.exe'))).toBe(true);
  });

  it('after the host went away mid-install, the saved state shows as interrupted and "continue" picks up where it stopped', async () => {
    const h = harness();
    const first = h.runner.start(fresh(h));
    expect(first.state).toBe('running');
    await until(() => h.runner.current().done.includes('studio'));
    h.runner.cancel();
    await h.runner.idle();
    // A new host: a fresh runner over the same data folder.
    const again = new SetupRunner({
      dataDir: join(h.tmp, 'data'),
      settings: h.settings,
      engine: (h.runner as unknown as { engineSvc: Engine }).engineSvc,
      emit: () => {},
      spawnImpl: () => new FakeChild() as unknown as ChildProcess,
      exists: existsSync,
      gpuRun: async () => 'NVIDIA GeForce RTX 4060 Laptop GPU, 8188, 6000, 591.86, 8.9',
      sleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 3))),
      githubApiBase: apiBase,
      githubBase: filesBase,
      platform: 'win32',
    });
    again.load();
    const loaded = again.current();
    expect(loaded.state).toBe('interrupted');
    expect(loaded.done).toEqual(['precheck', 'engine', 'studio']);
    expect(loaded.step).toBe('python');
    expect(loaded.error).toContain('继续安装');
  });

  it('refuses a second start while one is running, and refuses to continue when there is nothing to continue', () => {
    const h = harness();
    expect(() => h.runner.retry()).toThrow(/没有可以继续的安装/);
    h.runner.start(fresh(h));
    expect(() => h.runner.start(fresh(h))).toThrow(/安装正在进行中/);
    h.runner.cancel();
  });
});

describe('release metadata', () => {
  const githubBase = 'https://github.com';
  it('picks the newest non-prerelease engine release with the Windows package for the driver\'s CUDA, and the newest Studio 0.5.x', () => {
    const releases = [
      { tag_name: 'v0.6.4', prerelease: true, assets: [{ name: 'tela-windows-x86_64-cu134.zip', size: 1 }] },
      { tag_name: 'v0.6.3', prerelease: false, assets: [{ name: 'tela-windows-x86_64-cu128.zip', size: 611 }, { name: 'tela-windows-x86_64-cu134.zip', size: 486, digest: 'sha256:ab' }] },
      { tag_name: 'v0.6.2', prerelease: false, assets: [{ name: 'tela-windows-x86_64-cu128.zip', size: 600 }] },
    ];
    expect(pickEngineRelease(releases, 'cu134', githubBase)).toEqual({ tag: 'v0.6.3', asset: { name: 'tela-windows-x86_64-cu134.zip', size: 486, url: 'https://github.com/sfumato-ai/tela/releases/download/v0.6.3/tela-windows-x86_64-cu134.zip', sha256: null } });
    expect(pickEngineRelease(releases, 'cu128', githubBase)?.tag).toBe('v0.6.3');
    expect(pickEngineRelease([releases[0]!], 'cu134', githubBase)).toBeNull();
    const studios = [
      { tag_name: 'v0.6.0', prerelease: false, assets: [{ name: 'Tela-H3-Studio-v0.6.0.zip', size: 1 }] },
      { tag_name: 'v0.5.9', prerelease: false, assets: [{ name: 'Tela-H3-Studio-v0.5.9.zip', size: 2, digest: 'sha256:' + 'c'.repeat(64) }, { name: 'Tela-H3-Studio-v0.5.9-linux.zip', size: 2 }] },
      { tag_name: 'v0.5.8', prerelease: false, assets: [{ name: 'Tela-H3-Studio-v0.5.8.zip', size: 1 }] },
    ];
    const studio = pickStudioRelease(studios, githubBase)!;
    expect(studio.tag).toBe('v0.5.9');
    expect(studio.asset.sha256).toBe('c'.repeat(64));
    expect(studio.asset.url).toBe('https://github.com/panxxpan/Tela-H3-Studio/releases/download/v0.5.9/Tela-H3-Studio-v0.5.9.zip');
  });

  it('reads a hash out of a SHA256SUMS file by file name', () => {
    const text = `${'a'.repeat(64)}  tela-linux-x86_64-cu134.tar.gz\n${'b'.repeat(64)} *tela-windows-x86_64-cu134.zip\n`;
    expect(sha256FromSums(text, 'tela-windows-x86_64-cu134.zip')).toBe('b'.repeat(64));
    expect(sha256FromSums(text, 'nothing.zip')).toBeNull();
  });
});
