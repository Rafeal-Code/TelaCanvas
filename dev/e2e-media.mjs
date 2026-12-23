// Round 10 browser preview check (?mock=1): cards only load a poster, click plays, dragging the
// progress bar seeks, switching shots unloads the player (only one <video> at a time), and the
// preview-failure state clearly says 原片已保存 / 预览失败 with a working 重建预览 action.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-media.mjs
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
const newPage = async (url, viewport = { width: 1600, height: 1000 }) => {
  const ctx = await browser.newContext({ viewport });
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
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(15000);
  await page.goto(url);
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  return { ctx, page };
};
const shot = (page, name) => page.screenshot({ path: join(shotsDir, name) });
const clickShot = (page, no) =>
  page.evaluate((n) => {
    const el = document.querySelector(`.shot-row[data-shot-no="${n}"]`);
    if (!el) throw new Error(`missing shot row ${n}`);
    el.click();
  }, no);
const videoState = (scope) =>
  scope.evaluate(() => ({
    players: [...document.querySelectorAll('[data-video-player]')].map((el) => ({
      state: el.getAttribute('data-video-state'),
      variant: el.getAttribute('data-video-variant'),
      paused: el.getAttribute('data-video-paused'),
    })),
    videos: document.querySelectorAll('video').length,
    cards: document.querySelectorAll('.asset-video-poster').length,
  }));

