// Round 09 real read-only check: a temporary StoryDesk server (temp data/workspace) connected to
// the real local Tela Studio 0.5.0. Verifies shot.preflight against real /api/status + real
// /api/preview-cmd (no generate / download calls), the real VRAM suggestion when the local tier is
// 2.0 MP, local prefs saved only in the temp data dir (project.json untouched), and takes
// full-resolution screenshots of the real UI (preflight card + suggested-resolution dialog, cancelled
// without applying). Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-preflight.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const shotsDir = join(root, 'dev', 'shots');
await mkdir(shotsDir, { recursive: true });
const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};

const STUDIO = 'http://127.0.0.1:17860';
const PORT = 17901;
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

// is the real Studio up and idle?
const studioStatus = async () => {
  try {
    const res = await fetch(`${STUDIO}/api/status`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
};
const studioTask = async () => {
  try {
    const res = await fetch(`${STUDIO}/api/task`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
};
const studioUp = await studioStatus();
if (!studioUp) {
  console.log(JSON.stringify({ error: 'real Tela Studio is not running on 17860 — start it first', done: true }));
  process.exit(0);
}
const taskBefore = await studioTask();

const base = await mkdtemp(join(tmpdir(), 'storydesk-real-pf-'));
const workspace = join(base, 'ws');
const dataDir = join(base, 'data');
await mkdir(workspace, { recursive: true });
await mkdir(dataDir, { recursive: true });
const env = { ...process.env, STORYDESK_WORKSPACE: workspace, STORYDESK_DATA: dataDir };
const child = spawn(process.execPath, [join(root, 'dist', 'server.mjs'), `--web=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
let token = '';
const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('server did not become ready')), 15000);
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
    const m = /panel ready at (http:\/\/127\.0\.0\.1:(\d+))\/#k=([A-Za-z0-9_-]+)/.exec(stderr);
    if (m && !token) {
      token = m[3];
      clearTimeout(timer);
      resolve(m[2]);
    }
  });
  child.once('exit', (code) => reject(new Error(`server exited early (${code})`)));
});
let port = '';
try {
  port = await ready;
  const apiBase = `http://127.0.0.1:${port}`;
  const rpc = async (method, params = {}) => {
    const res = await fetch(`${apiBase}/api/${encodeURIComponent(method)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-storydesk-key': token },
      body: JSON.stringify(params),
    });
    const body = await res.json();
    if (!body.ok) throw new Error(`${method}: ${body.error?.message ?? 'failed'}`);
    return body;
  };

  await rpc('env.studio.save', { baseUrl: STUDIO, installDir: 'E:\\small model\\Tela' });
  const loaded = await rpc('sample.load', {});
  const projectPath = loaded.path;
  const project = loaded.project;
  const ep = project.episodes[0];
  const scene = project.scenes[ep.scenes[0]];
  const shotFrame = scene.shots[0];
  const shotNoFrame = scene.shots[1];
  const projectDir = dirname(projectPath);

  const prefs0 = await rpc('prefs.get', {});
  check('prefs default on a fresh data dir', prefs0.prefs.videoMp === '0.98' && prefs0.prefs.audioMode === 'generate' && prefs0.prefs.precision === 'auto', prefs0.prefs);

  // 1) no first frame: local files check blocks, model & VRAM come from real Studio
  const pf1 = (await rpc('shot.preflight', { shotId: shotNoFrame })).preflight;
  const c1 = (id) => pf1.checks.find((c) => c.id === id);
  check(
    'real Studio + shot without first frame: 缺首帧，选择图片; real preview fills model / VRAM checks',
    pf1.ready === false &&
      pf1.headline === '还不能跑：缺首帧' &&
      pf1.nextStep.title === '缺首帧，选择图片' &&
      c1('files').state === 'fix' &&
      c1('files').action?.label === '选择图片' &&
      ['ok', 'warn', 'fix'].includes(c1('model').state) &&
      c1('vram').state !== undefined &&
      /Studio 实际：|首帧视频模型已就绪|首帧视频还缺/.test(JSON.stringify(pf1.checks)),
    {
      headline: pf1.headline,
      next: pf1.nextStep.title,
      checks: pf1.checks.map((c) => `${c.id}:${c.state}:${c.short}`),
      model: c1('model').message,
      vram: c1('vram').message,
      params: pf1.params,
    },
  );
  const json1 = JSON.stringify(pf1);
  const leakKeys = ['llm_api_key', 'mcp_lan_token', 'api_key', 'models_dir', 'C:\\\\fake', 'cmd_display'];
  check('preflight payload has no keys / raw command / model dir paths', leakKeys.every((k) => !json1.includes(k)) && !json1.includes(workspace) && !json1.includes(dataDir), { keys: leakKeys.filter((k) => json1.includes(k)) });

  // 2) add a first frame to the temp project copy (never the real project)
  const png = join(base, 'frame.png');
  await writeFile(png, PNG_1X1);
  const imported = await rpc('assets.importPaths', { paths: [png] });
  const asset = imported.assets[0];
  await rpc('project.commit', { ops: [{ op: 'update_shot', id: shotFrame, patch: { firstFrame: asset.id } }] });
  const projectBefore = await readFile(projectPath, 'utf8');

  const pf2 = (await rpc('shot.preflight', { shotId: shotFrame })).preflight;
  const c2 = (id) => pf2.checks.find((c) => c.id === id);
  const eff = pf2.params.actualCheckpoint ?? '';
  check(
    'first frame added: files ok, real Studio parsed FL2VA INT4 + 124 frames, VRAM ok at 0.98 MP on this 8 GB card',
    c2('files').state === 'ok' &&
      /fl2va-int4/i.test(eff) &&
      pf2.params.frames === 124 &&
      pf2.params.actualSize === '1312x736' &&
      c2('vram').state === 'ok' &&
      ['ok', 'fix'].includes(c2('model').state) &&
      /首帧视频|FL2VA/.test(c2('model').message),
    {
      files: c2('files').message,
      model: c2('model').message,
      modelState: c2('model').state,
      vram: c2('vram').message,
      actual: pf2.params.actualSize,
      frames: pf2.params.frames,
      actualCheckpoint: eff,
    },
  );
  const json2 = JSON.stringify(pf2);
  check('first-frame preflight did not touch project.json', (await readFile(projectPath, 'utf8')) === projectBefore && !json2.includes(dataDir));

  // 3) set local tier 2.0 MP → real preview should suggest 0.98 MP; nothing applied silently
  await rpc('prefs.save', { patch: { videoMp: '2.0' } });
  const projectBeforeVram = await readFile(projectPath, 'utf8');
  const pf3 = (await rpc('shot.preflight', { shotId: shotFrame })).preflight;
  const v3 = pf3.checks.find((c) => c.id === 'vram');
  check(
    'real VRAM conflict at 2.0 MP: 显存紧张 with the real passing suggestion 1.5 MP (1632×928), nothing changed silently',
    v3.state === 'fix' &&
      v3.short === '显存紧张' &&
      v3.action?.kind === 'open-resolution' &&
      v3.action?.suggestMp === '1.5' &&
      /2\.0 MP · 1888×1056/.test(v3.message) &&
      /1\.5 MP · 1632×928/.test(v3.message) &&
      pf3.params.mp === '2.0',
    { vram: v3, model: pf3.checks.find((c) => c.id === 'model').message, next: pf3.nextStep.title },
  );
  const prefsAfter = await rpc('prefs.get', {});
  check(
    'suggestion was not applied: prefs still 2.0, project.json unchanged',
    prefsAfter.prefs.videoMp === '2.0' && (await readFile(projectPath, 'utf8')) === projectBeforeVram,
    prefsAfter.prefs,
  );

  // 4) real UI screenshots (read-only; dialog is cancelled)
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('storydesk:canvas-hint-v2', '1');
      localStorage.removeItem('storydesk:board-mode:v1');
      localStorage.removeItem('storydesk:canvas-prefs:v1');
    } catch {
      /* opaque origin */
    }
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(20000);
  await page.goto(`http://127.0.0.1:${port}/#k=${token}`, { waitUntil: 'load' });
  await page.waitForSelector('.shot-row', { timeout: 20000 });
  await page.waitForTimeout(600);
  await page.locator('.shot-row[data-shot-no="1-1"]').first().click();
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 10000 });
  await page.waitForSelector('[data-preflight][data-preflight-ready]', { timeout: 20000 });
  await page.waitForTimeout(500);
  const ui3 = await page.evaluate(() => {
    const el = document.querySelector('[data-preflight]');
    const q = (s) => (el?.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const vram = el?.querySelector('[data-preflight-check="vram"]');
    return {
      ready: el?.getAttribute('data-preflight-ready'),
      headline: q('[data-preflight-headline]'),
      nextTitle: q('[data-preflight-next-title]'),
      nextAction: el?.querySelector('[data-preflight-next-action]')?.getAttribute('data-preflight-next-action') ?? '',
      checks: [...(el?.querySelectorAll('[data-preflight-check]') ?? [])].map((li) => `${li.getAttribute('data-preflight-check')}:${li.getAttribute('data-check-state')}`),
      vramMsg: vram?.querySelector('[data-check-message]')?.textContent?.trim() ?? '',
      vramRowAction: vram?.querySelector('[data-preflight-row-action]')?.getAttribute('data-preflight-row-action') ?? '',
      prefs: q('[data-prefs-value]'),
      actual: q('[data-preflight-actual]'),
      hasSim: !!el?.querySelector('[data-preflight-sim-vram]'),
    };
  });
  check(
    'real UI: no mock switch; preflight shows real parsed model / frames and the real 2.0 MP VRAM conflict',
    ui3.hasSim === false &&
      ui3.prefs === '2.0 MP · 1888×1056 · 生成音轨' &&
      /FL2VA/.test(ui3.actual) &&
      /124 帧/.test(ui3.actual) &&
      /显存紧张/.test(ui3.vramMsg) &&
      ui3.vramRowAction === 'open-resolution',
    ui3,
  );
  await page.evaluate(() => {
    const el = document.querySelector('[data-preflight]');
    const sc = document.querySelector('.shot-panel-body');
    if (el && sc) sc.scrollTop = Math.max(0, el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 10);
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(shotsDir, 'round-09-real-preflight-1600.png') });
  await page.click('[data-preflight-row-action="open-resolution"]');
  await page.waitForSelector('[data-prefs-dialog]', { timeout: 10000 });
  await page.waitForTimeout(250);
  const dlg = await page.evaluate(() => {
    const d = document.querySelector('[data-prefs-dialog]');
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    return {
      selected: d?.querySelector('[data-prefs-mp][aria-checked="true"]')?.getAttribute('data-prefs-mp') ?? '',
      suggest: norm(d?.querySelector('[data-prefs-suggest]')?.textContent ?? ''),
      diffs: [...(d?.querySelectorAll('[data-prefs-diff] [data-prefs-diff-row]') ?? [])].map((r) => `${r.getAttribute('data-prefs-diff-row')}:${norm(r.querySelector('[data-diff-old]')?.textContent ?? '')}→${norm(r.querySelector('[data-diff-new]')?.textContent ?? '')}`),
    };
  });
  check('real UI dialog: suggested 1.5 MP preselected with the old → new diff before applying', dlg.selected === '1.5' && /2\.0 MP · 1888×1056/.test(dlg.suggest) && dlg.diffs.some((d) => d.includes('1.5 MP · 1632×928')), dlg);
  await page.screenshot({ path: join(shotsDir, 'round-09-real-prefs-1600.png') });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-prefs-dialog]', { state: 'detached', timeout: 8000 });
  const afterCancel = await page.evaluate(() => document.querySelector('[data-preflight] [data-prefs-value]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '');
  await browser.close();
  const prefsFinal = await rpc('prefs.get', {});
  check(
    'cancel/Esc: dialog closed, prefs stay 2.0, project.json still unchanged, no generation task on Studio',
    afterCancel === '2.0 MP · 1888×1056 · 生成音轨' && prefsFinal.prefs.videoMp === '2.0' && (await readFile(projectPath, 'utf8')) === projectBeforeVram && errors.length === 0,
    { afterCancel, errors },
  );
  const taskAfter = await studioTask();
  check(
    'real Studio task queue untouched (idle before and after; no generate / download / cancel)',
    taskBefore?.running === false && taskAfter?.running === false && String(taskAfter?.task_type ?? '') === String(taskBefore?.task_type ?? ''),
    { before: { running: taskBefore?.running, type: taskBefore?.task_type }, after: { running: taskAfter?.running, type: taskAfter?.task_type } },
  );
  // clean the temporary pref change
  await rpc('prefs.save', { patch: { videoMp: '0.98' } });
  check('temp data dir has prefs.json (not project.json)', existsSync(join(dataDir, 'prefs.json')) && !readFileSyncSafe(projectPath).includes('"videoMp"'), {});
} catch (err) {
  check('real preflight run completed without throwing', false, { error: String(err?.message ?? err).slice(0, 400) });
} finally {
  try {
    child.kill();
  } catch {
    /* already gone */
  }
  try {
    await rm(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

function readFileSyncSafe(path) {
  try {
    return require('node:fs').readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
