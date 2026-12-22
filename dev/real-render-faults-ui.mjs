// Round 12 browser drill (real dist/server.mjs + dev/fake-studio.mjs + real Edge page + real FFmpeg).
// Verifies the Round 12 UI states end to end:
//   提交待核对 → read-only Studio queue → manual link; 按旧输入生成 + diff; 归档失败 → only retry
//   archive (no re-render); split → 需复核; delete → 待认领 takes in 素材库; no cancel button; narrow.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-render-faults-ui.mjs
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createFakeStudio, makeTinyClip } from './fake-studio.mjs';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const shotsDir = join(root, 'dev', 'shots');
mkdirSync(shotsDir, { recursive: true });

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};
const base = mkdtempSync(join(tmpdir(), 'storydesk-r12ui-'));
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
fake = await createFakeStudio({ clipPath, stepMs: 600000 });
const admin = async (body) => {
  const res = await fetch(`${fake.url}/__fake/admin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return res.json();
};

server = spawn(process.execPath, [join(root, 'dist', 'server.mjs'), '--web=0'], {
  env: { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
const panelUrl = await new Promise((resolveUrl, rejectUrl) => {
  const timer = setTimeout(() => rejectUrl(new Error(`server did not start: ${serverLog.slice(-400)}`)), 15000);
  const onData = (d) => {
    serverLog += d;
    const m = serverLog.match(/panel ready at (\S+)/);
    if (m) {
      clearTimeout(timer);
      resolveUrl(m[1]);
    }
  };
  server.stdout.on('data', onData);
  server.stderr.on('data', onData);
  server.on('exit', (code) => rejectUrl(new Error(`server exited ${code}: ${serverLog.slice(-400)}`)));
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
const ok = async (p, what) => {
  const res = await p;
  if (!res || res.ok !== true) throw new Error(`${what} failed: ${JSON.stringify(res).slice(0, 300)}`);
  return res;
};

await ok(rpc('env.studio.save', { baseUrl: fake.url, installDir: '' }), 'env.studio.save');
const loaded = await ok(rpc('sample.load', {}), 'sample.load');
const imported = await ok(rpc('assets.importPaths', { paths: [framePath] }), 'import');
const shotId = loaded.project.scenes[loaded.project.episodes[0].scenes[0]].shots[0];
const committed = await ok(rpc('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { firstFrame: imported.assets[0].id } }] }), 'set frame');
const projectFile = committed.path;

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
    const el = document.querySelector(s);
    el?.scrollIntoView({ block: 'start' });
  }, sel);
const generateStats = () => fake.state.generateCalls;

try {
  await page.goto(panelUrl);
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.click());
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]');
  await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 12000 });
  await page.waitForSelector('[data-render-review]', { timeout: 12000 });
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-render-review] [data-review-frame-img]');
    return !!img && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 8000 });

  // ---- 1. lost response → 提交待核对 → read-only queue → manual link ------------------------
  await admin({ action: 'fault', name: 'dropNextGenerateResponse', value: true });
  await page.click('[data-render-generate]');
  await page.waitForSelector('[data-render-unknown]', { timeout: 12000 });
  const unknownInfo = await page.evaluate(() => {
    const btn = document.querySelector('[data-render-generate]');
    const panel = document.querySelector('[data-render-panel]');
    const labels = [...(panel?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim() ?? '');
    return {
      stage: document.querySelector('[data-render-job]')?.getAttribute('data-render-stage') ?? '',
      unknownText: document.querySelector('[data-render-unknown]')?.textContent?.trim() ?? '',
      disabled: btn?.disabled ?? null,
      label: btn?.textContent?.trim() ?? '',
      hint: document.querySelector('[data-render-generate-hint]')?.textContent?.trim() ?? '',
      buttons: labels,
    };
  });
  check(
    'UI 提交待核对: button disabled, explain no auto-resend, no cancel button',
    unknownInfo.stage === 'unknown' &&
      /发送结果未知/.test(unknownInfo.unknownText) &&
      /不会自动重发/.test(unknownInfo.unknownText) &&
      unknownInfo.disabled === true &&
      unknownInfo.label === '待核对提交' &&
      /待核对/.test(unknownInfo.hint) &&
      !unknownInfo.buttons.some((b) => /取消/.test(b)) &&
      generateStats() === 1,
    { stage: unknownInfo.stage, label: unknownInfo.label, buttons: unknownInfo.buttons, generateCalls: generateStats() },
  );
  await scrollTo('[data-render-unknown]');
  await page.waitForTimeout(200);
  await shot('round12-ui-unknown-1600.png');

  await page.click('[data-render-queue-open]');
  await page.waitForSelector('[data-queue-task]', { timeout: 8000 });
  const queueInfo = await page.evaluate(() => ({
    text: document.querySelector('[data-render-queue-list]')?.textContent?.trim() ?? '',
    taskId: document.querySelector('[data-queue-task]')?.getAttribute('data-queue-task') ?? '',
    links: [...document.querySelectorAll('[data-render-queue-link]')].map((b) => b.getAttribute('data-render-queue-link')),
    openLabel: document.querySelector('[data-render-queue-open]')?.textContent?.trim() ?? '',
  }));
  await scrollTo('[data-render-unknown]');
  await page.waitForTimeout(150);
  await shot('round12-ui-queue-1600.png');
  check(
    'UI queue (read-only) lists the Studio task and offers 人工关联',
    queueInfo.taskId === 'task_0001' && /只读/.test(queueInfo.openLabel) && /Studio 队列：活动/.test(queueInfo.text) && queueInfo.links.includes('task_0001') && generateStats() === 1,
    { queue: queueInfo.taskId, links: queueInfo.links, openLabel: queueInfo.openLabel },
  );
  await page.click('[data-render-queue-link="task_0001"]');
  await page.waitForSelector('[data-render-job][data-render-stage="queued"]', { timeout: 10000 });
  const afterLink = await page.evaluate(() => ({
    unknown: document.querySelectorAll('[data-render-unknown]').length,
    stage: document.querySelector('[data-render-job]')?.getAttribute('data-render-stage') ?? '',
    label: document.querySelector('[data-render-stage-label]')?.textContent?.trim() ?? '',
  }));
  check('UI manual link binds the task and continues tracking (no resend)', afterLink.unknown === 0 && afterLink.stage === 'queued' && afterLink.label === '排队' && generateStats() === 1, { afterLink, generateCalls: generateStats() });

  await admin({ action: 'setStatus', taskId: 'task_0001', status: 'done' });
  await page.waitForSelector('[data-render-takes] [data-take-card]', { timeout: 15000 });
  await page.waitForSelector('[data-render-job][data-render-stage="ready"]', { timeout: 15000 });

  // ---- 2. 按旧输入生成 + diff ------------------------------------------------------------
  await page.click('[data-render-generate]');
  await page.waitForSelector('[data-render-job][data-render-stage="queued"]', { timeout: 10000 });
  const state2 = await fakeState();
  const task2 = state2.tasks[state2.tasks.length - 1].id;
  const oldPrompt = state2.tasks[state2.tasks.length - 1].params.prompt;
  await ok(rpc('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { prompt: '后来改过的提示词（旧输入对比）' } }] }), 'edit prompt while running');
  await admin({ action: 'setStatus', taskId: task2, status: 'done' });
  await page.waitForFunction(() => document.querySelectorAll('[data-take-card]').length >= 2, null, { timeout: 15000 });
  await page.waitForSelector('[data-take-stale-badge]', { timeout: 10000 });
  await page.waitForSelector('[data-take-input-diff]', { timeout: 10000 });
  const staleInfo = await page.evaluate(() => {
    const take = document.querySelector('[data-take-stale="1"]');
    const rows = [...(take?.querySelectorAll('.render-diff-row') ?? [])].map((r) => ({
      field: r.getAttribute('data-diff-field'),
      before: r.querySelector('[data-diff-before]')?.textContent?.trim() ?? '',
      after: r.querySelector('[data-diff-after]')?.textContent?.trim() ?? '',
    }));
    return {
      badge: take?.querySelector('[data-take-stale-badge]')?.textContent?.trim() ?? '',
      rows,
      note: take?.querySelector('.render-diff-head')?.textContent?.trim() ?? '',
    };
  });
  await scrollTo('[data-take-stale="1"]');
  await page.waitForTimeout(200);
  await shot('round12-ui-stale-1600.png');
  const promptRow = staleInfo.rows.find((r) => r.field === 'prompt');
  check(
    'UI 按旧输入生成: take badge + visible prompt/current diff, old result preserved',
    staleInfo.badge === '按旧输入生成' && !!promptRow && promptRow.before.includes(oldPrompt.slice(0, 16)) && promptRow.after.includes('后来改过的提示词') && /没重新生成|保留提交时/.test(staleInfo.note),
    { badge: staleInfo.badge, rows: staleInfo.rows.map((r) => r.field) },
  );

  // ---- 3. 归档失败 → only retry archive (no re-render) ------------------------------------
  await page.click('[data-render-generate]');
  await page.waitForSelector('[data-render-job][data-render-stage="queued"]', { timeout: 10000 });
  const state3 = await fakeState();
  const task3 = state3.tasks[state3.tasks.length - 1].id;
  await admin({ action: 'fault', name: 'failNextOutput', value: true });
  await admin({ action: 'setStatus', taskId: task3, status: 'done' });
  await page.waitForSelector('[data-render-job][data-render-stage="archive_failed"]', { timeout: 15000 });
  const genBeforeRetry = generateStats();
  const archiveInfo = await page.evaluate(() => ({
    text: document.querySelector('[data-render-archive-failed]')?.textContent?.trim() ?? '',
    retry: document.querySelector('[data-render-retry-archive]')?.textContent?.trim() ?? '',
    buttons: [...(document.querySelector('[data-render-panel]')?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim() ?? ''),
  }));
  await scrollTo('[data-render-archive-failed]');
  await page.waitForTimeout(200);
  await shot('round12-ui-archive-failed-1600.png');
  check(
    'UI 归档失败: distinct state + 只重试归档 button, no cancel/regenerate button',
    /视频已生成，但归档失败/.test(archiveInfo.text) &&
      /只重试归档/.test(archiveInfo.retry) &&
      !archiveInfo.buttons.some((b) => /取消/.test(b)) &&
      !archiveInfo.buttons.some((b) => /重新生成/.test(b) && !/只重试归档/.test(b)),
    { retry: archiveInfo.retry },
  );
  await page.click('[data-render-retry-archive]');
  await page.waitForSelector('[data-render-job][data-render-stage="ready"]', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-take-card]').length >= 3, null, { timeout: 15000 });
  check('UI retry archive succeeds without re-render (3 takes, generate calls unchanged)', generateStats() === genBeforeRetry && generateStats() === 3, { generateCalls: generateStats() });

  // ---- 4. split → 需复核; delete → 待认领 in 素材库 ----------------------------------------
  await ok(rpc('project.commit', { ops: [{ op: 'split_shot', id: shotId, atSeconds: 2 }] }), 'split shot');
  let reviewShown = true;
  try {
    await page.waitForSelector('[data-take-review-badge]', { timeout: 12000 });
  } catch {
    reviewShown = false;
  }
  const reviewInfo = await page.evaluate(() => ({
    badge: document.querySelector('[data-take-review-badge]')?.textContent?.trim() ?? '',
    note: document.querySelector('[data-take-review-note]')?.textContent?.trim() ?? '',
  }));
  check('UI split marks existing candidates 需复核 with explanation', reviewShown && reviewInfo.badge === '需复核' && /拆分/.test(reviewInfo.note), { reviewInfo });
  await scrollTo('[data-take-card]');
  await page.waitForTimeout(200);
  await shot('round12-ui-split-review-1600.png');

  // narrow check on the dense panel
  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(350);
  const narrow = await page.evaluate(() => ({
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panelOverflow: (() => {
      const p = document.querySelector('[data-render-panel]');
      return p ? p.scrollWidth - p.clientWidth : 0;
    })(),
  }));
  await shot('round12-ui-narrow-420.png');
  check('UI narrow 420: no horizontal overflow in the render panel', narrow.docOverflow <= 1 && narrow.panelOverflow <= 1, narrow);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.waitForTimeout(250);

  await ok(rpc('project.commit', { ops: [{ op: 'remove_shot', id: shotId }] }), 'delete shot');
  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('[data-orphan-takes]', { timeout: 12000 });
  await page.waitForSelector('[data-orphan-take]', { timeout: 12000 });
  const orphanInfo = await page.evaluate(() => {
    const card = document.querySelector('[data-orphan-take]');
    return {
      count: document.querySelectorAll('[data-orphan-take]').length,
      badge: card?.querySelector('[data-orphan-badge]')?.textContent?.trim() ?? '',
      text: document.querySelector('[data-orphan-takes]')?.textContent?.slice(0, 240) ?? '',
    };
  });
  await page.waitForTimeout(300);
  await shot('round12-ui-orphan-1600.png');
  check('UI delete shot leaves 待认领 candidates in 素材库 (not auto-assigned)', orphanInfo.count === 3 && orphanInfo.badge === '待认领' && /原镜头已删除/.test(orphanInfo.text), { count: orphanInfo.count, badge: orphanInfo.badge });

  check('console is clean', errors.length === 0, { errors });
  const summary = { at: new Date().toISOString(), total: report.length, failed: report.filter((r) => !r.ok).length, checks: report };
  const reportPath = join(shotsDir, 'round12-ui-report.json');
  writeFileSync(reportPath, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ done: true, passed: report.filter((r) => r.ok).length, failed: report.filter((r) => !r.ok), report: reportPath }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  writeFileSync(join(shotsDir, 'round12-ui-report.json'), JSON.stringify({ at: new Date().toISOString(), error: String(error?.message ?? error), checks: report }, null, 2));
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } catch {
    /* gone */
  }
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  await fake.close().catch(() => undefined);
}

async function fakeState() {
  return (await fetch(`${fake.url}/__fake/state`)).json();
}
