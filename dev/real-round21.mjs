// Round 21 声音与增强 real-server browser check (temp project + fake Studio + real Edge).
// 1) per-shot 声音模式: 生成音轨 / 静音 / 跟随本机偏好 via undoable shot op; another shot unaffected.
// 2) 配音 dialog (prefilled dialogue, read-only Studio review, impact) → derived candidate take from V1;
//    source V1 untouched, selected take unchanged, project.json untouched, dub params frozen.
// 3) 放大 dialog (4 presets, SeedVR2 3B) → derived candidate via /api/generate/upscale; original intact.
// 4) failed upscale order shows a failed job, creates no take and keeps V1 selected/available.
// 5) 显示增强 toggle OFF hides derived candidates while originals remain; selected derived stays
//    visible with a 看原片 link; selecting derived is manual only; off→on restores everything.
// 6) narrow 420 has no horizontal overflow; no secrets/paths leak into the page.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-round21.mjs
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createFakeStudio } from './fake-studio.mjs';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};

const base = mkdtempSync(join(tmpdir(), 'storydesk-round21-'));
const shotsDir = join(root, 'dev', 'shots');
mkdirSync(shotsDir, { recursive: true });
let server;
let fake;
let browser;
const cleanup = () => {
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  try {
    browser?.close();
  } catch {
    /* gone */
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
};
process.on('exit', cleanup);

const waitUntil = async (fn, timeout = 20000, step = 120) => {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error('waitUntil timeout');
    await new Promise((r) => setTimeout(r, step));
  }
};

