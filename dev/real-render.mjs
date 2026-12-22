// Round 11 real-server check with a fake Studio (temporary project, no real GPU/Studio touched):
//   real dist/server.mjs + real FFmpeg + dev/fake-studio.mjs + real Edge page (whole-page HTTP).
// Verifies the review (actual frame image, prompt, duration, aspect, audio, model, 1 version),
// double-click = 1 upload + 1 generate, 检查中/排队/生成/正在保存/待选用 in place with elapsed only,
// top chip, editing a scene-2 dialogue + one undo while running, archive into takes/ only (project.json
// byte-identical and status untouched), duplicate polls add no copy, and candidate playback via /media.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-render.mjs
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createFakeStudio, makeTinyClip } from './fake-studio.mjs';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};
const base = mkdtempSync(join(tmpdir(), 'storydesk-realrender-'));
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

const clipPath = join(base, 'fake_output.mp4');
makeTinyClip(clipPath);
const framePath = join(base, 'frame_640x360.png');
execFileSync(
  'ffmpeg',
  ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1:duration=1', '-frames:v', '1', framePath],
  { stdio: 'pipe' },
);

fake = await createFakeStudio({ clipPath, stepMs: 1400 });

// ---- real server (whole-page HTTP) + fake Studio ---------------------------------------------------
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

const savedStudio = await rpc('env.studio.save', { baseUrl: fake.url, installDir: '' });
if (!savedStudio.ok) throw new Error(`env.studio.save failed: ${JSON.stringify(savedStudio).slice(0, 200)}`);
const loaded = await rpc('sample.load', {});
if (!loaded.ok) throw new Error(`sample.load failed: ${JSON.stringify(loaded).slice(0, 200)}`);
const imported = await rpc('assets.importPaths', { paths: [framePath] });
if (!imported.ok) throw new Error(`import failed: ${JSON.stringify(imported).slice(0, 200)}`);
const frameId = imported.assets[0].id;
const ep = loaded.project.episodes[0];
const scene1 = loaded.project.scenes[ep.scenes[0]];
const shotId = scene1.shots[0];
const committed = await rpc('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { firstFrame: frameId } }] });
if (!committed.ok) throw new Error(`commit failed: ${JSON.stringify(committed).slice(0, 200)}`);
const projectFile = committed.path;
const projectDir = dirname(projectFile);
const projectBefore = readFileSync(projectFile, 'utf8');

// ---- browser ---------------------------------------------------------------------------------------
browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
    localStorage.removeItem('storydesk:board-mode:v1');
    localStorage.removeItem('storydesk:canvas-prefs:v1');
  } catch {
    /* about:blank */
  }
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.setDefaultTimeout(20000);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });
const scrollToRender = (sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    el?.scrollIntoView({ block: 'start' });
  }, sel);

