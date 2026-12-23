// Round 14 real-server browser check (fake Studio, temporary project, no real GPU/Studio touched):
// V1/V2 coexist with 当前选用 / 正在预览 / 新候选, selecting V1 is an undoable project op, V2 only
// previews and never steals V1, switching shots returns to V1, version input diffs + reuse V1 params
// for another version, selecting V2 then undo + reload restores V1 while V2 stays, and restoring an
// old snapshot never resubmits or deletes files.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-round14.mjs
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const base = mkdtempSync(join(tmpdir(), 'storydesk-round14-'));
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
const waitUntil = async (fn, timeout = 15000, step = 120) => {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error('waitUntil timeout');
    await new Promise((r) => setTimeout(r, step));
  }
};

const clipPath = join(base, 'fake_output.mp4');
makeTinyClip(clipPath);
const framePath = join(base, 'frame_640x360.png');
execFileSync(
  'ffmpeg',
  ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1:duration=1', '-frames:v', '1', framePath],
  { stdio: 'pipe' },
);

fake = await createFakeStudio({ clipPath, stepMs: 900 });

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
const sceneId = shotId ? scene1.id : '';
const committed = await rpc('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { firstFrame: frameId } }] });
if (!committed.ok) throw new Error(`commit failed: ${JSON.stringify(committed).slice(0, 200)}`);
const projectFile = committed.path;
const projectDir = dirname(projectFile);
const takesFile = join(projectDir, '.storydesk', 'takes.json');
const jobsFile = join(projectDir, '.storydesk', 'render-jobs.json');
const readProject = () => readJson(projectFile);
const readTakes = () => (existsSync(takesFile) ? readJson(takesFile).takes ?? [] : []);
const readJobs = () => (existsSync(jobsFile) ? readJson(jobsFile).jobs ?? [] : []);
const selectedOnDisk = () => readProject().shots[shotId]?.selectedTakeId ?? null;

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
const scrollTo = (sel) =>
  page.evaluate((s) => {
    document.querySelector(s)?.scrollIntoView({ block: 'start' });
  }, sel);
const shotState = () =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-take-card]')].map((el) => ({
      id: el.getAttribute('data-take-card') ?? '',
      version: el.getAttribute('data-take-version') ?? '',
      badge: el.querySelector('[data-take-badge]')?.textContent?.trim() ?? '',
      status: el.querySelector('[data-take-badge]')?.getAttribute('data-take-status') ?? '',
      selected: el.getAttribute('data-take-selected') ?? '',
      previewing: el.getAttribute('data-take-previewing') ?? '',
      versionDiff: !!el.querySelector('[data-take-version-diff]'),
      versionDiffFields: [...el.querySelectorAll('[data-version-diff-field]')].map((n) => n.getAttribute('data-version-diff-field')),
      versionSame: !!el.querySelector('[data-take-version-same]'),
      inputDiff: !!el.querySelector('[data-take-input-diff]'),
      previewBadge: el.querySelector('[data-take-preview-badge]')?.textContent?.trim() ?? '',
    }));
    const sel = document.querySelector('[data-selected-take-section]');
    return {
      cards,
      selectedSection: sel?.getAttribute('data-selected-take') ?? null,
      selectedBadge: sel?.querySelector('[data-selected-take-badge]')?.textContent?.trim() ?? '',
      selectedVersion: sel?.querySelector('[data-selected-version-label]')?.textContent?.trim() ?? '',
    };
  });
const waitForReview = async () => {
  await page.waitForSelector('[data-render-review]', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('[data-render-review]')?.querySelector('[data-review-frame-img]')?.complete !== false, null, { timeout: 8000 });
};
const openShot11 = async () => {
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.click());
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]');
  await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 15000 });
  await waitForReview();
};
const generateAndWait = async (expectedTakes) => {
  await waitForReview();
  const genBefore = fake.state.generateCalls;
  await page.click('[data-render-generate]');
  await waitUntil(() => fake.state.generateCalls === genBefore + 1, 10000);
  await waitUntil(() => readTakes().length >= expectedTakes, 25000);
  await page.waitForFunction((n) => document.querySelectorAll('[data-take-card]').length >= n, expectedTakes, { timeout: 15000 });
  await page.waitForFunction(() => !!document.querySelector('[data-render-job][data-render-stage="ready"]'), null, { timeout: 15000 });
  await page.waitForTimeout(400);
  await waitForReview();
};

