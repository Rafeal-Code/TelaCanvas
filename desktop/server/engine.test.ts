// The engine side of "is Studio there, can we start it, open its page": driven entirely through
// the fetch / spawn / open seams, so nothing here touches a real Studio or a browser.

import { afterEach, describe, expect, it } from 'vitest';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { EngineStatus, HostEvent } from '../core/contract';
import { Engine, logTail, type Spawner } from './engine';
import { defaultSettings, SettingsStore } from './settings';
import { tempDir } from './testing';

interface Harness {
  engine: Engine;
  settings: SettingsStore;
  events: EngineStatus[];
  spawns: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv; verbatim: boolean; windowsHide: boolean; detached: boolean }>;
  urls: string[];
  dirs: string[];
  /** Flipped by a test: does a Studio answer on the port? */
  up: boolean;
  /** The body a Studio on the port returns (version and the rest). */
  body: string;
  /** When set, something that is not Studio answers on the port. */
  stranger: { status: number; body: string } | null;
  /** What the launched "Studio" prints, written into its start log the moment it is spawned. */
  console: string;
  /** When set, the launched process reports this error on the next tick. */
  spawnError: string | null;
  dataDir: string;
  studioDir: string;
}

const studioBody = (version = '0.5.9') => JSON.stringify({ version, env: { ffmpeg_ok: true, doctor: { tela_version: '0.5.26' }, gpus: [] }, queue: { pending_count: 0 }, task: { running: false } });
const dirs: string[] = [];

interface HarnessOptions {
  studioDir?: string | null;
  timeoutMs?: number;
  afterLaunch?: (h: Harness) => void;
  /** Extra files that "exist" for the install detection (paths outside the temp dir). */
  alsoExists?: (path: string) => boolean;
  drives?: string[];
  gpuRun?: () => Promise<string>;
}

