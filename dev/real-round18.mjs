// Round 18 连续性 real-server browser check (temporary project + fake Studio + real FFmpeg/Edge).
// 1) separate 首帧/尾帧 controls: picker + clear exist in their own sections.
// 2) extract tail frame from the selected take (real FFmpeg), preview first, project untouched.
// 3) apply tail frame to next shot's firstFrame: assets/fc_*? no — assets/tc_*, provenance saved,
//    old first frame/old videos/takes untouched, no render started.
// 4) switch previous shot V1→V2: only “可更新” hints (both source and next shot), next shot/first
//    frame/takes untouched, no chain re-render.
// 5) update next shot from hint: preview V2 tail, apply, old tail asset/file kept, undo restores.
// 6) separate last-frame picker feeds render review + fake Studio preview/generate (`last_frame`).
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-round18.mjs
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const base = mkdtempSync(join(tmpdir(), 'storydesk-round18-'));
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

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const waitUntil = async (fn, timeout = 20000, step = 120) => {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error('waitUntil timeout');
    await new Promise((r) => setTimeout(r, step));
  }
};

function makeColorClip(dest, color, seconds = 0.9) {
  execFileSync(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin', '-y', '-threads', '1',
      '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=${seconds}:r=24`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-an',
      '-movflags', '+faststart', dest,
    ],
    { stdio: 'pipe' },
  );
  return dest;
}

const clipA1 = makeColorClip(join(base, 'clipA1.mp4'), 'red');
const clipA2 = makeColorClip(join(base, 'clipA2.mp4'), 'blue');
const clipB1 = makeColorClip(join(base, 'clipB1.mp4'), 'green');
const oldFrame = join(base, 'old_frame.png');
execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'color=c=yellow:s=320x180:d=0.1', '-frames:v', '1', oldFrame], { stdio: 'pipe' });

fake = await createFakeStudio({ clipPath: clipA1, stepMs: 450 });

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
const project = loaded.project;
const ep = project.episodes[0];
const scene1 = project.scenes[ep.scenes[0]];
const shotA = scene1.shots[0];
const shotB = scene1.shots[1];
if (!shotA || !shotB) throw new Error('sample project shape changed');
const projectFile = loaded.path;
const projectDir = dirname(projectFile);
const takesFile = join(projectDir, '.storydesk', 'takes.json');