try {
  await page.goto(panelUrl);
  await openShot11();
  let state = await shotState();
  check('R14 start: no takes yet, 已选版本 shows 未选用', state.cards.length === 0 && state.selectedBadge === '未选用' && selectedOnDisk() === null, state);

  // ---- V1: generate once, then select V1 as the shot's chosen version ------------------------------
  await generateAndWait(1);
  const v1Id = readTakes()[0].id;
  const v1Record = readTakes()[0];
  await page.waitForSelector(`[data-take-card="${v1Id}"] [data-take-select]`, { timeout: 8000 });
  state = await shotState();
  check(
    'R14 V1 archived as 新候选 only (not auto-selected): V1 card + project.json has no selectedTakeId',
    state.cards.length === 1 &&
      state.cards[0].version === '1' &&
      state.cards[0].badge === '新候选' &&
      state.cards[0].status === 'new' &&
      state.cards[0].selected === '0' &&
      state.selectedSection === '' &&
      state.selectedBadge === '未选用' &&
      selectedOnDisk() === null,
    state,
  );
  const genAfterV1 = fake.state.generateCalls;
  await page.click(`[data-take-card="${v1Id}"] [data-take-select]`);
  await waitUntil(() => selectedOnDisk() === v1Id, 8000);
  await page.waitForSelector(`[data-selected-take="${v1Id}"]`, { timeout: 6000 });
  state = await shotState();
  check(
    'R14 select V1: project op writes selectedTakeId, card + 已选版本 show 当前选用, no new Studio task',
    state.cards[0].badge === '当前选用' &&
      state.cards[0].status === 'selected' &&
      state.cards[0].selected === '1' &&
      state.selectedSection === v1Id &&
      state.selectedBadge === '当前选用' &&
      state.selectedVersion === 'V1' &&
      fake.state.generateCalls === genAfterV1 &&
      readJobs().length === 1,
    { state, gen: fake.state.generateCalls, jobs: readJobs().length },
  );
  await scrollTo('[data-selected-take-section]');
  await page.waitForTimeout(200);
  await shot('round-14-selected-v1-1600.png');

  // ---- edit the shot (table UI) so V2 has a visible input diff, then generate V2 --------------------
  await page.click('.dock-btn[title="分镜表"]');
  await page.waitForSelector('.page-title', { timeout: 8000 });
  const visualCell = page.locator(`tr[data-shot="${shotId}"] textarea.cell`).first();
  await visualCell.waitFor({ state: 'visible', timeout: 8000 });
  const originalVisual = await visualCell.inputValue();
  const editedVisual = `${originalVisual}（第 14 步改过的画面）`;
  await visualCell.click();
  await visualCell.fill(editedVisual);
  await page.keyboard.press('Tab');
  await waitUntil(() => readProject().shots[shotId].visual === editedVisual, 8000);
  await page.click('.dock-btn[title="画布"]');
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
  await waitForReview();
  await page.waitForSelector(`[data-take-card="${v1Id}"]`, { timeout: 8000 });
  state = await shotState();
  check(
    'R14 after shot edit: V1 stays 当前选用 and now shows 按旧输入生成 input diff; preview defaults to V1',
    state.cards[0].badge === '当前选用' &&
      state.cards[0].selected === '1' &&
      state.cards[0].previewing === '1' &&
      state.cards[0].inputDiff === true &&
      selectedOnDisk() === v1Id,
    state,
  );

  await generateAndWait(2);
  const takes2 = readTakes();
  const v2Id = takes2[1].id;
  state = await shotState();
  const v2Card = state.cards.find((c) => c.id === v2Id);
  const v1Card = state.cards.find((c) => c.id === v1Id);
  check(
    'R14 V2 archived: V2 is 新候选 with version diff vs V1 (prompt), V1 stays 当前选用 and selectedTakeId is still V1',
    takes2.length === 2 &&
      v2Card?.version === '2' &&
      v2Card?.badge === '新候选' &&
      v2Card?.status === 'new' &&
      v2Card?.selected === '0' &&
      v2Card?.versionDiff === true &&
      v2Card?.versionDiffFields.includes('prompt') &&
      v1Card?.badge === '当前选用' &&
      v1Card?.selected === '1' &&
      v1Card?.inputDiff === true &&
      selectedOnDisk() === v1Id &&
      fake.state.generateBodies.at(-1).prompt === takes2[1].input.prompt &&
      takes2[1].input.prompt !== takes2[0].input.prompt,
    { state, promptsDiffer: takes2[1].input.prompt !== takes2[0].input.prompt },
  );

  // preview V2 only: statuses change, selection does not
  await page.click(`[data-take-card="${v2Id}"] [data-take-preview]`);
  await page.waitForTimeout(250);
  state = await shotState();
  check(
    'R14 preview V2 only: V2 shows 正在预览 while V1 remains 当前选用; project.json and Studio calls unchanged',
    state.cards.find((c) => c.id === v2Id)?.badge === '正在预览' &&
      state.cards.find((c) => c.id === v2Id)?.previewing === '1' &&
      state.cards.find((c) => c.id === v1Id)?.badge === '当前选用' &&
      state.cards.find((c) => c.id === v1Id)?.previewing === '0' &&
      selectedOnDisk() === v1Id &&
      fake.state.generateCalls === 2,
    state,
  );
  await scrollTo(`[data-take-card="${v2Id}"]`);
  await page.waitForTimeout(200);
  await shot('round-14-preview-v2-1600.png');

  // switch shots and come back: preview resets to V1, V1 is still selected
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-2"]')?.click());
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-2"]', { timeout: 8000 });
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.click());
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
  await page.waitForSelector(`[data-take-card="${v2Id}"]`, { timeout: 8000 });
  await waitForReview();
  state = await shotState();
  check(
    'R14 switch shot and back: V1 is selected+previewed again, V2 is back to 新候选 (selection unchanged)',
    state.cards.find((c) => c.id === v1Id)?.badge === '当前选用' &&
      state.cards.find((c) => c.id === v1Id)?.previewing === '1' &&
      state.cards.find((c) => c.id === v2Id)?.badge === '新候选' &&
      state.cards.find((c) => c.id === v2Id)?.selected === '0' &&
      selectedOnDisk() === v1Id,
    state,
  );

  // ---- reuse V1's frozen params for another version (V3) -------------------------------------------
  await page.click(`[data-take-card="${v1Id}"] [data-take-reuse]`);
  await page.waitForSelector(`[data-render-reuse="${v1Id}"]`, { timeout: 8000 });
  await page.waitForSelector('[data-render-reuse-diff]', { timeout: 10000 });
  await waitForReview();
  const reuseReview = await page.evaluate(() => ({
    prompt: document.querySelector('[data-render-review] [data-review-prompt]')?.textContent?.trim() ?? '',
    reuseFields: [...document.querySelectorAll('[data-reuse-diff-field]')].map((n) => n.getAttribute('data-reuse-diff-field')),
    reuseText: document.querySelector('[data-render-reuse]')?.textContent ?? '',
  }));
  check(
    'R14 reuse V1 review: banner says 复用 V1, review prompt is V1 frozen prompt, diff vs current shot shows prompt',
    reuseReview.prompt === v1Record.input.prompt &&
      reuseReview.reuseFields.includes('prompt') &&
      /复用 V1 参数再出一版/.test(reuseReview.reuseText) &&
      reuseReview.prompt !== readProject().shots[shotId].prompt,
    { reuseReview: { ...reuseReview, prompt: reuseReview.prompt.slice(0, 40) }, v1Prompt: v1Record.input.prompt.slice(0, 40) },
  );
  await scrollTo('[data-render-reuse]');
  await page.waitForTimeout(200);
  await shot('round-14-reuse-review-1600.png');
  await generateAndWait(3);
  const takes3 = readTakes();
  const v3Id = takes3[2].id;
  const v3Record = takes3[2];
  state = await shotState();
  const v3Card = state.cards.find((c) => c.id === v3Id);
  check(
    'R14 reuse V1 order creates V3 with identical frozen params (prompt/model/size) as V1; V3 is 新候选, diff vs V1 is 参数完全相同, V1 stays selected',
    takes3.length === 3 &&
      v3Record.input.prompt === v1Record.input.prompt &&
      fake.state.generateBodies.at(-1).prompt === v1Record.input.prompt &&
      fake.state.generateBodies.at(-1).checkpoint === v1Record.input.model?.checkpoint &&
      fake.state.generateBodies.at(-1).size === v1Record.input.model?.size &&
      v3Card?.version === '3' &&
      v3Card?.badge === '新候选' &&
      v3Card?.versionSame === true &&
      v3Card?.versionDiff === false &&
      selectedOnDisk() === v1Id,
    { v3Card, v1Prompt: v1Record.input.prompt.slice(0, 32), v3Prompt: v3Record.input.prompt.slice(0, 32), selected: selectedOnDisk() },
  );
  await page.waitForFunction(() => !document.querySelector('[data-render-reuse]'), null, { timeout: 6000 }).catch(() => undefined);
  const reuseCleared = (await page.locator('[data-render-reuse]').count()) === 0;
  check('R14 reuse banner clears after submit; selection remains V1', reuseCleared && selectedOnDisk() === v1Id, { reuseCleared });

  // ---- select V2, undo once, reload: V1 restored, V2 (and V3) still there --------------------------
  await page.click(`[data-take-card="${v2Id}"] [data-take-select]`);
  await waitUntil(() => selectedOnDisk() === v2Id, 8000);
  await page.waitForSelector(`[data-take-card="${v2Id}"][data-take-selected="1"]`, { timeout: 6000 });
  const genAfterAll = fake.state.generateCalls;
  const jobCountAfterAll = readJobs().length;
  await page.click('.shot-panel-title');
  await page.keyboard.press('Control+z');
  await waitUntil(() => selectedOnDisk() === v1Id, 8000);
  await page.waitForSelector(`[data-take-card="${v1Id}"][data-take-selected="1"]`, { timeout: 6000 });
  state = await shotState();
  const filesAfterUndo = readTakes().map((t) => join(projectDir, t.file));
  check(
    'R14 select V2 then Ctrl+Z: selection returns to V1, all 3 take files stay, no new Studio call or job',
    state.cards.find((c) => c.id === v1Id)?.badge === '当前选用' &&
      state.cards.find((c) => c.id === v2Id)?.badge === '新候选' &&
      filesAfterUndo.length === 3 &&
      filesAfterUndo.every((f) => existsSync(f)) &&
      fake.state.generateCalls === genAfterAll &&
      readJobs().length === jobCountAfterAll,
    { selected: selectedOnDisk(), files: filesAfterUndo.length, gen: fake.state.generateCalls, jobs: readJobs().length },
  );

  await page.reload();
  await openShot11();
  await page.waitForSelector(`[data-take-card="${v3Id}"]`, { timeout: 12000 });
  state = await shotState();
  check(
    'R14 reload: V1 restored as 当前选用, V2 and V3 still listed, 3 files intact, nothing resubmitted',
    state.cards.length === 3 &&
      state.cards.find((c) => c.id === v1Id)?.badge === '当前选用' &&
      state.cards.find((c) => c.id === v2Id)?.badge === '新候选' &&
      state.cards.find((c) => c.id === v3Id)?.badge === '新候选' &&
      filesAfterUndo.every((f) => existsSync(f)) &&
      fake.state.generateCalls === genAfterAll &&
      readJobs().length === jobCountAfterAll,
    { state, gen: fake.state.generateCalls, jobs: readJobs().length },
  );

  // ---- snapshot: create while V1 selected, switch to V3, restore old snapshot -----------------------
  const snap = await rpc('snapshot.create', { note: 'round14 V1 selected' });
  if (!snap.ok) throw new Error(`snapshot.create failed: ${JSON.stringify(snap).slice(0, 200)}`);
  const snapFile = join(projectDir, 'snapshots', `${snap.snapshot.id}.json`);
  const snapJson = readJson(snapFile);
  check(
    'R14 snapshot carries V1 selection and a copy of the take ledger',
    snapJson.project.shots[shotId].selectedTakeId === v1Id && Array.isArray(snapJson.takes) && snapJson.takes.length === 3,
    { selected: snapJson.project.shots[shotId].selectedTakeId, takes: snapJson.takes?.length },
  );
  await page.click(`[data-take-card="${v3Id}"] [data-take-select]`);
  await waitUntil(() => selectedOnDisk() === v3Id, 8000);
  const sizesBefore = readTakes().map((t) => statSync(join(projectDir, t.file)).size);
  const genBeforeSnap = fake.state.generateCalls;
  const jobsBeforeSnap = readJobs().length;
  const restored = await rpc('snapshot.restore', { id: snap.snapshot.id });
  check(
    'R14 snapshot.restore old snapshot: returns to V1 selection, takes/files unchanged, no resubmit (server side)',
    restored.ok &&
      restored.project.shots[shotId].selectedTakeId === v1Id &&
      readTakes().length === 3 &&
      readTakes().every((t, i) => existsSync(join(projectDir, t.file)) && statSync(join(projectDir, t.file)).size === sizesBefore[i]) &&
      fake.state.generateCalls === genBeforeSnap &&
      readJobs().length === jobsBeforeSnap,
    { selected: restored.project?.shots?.[shotId]?.selectedTakeId, gen: fake.state.generateCalls, jobs: readJobs().length },
  );
  await page.reload();
  await openShot11();
  await page.waitForSelector(`[data-take-card="${v3Id}"]`, { timeout: 12000 });
  state = await shotState();
  check(
    'R14 reload after snapshot restore: UI shows V1 当前选用 with 3 candidates, 3 files still exist',
    state.cards.length === 3 &&
      state.cards.find((c) => c.id === v1Id)?.badge === '当前选用' &&
      state.selectedSection === v1Id &&
      sizesBefore.every((n, i) => statSync(join(projectDir, readTakes()[i].file)).size === n),
    state,
  );

  // a truly old Round-13-style snapshot (no selectedTakeId, no takes copy) restores without deleting files
  const oldProject = readProject();
  for (const s of Object.values(oldProject.shots)) delete s.selectedTakeId;
  writeFileSync(
    join(projectDir, 'snapshots', 'round14-old-r13.json'),
    JSON.stringify({ savedAt: new Date().toISOString(), note: 'old r13 style', revision: 1, project: oldProject }),
  );
  const restoredOld = await rpc('snapshot.restore', { id: 'round14-old-r13' });
  check(
    'R14 old snapshot without selection field: restores cleanly, selects nothing, keeps all 3 files and makes no new task',
    restoredOld.ok &&
      restoredOld.project.shots[shotId].selectedTakeId === undefined &&
      readTakes().length === 3 &&
      readTakes().every((t, i) => existsSync(join(projectDir, t.file)) && statSync(join(projectDir, t.file)).size === sizesBefore[i]) &&
      fake.state.generateCalls === genBeforeSnap &&
      readJobs().length === jobsBeforeSnap,
    { selected: restoredOld.project?.shots?.[shotId]?.selectedTakeId ?? null, gen: fake.state.generateCalls, jobs: readJobs().length },
  );
  await page.reload();
  await openShot11();
  await page.waitForSelector(`[data-take-card="${v3Id}"]`, { timeout: 12000 });
  state = await shotState();
  check(
    'R14 reload after old snapshot: 未选用 + all 3 candidates remain; project.json has no selectedTakeId',
    state.cards.length === 3 &&
      state.selectedSection === '' &&
      state.selectedBadge === '未选用' &&
      selectedOnDisk() === null,
    state,
  );

  // deleting the first-frame asset frozen by takes is refused before trashing
  const frameRel = readProject().assets[frameId]?.file ?? '';
  const frameAbs = frameRel ? join(projectDir, frameRel) : '';
  const removeRes = await rpc('assets.remove', { id: frameId });
  check(
    'R14 delete reference check: removing the first-frame asset used by 3 takes is refused; file stays',
    removeRes.ok === false &&
      /删除前检查文件引用未通过/.test(String(removeRes.error?.message ?? '')) &&
      !!frameAbs &&
      existsSync(frameAbs),
    { error: removeRes.error?.message, frameExists: frameAbs ? existsSync(frameAbs) : false },
  );
  await scrollTo('[data-take-card]');
  await page.waitForTimeout(200);
  await shot('round-14-final-1600.png');
  check('R14 console is clean', errors.length === 0, { errors: errors.slice(0, 5) });
} catch (e) {
  console.error('R14 e2e crashed:', e?.stack ?? e);
  check('R14 e2e completed without crash', false, { error: String(e?.message ?? e).slice(0, 500) });
  try {
    await page.screenshot({ path: join(shotsDir, 'round-14-crash.png') });
  } catch {
    /* ignore */
  }
}

await browser.close().catch(() => undefined);
writeFileSync(join(shotsDir, 'round14-report.json'), JSON.stringify({ at: new Date().toISOString(), report, errors }, null, 2));
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
