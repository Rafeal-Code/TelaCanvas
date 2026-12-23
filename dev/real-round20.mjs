// Round 20 整场批量 real-server browser check (temp project + fake Studio + real Edge).
// 1) plan dialog lists every shot, marks 已选版本 / 运行中 default-skip and 缺项 with details,
//    defaults to the 3 ready shots, shows count + total seconds + impact; missing shot blocks start
//    only when checked; a selected-version shot can be checked explicitly.
// 2) start runs 3 shots sequentially; pause keeps the in-flight shot running, saves it when done,
//    stops scheduling the next pending shot and leaves another standalone job unaffected.
// 3) resume; middle shot fails → third shot still runs; batch ends 2 done + 1 failed; retry failed
//    only creates one new task for the failed shot; succeeded shots are not regenerated.
// 4) board strip shows progress; project.json is untouched by the batch; screenshots + 420 narrow.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-round20.mjs
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const base = mkdtempSync(join(tmpdir(), 'storydesk-round20-'));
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
    ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:d=0.9:r=24', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', dest],
    { stdio: 'pipe' },
  );
  return dest;
})();

fake = await createFakeStudio({ clipPath: clip, stepMs: 600000 });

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
try {
  const savedStudio = await rpc('env.studio.save', { baseUrl: fake.url, installDir: '' });
  if (!savedStudio.ok) throw new Error(`env.studio.save failed: ${JSON.stringify(savedStudio).slice(0, 300)}`);
  const created = await rpc('projects.create', { name: 'round20-batch', title: '整场批量测试' });
  if (!created.ok) throw new Error(`projects.create failed: ${JSON.stringify(created).slice(0, 300)}`);
  const project = created.project;
  const projectFile = created.path;
  const projectDir = dirname(projectFile);
  const sceneId = project.episodes[0].scenes[0];
  const shotsId = ['sh_r20a', 'sh_r20b', 'sh_r20c', 'sh_r20d', 'sh_r20e', 'sh_r20f'];
  const colors = ['red', 'orange', 'gold', 'green', 'blue', 'purple'];
  const pngs = shotsId.map((id, i) => makePng(`r20-${id}.png`, colors[i]));
  const refRes = await rpc('assets.referencePaths', { paths: pngs });
  if (!refRes.ok) throw new Error(`referencePaths failed: ${JSON.stringify(refRes).slice(0, 300)}`);
  const assets = refRes.assets;
  const ops = [
    { op: 'update_scene', id: sceneId, patch: { title: '码头', setting: '外', locationText: '码头', time: '夜' } },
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
    ...shotsId.map((id, i) => ({
      op: 'add_shot',
      sceneId,
      shot: {
        id,
        duration: 2.5,
        size: '中景',
        angle: '平拍',
        movement: '固定',
        visual: `第 ${i + 1} 镜画面 · ${['存档版本', '独立任务', '批量第一镜', '批量第二镜', '批量第三镜', '缺首帧镜头'][i]}`,
        status: 'draft',
        // the last shot intentionally has no first frame (missing item)
        ...(i < shotsId.length - 1 ? { firstFrame: assets[i].id } : {}),
      },
    })),
  ];
  const committed = await rpc('project.commit', { ops });
  if (!committed.ok) throw new Error(`project.commit failed: ${JSON.stringify(committed).slice(0, 500)}`);

  const jobsFile = join(projectDir, '.storydesk', 'render-jobs.json');
  const takesFile = join(projectDir, '.storydesk', 'takes.json');
  const taskOfJob = (jobId) => {
    const data = readJson(jobsFile);
    return (data.jobs ?? []).find((j) => j.id === jobId)?.taskId ?? '';
  };
  const takesOfShot = (shotId) => {
    if (!existsSync(takesFile)) return [];
    return (readJson(takesFile).takes ?? []).filter((t) => t.shotId === shotId);
  };

  // shot a: produce one archived take and select it (already-chosen version → default skip)
  const prepA = await rpc('render.prepare', { shotId: shotsId[0] });
  const subA = await rpc('render.submit', { prepareId: prepA.prepare.prepareId });
  fake.state.statusOverrides.set(subA.job.taskId, 'done');
  await rpc('render.jobs', {});
  const jobsA = await rpc('render.jobs', {});
  const takeA = (jobsA.takes ?? []).find((t) => t.jobId === subA.job.id);
  await rpc('project.commit', { ops: [{ op: 'select_take', id: shotsId[0], takeId: takeA.id }] });

  // shot b: leave a queued standalone job active (running → default skip; pause must not touch it)
  const prepB = await rpc('render.prepare', { shotId: shotsId[1] });
  const subB = await rpc('render.submit', { prepareId: prepB.prepare.prepareId });
  const taskB = subB.job.taskId;
  const generateBase = fake.state.generateCalls;
  const projectBeforeBatch = readFileSync(projectFile, 'utf8');
  const revisionBeforeBatch = JSON.parse(projectBeforeBatch).revision;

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
  await page.waitForSelector(`[data-batch-open="${sceneId}"]`, { timeout: 10000 });
  await page.click(`[data-batch-open="${sceneId}"]`);
  await page.waitForSelector('[data-batch-dialog][data-batch-view="plan"]', { timeout: 20000 });

  // ---- 1. plan dialog: defaults, missing items, count and estimated impact --------------------
  const planSnap = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const rows = [...document.querySelectorAll('[data-batch-shot]')].map((el) => {
      const id = el.getAttribute('data-batch-shot');
      const input = el.querySelector(`[data-batch-check="${id}"]`);
      return {
        id,
        checked: input?.checked ?? false,
        disabled: input?.disabled ?? false,
        selectable: el.getAttribute('data-batch-selectable'),
        defaultSelected: el.getAttribute('data-batch-default-selected'),
        skipReason: el.getAttribute('data-batch-skip-reason'),
        badges: [...el.querySelectorAll('[data-batch-badge]')].map((b) => b.textContent?.trim()),
        skipLabel: norm(el.querySelector('[data-batch-skip-label]')?.textContent ?? ''),
        missing: [...el.querySelectorAll('[data-batch-missing-item]')].map((m) => norm(m.textContent ?? '')),
        text: norm(el.textContent ?? ''),
      };
    });
    return {
      rows,
      selectedCount: norm(document.querySelector('[data-batch-selected-count]')?.textContent ?? ''),
      readyCount: norm(document.querySelector('[data-batch-ready-count]')?.textContent ?? ''),
      totalSeconds: norm(document.querySelector('[data-batch-total-seconds]')?.textContent ?? ''),
      impact: norm(document.querySelector('[data-batch-impact]')?.textContent ?? ''),
      skipSummary: norm(document.querySelector('[data-batch-skip-summary]')?.textContent ?? ''),
      startText: norm(document.querySelector('[data-batch-start]')?.textContent ?? ''),
      startDisabled: document.querySelector('[data-batch-start]')?.disabled ?? true,
      missingBlock: !!document.querySelector('[data-batch-missing-block]'),
    };
  });
  const row = (id) => planSnap.rows.find((r) => r.id === id) ?? {};
  const byId = Object.fromEntries(planSnap.rows.map((r) => [r.id, r]));
  await shot('round20-batch-plan-1600.png');
  check(
    'R20 plan: 6 shots listed; 3 ready default-checked; 已选版本 + 运行中 default-skipped; 缺首帧 shows missing detail and stays unchecked',
    planSnap.rows.length === 6 &&
      byId.sh_r20a.checked === false &&
      byId.sh_r20a.skipReason === 'selected' &&
      byId.sh_r20a.badges.includes('已选版本') &&
      byId.sh_r20a.selectable === '1' &&
      byId.sh_r20a.disabled === false &&
      /已选版本，默认跳过/.test(byId.sh_r20a.skipLabel) &&
      byId.sh_r20b.checked === false &&
      byId.sh_r20b.disabled === true &&
      byId.sh_r20b.skipReason === 'running' &&
      byId.sh_r20b.badges.includes('运行中') &&
      byId.sh_r20c.checked === true &&
      byId.sh_r20d.checked === true &&
      byId.sh_r20e.checked === true &&
      byId.sh_r20f.checked === false &&
      byId.sh_r20f.skipReason === 'missing' &&
      byId.sh_r20f.badges.includes('缺 1 项') &&
      byId.sh_r20f.missing.some((m) => /文件.*缺首帧/.test(m)),
    { rows: planSnap.rows.map((r) => ({ id: r.id, checked: r.checked, disabled: r.disabled, reason: r.skipReason, badges: r.badges, skipLabel: r.skipLabel, missing: r.missing })) },
  );
  check(
    'R20 plan summary: 3 checked / 3 ready / 7.5s total + impact (3 tasks, 3 candidates, sequential, no auto-select) + default-skip summary',
    planSnap.selectedCount === '已勾选 3 镜' &&
      planSnap.readyCount === '可生成 3 镜' &&
      planSnap.totalSeconds === '成片合计 7.5 秒' &&
      /新建 3 个生成任务 \/ 3 个候选（每镜 1 版）/.test(planSnap.impact) &&
      /同一时间只占 1 个生成，不并行/.test(planSnap.impact) &&
      /不自动替换/.test(planSnap.impact) &&
      /已选版本默认跳过 1 镜/.test(planSnap.skipSummary) &&
      /运行中默认跳过 1 镜/.test(planSnap.skipSummary) &&
      /缺项 1 镜默认未勾选/.test(planSnap.skipSummary) &&
      planSnap.startText.includes('开始批量（3 镜）') &&
      planSnap.startDisabled === false &&
      planSnap.missingBlock === false,
    { selectedCount: planSnap.selectedCount, readyCount: planSnap.readyCount, totalSeconds: planSnap.totalSeconds, impact: planSnap.impact, skipSummary: planSnap.skipSummary, startText: planSnap.startText, startDisabled: planSnap.startDisabled },
  );

  // checking the missing shot blocks start; unchecking restores; selected-version shot can be checked
  await page.click('[data-batch-check="sh_r20f"]');
  await page.waitForSelector('[data-batch-missing-block]');
  const missingCheck = await page.evaluate(() => ({
    block: document.querySelector('[data-batch-missing-block]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    disabled: document.querySelector('[data-batch-start]')?.disabled ?? false,
    selected: document.querySelector('[data-batch-selected-count]')?.textContent?.trim() ?? '',
  }));
  await page.click('[data-batch-check="sh_r20f"]');
  await page.click('[data-batch-check="sh_r20a"]');
  const selectedOverride = await page.evaluate(() => ({
    selected: document.querySelector('[data-batch-selected-count]')?.textContent?.trim() ?? '',
    start: document.querySelector('[data-batch-start]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
  }));
  await page.click('[data-batch-check="sh_r20a"]');
  check(
    'R20 plan controls: checking a missing shot shows the blocking message and disables start; selected-version shot can be checked explicitly',
    /勾选的镜头里有 1 镜还有缺项（1-6）/.test(missingCheck.block) &&
      missingCheck.disabled === true &&
      missingCheck.selected === '已勾选 4 镜' &&
      selectedOverride.selected === '已勾选 4 镜' &&
      selectedOverride.start.includes('开始批量（4 镜）'),
    { missingCheck, selectedOverride },
  );

  // ---- 2. start 3 shots; pause keeps current shot, does not touch standalone job b ------------
  await page.click('[data-batch-start]');
  await page.waitForSelector('[data-batch-dialog][data-batch-view="progress"][data-batch-status="running"]', { timeout: 15000 });
  await page.waitForSelector('[data-batch-item="sh_r20c"][data-batch-item-status="running"]', { timeout: 10000 });
  const startSnap = await page.evaluate(() => ({
    statuses: [...document.querySelectorAll('[data-batch-item]')].map((el) => [el.getAttribute('data-batch-item'), el.getAttribute('data-batch-item-status')]),
    count: document.querySelector('[data-batch-progress-count]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    pauseNote: document.querySelector('[data-batch-pause-note]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
  }));
  const batchCallsAfterStart = fake.state.generateCalls - generateBase;
  await shot('round20-batch-running-1600.png');
  check(
    'R20 start: one task submitted for the first selected shot, the other two wait; progress 0/3 + pause note shown',
    batchCallsAfterStart === 1 &&
      JSON.stringify(startSnap.statuses) === JSON.stringify([['sh_r20c', 'running'], ['sh_r20d', 'pending'], ['sh_r20e', 'pending']]) &&
      startSnap.count.includes('已完成 0 / 3 镜') &&
      /暂停只停止排下一镜/.test(startSnap.pauseNote) &&
      /不会取消 Studio 任务/.test(startSnap.pauseNote),
    { batchCallsAfterStart, startSnap },
  );

  // pause while shot c running
  await page.click('[data-batch-pause]');
  await page.waitForSelector('[data-batch-dialog][data-batch-status="paused"]', { timeout: 10000 });
  await page.waitForSelector('[data-batch-paused-note]', { timeout: 5000 });
  const pausedSnap = await page.evaluate(() => ({
    items: [...document.querySelectorAll('[data-batch-item]')].map((el) => [el.getAttribute('data-batch-item'), el.getAttribute('data-batch-item-status')]),
    note: document.querySelector('[data-batch-paused-note]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    status: document.querySelector('[data-batch-status-badge]')?.textContent?.trim() ?? '',
  }));
  const taskC = taskOfJob((await rpc('batch.list', {})).batches.find((b) => b.sceneId === sceneId).items[0].jobId);
  check(
    'R20 pause: current shot keeps running (no cancel, no new task), remaining shots stay pending, paused note explains isolation',
    JSON.stringify(pausedSnap.items) === JSON.stringify([['sh_r20c', 'running'], ['sh_r20d', 'pending'], ['sh_r20e', 'pending']]) &&
      /已暂停/.test(pausedSnap.status) &&
      /后面还没开始的 2 镜不会提交/.test(pausedSnap.note) &&
      /暂停不影响其他镜头或单独提交的任务/.test(pausedSnap.note) &&
      fake.state.generateCalls - generateBase === 1 &&
      fake.state.statusOverrides.get(taskB) === undefined &&
      fake.state.tasks.has(taskB) &&
      taskC !== '',
    { pausedSnap, taskC, calls: fake.state.generateCalls - generateBase, taskB },
  );

  // complete shot c while paused → it archives; batch stays paused; also complete standalone job b during pause
  fake.state.statusOverrides.set(taskC, 'done');
  fake.state.statusOverrides.set(taskB, 'done');
  await page.waitForSelector('[data-batch-item="sh_r20c"][data-batch-item-status="done"]', { timeout: 15000 });
  await waitUntil(() => takesOfShot(shotsId[1]).length === 1, 12000);
  const pausedDone = await page.evaluate(() => ({
    status: document.querySelector('[data-batch-dialog]')?.getAttribute('data-batch-status'),
    items: [...document.querySelectorAll('[data-batch-item]')].map((el) => [el.getAttribute('data-batch-item'), el.getAttribute('data-batch-item-status')]),
    count: document.querySelector('[data-batch-progress-count]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    calls: 0,
  }));
  const callsStillOne = fake.state.generateCalls - generateBase;
  check(
    'R20 while paused: shot c finishes + archives, batch stays paused with d/e pending; standalone job b also finishes and archives normally',
    pausedDone.status === 'paused' &&
      JSON.stringify(pausedDone.items) === JSON.stringify([['sh_r20c', 'done'], ['sh_r20d', 'pending'], ['sh_r20e', 'pending']]) &&
      pausedDone.count.includes('已完成 1 / 3 镜') &&
      callsStillOne === 1 &&
      takesOfShot(shotsId[0]).length === 1 &&
      takesOfShot(shotsId[1]).length === 1 &&
      takesOfShot(shotsId[2]).length === 1,
    { pausedDone, callsStillOne, takes: { a: takesOfShot(shotsId[0]).length, b: takesOfShot(shotsId[1]).length, c: takesOfShot(shotsId[2]).length } },
  );

  // ---- 3. resume → middle shot fails → third still runs; retry failed only --------------------
  await page.click('[data-batch-resume]');
  await page.waitForSelector('[data-batch-dialog][data-batch-status="running"]', { timeout: 10000 });
  await page.waitForSelector('[data-batch-item="sh_r20d"][data-batch-item-status="running"]', { timeout: 15000 });
  const jobD = (await rpc('batch.list', {})).batches.find((b) => b.sceneId === sceneId).items.find((i) => i.shotId === 'sh_r20d').jobId;
  const taskD = taskOfJob(jobD);
  const callsAfterResume = fake.state.generateCalls - generateBase;
  fake.state.statusOverrides.set(taskD, 'failed');
  await page.waitForSelector('[data-batch-item="sh_r20d"][data-batch-item-status="failed"]', { timeout: 15000 });
  await page.waitForSelector('[data-batch-item="sh_r20e"][data-batch-item-status="running"]', { timeout: 15000 });
  const afterFail = await page.evaluate(() => ({
    items: [...document.querySelectorAll('[data-batch-item]')].map((el) => [el.getAttribute('data-batch-item'), el.getAttribute('data-batch-item-status'), el.querySelector('[data-batch-item-detail]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '']),
    calls: 0,
  }));
  const jobE = (await rpc('batch.list', {})).batches.find((b) => b.sceneId === sceneId).items.find((i) => i.shotId === 'sh_r20e').jobId;
  const taskE = taskOfJob(jobE);
  const callsAfterFail = fake.state.generateCalls - generateBase;
  await shot('round20-batch-one-failed-1600.png');
  check(
    'R20 middle failure isolated: shot d marked failed with Studio reason, shot e starts automatically, shot c not rerun',
    callsAfterResume === 2 &&
      callsAfterFail === 3 &&
      JSON.stringify(afterFail.items.map((x) => x.slice(0, 2))) === JSON.stringify([['sh_r20c', 'done'], ['sh_r20d', 'failed'], ['sh_r20e', 'running']]) &&
      /模拟生成失败/.test(afterFail.items[1][2]) &&
      takesOfShot(shotsId[2]).length === 1 &&
      takesOfShot(shotsId[3]).length === 0 &&
      taskE !== '',
    { callsAfterResume, callsAfterFail, items: afterFail.items.map((x) => ({ id: x[0], status: x[1], detail: x[2] })), taskE },
  );

  // finish shot e → batch done with 2 done + 1 failed; retry failed only
  fake.state.statusOverrides.set(taskE, 'done');
  await page.waitForSelector('[data-batch-dialog][data-batch-status="done"]', { timeout: 15000 });
  await page.waitForSelector('[data-batch-item="sh_r20e"][data-batch-item-status="done"]', { timeout: 10000 });
  await page.waitForSelector('[data-batch-retry-failed]', { timeout: 8000 });
  const doneSnap = await page.evaluate(() => ({
    items: [...document.querySelectorAll('[data-batch-item]')].map((el) => [el.getAttribute('data-batch-item'), el.getAttribute('data-batch-item-status')]),
    count: document.querySelector('[data-batch-progress-count]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    retry: document.querySelector('[data-batch-retry-failed]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    attention: !!document.querySelector('[data-batch-attention-note]'),
  }));
  const takesBeforeRetry = { c: takesOfShot(shotsId[2]).length, d: takesOfShot(shotsId[3]).length, e: takesOfShot(shotsId[4]).length };
  check(
    'R20 done after middle failure: 2 done + 1 failed, failed item offers 只补失败镜头（1 镜）, no needs-attention warning',
    JSON.stringify(doneSnap.items) === JSON.stringify([['sh_r20c', 'done'], ['sh_r20d', 'failed'], ['sh_r20e', 'done']]) &&
      doneSnap.count.includes('已完成 2 / 3 镜') &&
      doneSnap.retry === '只补失败镜头（1 镜）' &&
      doneSnap.attention === false &&
      takesBeforeRetry.c === 1 &&
      takesBeforeRetry.d === 0 &&
      takesBeforeRetry.e === 1,
    { doneSnap, takesBeforeRetry },
  );

  await page.click('[data-batch-retry-failed]');
  await page.waitForSelector('[data-batch-dialog][data-batch-status="running"]', { timeout: 10000 });
  await page.waitForSelector('[data-batch-item="sh_r20d"][data-batch-item-status="running"]', { timeout: 15000 });
  const callsAfterRetryStart = fake.state.generateCalls - generateBase;
  const retryBatch = (await rpc('batch.list', {})).batches.find((b) => b.sceneId === sceneId);
  const retryD = retryBatch.items.find((i) => i.shotId === 'sh_r20d');
  const taskD2 = taskOfJob(retryD.jobId);
  const retryItems = retryBatch.items.map((i) => [i.shotId, i.status]);
  fake.state.statusOverrides.set(taskD2, 'done');
  await page.waitForSelector('[data-batch-dialog][data-batch-status="done"]', { timeout: 15000 });
  await page.waitForSelector('[data-batch-item="sh_r20d"][data-batch-item-status="done"]', { timeout: 10000 });
  const finalSnap = await page.evaluate(() => ({
    items: [...document.querySelectorAll('[data-batch-item]')].map((el) => [el.getAttribute('data-batch-item'), el.getAttribute('data-batch-item-status')]),
    count: document.querySelector('[data-batch-progress-count]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    doneNote: document.querySelector('[data-batch-done-note]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    retry: !!document.querySelector('[data-batch-retry-failed]'),
    paused: !!document.querySelector('[data-batch-pause]'),
  }));
  const callsFinal = fake.state.generateCalls - generateBase;
  const takesFinal = { c: takesOfShot(shotsId[2]).length, d: takesOfShot(shotsId[3]).length, e: takesOfShot(shotsId[4]).length };
  await shot('round20-batch-done-1600.png');
  check(
    'R20 retry failed only: exactly one new task for shot d, c/e not regenerated (each still 1 take), batch ends 3/3 with candidates ready to choose',
    callsAfterRetryStart === 4 &&
      callsFinal === 4 &&
      JSON.stringify(retryItems) === JSON.stringify([['sh_r20c', 'done'], ['sh_r20d', 'running'], ['sh_r20e', 'done']]) &&
      JSON.stringify(finalSnap.items) === JSON.stringify([['sh_r20c', 'done'], ['sh_r20d', 'done'], ['sh_r20e', 'done']]) &&
      finalSnap.count.includes('已完成 3 / 3 镜') &&
      /整场批量完成/.test(finalSnap.doneNote) &&
      /没有自动替换/.test(finalSnap.doneNote) &&
      finalSnap.retry === false &&
      finalSnap.paused === false &&
      takesFinal.c === 1 &&
      takesFinal.d === 1 &&
      takesFinal.e === 1,
    { callsAfterRetryStart, callsFinal, retryItems, finalSnap, takesFinal },
  );

  // close modal: board strip shows done 3/3; project.json untouched (only no auto-select / no frame edits)
  await page.click('[data-batch-close]');
  await page.waitForSelector('[data-batch-strip-status="done"]', { timeout: 8000 });
  const strip = await page.evaluate(() => {
    const el = document.querySelector('[data-batch-strip]');
    return {
      title: el?.querySelector('.batch-strip-title')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      text: el?.querySelector('[data-batch-strip-text]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      buttons: [...(el?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.replace(/\s+/g, ' ').trim()),
    };
  });
  const projectAfter = readFileSync(projectFile, 'utf8');
  const afterObj = JSON.parse(projectAfter);
  const beforeObj = JSON.parse(projectBeforeBatch);
  const sameShotFields = shotsId.every(
    (id) =>
      afterObj.shots[id].selectedTakeId === beforeObj.shots[id].selectedTakeId &&
      afterObj.shots[id].firstFrame === beforeObj.shots[id].firstFrame &&
      afterObj.shots[id].status === beforeObj.shots[id].status &&
      JSON.stringify(afterObj.shots[id].refItems ?? null) === JSON.stringify(beforeObj.shots[id].refItems ?? null),
  );
  check(
    'R20 board strip + no project edits: strip shows 批量 3/3 全部完成; selection/frames unchanged; project.json revision unchanged',
    strip.title === '批量 3/3' &&
      /全部完成 · 候选待选用/.test(strip.text) &&
      sameShotFields &&
      afterObj.revision === revisionBeforeBatch &&
      afterObj.shots.sh_r20a.selectedTakeId === takeA.id &&
      afterObj.shots.sh_r20b.selectedTakeId === undefined &&
      afterObj.shots.sh_r20c.selectedTakeId === undefined &&
      afterObj.shots.sh_r20d.selectedTakeId === undefined &&
      afterObj.shots.sh_r20e.selectedTakeId === undefined &&
      fake.state.requests.some((r) => r.method === 'DELETE') === false,
    { strip, revision: afterObj.revision, takeA: afterObj.shots.sh_r20a.selectedTakeId, sameShotFields },
  );

  // narrow 420: reopen batch dialog from strip and check no horizontal overflow
  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(250);
  await page.click('[data-batch-strip-open]');
  await page.waitForSelector('[data-batch-dialog][data-batch-view="progress"]', { timeout: 8000 });
  await page.waitForTimeout(300);
  const narrow = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    rect: document.querySelector('[data-batch-dialog]')?.getBoundingClientRect().toJSON(),
  }));
  await shot('round20-batch-done-420.png');
  await page.click('[data-batch-close]');
  check('R20 narrow 420: batch dialog stays in bounds without horizontal overflow', narrow.overflow <= 1 && narrow.rect && narrow.rect.left >= 0 && narrow.rect.right <= 421, { narrow });
  check('browser console clean across round 20', errors.length === 0, { errors });
} catch (e) {
  errors.push(`script-error: ${e instanceof Error ? e.stack?.slice(0, 600) : String(e)}`);
  console.error('SCRIPT ERROR', e);
} finally {
  const failed = report.filter((r) => !r.ok);
  writeFileSync(join(shotsDir, 'round20-report.json'), JSON.stringify({ report, errors }, null, 2));
  console.log(JSON.stringify({ summary: `${report.length - failed.length}/${report.length}`, failed: failed.map((r) => r.step), errors }));
  await browser?.close().catch(() => undefined);
  server?.kill();
  await fake?.close().catch(() => undefined);
  cleanup();
  process.exit(failed.length || errors.length ? 1 : 0);
}