const imported = await rpc('assets.importPaths', { paths: [oldFrame] });
if (!imported.ok) throw new Error(`import failed: ${JSON.stringify(imported).slice(0, 200)}`);
const oldAsset = imported.assets[0];
const oldAssetLabel = oldAsset.label || oldAsset.name;
const oldFrameSha = sha(join(projectDir, oldAsset.file));
const baseInput = (shotId, sceneId, displayNo, firstFrame) => ({
  shotId,
  sceneId,
  episodeId: ep.id,
  displayNo,
  projectId: project.id,
  prompt: '连续性旧视频提示词',
  promptNeg: '',
  promptSource: 'manual',
  duration: 5,
  aspect: '16:9',
  audioMode: 'generate',
  mp: '0.98',
  size: '320x180',
  frames: 125,
  model: null,
  firstFrame,
  versionCount: 1,
});
const oldFf = { assetId: oldAsset.id, name: oldAsset.name || 'old_frame.png', bytes: oldAsset.bytes, width: oldAsset.width, height: oldAsset.height, file: oldAsset.file, sha256: oldFrameSha };
mkdirSync(join(projectDir, 'takes'), { recursive: true });
mkdirSync(join(projectDir, '.storydesk'), { recursive: true });
const copyTake = (id, src) => {
  const dest = join(projectDir, 'takes', `${id}.mp4`);
  writeFileSync(dest, readFileSync(src));
  return dest;
};
const takeA1Path = copyTake('tk_a1', clipA1);
const takeA2Path = copyTake('tk_a2', clipA2);
const takeB1Path = copyTake('tk_b1', clipB1);
const takes = [
  { id: 'tk_a1', jobId: 'job_a1', taskId: 'task_a1', shotId: shotA, projectId: project.id, file: 'takes/tk_a1.mp4', bytes: statSync(takeA1Path).size, width: 320, height: 180, duration: 0.9, seed: 101, modelLabel: 'FL2VA V1', studioVersion: '0.5.0', outputRel: 'a1.mp4', input: baseInput(shotA, scene1.id, '1-1', oldFf), needsReview: false, reviewNote: null, createdAt: '2026-12-22T00:00:00.000Z', archivedAt: '2026-12-22T00:01:00.000Z' },
  { id: 'tk_a2', jobId: 'job_a2', taskId: 'task_a2', shotId: shotA, projectId: project.id, file: 'takes/tk_a2.mp4', bytes: statSync(takeA2Path).size, width: 320, height: 180, duration: 0.9, seed: 102, modelLabel: 'FL2VA V2', studioVersion: '0.5.0', outputRel: 'a2.mp4', input: { ...baseInput(shotA, scene1.id, '1-1', oldFf), prompt: 'V2 的提示词' }, needsReview: false, reviewNote: null, createdAt: '2026-12-22T00:02:00.000Z', archivedAt: '2026-12-22T00:03:00.000Z' },
  { id: 'tk_b1', jobId: 'job_b1', taskId: 'task_b1', shotId: shotB, projectId: project.id, file: 'takes/tk_b1.mp4', bytes: statSync(takeB1Path).size, width: 320, height: 180, duration: 0.9, seed: 201, modelLabel: 'FL2VA B', studioVersion: '0.5.0', outputRel: 'b1.mp4', input: baseInput(shotB, scene1.id, '1-2', oldFf), needsReview: false, reviewNote: null, createdAt: '2026-12-22T00:04:00.000Z', archivedAt: '2026-12-22T00:05:00.000Z' },
];
writeFileSync(takesFile, JSON.stringify({ version: 2, takes }, null, 2));
const takesBytesBefore = readFileSync(takesFile);
const videoHashA1 = sha(takeA1Path);
const videoHashA2 = sha(takeA2Path);
const videoHashB1 = sha(takeB1Path);
await rpc('project.commit', { ops: [{ op: 'update_shot', id: shotA, patch: { firstFrame: oldAsset.id } }] });
await rpc('project.commit', { ops: [{ op: 'update_shot', id: shotB, patch: { firstFrame: oldAsset.id } }] });
await rpc('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a1' }] });
await rpc('project.commit', { ops: [{ op: 'select_take', id: shotB, takeId: 'tk_b1' }] });
const readProject = () => readJson(projectFile);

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
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 240)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 240)}`));
page.setDefaultTimeout(20000);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });
const openShot = async (no) => {
  await page.click('.dock-btn[title="画布"]');
  await page.waitForSelector(`.shot-row[data-shot-no="${no}"]`, { timeout: 10000 });
  await page.evaluate((n) => document.querySelector(`.shot-row[data-shot-no="${n}"]`)?.click(), no);
  await page.waitForSelector(`.shot-panel[data-shot-panel-no="${no}"]`, { timeout: 10000 });
};

try {
  await page.goto(panelUrl);
  await page.waitForSelector('.shot-row[data-shot-no="1-1"]', { timeout: 15000 });
  await openShot('1-1');
  await page.waitForSelector('[data-take-card="tk_a1"]', { timeout: 10000 });

  const controls = await page.evaluate(() => ({
    lastSection: !!document.querySelector('[data-shot-last-frame-section]'),
    lastPicker: !!document.querySelector('[data-shot-last-frame-picker]'),
    lastClearBefore: !!document.querySelector('[data-shot-last-frame-clear]'),
    firstPicker: !!document.querySelector('[data-shot-frame-picker]'),
    sourceBlock: !!document.querySelector('[data-continuity-source-block]'),
    extractText: document.querySelector('[data-continuity-extract]')?.textContent?.trim() ?? '',
    noNext: document.querySelector('[data-continuity-source-block]')?.getAttribute('data-continuity-no-next') ?? '',
  }));
  check(
    'R18 controls: 首帧 and 尾帧 have separate picker areas; 从已选版本取尾帧 entry is visible',
    controls.lastSection &&
      controls.lastPicker &&
      !controls.lastClearBefore &&
      controls.firstPicker &&
      controls.sourceBlock &&
      /从已选版本取尾帧/.test(controls.extractText) &&
      controls.noNext !== '1',
    controls,
  );

  // ---- extract tail from selected V1 and preview (no project write) -------------------------------
  const assetsBeforeExtract = Object.keys(readProject().assets).sort();
  await page.click('[data-continuity-extract]');
  await page.waitForSelector('[data-tail-dialog]', { timeout: 12000 });
  await page.waitForSelector('[data-tail-preview-img]', { timeout: 12000 });
  await waitUntil(() => page.evaluate(() => {
    const img = document.querySelector('[data-tail-preview-img]');
    return !!img && img.complete && img.naturalWidth > 0;
  }), 8000);
  const modal = await page.evaluate(() => {
    const d = document.querySelector('[data-tail-dialog]');
    return {
      candidate: d?.getAttribute('data-tail-candidate') ?? '',
      sourceShot: d?.getAttribute('data-tail-source-shot') ?? '',
      targetShot: d?.getAttribute('data-tail-target-shot') ?? '',
      sourceText: d?.querySelector('[data-tail-source]')?.textContent?.trim() ?? '',
      targetText: d?.querySelector('[data-tail-target]')?.textContent?.trim() ?? '',
      warning: d?.querySelector('[data-tail-replace-warning]')?.textContent?.trim() ?? '',
      imgW: d?.querySelector('[data-tail-preview-img]')?.naturalWidth ?? 0,
      applyText: d?.querySelector('[data-tail-apply]')?.textContent?.trim() ?? '',
    };
  });
  await page.waitForTimeout(280); // let the modal enter animation finish before the screenshot
  await shot('round-18-tail-preview-1600.png');
  const afterExtract = readProject();
  check(
    'R18 extract+preview: real FFmpeg tail shown first; source V1 / target 1-2 / replace warning; project not written',
    modal.candidate === 'tc_a1' &&
      modal.sourceShot === shotA &&
      modal.targetShot === shotB &&
      /镜头 1-1/.test(modal.sourceText) &&
      /V1/.test(modal.sourceText) &&
      /镜头 1-2/.test(modal.targetText) &&
      /已经有首帧/.test(modal.warning) &&
      modal.imgW > 0 &&
      /给下一镜/.test(modal.applyText) &&
      existsSync(join(projectDir, 'frames', 'tc_a1.png')) &&
      afterExtract.shots[shotB].firstFrame === oldAsset.id &&
      JSON.stringify(Object.keys(afterExtract.assets).sort()) === JSON.stringify(assetsBeforeExtract) &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      fake.state.generateCalls === 0,
    { modal, targetFrame: afterExtract.shots[shotB].firstFrame, generates: fake.state.generateCalls },
  );

  // ---- apply to next shot: normal undoable commit, no render, originals untouched -----------------
  await page.click('[data-tail-apply]');
  await page.waitForFunction(() => !document.querySelector('[data-tail-dialog]'), null, { timeout: 8000 });
  await waitUntil(() => readProject().shots[shotB]?.firstFrame === 'a_tc_a1', 8000);
  const appliedProject = readProject();
  const jobs1 = await rpc('render.jobs', {});
  check(
    'R18 apply: 1-2 firstFrame = 尾帧素材 with provenance; old first frame + videos + takes untouched; no render started',
    appliedProject.shots[shotB]?.firstFrame === 'a_tc_a1' &&
      appliedProject.shots[shotB]?.selectedTakeId === 'tk_b1' &&
      appliedProject.assets['a_tc_a1']?.sourceShotId === shotA &&
      appliedProject.assets['a_tc_a1']?.sourceTakeId === 'tk_a1' &&
      /尾帧 1-1 · V1/.test(appliedProject.assets['a_tc_a1']?.label ?? '') &&
      !!appliedProject.assets[oldAsset.id] &&
      existsSync(join(projectDir, 'assets', 'tc_a1.png')) &&
      existsSync(join(projectDir, oldAsset.file)) &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      sha(takeA1Path) === videoHashA1 &&
      sha(takeA2Path) === videoHashA2 &&
      sha(takeB1Path) === videoHashB1 &&
      fake.state.generateCalls === 0 &&
      jobs1.jobs.length === 0 &&
      jobs1.takes.length === 3,
    {
      firstFrame: appliedProject.shots[shotB]?.firstFrame,
      asset: appliedProject.assets['a_tc_a1'],
      jobs: jobs1.jobs.length,
      takes: jobs1.takes.length,
      generates: fake.state.generateCalls,
    },
  );

  // ---- next shot shows provenance (current), no outdated hint ------------------------------------
  await openShot('1-2');
  await page.waitForSelector('[data-take-card="tk_b1"]', { timeout: 10000 });
  await page.waitForSelector('[data-continuity-target-current]', { timeout: 8000 });
  const currentHint = await page.evaluate(() => ({
    text: document.querySelector('[data-continuity-target-current]')?.textContent?.trim() ?? '',
    sourceTake: document.querySelector('[data-continuity-target-current]')?.getAttribute('data-continuity-source-take') ?? '',
    outdated: !!document.querySelector('[data-continuity-target-hint]'),
  }));
  check(
    'R18 next shot: first frame shows 来自上一镜 V1，无“可更新”提示',
    !currentHint.outdated && currentHint.sourceTake === 'tk_a1' && /V1/.test(currentHint.text),
    currentHint,
  );

  // ---- switch previous shot to V2: only hints appear; no chain re-render/rewrite -------------------
  await openShot('1-1');
  await page.waitForSelector('[data-take-select="tk_a2"]', { timeout: 10000 });
  await page.click('[data-take-select="tk_a2"]');
  await waitUntil(() => readProject().shots[shotA]?.selectedTakeId === 'tk_a2', 8000);
  await page.waitForSelector('[data-continuity-next-outdated]', { timeout: 8000 });
  const sourceHint = await page.evaluate(() => ({
    text: document.querySelector('[data-continuity-next-outdated]')?.textContent?.trim() ?? '',
    oldTake: document.querySelector('[data-continuity-next-outdated]')?.getAttribute('data-continuity-old-take') ?? '',
    newTake: document.querySelector('[data-continuity-next-outdated]')?.getAttribute('data-continuity-new-take') ?? '',
  }));
  const afterSwitch = readProject();
  const jobs2 = await rpc('render.jobs', {});
  check(
    'R18 previous shot V2: source side shows next-shot “可更新” hint; next firstFrame unchanged; no new tasks/takes',
    /下一镜/.test(sourceHint.text) &&
      /旧版 V1/.test(sourceHint.text) &&
      /V2/.test(sourceHint.text) &&
      sourceHint.oldTake === 'tk_a1' &&
      sourceHint.newTake === 'tk_a2' &&
      afterSwitch.shots[shotB]?.firstFrame === 'a_tc_a1' &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      fake.state.generateCalls === 0 &&
      jobs2.jobs.length === 0 &&
      jobs2.takes.length === 3,
    { sourceHint, nextFirst: afterSwitch.shots[shotB]?.firstFrame, jobs: jobs2.jobs.length, takes: jobs2.takes.length },
  );

  await openShot('1-2');
  await page.waitForSelector('[data-continuity-target-hint]', { timeout: 8000 });
  const targetHint = await page.evaluate(() => {
    const el = document.querySelector('[data-continuity-target-hint]');
    return {
      outdated: el?.getAttribute('data-continuity-outdated') ?? '',
      sourceTake: el?.getAttribute('data-continuity-source-take') ?? '',
      currentTake: el?.getAttribute('data-continuity-current-take') ?? '',
      text: el?.textContent?.trim() ?? '',
      hasButton: !!el?.querySelector('[data-continuity-update-from-prev]'),
    };
  });
  await shot('round-18-outdated-hint-1600.png');
  check(
    'R18 next shot hint: 上一镜已换版可更新；当前首帧仍是旧版；不自动替换、不重跑',
    targetHint.outdated === '1' &&
      targetHint.sourceTake === 'tk_a1' &&
      targetHint.currentTake === 'tk_a2' &&
      /可更新/.test(targetHint.text) &&
      /不会自动替换/.test(targetHint.text) &&
      /不会重跑|不会…重跑/.test(targetHint.text) &&
      targetHint.hasButton &&
      readProject().shots[shotB]?.firstFrame === 'a_tc_a1' &&
      fake.state.generateCalls === 0,
    targetHint,
  );

  // ---- update next shot from hint: preview V2 tail, apply; old asset/file kept; undo restores -----
  await page.click('[data-continuity-update-from-prev]');
  await page.waitForSelector('[data-tail-dialog]', { timeout: 12000 });
  await page.waitForSelector('[data-tail-preview-img]', { timeout: 12000 });
  const modal2 = await page.evaluate(() => {
    const d = document.querySelector('[data-tail-dialog]');
    return {
      candidate: d?.getAttribute('data-tail-candidate') ?? '',
      sourceText: d?.querySelector('[data-tail-source]')?.textContent?.trim() ?? '',
      warning: d?.querySelector('[data-tail-replace-warning]')?.textContent?.trim() ?? '',
    };
  });
  check(
    'R18 update preview: uses V2 tail; warns next shot already has old tail frame',
    modal2.candidate === 'tc_a2' && /V2/.test(modal2.sourceText) && /已经有首帧/.test(modal2.warning) && /尾帧 1-1 · V1/.test(modal2.warning),
    modal2,
  );
  await page.click('[data-tail-apply]');
  await page.waitForFunction(() => !document.querySelector('[data-tail-dialog]'), null, { timeout: 8000 });
  await waitUntil(() => readProject().shots[shotB]?.firstFrame === 'a_tc_a2', 8000);
  await waitUntil(() => page.evaluate(() => !document.querySelector('[data-continuity-target-hint]')), 8000);
  const afterUpdate = readProject();
  const updatedHint = await page.evaluate(() => document.querySelector('[data-continuity-target-current]')?.textContent?.trim() ?? '');
  check(
    'R18 update apply: firstFrame → V2 尾帧素材; old tail asset/file kept; hint clears; takes untouched',
    afterUpdate.shots[shotB]?.firstFrame === 'a_tc_a2' &&
      afterUpdate.assets['a_tc_a2']?.sourceTakeId === 'tk_a2' &&
      !!afterUpdate.assets['a_tc_a1'] &&
      existsSync(join(projectDir, 'assets', 'tc_a1.png')) &&
      existsSync(join(projectDir, 'assets', 'tc_a2.png')) &&
      /V2/.test(updatedHint) &&
      !(await page.$('[data-continuity-target-hint]')) &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      fake.state.generateCalls === 0,
    { firstFrame: afterUpdate.shots[shotB]?.firstFrame, updatedHint, oldKept: !!afterUpdate.assets['a_tc_a1'] },
  );
  await shot('round-18-updated-1600.png');

  // undo the apply commit: old firstFrame comes back and the outdated hint reappears
  await page.keyboard.press('Control+z');
  await waitUntil(() => readProject().shots[shotB]?.firstFrame === 'a_tc_a1', 8000);
  await page.waitForSelector('[data-continuity-target-hint]', { timeout: 8000 });
  const afterUndo = readProject();
  check(
    'R18 undo: 撤销后首帧恢复为旧尾帧 V1，可更新提示重新出现；旧/新尾帧文件仍在',
    afterUndo.shots[shotB]?.firstFrame === 'a_tc_a1' &&
      afterUndo.shots[shotB]?.selectedTakeId === 'tk_b1' &&
      existsSync(join(projectDir, 'assets', 'tc_a2.png')) &&
      existsSync(join(projectDir, 'assets', 'tc_a1.png')) &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      fake.state.generateCalls === 0,
    { firstFrame: afterUndo.shots[shotB]?.firstFrame, hasHint: !!(await page.$('[data-continuity-target-hint]')) },
  );

  // ---- separate last-frame control: picker + clear + render review / fake Studio last_frame ------
  await page.click('[data-shot-last-frame-picker]');
  await page.waitForSelector('.picker .menu-item', { timeout: 6000 });
  const picked = await page.evaluate((label) => {
    const items = [...document.querySelectorAll('.picker .menu-item')];
    const hit = items.find((el) => (el.textContent ?? '').includes(label));
    if (hit) hit.click();
    return { found: !!hit, text: hit?.textContent?.trim() ?? '', options: items.map((i) => i.textContent?.trim()).slice(0, 8) };
  }, oldAssetLabel);
  await waitUntil(() => readProject().shots[shotB]?.lastFrame === oldAsset.id, 8000);
  await page.waitForSelector('[data-shot-last-frame-img]', { timeout: 8000 });
  await page.waitForSelector('[data-shot-last-frame-clear]', { timeout: 8000 });
  const lastControls = await page.evaluate(() => ({
    firstFrame: document.querySelector('[data-shot-frame-picker]')?.textContent?.trim() ?? '',
    lastClear: document.querySelector('[data-shot-last-frame-clear]')?.textContent?.trim() ?? '',
    lastImg: !!document.querySelector('[data-shot-last-frame-img]'),
    firstBefore: null,
  }));
  check(
    'R18 last-frame control: separate 选择/更换尾帧 picker works; firstFrame stays unchanged; clear button appears',
    picked.found && !!picked.text && lastControls.lastImg && /清除尾帧/.test(lastControls.lastClear) && readProject().shots[shotB]?.firstFrame === 'a_tc_a1',
    { picked, lastControls, shots: readProject().shots[shotB] },
  );

  await page.waitForSelector('[data-render-review]', { timeout: 20000 });
  await page.waitForSelector('[data-review-last-frame]', { timeout: 10000 });
  await waitUntil(() => page.evaluate(() => {
    const img = document.querySelector('[data-review-last-frame-img]');
    return !!img && img.complete && img.naturalWidth > 0;
  }), 8000);
  const review = await page.evaluate(() => ({
    firstLabel: document.querySelector('[data-review-frame]')?.parentElement?.querySelector('.render-frame-name')?.textContent?.trim() ?? '',
    lastText: document.querySelector('[data-review-last-frame]')?.textContent?.trim() ?? '',
    lastImg: !!document.querySelector('[data-review-last-frame-img]'),
    prompt: document.querySelector('[data-review-prompt]')?.textContent?.trim() ?? '',
  }));
  await shot('round-18-lastframe-review-1600.png');
  check(
    'R18 render review: 首帧 and 尾帧 shown separately with locked images; both frames stay distinct',
    review.lastImg && review.lastText.includes(oldAssetLabel) && review.firstLabel.length > 0 && review.lastText.includes('尾帧'),
    review,
  );

  const genBefore = fake.state.generateCalls;
  const uploadsBefore = fake.state.uploadCalls;
  await page.click('[data-render-generate]');
  await waitUntil(() => fake.state.generateCalls === genBefore + 1, 15000);
  const gen = fake.state.lastGenerate;
  const lastPreview = fake.state.lastPreview?.params;
  await waitUntil(() => page.evaluate(() => document.querySelectorAll('[data-take-card]').length >= 2), 15000);
  const newTakeCard = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-take-card]')];
    const withLast = cards.find((c) => !!c.querySelector('[data-take-last-frame]'));
    return {
      cards: cards.length,
      hasLast: !!withLast,
      lastText: withLast?.querySelector('[data-take-last-frame]')?.textContent?.trim() ?? '',
      ids: cards.map((c) => c.getAttribute('data-take-card')),
    };
  });
  check(
    'R18 render with last_frame: both frames uploaded; preview-cmd and generate share last_frame; archived take shows 尾帧 provenance',
    fake.state.uploadCalls === uploadsBefore + 2 &&
      !!gen.first_frame &&
      !!gen.last_frame &&
      gen.first_frame !== gen.last_frame &&
      lastPreview?.first_frame === gen.first_frame &&
      lastPreview?.last_frame === gen.last_frame &&
      !!(await rpc('render.jobs', {})).takes.find((t) => t.shotId === shotB && t.input?.lastFrame?.assetId === oldAsset.id) &&
      newTakeCard.cards >= 2 &&
      newTakeCard.hasLast &&
      newTakeCard.lastText.includes(oldAssetLabel),
    { gen: { first: !!gen.first_frame, last: !!gen.last_frame }, uploadDelta: fake.state.uploadCalls - uploadsBefore, newTakeCard },
  );

  // narrow 420: shot panel + tail-frame preview dialog fit without horizontal scroll
  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(200);
  await page.click('[data-continuity-extract]');
  await page.waitForSelector('[data-tail-dialog]', { timeout: 12000 });
  await page.waitForSelector('[data-tail-preview-img]', { timeout: 12000 });
  await page.waitForTimeout(260);
  const narrow = await page.evaluate(() => {
    const modal = document.querySelector('.modal');
    const dialog = document.querySelector('[data-tail-dialog]');
    const rect = modal?.getBoundingClientRect();
    return {
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      modalLeft: rect ? Math.round(rect.left) : -1,
      modalRight: rect ? Math.round(rect.right) : -1,
      innerW: window.innerWidth,
      dialogOverflow: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
      applyVisible: !!document.querySelector('[data-tail-apply]'),
    };
  });
  await shot('round-18-narrow-420.png');
  check(
    'R18 narrow 420: tail preview fits without horizontal overflow and apply stays visible',
    narrow.docOverflow <= 0 && narrow.modalLeft >= 0 && narrow.modalRight <= narrow.innerW && narrow.dialogOverflow <= 0 && narrow.applyVisible,
    narrow,
  );
  await page.keyboard.press('Escape');
} catch (e) {
  check('script completed without throwing', false, { error: e instanceof Error ? e.message : String(e) });
} finally {
  writeFileSync(join(shotsDir, 'round18-report.json'), JSON.stringify({ report, errors }, null, 2));
  const failed = report.filter((r) => !r.ok);
  console.log(JSON.stringify({ summary: `${report.length - failed.length}/${report.length}`, failed: failed.map((r) => r.step), errors }));
  await browser?.close().catch(() => undefined);
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  try {
    fake?.close();
  } catch {
    /* gone */
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  process.exit(failed.length || errors.length ? 1 : 0);
}