function harness(opts: HarnessOptions = {}): Harness {
  const tmp = tempDir('telacanvas-engine');
  dirs.push(tmp);
  const studioDir = join(tmp, 'tela');
  mkdirSync(join(studioDir, 'studio'), { recursive: true });
  writeFileSync(join(studioDir, 'studio', 'app.py'), '');
  // An old-style install: its own launcher script next to studio/ (a prepared venv is added by withVenv).
  writeFileSync(join(studioDir, '启动TelaStudio.bat'), '@echo off\r\n');
  const dataDir = join(tmp, 'data');
  const h: Harness = {
    engine: null as unknown as Engine,
    settings: null as unknown as SettingsStore,
    events: [],
    spawns: [],
    urls: [],
    dirs: [],
    up: false,
    body: studioBody(),
    stranger: null,
    console: '',
    spawnError: null,
    dataDir,
    studioDir,
  };
  h.settings = new SettingsStore({
    dataDir,
    defaults: { ...defaultSettings({ pathExists: () => false }), projectsDir: join(tmp, 'projects'), studioDir: opts.studioDir === undefined ? studioDir : opts.studioDir },
  });
  const fetchImpl: typeof fetch = async (input) => {
    if (!String(input).endsWith('/api/status')) return new Response('{}', { status: 200 });
    if (h.stranger) return new Response(h.stranger.body, { status: h.stranger.status });
    if (!h.up) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    return new Response(h.body, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const spawnImpl: Spawner = (command, args, spawnOpts) => {
    h.spawns.push({ command, args, env: (spawnOpts.env ?? {}) as NodeJS.ProcessEnv, verbatim: !!spawnOpts.windowsVerbatimArguments, windowsHide: !!spawnOpts.windowsHide, detached: !!spawnOpts.detached });
    const stdio = spawnOpts.stdio as Array<number | 'ignore'>;
    if (h.console && typeof stdio[1] === 'number') writeSync(stdio[1], h.console);
    const child = {
      on(event: string, fn: (err: Error) => void) {
        if (event === 'error' && h.spawnError) setTimeout(() => fn(new Error(h.spawnError!)), 1);
      },
      unref() {},
    };
    opts.afterLaunch?.(h);
    return child as unknown as ChildProcess;
  };
  h.engine = new Engine({
    settings: h.settings,
    emit: (event: HostEvent) => {
      if (event.event === 'engine.status') h.events.push(event.data.status);
    },
    listenerCount: () => 0,
    fetchImpl,
    spawnImpl,
    openUrl: (url) => h.urls.push(url),
    openDir: (dir) => h.dirs.push(dir),
    sleep: () => new Promise((done) => setTimeout(done, 5)),
    startTimeoutMs: opts.timeoutMs ?? 2000,
    // The detection sees the temp folder (what is really there) and whatever a test adds, never a real install.
    exists: (p) => (p.toLowerCase().startsWith(tmp.toLowerCase()) ? existsSync(p) : false) || (opts.alsoExists?.(p) ?? false),
    env: {},
    drives: opts.drives ?? [],
    gpuRun: opts.gpuRun,
  });
  return h;
}

const withVenv = (h: Harness) => {
  mkdirSync(join(h.studioDir, 'studio', '.venv', 'Scripts'), { recursive: true });
  writeFileSync(join(h.studioDir, 'studio', '.venv', 'Scripts', 'python.exe'), '');
  writeFileSync(join(h.studioDir, 'studio', '.venv', 'Scripts', 'pythonw.exe'), '');
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('reading the status', () => {
  it('says plainly that Studio is down, and that generating starts it by itself', async () => {
    const h = harness();
    const status = await h.engine.getStatus();
    expect(status.state).toBe('not-running');
    expect(status.canLaunch).toBe(true);
    expect(status.detail).toContain('自动帮你启动');
    expect(h.spawns).toHaveLength(0);
  });

  it('with nothing to launch from, points at the settings instead', async () => {
    const h = harness({ studioDir: null });
    const status = await h.engine.getStatus();
    expect(status.state).toBe('not-found');
    expect(status.message).toContain('请到设置里选择');
    expect(status.detail).toContain('启动脚本');
    expect(status.detail).toContain('自动安装');
  });

  it('recognises a Studio of a version it does not work with, and says which it needs', async () => {
    const h = harness();
    h.up = true;
    h.body = studioBody('0.4.10');
    const status = await h.engine.getStatus();
    expect(status.state).toBe('incompatible');
    expect(status.message).toContain('0.5.x');
    expect(status.detail).toContain('设置');
    expect((await h.engine.start()).state).toBe('incompatible');
    expect(h.spawns).toHaveLength(0);
    // its page is still worth showing: that is where the user updates it
    expect(await h.engine.open()).toMatchObject({ opened: true, reason: null });
    expect(h.urls).toEqual(['http://127.0.0.1:17860/']);
  });

  it('recognises another program on the port and does not try to launch Studio on top of it', async () => {
    const h = harness();
    h.stranger = { status: 200, body: JSON.stringify({ hello: 'world' }) };
    const status = await h.engine.getStatus();
    expect(status.state).toBe('port-conflict');
    expect((await h.engine.start()).state).toBe('port-conflict');
    expect(await h.engine.open()).toMatchObject({ opened: false });
    expect(h.spawns).toHaveLength(0);
    expect(h.urls).toHaveLength(0);
  });
});

describe('starting', () => {
  it('never launches a second Studio when one already answers', async () => {
    const h = harness();
    h.up = true;
    expect((await h.engine.start()).state).toBe('connected');
    expect(h.spawns).toHaveLength(0);
  });

  it('passes down which acceleration LoRAs are installed as line:family tokens, and nothing else about models', async () => {
    const h = harness();
    h.up = true;
    h.body = JSON.stringify({
      ...JSON.parse(studioBody()),
      config: { models_dir: 'E:\\m' },
      models: {
        available_loras: [
          { filename: 'pika_h3_flex_ref2va_v1_bf16.safetensors', abs_path: 'E:\\m\\loras\\pika_h3_flex_ref2va_v1_bf16.safetensors', size_gb: 1.82, role: 'ref2va', is_dwd_adapter: false },
          { filename: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', abs_path: 'E:\\m\\loras\\minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', size_gb: 1.82, role: 'fl2va', is_dwd_adapter: false },
          { filename: 'TaoMate-H3-3step-ComfyUI.safetensors', abs_path: 'E:\\m\\loras\\TaoMate-H3-3step-ComfyUI.safetensors', role: 'ref2va', is_dwd_adapter: false },
        ],
        available_dwd_adapters: [],
      },
    });
    const status = await h.engine.getStatus();
    expect(status.accelLoras).toEqual(['fl2va:lightx2v', 'ref2va:pika']);
    expect(status.dwdAdapter).toBe(false);
    expect(JSON.stringify(status)).not.toContain('safetensors');
  });

  it('launches Studio through its venv, without a console window or a browser, waits for it and reports on the way', async () => {
    const h = harness({ afterLaunch: (x) => (x.up = true) });
    withVenv(h);
    h.console = '\u001b[32mTela Studio 0.5.9\u001b[0m\n========================================================\nlistening on 127.0.0.1:17860\n';
    const status = await h.engine.start();
    expect(status.state).toBe('connected');
    expect(status.studioVersion).toBe('0.5.9');
    expect(status.engineVersion).toBe('0.5.26');
    expect(status.detail).toBeNull();
    expect(h.spawns).toHaveLength(1);
    expect(h.spawns[0].command).toBe(join(h.studioDir, 'studio', '.venv', 'Scripts', 'pythonw.exe'));
    expect(h.spawns[0].args).toEqual(['-m', 'studio.app']);
    expect(h.spawns[0].windowsHide).toBe(true);
    expect(h.spawns[0].detached).toBe(true);
    expect(h.spawns[0].env.TELA_NO_BROWSER).toBe('1');
    expect(h.spawns[0].env.TELA_PORT).toBe('17860');
    expect(h.spawns[0].env.PYTHONUTF8).toBe('1');
    expect(h.events.map((s) => s.state)).toEqual(['starting', 'connected']);
    expect(h.events[0].detail).toContain('半分钟');
    // what Studio printed went into a log instead of a console window
    expect(existsSync(join(h.dataDir, 'logs', 'studio-start.log'))).toBe(true);
    expect(h.engine.readStartLog()).toBe('Tela Studio 0.5.9 ⏎ listening on 127.0.0.1:17860');
  });

  it('prefers pythonw.exe over python.exe in the venv (python.exe re-spawns a base python that opens a console window)', async () => {
    const h = harness({ afterLaunch: (x) => (x.up = true) });
    withVenv(h);
    expect((await h.engine.start()).state).toBe('connected');
    expect(h.spawns[0].command).toBe(join(h.studioDir, 'studio', '.venv', 'Scripts', 'pythonw.exe'));
    expect(h.spawns[0].args).toEqual(['-m', 'studio.app']);
  });

  it('falls back to the venv python.exe only when pythonw.exe is not there, still hidden and detached', async () => {
    const h = harness({ afterLaunch: (x) => (x.up = true) });
    withVenv(h);
    rmSync(join(h.studioDir, 'studio', '.venv', 'Scripts', 'pythonw.exe'));
    expect((await h.engine.start()).state).toBe('connected');
    expect(h.spawns[0].command).toBe(join(h.studioDir, 'studio', '.venv', 'Scripts', 'python.exe'));
    expect(h.spawns[0].args).toEqual(['-m', 'studio.app']);
    expect(h.spawns[0].windowsHide).toBe(true);
    expect(h.spawns[0].detached).toBe(true);
  });

  it('falls back to the install folder own launcher when there is no venv', async () => {
    const h = harness({ afterLaunch: (x) => (x.up = true) });
    expect((await h.engine.start()).state).toBe('connected');
    // The command line is passed as written (verbatim): cmd.exe keeps the quotes around a path with spaces when
    // they are the only two on the line; quoted the usual way (escaped) cmd looks for a program named `"E:\…\x.bat"`.
    expect(h.spawns[0].command).toBe('cmd.exe');
    expect(h.spawns[0].args).toEqual(['/d', '/c', `"${join(h.studioDir, '启动TelaStudio.bat')}"`]);
    expect(h.spawns[0].verbatim).toBe(true);
  });

  it('overlapping starts are one launch: generate and the engine button asking together spawn Studio once', async () => {
    const h = harness({ afterLaunch: (x) => (x.up = true) });
    const [a, b, c] = await Promise.all([h.engine.start(), h.engine.start(), h.engine.open()]);
    expect(a.state).toBe('connected');
    expect(b.state).toBe('connected');
    expect(c).toMatchObject({ opened: true });
    expect(h.spawns).toHaveLength(1);
    expect(h.urls).toHaveLength(1);
    expect((await h.engine.getStatus()).state).toBe('connected');
  });

  it('a failed start is not sticky: the next attempt launches again', async () => {
    const h = harness({ timeoutMs: 120, afterLaunch: (x) => (x.up = x.console === 'second attempt') });
    expect((await h.engine.start()).state).toBe('not-running');
    h.console = 'second attempt';
    expect((await h.engine.start()).state).toBe('connected');
    expect(h.spawns).toHaveLength(2);
    // and while Studio is up, asking again changes nothing
    expect((await h.engine.start()).state).toBe('connected');
    expect(h.spawns).toHaveLength(2);
  });

  it('when Studio never comes up: says how long it waited, what Studio printed, and what to do', async () => {
    const h = harness({ timeoutMs: 120 });
    h.console = 'booting\nloading models\n';
    const status = await h.engine.start();
    expect(status.state).toBe('not-running');
    expect(status.message).toBe('引擎没能启动起来');
    expect(status.detail).toContain('启动TelaStudio.bat');
    expect(status.detail).toContain('Studio 自己停在：booting ⏎ loading models');
    expect(h.events.map((s) => s.state)).toEqual(['starting', 'not-running']);
  });

  it('when the launch command itself fails, that is the first thing it says', async () => {
    const h = harness({ timeoutMs: 120 });
    h.spawnError = 'spawn python.exe ENOENT';
    const status = await h.engine.start();
    expect(status.detail).toContain('启动命令没能执行：spawn python.exe ENOENT');
  });

  it('with no install folder there is nothing to launch', async () => {
    const h = harness({ studioDir: null });
    await expect(h.engine.start()).rejects.toMatchObject({ message: '没有找到 Tela Studio 的安装目录，请到设置里选择，或者点「自动安装」' });
    expect(h.spawns).toHaveLength(0);
  });

  it('prefers the venv, then the old launcher name, then the new official one, then run_tela.py under the portable Python', async () => {
    // Only the new official launcher: that is what a fresh release zip contains.
    const fresh = harness({ afterLaunch: (x) => (x.up = true) });
    rmSync(join(fresh.studioDir, '启动TelaStudio.bat'));
    writeFileSync(join(fresh.studioDir, '启动Tela创作中台.bat'), '@echo off\r\n');
    expect((await fresh.engine.start()).state).toBe('connected');
    expect(fresh.spawns[0].command).toBe('cmd.exe');
    expect(fresh.spawns[0].args).toEqual(['/d', '/c', `"${join(fresh.studioDir, '启动Tela创作中台.bat')}"`]);
    expect(fresh.spawns[0].verbatim).toBe(true);
    // Only run_tela.py plus the official portable Python: the venv wins over it as soon as one exists.
    const bare = harness({ afterLaunch: (x) => (x.up = true) });
    rmSync(join(bare.studioDir, '启动TelaStudio.bat'));
    writeFileSync(join(bare.studioDir, 'run_tela.py'), '');
    mkdirSync(join(bare.studioDir, 'python_embeded'), { recursive: true });
    writeFileSync(join(bare.studioDir, 'python_embeded', 'python.exe'), '');
    withVenv(bare);
    expect((await bare.engine.start()).state).toBe('connected');
    expect(bare.spawns[0].command).toBe(join(bare.studioDir, 'studio', '.venv', 'Scripts', 'pythonw.exe'));
    // Without the venv it is run_tela.py under python_embeded.
    const py = harness({ afterLaunch: (x) => (x.up = true) });
    rmSync(join(py.studioDir, '启动TelaStudio.bat'));
    writeFileSync(join(py.studioDir, 'run_tela.py'), '');
    mkdirSync(join(py.studioDir, 'python_embeded'), { recursive: true });
    writeFileSync(join(py.studioDir, 'python_embeded', 'python.exe'), '');
    expect((await py.engine.start()).state).toBe('connected');
    expect(py.spawns[0].command).toBe(join(py.studioDir, 'python_embeded', 'python.exe'));
    expect(py.spawns[0].args).toEqual([join(py.studioDir, 'run_tela.py')]);
  });

  it('with nothing in the folder it knows how to run, says so at once instead of waiting two minutes', async () => {
    const h = harness({ timeoutMs: 120 });
    rmSync(join(h.studioDir, '启动TelaStudio.bat'));
    const started = Date.now();
    const status = await h.engine.start();
    expect(status.state).toBe('not-running');
    expect(status.detail).toContain('启动命令没能执行：这个文件夹里没有能启动的东西');
    expect(h.spawns).toHaveLength(0);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('a Tela that is on the machine but not in settings is found and adopted before launching', async () => {
    const elsewhere = 'D:\\AI\\Tela';
    const h = harness({
      studioDir: null,
      drives: ['D'],
      afterLaunch: (x) => (x.up = true),
      alsoExists: (p) => p.toLowerCase().startsWith(elsewhere.toLowerCase()),
    });
    expect((await h.engine.start()).state).toBe('connected');
    // settings now name the install that was found, so the launch and "open folder" use it from here on
    expect(h.settings.current.studioDir).toBe(elsewhere);
    expect(h.spawns).toHaveLength(1);
    expect(h.spawns[0].command).toBe(join(elsewhere, 'studio', '.venv', 'Scripts', 'pythonw.exe'));
    expect(h.engine.reveal()).toBe(elsewhere);
  });
});

describe('the setup status', () => {
  const rtx4060 = async () => 'NVIDIA GeForce RTX 4060 Laptop GPU, 8192, 6123, 591.86, 8.9\n';
  const noGpu = async () => {
    throw new Error('spawn nvidia-smi ENOENT');
  };

  it('one answer with hardware, install, engine and models; Studio is read from the cached status', async () => {
    const h = harness({ drives: [], gpuRun: rtx4060 });
    mkdirSync(join(h.studioDir, 'bin'), { recursive: true });
    writeFileSync(join(h.studioDir, 'bin', 'tela.exe'), '');
    h.up = true;
    h.body = JSON.stringify({ ...JSON.parse(studioBody()), models: { ready_for_image: true, ready_for_video: false } });
    const status = await h.engine.setupStatus();
    expect(status.hardware).toEqual({ gpu: { name: 'NVIDIA GeForce RTX 4060 Laptop GPU', vramTotalGb: 8, vramFreeGb: 6 }, driver: '591.86', arch: 89, archSupported: true, cudaPackage: 'cu134', ramGb: expect.any(Number) });
    expect(status.studio).toMatchObject({ state: 'running', dir: h.studioDir, source: 'settings', launch: 'bat', version: '0.5.9', compatible: true });
    expect(status.engine).toEqual({ present: true, path: join(h.studioDir, 'bin', 'tela.exe'), version: '0.5.26', state: 'connected' });
    expect(status.models).toEqual({ image: true, video: false, dir: null });
    expect(status.canInstall).toBe(true);
    expect(status.blockers).toEqual([]);
    expect(status.disk.dir).toBe(h.studioDir);
    expect(typeof status.disk.freeGb).toBe('number');
  });

  it('without a Tela on the machine: not installed, with the roomiest drive as the place to go', async () => {
    const h = harness({ studioDir: null, drives: [], gpuRun: rtx4060 });
    const status = await h.engine.setupStatus();
    expect(status.studio).toMatchObject({ state: 'not-installed', dir: null, source: null, launch: null });
    expect(status.engine.present).toBe(false);
    expect(status.models).toEqual({ image: null, video: null, dir: null });
    expect(status.canInstall).toBe(true);
  });

  it('without an NVIDIA GPU, or with one too old for the prebuilt engine, the install is blocked and says why', async () => {
    const none = await harness({ studioDir: null, drives: [], gpuRun: noGpu }).engine.setupStatus();
    expect(none.hardware.gpu).toBeNull();
    expect(none.canInstall).toBe(false);
    expect(none.blockers.join('\n')).toContain('没有检测到 NVIDIA 显卡');

    const gtx1080 = async () => 'NVIDIA GeForce GTX 1080 Ti, 11264, 9000, 572.16, 6.1\n';
    const old = await harness({ studioDir: null, drives: [], gpuRun: gtx1080 }).engine.setupStatus();
    expect(old.hardware).toMatchObject({ arch: 61, archSupported: false, cudaPackage: 'cu128' });
    expect(old.canInstall).toBe(false);
    expect(old.blockers.join('\n')).toContain('sm_61');

    // A driver that cannot run either CUDA build is a blocker even on a supported GPU; 572 gets cu128.
    const rtx3090old = async () => 'NVIDIA GeForce RTX 3090, 24576, 20000, 566.36, 8.6\n';
    const staleDriver = await harness({ studioDir: null, drives: [], gpuRun: rtx3090old }).engine.setupStatus();
    expect(staleDriver.hardware).toMatchObject({ arch: 86, archSupported: true, cudaPackage: null });
    expect(staleDriver.canInstall).toBe(false);
    expect(staleDriver.blockers.join('\n')).toContain('572');
    const rtx3090mid = async () => 'NVIDIA GeForce RTX 3090, 24576, 20000, 576.02\n';
    expect((await harness({ studioDir: null, drives: [], gpuRun: rtx3090mid }).engine.setupStatus()).hardware).toMatchObject({ arch: 86, cudaPackage: 'cu128' });
  });

  it('a small VRAM or little RAM is a warning, not a blocker', async () => {
    const small = async () => 'NVIDIA GeForce RTX 3050 Ti Laptop GPU, 4096, 3000, 591.86, 8.6\n';
    const status = await harness({ studioDir: null, drives: [], gpuRun: small }).engine.setupStatus();
    expect(status.canInstall).toBe(true);
    expect(status.warnings.join('\n')).toContain('显存只有 4 GB');
  });

  it('reports other installs seen on the machine and a settings folder that is not an install', async () => {
    const other = 'D:\\AI\\Tela';
    const under = (p: string) => p.toLowerCase().startsWith(other.toLowerCase() + '\\');
    const h = harness({ drives: ['D'], alsoExists: under });
    const status = await h.engine.setupStatus();
    expect(status.studio.dir).toBe(h.studioDir);
    expect(status.studio.others).toEqual([other]);
    // settings pointing at a folder that is not an install: the found one is adopted and the stale path named
    const moved = harness({ studioDir: 'E:\\gone\\Tela', drives: ['D'], alsoExists: under });
    const afterMove = await moved.engine.setupStatus();
    expect(moved.settings.current.studioDir).toBe(other);
    expect(afterMove.studio).toMatchObject({ state: 'installed', dir: other, source: 'candidate', settingsInvalid: true });
    expect(afterMove.warnings.join('\n')).toContain('E:\\gone\\Tela');
  });
});

describe('opening the page', () => {
  it('opens Studio in the browser when it is up', async () => {
    const h = harness();
    h.up = true;
    expect(await h.engine.open()).toEqual({ status: expect.objectContaining({ state: 'connected' }), opened: true, reason: null });
    expect(h.urls).toEqual(['http://127.0.0.1:17860/']);
  });

  it('brings Studio up first when it is down, then opens it: one click, either way', async () => {
    const h = harness({ afterLaunch: (x) => (x.up = true) });
    const result = await h.engine.open();
    expect(result.opened).toBe(true);
    expect(h.spawns).toHaveLength(1);
    expect(h.urls).toEqual(['http://127.0.0.1:17860/']);
  });

  it('never opens a page nothing would answer', async () => {
    const h = harness({ timeoutMs: 120 });
    const result = await h.engine.open();
    expect(result.opened).toBe(false);
    expect(result.reason).toBe('引擎没能启动起来');
    expect(result.status.detail).toContain('启动TelaStudio.bat');
    expect(h.urls).toHaveLength(0);
  });

  it('with no install folder, explains instead of throwing at the page', async () => {
    const h = harness({ studioDir: null });
    const result = await h.engine.open();
    expect(result.opened).toBe(false);
    expect(result.reason).toBe('没有找到 Tela Studio 的安装目录，请到设置里选择，或者点「自动安装」');
    expect(result.status.state).toBe('not-found');
    expect(h.urls).toHaveLength(0);
  });
});

describe('logTail', () => {
  it('keeps the last lines, minus colour codes, keys, local paths and banner rules', () => {
    const text = ['========================================================', '  Tela Studio 0.5.9  ', '\u001b[32m  ok \u001b[0m', '  models in E:\\small model\\Tela\\models', '  key sk-abcdefghijklmnop set', '  ', '  ready  '].join('\r\n');
    expect(logTail(text, 4)).toBe('ok ⏎ models in [本机路径] ⏎ key [密钥] set ⏎ ready');
    expect(logTail('')).toBeNull();
    expect(logTail('===\n\n')).toBeNull();
  });
});

describe('the install folder', () => {
  it('opens in Explorer on request', () => {
    const h = harness();
    expect(h.engine.reveal()).toBe(h.studioDir);
    expect(h.dirs).toEqual([h.studioDir]);
  });

  it('is nowhere when none is set', () => {
    const h = harness({ studioDir: null });
    expect(h.engine.reveal()).toBeNull();
    expect(h.dirs).toHaveLength(0);
  });
});