function makePng(name, color) {
  const dest = join(base, name);
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=0.1`, '-frames:v', '1', dest], { stdio: 'pipe' });
  return dest;
}

const clip = (() => {
  const dest = join(base, 'clip.mp4');
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'color=c=darkslateblue:s=320x180:d=1.2:r=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '48k', '-shortest', '-movflags', '+faststart', dest],
    { stdio: 'pipe' },
  );
  return dest;
})();

fake = await createFakeStudio({ clipPath: clip, stepMs: 220 });

server = spawn(process.execPath, [join(root, 'dist', 'server.mjs'), '--web=0'], {
  env: { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
const panelUrl = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server did not start: ${serverLog.slice(-400)}`)), 15000);
  const onData = (d) => {
    serverLog += d;
    const m = serverLog.match(/panel ready at (\S+)/);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  };
  server.stdout.on('data', onData);
  server.stderr.on('data', onData);
  server.on('exit', (code) => reject(new Error(`server exited ${code}: ${serverLog.slice(-400)}`)));
});
const panel = new URL(panelUrl);
const serviceKey = panel.hash.slice(3);
const rpc = async (method, params = {}) => {
  const res = await fetch(`${panel.origin}/api/${method}`, {
    method: 'POST',
    headers: { 'x-storydesk-key': serviceKey, 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  return res.json();
};

const errors = [];
const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const snapProject = (file) => {
  const o = JSON.parse(readFileSync(file, 'utf8'));
  return {
    revision: o.revision,
    shots: JSON.stringify(o.shots),
    assets: JSON.stringify(o.assets),
    scenes: JSON.stringify(o.scenes),
  };
};
const sameProject = (a, b) =>
  a.revision === b.revision && a.shots === b.shots && a.assets === b.assets && a.scenes === b.scenes;

try {
  const savedStudio = await rpc('env.studio.save', { baseUrl: fake.url, installDir: '' });
  if (!savedStudio.ok) throw new Error(`env.studio.save failed: ${JSON.stringify(savedStudio).slice(0, 300)}`);
  const created = await rpc('projects.create', { name: 'round21-enhance', title: '声音与增强测试' });
  if (!created.ok) throw new Error(`projects.create failed: ${JSON.stringify(created).slice(0, 300)}`);
  const project = created.project;
  const projectFile = created.path;
  const projectDir = dirname(projectFile);
  const sceneId = project.episodes[0].scenes[0];
  const shotA = 'sh_r21a';
  const shotB = 'sh_r21b';
  const pngA = makePng('r21-a.png', 'teal');
  const pngB = makePng('r21-b.png', 'peru');
  const refRes = await rpc('assets.referencePaths', { paths: [pngA, pngB] });
  if (!refRes.ok) throw new Error(`referencePaths failed: ${JSON.stringify(refRes).slice(0, 300)}`);
  const assets = refRes.assets;
  const committed = await rpc('project.commit', {
    ops: [
      { op: 'update_scene', id: sceneId, patch: { title: '雨夜码头', setting: '外', locationText: '码头', time: '夜' } },
      {
        op: 'add_shot',
        sceneId,
        shot: {
          id: shotA,
          duration: 2.5,
          size: '中景',
          angle: '平拍',
          movement: '固定',
          visual: '雨后的码头，主角站在栈桥尽头',
          dialogue: '雨终于停了，我们该回去了。',
          firstFrame: assets[0].id,
          status: 'draft',
        },
      },
      {
        op: 'add_shot',
        sceneId,
        shot: {
          id: shotB,
          duration: 2.5,
          size: '远景',
          angle: '平拍',
          movement: '固定',
          visual: '另一镜：码头远景',
          firstFrame: assets[1].id,
          status: 'draft',
        },
      },
      {
        op: 'set_layout',
        episodeId: project.episodes[0].id,
        nodes: {
          [`scene:${sceneId}`]: { x: 60, y: 40, w: 400 },
          [`board:${sceneId}`]: { x: 60, y: 430, w: 400 },
          'console:1': { x: 520, y: 40, w: 420 },
        },
        viewport: { x: 10, y: 60, zoom: 0.78 },
      },
    ],
  });
  if (!committed.ok) throw new Error(`project.commit failed: ${JSON.stringify(committed).slice(0, 500)}`);

  // one ordinary archived take V1 on shot A, selected (this is the "已选片")
  const prepA = await rpc('render.prepare', { shotId: shotA });
  if (!prepA.ok) throw new Error(`render.prepare failed: ${JSON.stringify(prepA).slice(0, 500)}`);
  const subA = await rpc('render.submit', { prepareId: prepA.prepare.prepareId });
  if (!subA.ok) throw new Error(`render.submit failed: ${JSON.stringify(subA).slice(0, 500)}`);
  fake.state.statusOverrides.set(subA.job.taskId, 'done');
  await rpc('render.jobs', {});
  const jobsA = await rpc('render.jobs', {});
  const v1 = (jobsA.takes ?? []).find((t) => t.jobId === subA.job.id);
  if (!v1) throw new Error('base take V1 was not archived');
  const selA = await rpc('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: v1.id }] });
  if (!selA.ok) throw new Error(`select_take failed: ${JSON.stringify(selA).slice(0, 300)}`);
  const generateBase = fake.state.generateCalls;

  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await ctx.addInitScript(() => {
    try {
      localStorage.clear();
      localStorage.setItem('storydesk:canvas-hint-v2', '1');
    } catch {
      /* about:blank */
    }
  });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(15000);
  const shot = async (name) => {
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.click()));
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(shotsDir, name) });
  };

  await page.goto(panelUrl);
  await page.waitForSelector('.shot-row[data-shot-no="1-1"]', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.click());
  await page.waitForSelector(`[data-render-panel="${shotA}"]`, { timeout: 15000 });
  await page.waitForSelector(`[data-take-card="${v1.id}"]`, { timeout: 15000 });
  await page.waitForSelector('[data-review-audio]', { timeout: 15000 });
  await page.waitForSelector('[data-render-sound]', { timeout: 10000 });

  // ---- 1. per-shot 声音模式 (separate from 配音/放大) -------------------------------------------
  const soundInit = await page.evaluate(() => {
    const el = document.querySelector('[data-render-sound]');
    const toastText = [...document.querySelectorAll('.toast')].map((t) => t.textContent ?? '').join(' | ');
    return {
      resolved: el?.getAttribute('data-sound-mode-resolved') ?? '',
      shotMode: el?.getAttribute('data-sound-mode-shot') ?? '',
      note: (el?.querySelector('[data-render-sound-note]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      reviewAudio: (document.querySelector('[data-review-audio]')?.textContent ?? '').trim(),
      inheritBtn: !!el?.querySelector('[data-sound-mode-opt="inherit"]'),
      toastText,
    };
  });
  await page.click('[data-render-sound] [data-sound-mode-opt="none"]');
  const soundToast = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent ?? '').join(' | '));
  await page.waitForSelector('[data-render-sound][data-sound-mode-resolved="none"][data-sound-mode-shot="none"]', { timeout: 10000 });
  await waitUntil(async () => (await page.evaluate(() => document.querySelector('[data-review-audio]')?.textContent?.trim() ?? '')) === '静音', 15000, 200);
  const soundSilent = {
    ...(await page.evaluate(() => {
      const el = document.querySelector('[data-render-sound]');
      return {
        resolved: el?.getAttribute('data-sound-mode-resolved') ?? '',
        shotMode: el?.getAttribute('data-sound-mode-shot') ?? '',
        note: (el?.querySelector('[data-render-sound-note]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        reviewAudio: (document.querySelector('[data-review-audio]')?.textContent ?? '').trim(),
        inheritBtn: !!el?.querySelector('[data-sound-mode-opt="inherit"]'),
      };
    })),
    toastText: soundToast,
  };
  const projSilent = await rpc('project.load', {});
  const pfB = await rpc('shot.preflight', { shotId: shotB });
  await page.click('[data-render-sound] [data-sound-mode-opt="inherit"]');
  await page.waitForSelector('[data-render-sound][data-sound-mode-resolved="generate"][data-sound-mode-shot=""]', { timeout: 10000 });
  await waitUntil(async () => (await page.evaluate(() => document.querySelector('[data-review-audio]')?.textContent?.trim() ?? '')) === '生成音轨', 15000, 200);
  const projRestored = await rpc('project.load', {});
  check(
    'R21 声音模式: per-shot 静音 writes only this shot (可撤销), review follows; other shot stays 生成音轨; 跟随本机偏好 restores',
    soundInit.resolved === 'generate' &&
      soundInit.shotMode === '' &&
      soundInit.note.includes('跟随本机偏好（生成音轨）') &&
      soundInit.inheritBtn === false &&
      silentOk(soundSilent, projSilent, shotA, pfB, shotB) &&
      projRestored.project.shots[shotA].audioMode === undefined,
    { soundInit, soundSilent, shotAMode: projSilent.project.shots[shotA].audioMode, shotBMode: projSilent.project.shots[shotB].audioMode, bPreflightAudio: pfB.preflight?.params?.audioMode },
  );

  const beforeEnhance = snapProject(projectFile);

  // ---- 2. 配音 dialog → derived candidate; source + selection untouched -------------------------
  await page.click(`[data-take-card="${v1.id}"] [data-take-dub="${v1.id}"]`);
  await page.waitForSelector('[data-enhance-dialog][data-enhance-kind="dub"]', { timeout: 10000 });
  await page.waitForSelector('[data-enhance-ready="1"]', { timeout: 15000 });
  const dubDialog = await page.evaluate(() => ({
    title: (document.querySelector('.modal-head h2')?.textContent ?? '').trim(),
    prompt: document.querySelector('[data-enhance-prompt]')?.value ?? '',
    source: (document.querySelector('[data-enhance-source-info]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    impact: (document.querySelector('[data-enhance-impact]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    submit: (document.querySelector('[data-enhance-submit]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    submitDisabled: document.querySelector('[data-enhance-submit]')?.disabled ?? true,
  }));
  await shot('round21-enhance-dub-1600.png');
  await page.fill('[data-enhance-prompt]', '雨停了。我们回去吧，声音轻一点。');
  await page.waitForTimeout(650);
  await page.waitForSelector('[data-enhance-submit]:not([disabled])', { timeout: 10000 });
  await page.click('[data-enhance-submit]');
  await page.waitForFunction(() => !document.querySelector('[data-enhance-dialog]'), null, { timeout: 10000 });
  await page.waitForSelector(`[data-enhance-jobs-shot="${shotA}"] [data-render-job-derive="dub"]`, { timeout: 10000 });
  await page.waitForSelector(`[data-enhance-jobs-shot="${shotA}"] [data-render-job-derive="dub"][data-render-stage="ready"]`, { timeout: 25000 });
  await page.waitForSelector('[data-take-card][data-take-derived="dub"]', { timeout: 10000 });
  const dubState = await page.evaluate(() => {
    const card = document.querySelector('[data-take-card][data-take-derived="dub"]');
    const normEl = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      cardId: card?.getAttribute('data-take-card') ?? '',
      version: card?.getAttribute('data-take-version') ?? '',
      badge: normEl(card?.querySelector('[data-take-derived-badge]')),
      summary: normEl(card?.querySelector('[data-take-derived-summary]')),
      kept: normEl(card?.querySelector('[data-take-original-kept]')),
      note: normEl(card?.querySelector('[data-take-derived-note]')),
      hasViewSource: !!card?.querySelector('[data-take-view-source]'),
      hasReuse: !!card?.querySelector('[data-take-reuse]'),
      selected: card?.getAttribute('data-take-selected') ?? '',
      selectedCardId: document.querySelector('[data-take-card][data-take-selected="1"]')?.getAttribute('data-take-card') ?? '',
      takeCount: document.querySelectorAll('[data-take-card]').length,
      jobText: normEl(document.querySelector('[data-enhance-jobs-shot] [data-render-job-derive="dub"]')),
    };
  });
  const dubBody = fake.state.generateBodies.at(-1);
  const dubUpload = [...fake.state.uploads.keys()].at(-1);
  const jobsAfterDub = await rpc('render.jobs', {});
  const derivedDub = (jobsAfterDub.takes ?? []).find((t) => t.derive?.kind === 'dub');
  const projAfterDub = snapProject(projectFile);
  const v1AfterDub = (jobsAfterDub.takes ?? []).find((t) => t.id === v1.id);
  const dubFileExists = !!derivedDub && existsSync(join(projectDir, derivedDub.file));
  check(
    'R21 配音: dialog explains impact; submit sends one dub order; derived take V2 from V1; V1 + selection + project untouched',
    dubDialog.title === '给 V1 配音' &&
      dubDialog.prompt === '雨终于停了，我们该回去了。' &&
      dubDialog.source.includes('原片 V1') &&
      /1 个配音任务 \/ 1 个增强候选/.test(dubDialog.impact) &&
      /原片 V1 保留/.test(dubDialog.impact) &&
      /当前选用不变/.test(dubDialog.impact) &&
      dubDialog.submit.includes('开始配音（1 个任务）') &&
      dubDialog.submitDisabled === false &&
      fake.state.generateCalls === generateBase + 1 &&
      dubBody?.video_submode === 'dub' &&
      dubBody?.dub_video === dubUpload &&
      dubBody?.prompt === '雨停了。我们回去吧，声音轻一点。' &&
      dubBody?.audio_mode === 'generate' &&
      dubBody?.batch_count === 1 &&
      dubBody?.seed === -1 &&
      dubState.cardId === derivedDub?.id &&
      dubState.version === '2' &&
      dubState.badge.includes('增强 · 配音 · 来自 V1') &&
      dubState.summary.includes('无损配音 · 画面沿用原片') &&
      dubState.kept.includes('原片 V1 仍保留') &&
      dubState.note.includes('由原片 V1 派生') &&
      dubState.hasViewSource &&
      dubState.hasReuse === false &&
      dubState.selected === '0' &&
      dubState.selectedCardId === v1.id &&
      dubState.takeCount === 2 &&
      dubState.jobText.includes('配音任务') &&
      dubFileExists &&
      v1AfterDub?.available === true &&
      derivedDub?.derive?.sourceTakeId === v1.id &&
      derivedDub?.derive?.sourceVersion === 1 &&
      derivedDub?.modelLabel === '无损配音' &&
      sameProject(projAfterDub, beforeEnhance),
    { dubDialog, dubState, dubBody: { video_submode: dubBody?.video_submode, prompt: dubBody?.prompt, audio_mode: dubBody?.audio_mode, matchesUpload: dubBody?.dub_video === dubUpload }, derivedDubId: derivedDub?.id, dubFileExists, sameProject: sameProject(projAfterDub, beforeEnhance) },
  );
  await shot('round21-after-dub-1600.png');

  // ---- 3. 放大 dialog → derived candidate via /api/generate/upscale ----------------------------
  await page.click(`[data-take-card="${v1.id}"] [data-take-upscale="${v1.id}"]`);
  await page.waitForSelector('[data-enhance-dialog][data-enhance-kind="upscale"]', { timeout: 10000 });
  await page.waitForSelector('[data-enhance-ready="1"]', { timeout: 15000 });
  const upDialog0 = await page.evaluate(() => ({
    title: (document.querySelector('.modal-head h2')?.textContent ?? '').trim(),
    options: [...document.querySelectorAll('[data-enhance-upscaler]')].map((el) => ({ id: el.getAttribute('data-enhance-upscaler'), on: el.classList.contains('is-on') })),
    impact: (document.querySelector('[data-enhance-impact]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    submit: (document.querySelector('[data-enhance-submit]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
  }));
  await page.click('[data-enhance-upscaler="seedvr2-3b"]');
  await page.waitForTimeout(650);
  await page.waitForSelector('[data-enhance-dialog] [data-enhance-ready="1"]', { timeout: 15000 });
  const upDialog1 = await page.evaluate(() => ({
    hint: (document.querySelector('[data-enhance-upscaler-hint]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    on: document.querySelector('[data-enhance-upscaler].is-on')?.getAttribute('data-enhance-upscaler') ?? '',
    submitDisabled: document.querySelector('[data-enhance-submit]')?.disabled ?? true,
  }));
  await shot('round21-enhance-upscale-1600.png');
  await page.click('[data-enhance-submit]');
  await page.waitForFunction(() => !document.querySelector('[data-enhance-dialog]'), null, { timeout: 10000 });
  await page.waitForSelector(`[data-enhance-jobs-shot="${shotA}"] [data-render-job-derive="upscale"][data-render-stage="ready"]`, { timeout: 25000 });
  await page.waitForSelector('[data-take-card][data-take-derived="upscale"]', { timeout: 10000 });
  const upState = await page.evaluate(() => {
    const card = document.querySelector('[data-take-card][data-take-derived="upscale"]');
    const normEl = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      cardId: card?.getAttribute('data-take-card') ?? '',
      version: card?.getAttribute('data-take-version') ?? '',
      badge: normEl(card?.querySelector('[data-take-derived-badge]')),
      summary: normEl(card?.querySelector('[data-take-derived-summary]')),
      kept: normEl(card?.querySelector('[data-take-original-kept]')),
      hasViewSource: !!card?.querySelector('[data-take-view-source]'),
      selectedCardId: document.querySelector('[data-take-card][data-take-selected="1"]')?.getAttribute('data-take-card') ?? '',
      takeCount: document.querySelectorAll('[data-take-card]').length,
    };
  });
  const upBody = fake.state.upscaleGenerateBodies.at(-1);
  const upUpload = [...fake.state.uploads.keys()].at(-1);
  const jobsAfterUp = await rpc('render.jobs', {});
  const derivedUp = (jobsAfterUp.takes ?? []).find((t) => t.derive?.kind === 'upscale');
  const projAfterUp = snapProject(projectFile);
  const upFileExists = !!derivedUp && existsSync(join(projectDir, derivedUp.file));
  check(
    'R21 放大: 4 presets, SeedVR2 3B frozen, separate /api/generate/upscale order, derived take V3 from V1, V1 + selection + project untouched',
    upDialog0.title === '放大 V1' &&
      upDialog0.options.length === 4 &&
      upDialog0.options.find((o) => o.id === 'relayvsr-x2')?.on === true &&
      /1 个放大任务 \/ 1 个增强候选/.test(upDialog0.impact) &&
      upDialog0.submit.includes('开始放大（1 个任务）') &&
      upDialog1.on === 'seedvr2-3b' &&
      upDialog1.hint.includes('SeedVR2 3B') &&
      upDialog1.hint.includes('2 倍') &&
      upDialog1.submitDisabled === false &&
      fake.state.upscaleGenerateCalls === 1 &&
      upBody?.upscaler === 'seedvr2-3b' &&
      upBody?.scale === 2 &&
      upBody?.quant === 'int8' &&
      upBody?.batch_count === 1 &&
      upBody?.seed === -1 &&
      upBody?.input_path === upUpload &&
      upState.cardId === derivedUp?.id &&
      upState.version === '3' &&
      upState.badge.includes('增强 · 放大 · 来自 V1') &&
      upState.summary.includes('放大 2× · SeedVR2 3B') &&
      upState.kept.includes('原片 V1 仍保留') &&
      upState.hasViewSource &&
      upState.selectedCardId === v1.id &&
      upState.takeCount === 3 &&
      upFileExists &&
      derivedUp?.derive?.upscaler === 'seedvr2-3b' &&
      derivedUp?.derive?.scale === 2 &&
      derivedUp?.derive?.sourceTakeId === v1.id &&
      derivedUp?.modelLabel === '放大 2× · SeedVR2 3B' &&
      sameProject(projAfterUp, beforeEnhance),
    { upDialog0, upDialog1, upState, upBody: { upscaler: upBody?.upscaler, scale: upBody?.scale, quant: upBody?.quant, matchesUpload: upBody?.input_path === upUpload }, derivedUpId: derivedUp?.id, upFileExists, sameProject: sameProject(projAfterUp, beforeEnhance) },
  );
  await shot('round21-after-upscale-1600.png');

  // ---- 4. failed upscale: failed job card, no new take, original kept --------------------------
  fake.state.faults.failNextUpscaleGenerate = true;
  await page.click(`[data-take-card="${v1.id}"] [data-take-upscale="${v1.id}"]`);
  await page.waitForSelector('[data-enhance-dialog][data-enhance-kind="upscale"]', { timeout: 10000 });
  await page.waitForSelector('[data-enhance-ready="1"]', { timeout: 15000 });
  await page.click('[data-enhance-submit]');
  await page.waitForFunction(() => !document.querySelector('[data-enhance-dialog]'), null, { timeout: 10000 });
  await page.waitForSelector(`[data-enhance-jobs-shot="${shotA}"] [data-render-job-derive="upscale"][data-render-stage="failed"]`, { timeout: 25000 });
  const failState = await page.evaluate((v1Id) => {
    const job = document.querySelector('[data-enhance-jobs-shot] [data-render-job-derive="upscale"][data-render-stage="failed"]');
    const text = (job?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      text: text.slice(0, 400),
      error: (job?.querySelector('[data-render-error]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      selectedCardId: document.querySelector('[data-take-card][data-take-selected="1"]')?.getAttribute('data-take-card') ?? '',
      takeCount: document.querySelectorAll('[data-take-card]').length,
      v1Available: document.querySelector(`[data-take-card="${v1Id}"]`)?.getAttribute('data-take-available') ?? '',
    };
  }, v1.id);
  const projAfterFail = snapProject(projectFile);
  fake.state.faults.failNextUpscaleGenerate = false;
  check(
    'R21 放大失败: failed job card with sanitized error, no new take, V1 still selected & available, project untouched',
    failState.text.includes('放大任务') &&
      /Studio 拒绝了这次提交|模拟放大失败/.test(failState.error) &&
      !failState.error.includes('sk-secret') &&
      !failState.error.includes('C:\\fake') &&
      failState.selectedCardId === v1.id &&
      failState.takeCount === 3 &&
      failState.v1Available === '1' &&
      sameProject(projAfterFail, beforeEnhance),
    { failState, sameProject: sameProject(projAfterFail, beforeEnhance) },
  );

  // ---- 5. 显示增强 toggle off → originals remain; selected derived stays + 看原片 link ----------
  await page.click('[data-enhance-toggle]');
  await page.waitForSelector('[data-render-takes][data-enhance-shown="0"]', { timeout: 6000 });
  const offState = await page.evaluate(() => {
    const normEl = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      note: normEl(document.querySelector('[data-enhance-off-note]')),
      cards: [...document.querySelectorAll('[data-take-card]')].map((el) => el.getAttribute('data-take-card')),
      selectedCardId: document.querySelector('[data-take-card][data-take-selected="1"]')?.getAttribute('data-take-card') ?? '',
      header: normEl(document.querySelector('[data-render-takes] .render-takes-head')),
    };
  });
  await page.click('[data-enhance-toggle]');
  await page.waitForSelector('[data-render-takes][data-enhance-shown="1"]', { timeout: 6000 });
  await page.waitForSelector('[data-take-card][data-take-derived="upscale"]', { timeout: 6000 });

  // selecting a derived candidate is manual; turning 增强 off still shows the selected derived card
  // with its 看原片 link, and the original V1 stays in the list.
  await page.click(`[data-take-card="${derivedUp.id}"] [data-take-select="${derivedUp.id}"]`);
  await page.waitForSelector(`[data-take-card="${derivedUp.id}"][data-take-selected="1"]`, { timeout: 8000 });
  await page.click('[data-enhance-toggle]');
  await page.waitForSelector('[data-render-takes][data-enhance-shown="0"]', { timeout: 6000 });
  const selectedDerivedOff = await page.evaluate((upId) => {
    const normEl = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const sel = document.querySelector('[data-selected-take-section][data-selected-take-derived="upscale"]');
    return {
      selectedSectionKind: sel?.getAttribute('data-selected-take-derived') ?? '',
      derivedInfo: normEl(sel?.querySelector('[data-selected-derived-info]')),
      hasViewSource: !!sel?.querySelector('[data-selected-view-source]'),
      cards: [...document.querySelectorAll('[data-take-card]')].map((el) => el.getAttribute('data-take-card')),
      upSelected: document.querySelector(`[data-take-card="${upId}"]`)?.getAttribute('data-take-selected') ?? '',
      offNote: normEl(document.querySelector('[data-enhance-off-note]')),
    };
  }, derivedUp.id);
  await shot('round21-enhance-off-1600.png');
  await page.click(`[data-selected-take-section] [data-selected-view-source]`);
  await waitUntil(async () => (await page.evaluate((id) => document.querySelector(`[data-take-card="${id}"]`)?.getAttribute('data-take-previewing'), v1.id)) === '1', 6000, 100);
  await page.click('[data-enhance-toggle]');
  await page.waitForSelector('[data-render-takes][data-enhance-shown="1"]', { timeout: 6000 });
  await page.waitForSelector('[data-take-card][data-take-derived="dub"]', { timeout: 6000 });
  await page.click(`[data-take-card="${v1.id}"] [data-take-select="${v1.id}"]`);
  await page.waitForSelector(`[data-take-card="${v1.id}"][data-take-selected="1"]`, { timeout: 8000 });
  const finalCards = await page.evaluate(() => [...document.querySelectorAll('[data-take-card]')].map((el) => ({ id: el.getAttribute('data-take-card'), derived: el.getAttribute('data-take-derived') ?? '', version: el.getAttribute('data-take-version') })));
  const projFinal = snapProject(projectFile);
  check(
    'R21 增强开关: OFF hides 2 derived while V1 original remains; selected derived stays visible with 原片 link; back ON restores all; re-selecting V1 manual',
    /隐藏 2 个增强候选/.test(offState.note) &&
      offState.note.includes('1 个原片仍在') &&
      JSON.stringify(offState.cards) === JSON.stringify([v1.id]) &&
      offState.selectedCardId === v1.id &&
      offState.header.includes('已隐藏 2 个增强') &&
      selectedDerivedOff.selectedSectionKind === 'upscale' &&
      selectedDerivedOff.derivedInfo.includes('原片仍保留') &&
      selectedDerivedOff.hasViewSource &&
      selectedDerivedOff.upSelected === '1' &&
      selectedDerivedOff.cards.includes(derivedUp.id) &&
      selectedDerivedOff.cards.includes(v1.id) &&
      !selectedDerivedOff.cards.includes(derivedDub.id) &&
      /隐藏 1 个增强候选/.test(selectedDerivedOff.offNote) &&
      finalCards.length === 3 &&
      finalCards.some((c) => c.id === v1.id && c.derived === '') &&
      finalCards.some((c) => c.id === derivedDub.id && c.derived === 'dub') &&
      finalCards.some((c) => c.id === derivedUp.id && c.derived === 'upscale') &&
      projFinal.shots.includes(`"selectedTakeId":"${v1.id}"`) &&
      projFinal.assets === beforeEnhance.assets &&
      projFinal.scenes === beforeEnhance.scenes,
    { offState, selectedDerivedOff, finalCards, selectedRestored: projFinal.shots.includes(`"selectedTakeId":"${v1.id}"`), assetsScenesSame: projFinal.assets === beforeEnhance.assets && projFinal.scenes === beforeEnhance.scenes },
  );
  await shot('round21-enhance-on-1600.png');

  // ---- 6. narrow 420 no horizontal overflow + no secrets in DOM ---------------------------------
  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(600);
  const narrow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  await shot('round21-enhance-420.png');
  const html = await page.content();
  const leaks = ['sk-secret', 'lan-secret', 'secret-command-line', 'llm_api_key', 'mcp_lan_token'].filter((s) => html.includes(s));
  check(
    'R21 narrow 420: no horizontal overflow; page DOM has no secrets; no console errors',
    narrow.scrollWidth <= narrow.innerWidth + 2 && narrow.bodyScrollWidth <= narrow.innerWidth + 2 && leaks.length === 0 && errors.length === 0,
    { narrow, leaks, errors },
  );
} catch (e) {
  console.error('SCRIPT ERROR', e);
  report.push({ step: 'script-error', ok: false, error: e instanceof Error ? e.stack?.slice(0, 600) : String(e) });
} finally {
  const failed = report.filter((r) => !r.ok);
  console.log(JSON.stringify({ summary: `${report.length - failed.length}/${report.length}`, failed: failed.map((r) => r.step) }));
  try {
    const out = { summary: `${report.length - failed.length}/${report.length}`, report };
    // eslint-disable-next-line no-undef
    (await import('node:fs')).writeFileSync(join(shotsDir, 'round21-report.json'), JSON.stringify(out, null, 2));
  } catch {
    /* best effort */
  }
  await browser?.close().catch(() => undefined);
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  process.exit(failed.length || errors.length ? 1 : 0);
}

function silentOk(soundSilent, projSilent, shotA, pfB, shotB) {
  return (
    soundSilent.resolved === 'none' &&
    soundSilent.shotMode === 'none' &&
    soundSilent.note.includes('这一镜单独设置') &&
    soundSilent.reviewAudio === '静音' &&
    soundSilent.inheritBtn === true &&
    /声音模式：生成音轨 → 静音/.test(soundSilent.toastText) &&
    projSilent.project.shots[shotA].audioMode === 'none' &&
    projSilent.project.shots[shotB].audioMode === undefined &&
    pfB.preflight?.params?.audioMode === 'generate'
  );
}
