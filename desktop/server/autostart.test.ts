// "Start Studio with the canvas": once per host start, only when the setting is on and there is
// something to launch, never on top of a Studio that already answers. Everything through the
// fetch / spawn / file-system seams: no real Studio is touched.

import { afterEach, describe, expect, it } from 'vitest';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RPC } from '../core/contract';
import { HostApp } from './app';
import { defaultSettings } from './settings';
import { tempDir } from './testing';

interface Harness {
  app: HostApp;
  spawns: Array<{ command: string; args: string[] }>;
  up: boolean;
  tmp: string;
  studioDir: string;
}

const studioBody = JSON.stringify({ version: '0.5.9', env: { ffmpeg_ok: true, doctor: { tela_version: '0.5.26' } }, queue: {}, task: {} });
const dirs: string[] = [];

function harness(opts: { autoStart?: boolean; studioDir?: string | null; alreadyUp?: boolean } = {}): Harness {
  const tmp = tempDir('telacanvas-autostart');
  dirs.push(tmp);
  const studioDir = join(tmp, 'tela');
  mkdirSync(join(studioDir, 'studio'), { recursive: true });
  writeFileSync(join(studioDir, 'studio', 'app.py'), '');
  writeFileSync(join(studioDir, '启动TelaStudio.bat'), '@echo off\r\n');
  const h: Harness = { app: null as unknown as HostApp, spawns: [], up: opts.alreadyUp === true, tmp, studioDir };
  h.app = new HostApp({
    dataDir: join(tmp, 'data'),
    defaults: {
      ...defaultSettings({ pathExists: () => false, env: {} }),
      projectsDir: join(tmp, 'projects'),
      studioBaseUrl: 'http://127.0.0.1:1',
      studioDir: opts.studioDir === undefined ? studioDir : opts.studioDir,
      autoStartStudio: opts.autoStart === true,
    },
    fetchImpl: async (input) => {
      if (!String(input).endsWith('/api/status')) return new Response('{}', { status: 200 });
      if (!h.up) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      return new Response(studioBody, { status: 200, headers: { 'content-type': 'application/json' } });
    },
    spawnImpl: (command, args) => {
      h.spawns.push({ command, args });
      // The "Studio" that was launched comes up a moment later.
      setTimeout(() => (h.up = true), 5);
      return { on() {}, unref() {} } as unknown as ChildProcess;
    },
    sleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 5))),
    exists: (p) => p.toLowerCase().startsWith(tmp.toLowerCase()) && existsSync(p),
    env: {},
    drives: [],
  });
  return h;
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((done) => setTimeout(done, 10));
  }
}

const state = async (h: Harness): Promise<string> =>
  ((await h.app.handle(RPC.engineStatus, {})) as { status: { state: string } }).status.state;

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('auto-start', () => {
  it('is off by default: the host start launches nothing', async () => {
    const h = harness();
    h.app.autoStartStudioOnce();
    await new Promise((done) => setTimeout(done, 40));
    expect(h.spawns).toHaveLength(0);
    expect((await state(h))).toBe('not-running');
  });

  it('with the setting on and an install present, the host start brings Studio up once', async () => {
    const h = harness({ autoStart: true });
    h.app.autoStartStudioOnce();
    await until(() => h.spawns.length === 1);
    await until(async () => (await state(h)) === 'connected');
    expect(h.spawns[0].command).toBe('cmd.exe');
    // Asking again in the same host changes nothing.
    h.app.autoStartStudioOnce();
    await new Promise((done) => setTimeout(done, 40));
    expect(h.spawns).toHaveLength(1);
  });

  it('a Studio that already answers is left alone', async () => {
    const h = harness({ autoStart: true, alreadyUp: true });
    h.app.autoStartStudioOnce();
    await new Promise((done) => setTimeout(done, 60));
    expect(h.spawns).toHaveLength(0);
    expect(await state(h)).toBe('connected');
  });

  it('turning the setting on in the dialog starts Studio right away; turning it off or re-saving on does nothing', async () => {
    const h = harness();
    await h.app.handle(RPC.settingsSet, { patch: { autoStartStudio: true } });
    await until(() => h.spawns.length === 1);
    await h.app.handle(RPC.settingsSet, { patch: { autoStartStudio: true } });
    await h.app.handle(RPC.settingsSet, { patch: { autoStartStudio: false } });
    await new Promise((done) => setTimeout(done, 40));
    expect(h.spawns).toHaveLength(1);
    const saved = (await h.app.handle(RPC.settingsSet, { patch: { theme: 'light' } })) as { settings: { autoStartStudio: boolean; theme: string } };
    expect(saved.settings).toMatchObject({ autoStartStudio: false, theme: 'light' });
  });

  it('with nothing installed, the setting is simply noted and nothing is launched', async () => {
    const h = harness({ autoStart: true, studioDir: null });
    h.app.autoStartStudioOnce();
    await new Promise((done) => setTimeout(done, 40));
    expect(h.spawns).toHaveLength(0);
  });

  it('the setup status RPC answers with the detection, and the plan RPC judges a folder without writing', async () => {
    const h = harness();
    const { status } = (await h.app.handle(RPC.setupStatus, {})) as { status: { studio: { state: string; dir: string; launch: string }; canInstall: boolean } };
    expect(status.studio).toMatchObject({ state: 'installed', dir: h.studioDir, launch: 'bat' });
    expect(status.canInstall).toBe(true);
    const plan = (await h.app.handle(RPC.setupPlan, { dir: join(h.tmp, 'elsewhere') })) as { plan: { kind: string; dir: string }; freeGb: number | null };
    expect(plan.plan).toMatchObject({ kind: 'fresh', dir: join(h.tmp, 'elsewhere', 'Tela') });
    expect(typeof plan.freeGb).toBe('number');
    expect(existsSync(join(h.tmp, 'elsewhere'))).toBe(false);
    await expect(h.app.handle(RPC.setupPlan, { dir: 'relative' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