try {
  await page.goto(panelUrl);
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.click());
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]');
  await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 12000 });
  await page.waitForSelector('[data-render-review]', { timeout: 12000 });
  await page.waitForSelector('[data-render-review] [data-review-frame-img]', { timeout: 12000 });
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-render-review] [data-review-frame-img]');
    return !!img && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 8000 });
  await page.waitForTimeout(250);

  const statusBefore = await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"] .shot-status')?.textContent?.trim() ?? '');
  const review = await page.evaluate(() => {
    const el = document.querySelector('[data-render-review]');
    const img = el?.querySelector('[data-review-frame-img]');
    return {
      imgSrc: img?.getAttribute('src') ?? '',
      imgW: img?.naturalWidth ?? 0,
      imgH: img?.naturalHeight ?? 0,
      prompt: el?.querySelector('[data-review-prompt]')?.textContent?.trim() ?? '',
      duration: el?.querySelector('[data-review-duration]')?.textContent?.trim() ?? '',
      aspect: el?.querySelector('[data-review-aspect]')?.textContent?.trim() ?? '',
      audio: el?.querySelector('[data-review-audio]')?.textContent?.trim() ?? '',
      model: el?.querySelector('[data-review-model]')?.textContent?.trim() ?? '',
      count: el?.querySelector('[data-review-count]')?.textContent?.trim() ?? '',
      versions: el?.querySelector('[data-review-versions]')?.textContent?.trim() ?? '',
      studio: el?.querySelector('[data-review-studio]')?.textContent?.trim() ?? '',
    };
  });
  await scrollToRender('[data-render-review]');
  await page.waitForTimeout(200);
  await shot('round-11-real-review-1600.png');
  check(
    'real: 提交前核对 shows the actual uploaded frame image (16:9 preview of the 640×360 frame), final prompt, duration, aspect, audio, model and 1 version',
    review.imgW > 0 &&
      review.imgH > 0 &&
      Math.abs(review.imgW / review.imgH - 640 / 360) < 0.02 &&
      review.prompt.length > 20 &&
      /保持画面中人物与场景和参考图完全一致/.test(review.prompt) &&
      review.duration === '5 秒' &&
      review.aspect === '16:9' &&
      review.audio === '生成音轨' &&
      /FL2VA/.test(review.model) &&
      /INT4/.test(review.model) &&
      /LightX2V/.test(review.model) &&
      review.count === '1 版' &&
      review.versions === '1 版' &&
      /v0\.5\.0/.test(review.studio),
    { img: [review.imgW, review.imgH], duration: review.duration, aspect: review.aspect, audio: review.audio, model: review.model, count: review.count, studio: review.studio },
  );
  check(
    'real: review itself uploaded/generated nothing and project.json is untouched',
    fake.state.uploadCalls === 0 && fake.state.generateCalls === 0 && readFileSync(projectFile, 'utf8') === projectBefore,
    { uploads: fake.state.uploadCalls, generates: fake.state.generateCalls },
  );

  // double click generate → exactly one upload + one generate
  await page.locator('[data-render-generate]').dblclick();
  await page.waitForSelector('[data-render-job]', { timeout: 10000 });
  await page.waitForSelector('[data-render-job][data-render-stage="queued"]', { timeout: 6000 });
  const chip = await page.evaluate(() => ({ text: document.querySelector('[data-render-chip]')?.textContent?.trim() ?? '', count: document.querySelector('[data-render-chip]')?.getAttribute('data-render-count') ?? '' }));
  const jobQueued = await page.evaluate(() => {
    const job = document.querySelector('[data-render-job]');
    return {
      stage: job?.getAttribute('data-render-stage') ?? '',
      text: job?.textContent ?? '',
      taskId: job?.querySelector('[data-render-task-id]')?.textContent?.trim() ?? '',
      studio: job?.querySelector('[data-render-studio-version]')?.textContent?.trim() ?? '',
    };
  });
  await scrollToRender('[data-render-job]');
  await page.waitForTimeout(150);
  await shot('round-11-real-progress-1600.png');
  check(
    'real: double click = 1 upload + 1 generate; job shows 排队 in place with elapsed and no %; top chip shows 出片 1 项',
    fake.state.uploadCalls === 1 && fake.state.generateCalls === 1 && /出片 1 项/.test(chip.text) && chip.count === '1' && jobQueued.stage === 'queued' && /已用 \d+ 秒/.test(jobQueued.text) && !jobQueued.text.includes('%'),
    { uploads: fake.state.uploadCalls, generates: fake.state.generateCalls, chip, jobQueued },
  );
  const gen = fake.state.lastGenerate;
  check(
    'real: generate got the uploaded frame path and the frozen prompt/duration/aspect/audio/mp with batch_count=1',
    gen &&
      /^C:\\fake\\studio\\outputs\\uploads\\upload_1_frame_640x360\.png$/.test(gen.first_frame) &&
      fake.state.uploads.has(gen.first_frame) &&
      gen.prompt === review.prompt &&
      gen.seconds === 5 &&
      gen.aspect === '16:9' &&
      gen.audio_mode === 'generate' &&
      gen.mp === '0.98' &&
      gen.batch_count === 1 &&
      gen.video_submode === 'fl2va' &&
      gen.seed === -1,
    { firstFrame: gen?.first_frame, seconds: gen?.seconds, batch: gen?.batch_count },
  );
  check(
    'real: submit preview and generate used the exact same frozen params (effective model/size included); job card shows task id + Studio version',
    gen &&
      fake.state.previewBodies.some((p) => JSON.stringify(p) === JSON.stringify(gen)) &&
      /fl2va/i.test(String(gen.checkpoint)) &&
      /8step/i.test(String(gen.lora)) &&
      gen.size === '1312x736' &&
      /^Studio 任务 task_\d+$/.test(jobQueued.taskId) &&
      /v0\.5\.0/.test(jobQueued.studio),
    { previews: fake.state.previewBodies, gen, taskId: jobQueued.taskId, studio: jobQueued.studio },
  );

  // while it runs: go to 分镜表, edit scene 2 dialogue, undo once, browse nothing else
  await page.click('.dock-btn[title="分镜表"]');
  await page.waitForSelector('.page-title', { timeout: 8000 });
  const chipOnTable = await page.locator('[data-render-chip]').count();
  const scene2 = page.locator('section.card').filter({ has: page.locator('.badge', { hasText: '第 2 场' }) }).first();
  const dlgCell = scene2.locator('textarea.cell[placeholder="台词 / 旁白"]').first();
  await dlgCell.waitFor({ state: 'visible', timeout: 8000 });
  const originalLine = await dlgCell.inputValue();
  const editedLine = `${originalLine || '台词'}（真实服务端编辑测试）`;
  await dlgCell.click();
  await dlgCell.fill(editedLine);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(700);
  const afterEdit = await dlgCell.inputValue();
  const editedDisk = readFileSync(projectFile, 'utf8');
  await page.locator('.page-title').click();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(700);
  const afterUndo = await dlgCell.inputValue();
  const projectAfterUndo = readFileSync(projectFile, 'utf8');
  check(
    'real: while the job runs, editing a dialogue in scene 2 persists and one Ctrl+Z restores only that line (job untouched, chip stays)',
    afterEdit === editedLine && editedDisk.includes(editedLine) && afterUndo === originalLine && chipOnTable === 1 && fake.state.generateCalls === 1 && (await page.locator('.modal, .dialog-backdrop').count()) === 0,
    { original: originalLine.slice(0, 24), edited: afterEdit.slice(0, 36), undone: afterUndo.slice(0, 24), generateCalls: fake.state.generateCalls },
  );

  // back to the shot: wait for 待选用, check candidate + project.json untouched by archive
  await page.click('.dock-btn[title="画布"]');
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
  await page.waitForSelector('[data-render-job][data-render-stage="saving"], [data-render-job][data-render-stage="ready"]', { timeout: 12000 });
  await page.waitForSelector('[data-render-job][data-render-stage="ready"]', { timeout: 12000 });
  await page.waitForSelector('[data-render-takes] [data-take-card]', { timeout: 10000 });
  await page.waitForSelector('[data-take-card] [data-video-poster-img]', { timeout: 15000 });
  await page.waitForTimeout(400);
  const ready = await page.evaluate(() => {
    const job = document.querySelector('[data-render-job]');
    const steps = [...(job?.querySelectorAll('.render-step') ?? [])].map((el) => ({ label: el.textContent?.trim() ?? '', state: el.getAttribute('data-step-state') ?? '' }));
    const takes = [...document.querySelectorAll('[data-take-card]')].map((el) => ({
      id: el.getAttribute('data-take-card') ?? '',
      badge: el.querySelector('[data-take-badge]')?.textContent?.trim() ?? '',
      meta: el.querySelector('[data-take-meta]')?.textContent?.trim() ?? '',
      task: el.querySelector('[data-take-task]')?.textContent?.trim() ?? '',
      studio: el.querySelector('[data-take-studio]')?.textContent?.trim() ?? '',
      frame: el.querySelector('[data-take-frame]')?.textContent?.trim() ?? '',
      saved: el.querySelector('[data-take-saved]')?.textContent?.trim() ?? '',
    }));
    return {
      stage: job?.getAttribute('data-render-stage') ?? '',
      taskId: job?.querySelector('[data-render-task-id]')?.textContent?.trim() ?? '',
      steps,
      elapsed: job?.querySelector('[data-render-elapsed]')?.textContent?.trim() ?? '',
      jobText: job?.textContent ?? '',
      takes,
      statusNow: document.querySelector('.shot-row[data-shot-no="1-1"] .shot-status')?.textContent?.trim() ?? '',
    };
  });
  await scrollToRender('[data-render-takes]');
  await page.waitForTimeout(200);
  await shot('round-11-real-candidate-1600.png');
  const take = ready.takes[0];
  const takeId = take?.id ?? '';
  const takesFile = join(projectDir, '.storydesk', 'takes.json');
  const jobsFile = join(projectDir, '.storydesk', 'render-jobs.json');
  const takeDisk = JSON.parse(readFileSync(takesFile, 'utf8'));
  const archivedRel = takeDisk.takes[0]?.file ?? '';
  const archivedAbs = join(projectDir, archivedRel);
  const posterExists = existsSync(join(projectDir, '.previews', `${takeId}-poster.jpg`));
  const projectNow = JSON.parse(readFileSync(projectFile, 'utf8'));
  check(
    'real: job reaches 待选用 (all five steps done/ready, elapsed only), 1 candidate archived under takes/ with real FFmpeg poster',
    ready.stage === 'ready' &&
      ready.steps.map((s) => s.label).join('|') === '检查中|排队|生成|正在保存|待选用' &&
      ready.steps[4].state === 'ready' &&
      /已用 \d+ 秒/.test(ready.elapsed) &&
      !ready.jobText.includes('%') &&
      ready.takes.length === 1 &&
      take.badge === '新候选' &&
      /时长 1\.5 秒/.test(take.meta) &&
      /FL2VA/.test(take.meta) &&
      archivedRel === `takes/${takeId}.mp4` &&
      existsSync(archivedAbs) &&
      statSync(archivedAbs).size > 1000 &&
      posterExists &&
      existsSync(takesFile) &&
      existsSync(jobsFile),
    { take, ready: { stage: ready.stage, steps: ready.steps, elapsed: ready.elapsed }, archivedRel, posterExists },
  );
  const takeRecord = takeDisk.takes[0] ?? {};
  check(
    'real: take card shows real task id, actual seed, model, Studio version, first-frame source and the absolute save location',
    /^Studio 任务 task_\d+$/.test(take.task) &&
      take.studio === 'Studio v0.5.0' &&
      /种子 \d+/.test(take.meta) &&
      /首帧 frame_640x360\.png/.test(take.frame) &&
      take.saved.replace(/\s+/g, '').includes(archivedAbs.replace(/\s+/g, '')) &&
      ready.taskId === take.task &&
      typeof takeRecord.taskId === 'string' &&
      take.task === `Studio 任务 ${takeRecord.taskId}` &&
      Number.isFinite(takeRecord.seed) &&
      takeRecord.studioVersion === '0.5.0' &&
      takeRecord.outputRel === `${takeRecord.taskId}.mp4`,
    { take, saved: archivedAbs, readyTaskId: ready.taskId, record: { taskId: takeRecord.taskId, seed: takeRecord.seed, studioVersion: takeRecord.studioVersion, outputRel: takeRecord.outputRel } },
  );
  check(
    'real: archive never writes project.json or selected version (bytes unchanged after the undo; status untouched; media not in assets)',
    readFileSync(projectFile, 'utf8') === projectAfterUndo &&
      ready.statusNow === statusBefore &&
      ready.statusNow !== '已生成' &&
      !projectNow.assets[takeId] &&
      projectNow.shots[shotId].status === 'draft',
    { sameBytes: readFileSync(projectFile, 'utf8') === projectAfterUndo, status: [statusBefore, ready.statusNow], takeAsset: !!projectNow.assets[takeId] },
  );
  const previews = readdirSync(join(projectDir, '.previews')).filter((f) => f.startsWith(takeId));
  check('real: .previews only holds the take poster/proxy cache (not project.json data)', previews.length >= 1 && previews.some((f) => f.endsWith('-poster.jpg')), { previews });

  // Round 13: with Studio closed, the archived take must still be listed and playable from the project
  await fake.close();
  const afterClose = await rpc('render.jobs', {});
  check(
    'real: after Studio is closed, the archived take is still listed as an archived candidate and readable from the project',
    afterClose.ok && afterClose.takes.length === 1 && afterClose.takes[0].id === takeId && afterClose.jobs[0].stage === 'ready' && existsSync(archivedAbs),
    { ok: afterClose.ok, takes: afterClose.takes?.length, jobs: afterClose.jobs?.length },
  );

  // candidate playback over the controlled /media endpoint (Studio is already gone)
  const beforePlay = await page.evaluate(() => ({
    videos: document.querySelectorAll('video').length,
    state: document.querySelector('[data-take-card] [data-video-player]')?.getAttribute('data-video-state') ?? '',
  }));
  await page.click('[data-take-card] [data-video-poster]');
  await page.waitForSelector('[data-take-card] [data-video-state="playing"]', { timeout: 12000 });
  await page.waitForFunction(() => {
    const v = document.querySelector('[data-take-card] video');
    return !!v && (v.currentTime ?? 0) > 0.1;
  }, null, { timeout: 8000 });
  const playing = await page.evaluate(() => {
    const v = document.querySelector('[data-take-card] video');
    const p = document.querySelector('[data-take-card] [data-video-player]');
    return { videos: document.querySelectorAll('video').length, t: v?.currentTime ?? 0, variant: p?.getAttribute('data-video-variant') ?? '', state: p?.getAttribute('data-video-state') ?? '' };
  });
  check(
    'real: with Studio closed, archived candidate poster-first, click plays it in the shared player',
    beforePlay.videos === 0 && beforePlay.state === 'poster' && playing.videos === 1 && playing.state === 'playing' && playing.t >= 0.1 && (playing.variant === 'original' || playing.variant === 'proxy'),
    { beforePlay, playing },
  );
  await page.click('[data-take-card] [data-video-toggle]').catch(() => undefined);
  await page.waitForTimeout(200);

  // duplicate completion polls add no copy
  for (let i = 0; i < 4; i++) {
    const j = await rpc('render.jobs', {});
    if (!j.ok || j.takes.length !== 1 || j.jobs.length !== 1) throw new Error(`duplicate poll changed state: ${JSON.stringify({ takes: j.takes?.length, jobs: j.jobs?.length })}`);
  }
  const dupDom = await page.evaluate(() => document.querySelectorAll('[data-take-card]').length);
  check('real: repeated completion polls keep exactly one job and one candidate (no duplicate copies)', dupDom === 1 && fake.state.generateCalls === 1 && fake.state.uploadCalls === 1, { dupDom, generateCalls: fake.state.generateCalls });

  check('real: console is clean', errors.length === 0, { errors: errors.slice(0, 5) });
} catch (e) {
  console.error('E2E crashed:', e?.stack ?? e);
  check('real e2e completed without crash', false, { error: String(e?.message ?? e).slice(0, 400) });
  try {
    await page.screenshot({ path: join(shotsDir, 'round-11-real-crash.png') });
  } catch {
    /* ignore */
  }
}

await browser.close().catch(() => undefined);
try {
  server.kill();
} catch {
  /* gone */
}
await fake.close().catch(() => undefined);
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
