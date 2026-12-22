// Round 11 browser preview check (?mock=1 fake Studio): the full single-shot chain —
// review before submit (actual image, final prompt, duration, aspect, audio, model, version count),
// double click = one task, all five stages shown in place with elapsed only, top active-task chip
// locates the shot, editing a dialogue in scene 2 while it runs + one Ctrl+Z, browsing another shot
// never steals selection or pops dialogs, candidate archives as 待选用 and plays, duplicate done
// adds no copy, and the shot's status / selected version is untouched.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-render.mjs
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};

const html = await readFile(join(root, 'dist', 'ui', 'panel.html'));
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const shotsDir = join(root, 'dev', 'shots');
await mkdir(shotsDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
    localStorage.removeItem('storydesk:board-mode:v1');
    localStorage.removeItem('storydesk:canvas-prefs:v1');
    localStorage.removeItem('storydesk:mock-prefs:v1');
  } catch {
    /* about:blank */
  }
});
const page = await ctx.newPage();
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.setDefaultTimeout(15000);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });
const clickShot = (no) =>
  page.evaluate((n) => {
    const el = document.querySelector(`.shot-row[data-shot-no="${n}"]`);
    if (!el) throw new Error(`missing shot row ${n}`);
    el.click();
  }, no);
const mirror = () =>
  page.evaluate(() => {
    const m = window.__storydeskMockRender;
    const p = window.__storydeskMockPrefs;
    return {
      prepareCalls: m?.prepareCalls ?? -1,
      submitCalls: m?.submitCalls ?? -1,
      submitRpcCalls: m?.submitRpcCalls ?? -1,
      archiveCalls: m?.archiveCalls ?? -1,
      duplicateDoneCalls: m?.duplicateDoneCalls ?? -1,
      lastJobId: m?.lastJobId ?? null,
      stages: m?.stagesFor?.() ?? [],
      generateCalls: p?.generateCalls ?? -1,
    };
  });

