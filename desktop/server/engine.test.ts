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
  events: EngineStatus[];
  spawns: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv }>;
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

function harness(opts: { studioDir?: string | null; timeoutMs?: number; afterLaunch?: (h: Harness) => void } = {}): Harness {
  const tmp = tempDir('telacanvas-engine');
  dirs.push(tmp);
  const studioDir = join(tmp, 'tela');
  mkdirSync(join(studioDir, 'studio'), { recursive: true });
  writeFileSync(join(studioDir, 'studio', 'app.py'), '');
  const dataDir = join(tmp, 'data');
  const h: Harness = {
    engine: null as unknown as Engine,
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
  const settings = new SettingsStore({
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
    h.spawns.push({ command, args, env: (spawnOpts.env ?? {}) as NodeJS.ProcessEnv });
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
    settings,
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
  });
  return h;
}

const withVenv = (h: Harness) => {
  mkdirSync(join(h.studioDir, 'studio', '.venv', 'Scripts'), { recursive: true });
  writeFileSync(join(h.studioDir, 'studio', '.venv', 'Scripts', 'python.exe'), '');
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
    expect(status.detail).toContain('启动TelaStudio.bat');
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
    expect(h.spawns[0].command).toBe(join(h.studioDir, 'studio', '.venv', 'Scripts', 'python.exe'));
    expect(h.spawns[0].args).toEqual(['-m', 'studio.app']);
    expect(h.spawns[0].env.TELA_NO_BROWSER).toBe('1');
    expect(h.spawns[0].env.TELA_PORT).toBe('17860');
    expect(h.spawns[0].env.PYTHONUTF8).toBe('1');
    expect(h.events.map((s) => s.state)).toEqual(['starting', 'connected']);
    expect(h.events[0].detail).toContain('半分钟');
    // what Studio printed went into a log instead of a console window
    expect(existsSync(join(h.dataDir, 'logs', 'studio-start.log'))).toBe(true);
    expect(h.engine.readStartLog()).toBe('Tela Studio 0.5.9 ⏎ listening on 127.0.0.1:17860');
  });

  it('falls back to the install folder own launcher when there is no venv', async () => {
    const h = harness({ afterLaunch: (x) => (x.up = true) });
    expect((await h.engine.start()).state).toBe('connected');
    expect(h.spawns[0].command).toBe('cmd.exe');
    expect(h.spawns[0].args).toEqual(['/c', `"${join(h.studioDir, '启动TelaStudio.bat')}"`]);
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
    await expect(h.engine.start()).rejects.toMatchObject({ message: '没有找到 Tela Studio 的安装目录，请到设置里选择' });
    expect(h.spawns).toHaveLength(0);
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
    expect(result.reason).toBe('没有找到 Tela Studio 的安装目录，请到设置里选择');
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