try {
  // ---------------------------------------------------------------------------------------------
  // 1. cards are poster-only; click to play; seek; pause; switch shot unloads
  // ---------------------------------------------------------------------------------------------
  const { ctx, page } = await newPage(`${base}/?mock=1&env=connected&models=video`);
  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('.asset-card');
  await page.waitForSelector('.asset-video-poster img', { timeout: 10000 });
  const beforeClick = await page.evaluate(() => ({
    videos: document.querySelectorAll('video').length,
    posterImgs: document.querySelectorAll('.asset-video-poster img').length,
    cards: document.querySelectorAll('.asset-card').length,
    media: window.__storydeskMockMedia,
  }));
  check(
    'cards show a video poster and mount no <video> before a click',
    beforeClick.videos === 0 && beforeClick.posterImgs === 1 && beforeClick.cards === 2,
    beforeClick,
  );
  check(
    'opening the card list only asked for the poster (no original/proxy grant yet)',
    beforeClick.media.lastGrant?.variant === 'poster' && beforeClick.media.prepareCalls >= 1,
    { lastGrant: beforeClick.media.lastGrant, prepareCalls: beforeClick.media.prepareCalls },
  );
  await shot(page, 'round-10-mock-assets-1600.png');

  // detail panel: poster only until clicked
  await page.locator('.asset-card', { hasText: '示例短片' }).click();
  await page.waitForSelector('.detail-preview [data-video-poster]');
  const detailBefore = await videoState(page);
  check('asset detail starts on the poster with no video element', detailBefore.videos === 0 && detailBefore.players[0]?.state === 'poster', detailBefore);

  await page.click('.detail-preview [data-video-poster]');
  await page.waitForSelector('.detail-preview [data-video-el]', { timeout: 10000 });
  await page.waitForFunction(() => {
    const v = document.querySelector('.detail-preview video');
    return !!v && (v.currentTime > 0.15 || v.ended);
  }, null, { timeout: 8000 });
  const playing = await page.evaluate(() => {
    const el = document.querySelector('.detail-preview [data-video-player]');
    const v = document.querySelector('.detail-preview video');
    return {
      state: el?.getAttribute('data-video-state'),
      variant: el?.getAttribute('data-video-variant'),
      paused: el?.getAttribute('data-video-paused'),
      time: v?.currentTime ?? 0,
      duration: v?.duration ?? 0,
      videos: document.querySelectorAll('video').length,
      timeText: document.querySelector('.detail-preview [data-video-time]')?.textContent?.trim(),
      lastGrant: window.__storydeskMockMedia.lastGrant,
    };
  });
  check(
    'clicking the poster loads and plays the clip in the detail player',
    playing.state === 'playing' && playing.variant === 'original' && playing.videos === 1 && playing.time > 0.1 && playing.lastGrant?.variant === 'original',
    playing,
  );
  await shot(page, 'round-10-mock-playing-1600.png');

  // drag the progress bar with real pointer input (paused so the position stays put)
  await page.locator('.detail-preview [data-video-toggle]').click();
  await page.waitForFunction(() => document.querySelector('.detail-preview video')?.paused === true, null, { timeout: 5000 });
  const seek = page.locator('.detail-preview [data-video-seek]');
  const box = await seek.boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const sought = await page.evaluate(() => {
    const v = document.querySelector('.detail-preview video');
    const range = document.querySelector('.detail-preview [data-video-seek]');
    return { currentTime: v?.currentTime ?? 0, duration: v?.duration ?? 0, rangeValue: Number(range?.value ?? 0), paused: v?.paused };
  });
  check(
    'dragging the progress bar seeks the paused clip to the middle',
    sought.paused === true && sought.currentTime > sought.duration * 0.35 && sought.currentTime < sought.duration * 0.75 && Math.abs(sought.rangeValue - sought.currentTime) < 0.3,
    sought,
  );

  // resume, then put the clip on the canvas and test switching shots
  await page.locator('.detail-preview [data-video-toggle]').click();
  await page.waitForFunction(() => document.querySelector('.detail-preview video')?.paused === false, null, { timeout: 5000 });
  await page.locator('.detail-preview').locator('xpath=ancestor::div[contains(@class,"card")][1]').locator('button:has-text("放到画布")').click();
  await page.waitForSelector('.node .asset-preview.is-video', { timeout: 10000 });
  await page.waitForTimeout(200);
  const afterPlace = await videoState(page);
  check('placing on the canvas switches to the canvas and unmounts the detail video', afterPlace.videos === 0 && afterPlace.players.some((p) => p.state === 'poster'), afterPlace);
  // detail view unmounted: the canvas node is on its poster
  await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 6000 });
  const nodePoster = await page.locator('.node .asset-preview.is-video [data-video-poster]').count();
  await page.locator('.node .asset-preview.is-video [data-video-poster]').click();
  await page.waitForSelector('.node .asset-preview.is-video [data-video-el]', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('video').length === 1, null, { timeout: 5000 });
  // wait until it is actually playing (or loop-ended)
  await page.waitForFunction(() => {
    const v = document.querySelector('.node video');
    return !!v && (v.currentTime > 0.1 || v.ended);
  }, null, { timeout: 6000 });
  const nodePlaying = await videoState(page);
  check('canvas asset node plays inline in the full-page canvas', nodePoster === 1 && nodePlaying.videos === 1 && nodePlaying.players.some((p) => p.state === 'playing'), { nodePoster, ...nodePlaying });
  await shot(page, 'round-10-mock-canvas-playing-1600.png');

  // switch shot: the playing video pauses, unloads and releases memory; returning does not auto-play
  const shotRows = await page.locator('.shot-row').count();
  await clickShot(page, '1-2');
  await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 6000 });
  const afterSwitch = await page.evaluate(() => ({
    videos: document.querySelectorAll('video').length,
    state: document.querySelector('.asset-preview.is-video [data-video-player]')?.getAttribute('data-video-state'),
    selected: document.querySelector('.shot-row.is-selected')?.getAttribute('data-shot-no') ?? document.querySelector('.shot-panel')?.getAttribute('data-shot-panel-no'),
  }));
  check('switching shots stops and unloads the video (back to poster)', shotRows > 1 && afterSwitch.videos === 0 && afterSwitch.state === 'poster', { shotRows, ...afterSwitch });

  // return to the first shot, play/switch 3 rounds: never more than one <video>, always back to 0
  let maxVideos = 0;
  for (let i = 0; i < 3; i++) {
    const row = i % 2 === 0 ? '1-2' : '1-1';
    await clickShot(page, row);
    await page.waitForTimeout(100);
    maxVideos = Math.max(maxVideos, await page.locator('video').count());
    if (i < 2) {
      await page.locator('.node .asset-preview.is-video [data-video-poster]').click();
      await page.waitForSelector('.node .asset-preview.is-video [data-video-el]', { timeout: 8000 });
      maxVideos = Math.max(maxVideos, await page.locator('video').count());
      const next = i === 0 ? '1-1' : '1-2';
      await clickShot(page, next);
      await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 6000 });
    }
  }
  const afterRounds = await page.evaluate(() => ({
    videos: document.querySelectorAll('video').length,
    state: document.querySelector('.asset-preview.is-video [data-video-player]')?.getAttribute('data-video-state'),
    players: document.querySelectorAll('[data-video-player]').length,
    cardsPoster: document.querySelectorAll('.asset-video-poster').length,
  }));
  check('repeated play → switch shot → return keeps at most one video and ends on the poster', maxVideos <= 1 && afterRounds.videos === 0 && afterRounds.state === 'poster', { maxVideos, ...afterRounds });

  // single-active: two players are present on the canvas only after clicking; play one, then the
  // asset detail player cannot coexist with it because switching views unmounts. Verified above.
  // dark + narrow visuals
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await page.waitForTimeout(150);
  await page.locator('.node .asset-preview.is-video [data-video-poster]').click();
  await page.waitForSelector('.node .asset-preview.is-video [data-video-el]', { timeout: 8000 });
  await shot(page, 'round-10-mock-canvas-dark-1600.png');
  await clickShot(page, '1-1');
  await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 5000 });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await page.setViewportSize({ width: 420, height: 900 });
  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('.asset-card');
  await page.waitForSelector('.asset-video-poster img', { timeout: 8000 });
  const narrow = await page.evaluate(() => ({
    docW: document.documentElement.scrollWidth,
    winW: window.innerWidth,
    bodyW: document.body.scrollWidth,
  }));
  await shot(page, 'round-10-mock-narrow-420.png');
  check('narrow 420 layout has no horizontal overflow', narrow.docW <= narrow.winW + 1 && narrow.bodyW <= narrow.winW + 1, narrow);
  await ctx.close();

  // ---------------------------------------------------------------------------------------------
  // 2. preview failure: 原片已保存 / 预览失败, rebuild, then plays
  // ---------------------------------------------------------------------------------------------
  const { ctx: ctx2, page: page2 } = await newPage(`${base}/?mock=1&env=connected&models=video&media=fail`);
  await page2.click('.dock-btn[title="素材"]');
  await page2.waitForSelector('.asset-card');
  await page2.waitForSelector('[data-video-card-failed]', { timeout: 10000 });
  const cardFail = await page2.evaluate(() => ({
    text: document.querySelector('[data-video-card-failed]')?.textContent?.trim() ?? '',
    videos: document.querySelectorAll('video').length,
    posterImgs: document.querySelectorAll('.asset-video-poster img').length,
  }));
  check('failed poster keeps the card poster-only and says 预览失败 · 原片已保存', cardFail.text.includes('原片已保存') && cardFail.text.includes('预览失败') && cardFail.videos === 0, cardFail);

  await page2.locator('.asset-card', { hasText: '示例短片' }).click();
  await page2.waitForSelector('[data-video-poster-error]');
  const posterNote = (await page2.locator('[data-video-poster-error]').textContent()) ?? '';
  check('detail poster note separates 原片已保存 from 预览失败 and offers 重建预览', posterNote.includes('原片已保存') && posterNote.includes('预览失败') && (await page2.locator('[data-video-rebuild-poster]').count()) === 1, { posterNote });
  await page2.click('.detail-preview [data-video-poster]');
  await page2.waitForSelector('[data-video-error]', { timeout: 10000 });
  const errState = await page2.evaluate(() => ({
    title: document.querySelector('[data-video-error-title]')?.textContent?.trim() ?? '',
    detail: document.querySelector('[data-video-error-detail]')?.textContent?.trim() ?? '',
    code: document.querySelector('[data-video-error]')?.getAttribute('data-video-error-code') ?? '',
    rebuild: document.querySelectorAll('[data-video-rebuild]').length,
    original: document.querySelectorAll('[data-video-original]').length,
    videos: document.querySelectorAll('video').length,
  }));
  check(
    'playback failure says 原片已保存，预览失败 with 重建预览 + 打开原片 (never claims the original is gone)',
    errState.title === '原片已保存，预览失败' && errState.rebuild === 1 && errState.original === 1 && errState.videos === 0 && !errState.title.includes('丢失'),
    errState,
  );
  await shot(page2, 'round-10-mock-error-1600.png');

  // rebuild while still broken → stays failed, no fake success
  await page2.click('[data-video-rebuild]');
  await page2.waitForFunction(() => document.querySelector('[data-video-state="error"]') && window.__storydeskMockMedia.rebuildCalls >= 1, null, { timeout: 8000 });
  const stillBad = await page2.evaluate(() => ({
    state: document.querySelector('[data-video-player]')?.getAttribute('data-video-state'),
    title: document.querySelector('[data-video-error-title]')?.textContent?.trim(),
    rebuildCalls: window.__storydeskMockMedia.rebuildCalls,
  }));
  check('rebuilding while decoding still fails stays in the error state', stillBad.state === 'error' && stillBad.title === '原片已保存，预览失败' && stillBad.rebuildCalls >= 1, stillBad);

  // fix the simulated decoder, rebuild → plays again
  await page2.evaluate(() => {
    window.__storydeskMockMedia.fail = false;
  });
  await page2.click('[data-video-rebuild]');
  await page2.waitForSelector('.detail-preview [data-video-el]', { timeout: 10000 });
  await page2.waitForFunction(() => {
    const v = document.querySelector('.detail-preview video');
    return !!v && (v.currentTime > 0.1 || v.ended);
  }, null, { timeout: 8000 });
  const recovered = await page2.evaluate(() => ({
    state: document.querySelector('[data-video-player]')?.getAttribute('data-video-state'),
    videos: document.querySelectorAll('video').length,
    rebuildCalls: window.__storydeskMockMedia.rebuildCalls,
    prepareCalls: window.__storydeskMockMedia.prepareCalls,
  }));
  check('重建预览 regenerates poster/proxy and resumes playback', recovered.state === 'playing' && recovered.videos === 1 && recovered.rebuildCalls >= 2, recovered);
  await page2.waitForTimeout(350);
  await shot(page2, 'round-10-mock-rebuilt-1600.png');
  await ctx2.close();

  check('console is clean across both runs', errors.length === 0, { errors: errors.slice(0, 8) });
} finally {
  await browser.close();
  server.close();
}

const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