try {
  await page.goto(`${base}/?mock=1&env=connected&models=video`);
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await clickShot('1-1');
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]');
  await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 10000 });
  await page.waitForSelector('[data-render-review]', { timeout: 10000 });
  await page.waitForSelector('[data-render-review] [data-review-frame-img]', { timeout: 10000 });
  await page.waitForTimeout(200);

  const statusBefore = await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"] .shot-status')?.textContent?.trim() ?? '');
  const review = await page.evaluate(() => {
    const el = document.querySelector('[data-render-review]');
    const img = el?.querySelector('[data-review-frame-img]');
    return {
      imgSrc: img?.getAttribute('src') ?? '',
      imgLoaded: !!img && img.complete && img.naturalWidth > 0,
      frameName: el?.querySelector('.render-frame-name')?.textContent?.trim() ?? '',
      prompt: el?.querySelector('[data-review-prompt]')?.textContent?.trim() ?? '',
      duration: el?.querySelector('[data-review-duration]')?.textContent?.trim() ?? '',
      aspect: el?.querySelector('[data-review-aspect]')?.textContent?.trim() ?? '',
      audio: el?.querySelector('[data-review-audio]')?.textContent?.trim() ?? '',
      model: el?.querySelector('[data-review-model]')?.textContent?.trim() ?? '',
      count: el?.querySelector('[data-review-count]')?.textContent?.trim() ?? '',
      versions: el?.querySelector('[data-review-versions]')?.textContent?.trim() ?? '',
      text: el?.textContent ?? '',
    };
  });
  check(
    '提交前核对: shows the actual first frame image, final prompt text, duration, aspect, audio, model and 1 version',
    review.imgSrc.startsWith('data:image/') &&
      review.imgLoaded &&
      /雨夜灯塔/.test(review.frameName) &&
      review.prompt.length > 20 &&
      /保持画面中人物与场景和参考图完全一致/.test(review.prompt) &&
      /雨幕中的南港码头/.test(review.prompt) &&
      /灯塔/.test(review.prompt) &&
      review.duration === '5 秒' &&
      review.aspect === '16:9' &&
      review.audio === '生成音轨' &&
      /FL2VA/.test(review.model) &&
      /INT4/.test(review.model) &&
      /LightX2V/.test(review.model) &&
      review.count === '1 版' &&
      review.versions === '1 版' &&
      /本次将送出/.test(review.text),
    { frameName: review.frameName, duration: review.duration, aspect: review.aspect, audio: review.audio, model: review.model, count: review.count, prompt: review.prompt.slice(0, 70) },
  );
  const m0 = await mirror();
  check('核对本身不提交任务：0 submit, 0 take, no job card', m0.submitCalls === 0 && m0.generateCalls === 0 && m0.prepareCalls >= 1 && (await page.locator('[data-render-job]').count()) === 0 && (await page.locator('.render-take').count()) === 0, m0);
  await shot('round-11-mock-review-1600.png');

  // ---- double click generate → exactly one task / one candidate --------------------------------
  await page.locator('[data-render-generate]').dblclick();
  await page.waitForSelector('[data-render-job]', { timeout: 10000 });
  const mSubmit = await mirror();
  check(
    '双击生成只提交一次: one submit call, one task, job stage starts at 检查中',
    mSubmit.submitCalls === 1 && mSubmit.generateCalls === 1 && mSubmit.lastJobId && mSubmit.submitRpcCalls === 1,
    mSubmit,
  );
  await page.waitForSelector('[data-render-job][data-render-stage="checking"]', { timeout: 4000 });
  const chip1 = await page.evaluate(() => {
    const chip = document.querySelector('[data-render-chip]');
    return { text: chip?.textContent?.trim() ?? '', count: chip?.getAttribute('data-render-count') ?? '' };
  });
  check('顶部显示活动任务数: 出片 1 项', /出片 1 项/.test(chip1.text) && chip1.count === '1', chip1);
  await page.waitForSelector('[data-render-job][data-render-stage="queued"]', { timeout: 5000 });
  const queuedSnap = await page.evaluate(() => {
    const job = document.querySelector('[data-render-job]');
    const cur = job?.querySelector('.render-step.is-current')?.textContent?.trim() ?? '';
    return { stage: job?.getAttribute('data-render-stage') ?? '', cur, text: job?.textContent ?? '' };
  });
  check('状态就地显示: 排队 stage highlighted, elapsed shown, no fake percentage', queuedSnap.stage === 'queued' && queuedSnap.cur === '排队' && /已用 \d+ 秒/.test(queuedSnap.text) && !queuedSnap.text.includes('%'), queuedSnap);
  await shot('round-11-mock-progress-1600.png');

  // ---- go to 分镜表, edit one dialogue in scene 2 while the job runs, undo once -----------------
  await page.click('.dock-btn[title="分镜表"]');
  await page.waitForSelector('.page-title', { timeout: 8000 });
  await page.waitForTimeout(200);
  const tableState = await page.evaluate(() => ({
    chip: document.querySelector('[data-render-chip]')?.textContent?.trim() ?? '',
    modals: document.querySelectorAll('.modal, .dialog-backdrop').length,
    selectedRow: document.querySelector('tr[data-shot].is-selected')?.getAttribute('data-shot') ?? null,
  }));
  const shot11Id = await page.evaluate(() => {
    const cur = window.__storydeskMockSelection?.current;
    return cur?.shotId ?? '';
  });
  check(
    '切到分镜表也不打断任务: top chip still shows 出片 1 项, no dialog, selection stays on 1-1',
    /出片 1 项/.test(tableState.chip) && tableState.modals === 0 && tableState.selectedRow === shot11Id && !!shot11Id,
    { ...tableState, shot11Id },
  );

  const scene2 = page.locator('section.card').filter({ has: page.locator('.badge', { hasText: '第 2 场' }) }).first();
  const dlgCell = scene2.locator('textarea.cell[placeholder="台词 / 旁白"]').first();
  await dlgCell.waitFor({ state: 'visible', timeout: 8000 });
  const originalLine = await dlgCell.inputValue();
  const editedLine = `${originalLine || '台词'}（正在生成时改的一句对白）`;
  await dlgCell.click();
  await dlgCell.fill(editedLine);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(650);
  const afterEdit = await dlgCell.inputValue();
  // one undo: only the dialogue edit is reverted; the running job/candidate lives outside project undo
  await page.locator('.page-title').click();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(650);
  const afterUndo = await dlgCell.inputValue();
  const mAfterUndo = await mirror();
  check(
    '去第 2 场改一句对白再撤销一次: dialogue is editable and one Ctrl+Z restores only that line; job untouched',
    afterEdit === editedLine &&
      afterUndo === originalLine &&
      mAfterUndo.submitCalls === 1 &&
      mAfterUndo.generateCalls === 1 &&
      (await page.locator('[data-render-chip]').count()) === 1 &&
      (await page.locator('.modal, .dialog-backdrop').count()) === 0,
    { original: originalLine.slice(0, 30), edited: afterEdit.slice(0, 40), undone: afterUndo.slice(0, 30), mirror: mAfterUndo },
  );
  await shot('round-11-mock-edit-undo-1600.png');

  // browsing another shot (scene 2 row) must not steal selection or pop anything while it runs
  const otherRow = scene2.locator('tr[data-shot]').first();
  const otherShotId = await otherRow.getAttribute('data-shot');
  await otherRow.locator('td.col-no').click();
  await page.waitForTimeout(700);
  const browsing = await page.evaluate(() => ({
    selectedRow: document.querySelector('tr[data-shot].is-selected')?.getAttribute('data-shot') ?? null,
    modals: document.querySelectorAll('.modal, .dialog-backdrop').length,
    chip: document.querySelector('[data-render-chip]')?.textContent?.trim() ?? '',
  }));
  check(
    '浏览其他镜头不抢镜、不弹窗: selection stays on the browsed shot while the job runs',
    !!otherShotId && browsing.selectedRow === otherShotId && otherShotId !== shot11Id && browsing.modals === 0 && /出片 1 项/.test(browsing.chip),
    { otherShotId, ...browsing },
  );

  // top chip locates the shot of the active job
  await page.click('[data-render-chip]');
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
  await page.waitForSelector('[data-render-job]', { timeout: 5000 });
  check('点顶部的活动任务数: jumps back to the canvas at the running shot 1-1', (await page.locator('.shot-panel[data-shot-panel-no="1-1"]').count()) === 1, {});
  await page.waitForSelector('[data-render-job][data-render-stage="generating"]', { timeout: 5000 }).catch(() => undefined);
  await page.waitForSelector('[data-render-job][data-render-stage="saving"]', { timeout: 7000 });
  const savingSnap = await page.evaluate(() => {
    const job = document.querySelector('[data-render-job]');
    return { stage: job?.getAttribute('data-render-stage') ?? '', cur: job?.querySelector('.render-step.is-current')?.textContent?.trim() ?? '', text: job?.textContent ?? '' };
  });
  check('状态就地显示: 正在保存 stage', savingSnap.stage === 'saving' && savingSnap.cur === '正在保存' && !savingSnap.text.includes('%'), savingSnap);
  await page.waitForSelector('[data-render-job][data-render-stage="ready"]', { timeout: 6000 });
  await page.waitForSelector('[data-render-takes] [data-take-card]', { timeout: 8000 });
  await page.waitForTimeout(400);
  const ready = await page.evaluate(() => {
    const job = document.querySelector('[data-render-job]');
    const steps = [...(job?.querySelectorAll('.render-step') ?? [])].map((el) => ({ label: el.textContent?.trim() ?? '', state: el.getAttribute('data-step-state') ?? '' }));
    const takes = [...document.querySelectorAll('[data-take-card]')].map((el) => ({
      id: el.getAttribute('data-take-card') ?? '',
      badge: el.querySelector('[data-take-badge]')?.textContent?.trim() ?? '',
      meta: el.querySelector('[data-take-meta]')?.textContent?.trim() ?? '',
      text: el.textContent ?? '',
    }));
    const panel = document.querySelector('.shot-panel');
    return {
      panelNo: panel?.getAttribute('data-shot-panel-no') ?? '',
      stage: job?.getAttribute('data-render-stage') ?? '',
      steps,
      jobText: job?.textContent ?? '',
      elapsed: job?.querySelector('[data-render-elapsed]')?.textContent?.trim() ?? '',
      takes,
      takesNote: document.querySelector('.render-takes-note')?.textContent?.trim() ?? '',
      modals: document.querySelectorAll('.modal, .dialog-backdrop').length,
      review: !!panel?.querySelector('[data-render-review]'),
      statusNow: document.querySelector('.shot-row[data-shot-no="1-1"] .shot-status')?.textContent?.trim() ?? '',
    };
  });
  check(
    '回到原镜: job shows 待选用, all five stages present at once, elapsed only (no %), 1 candidate 待选用',
    ready.panelNo === '1-1' &&
      ready.stage === 'ready' &&
      ready.steps.map((s) => s.label).join('|') === '检查中|排队|生成|正在保存|待选用' &&
      ready.steps[4].state === 'ready' &&
      ready.steps.slice(0, 4).every((s) => s.state === 'done') &&
      /已用 \d+ 秒/.test(ready.elapsed) &&
      !ready.jobText.includes('%') &&
      ready.takes.length === 1 &&
      ready.takes[0].badge === '新候选' &&
      /不会自动替换已选版本/.test(ready.takesNote) &&
      ready.takes[0].text.includes('新候选') &&
      !ready.takes[0].text.includes('%') &&
      ready.modals === 0 &&
      ready.review === true,
    { stage: ready.stage, steps: ready.steps, elapsed: ready.elapsed, takes: ready.takes, note: ready.takesNote },
  );
  check(
    '候选不抢已选版本: shot status unchanged and candidate is not selected/swapped in',
    ready.statusNow === statusBefore && ready.statusNow !== '已生成',
    { before: statusBefore, now: ready.statusNow },
  );
  const mReady = await mirror();
  check(
    '全链路只有一个任务一个候选: stages seen in order, 1 submit, 1 archive',
    mReady.submitCalls === 1 &&
      mReady.archiveCalls === 1 &&
      ['checking', 'queued', 'generating', 'saving', 'ready'].every((s) => mReady.stages.includes(s)) &&
      mReady.stages.join('>') === 'checking>queued>generating>saving>ready',
    mReady,
  );
  await shot('round-11-mock-candidate-1600.png');

  // candidate playback reuses the round-10 player (poster only → click to play)
  await page.waitForSelector('[data-take-card] [data-video-poster-img]', { timeout: 10000 });
  const beforePlay = await page.evaluate(() => ({
    videos: document.querySelectorAll('video').length,
    state: document.querySelector('[data-take-card] [data-video-player]')?.getAttribute('data-video-state') ?? '',
  }));
  await page.click('[data-take-card] [data-video-poster]');
  await page.waitForSelector('[data-take-card] [data-video-state="playing"]', { timeout: 10000 });
  await page.waitForTimeout(600);
  const playing = await page.evaluate(() => {
    const v = document.querySelector('[data-take-card] video');
    const p = document.querySelector('[data-take-card] [data-video-player]');
    return { videos: document.querySelectorAll('video').length, paused: v?.paused ?? true, t: v?.currentTime ?? 0, state: p?.getAttribute('data-video-state') ?? '' };
  });
  check(
    '候选可以播放: poster first, click plays the archived clip in the same player',
    beforePlay.videos === 0 && beforePlay.state === 'poster' && playing.videos === 1 && playing.state === 'playing' && (!playing.paused || playing.t > 0),
    { beforePlay, playing },
  );
  // pause so the player is idle before the duplicate check / narrow check
  await page.click('[data-take-card] [data-video-toggle]').catch(() => undefined);
  await page.waitForTimeout(150);

  // duplicate completion message must not add a copy
  const dup = await page.evaluate(() => {
    const m = window.__storydeskMockRender;
    const first = m.duplicateDone();
    const second = m.duplicateDone();
    return { first, second, archiveCalls: m.archiveCalls, dupCalls: m.duplicateDoneCalls, domTakes: document.querySelectorAll('[data-take-card]').length };
  });
  await page.waitForTimeout(300);
  check(
    '重复推送完成消息不增加副本: still exactly 1 candidate after duplicate done',
    dup.first === 1 && dup.second === 1 && dup.archiveCalls === 1 && dup.dupCalls === 2 && dup.domTakes === 1 && (await page.locator('.render-take').count()) === 1,
    dup,
  );

  // candidate is not added to the project's asset library
  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('.asset-card', { timeout: 8000 });
  const assetCards = await page.locator('.asset-card').count();
  check('候选不进素材库/不改工程素材: assets library still has only the demo frame + demo clip', assetCards === 2, { assetCards });
  await page.click('.dock-btn[title="画布"]');
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });

  // narrow panel still fits without sideways scroll
  await page.setViewportSize({ width: 420, height: 820 });
  await page.waitForSelector('[data-render-review]', { timeout: 10000 });
  await page.waitForTimeout(350);
  const narrow = await page.evaluate(() => {
    const body = document.querySelector('.shot-panel-body');
    const panel = document.querySelector('.render-panel');
    return {
      overflowX: body ? body.scrollWidth - body.clientWidth : -1,
      panelOverflow: panel ? panel.scrollWidth - panel.clientWidth : -1,
      review: !!document.querySelector('[data-render-review]'),
      take: document.querySelectorAll('[data-take-card]').length,
    };
  });
  await shot('round-11-mock-narrow-420.png');
  check('窄屏 420: review + candidate fit without horizontal scroll', (narrow.overflowX ?? 99) <= 1 && (narrow.panelOverflow ?? 99) <= 1 && narrow.review && narrow.take === 1, narrow);
  await page.setViewportSize({ width: 1600, height: 1000 });

  check('console is clean', errors.length === 0, { errors: errors.slice(0, 5) });
} catch (e) {
  console.error('E2E crashed:', e?.stack ?? e);
  check('e2e completed without crash', false, { error: String(e?.message ?? e).slice(0, 300) });
}

await browser.close();
server.close();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
