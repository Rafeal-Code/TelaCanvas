// Round 09 end-to-end check: 把「模型齐了」和「这镜能跑」分开 (browser preview ?mock=1).
// Proves: returning to a shot runs a read-only six-part preflight (文件 / 角色 / 时长 / 画幅 / 模型 /
// 显存); a shot without a first frame highlights 缺首帧，选择图片 and the button opens the picker;
// adding a first frame re-checks and turns it ready; the mock VRAM switch trips 显存紧张 and suggests a
// lower resolution; the suggestion only opens a dialog with an old → new diff and applies only after
// 应用; local prefs persist on this machine (reload) and never change the project's duration / aspect;
// no generation, download or Studio setting change ever happens; reverting shows the diff again;
// model-missing state points to the model plan without downloading; dark / narrow 420 / keyboard;
// the console hint note (使用自配 API / ZCode 对话) uses the full width; console clean.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-preflight.mjs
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
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const shotsDir = join(root, 'dev', 'shots');
await mkdir(shotsDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const newContext = async (viewport = { width: 1600, height: 1200 }) => {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('storydesk:canvas-hint-v2', '1');
      localStorage.removeItem('storydesk:board-mode:v1');
      localStorage.removeItem('storydesk:canvas-prefs:v1');
    } catch {
      /* opaque origin */
    }
  });
  return ctx;
};
const ctx = await newContext();
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.setDefaultTimeout(15000);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });
const scrollPfTop = (p = page) =>
  p.evaluate(() => {
    const el = document.querySelector('[data-preflight]');
    const sc = document.querySelector('.shot-panel-body');
    if (!el || !sc) return;
    const top = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 10;
    sc.scrollTop = Math.max(0, top);
  });

const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

const pfSnap = (p = page) =>
  p.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const el = document.querySelector('[data-preflight]');
    const checks = [...(el?.querySelectorAll('[data-preflight-check]') ?? [])].map((li) => ({
      id: li.getAttribute('data-preflight-check') ?? '',
      state: li.getAttribute('data-check-state') ?? '',
      short: li.querySelector('[data-check-short]')?.getAttribute('data-check-short') ?? '',
      msg: norm(li.querySelector('[data-check-message]')?.textContent ?? ''),
      detail: norm(li.querySelector('[data-check-detail]')?.textContent ?? ''),
      next: li.getAttribute('data-check-next') === '1',
      rowAction: li.querySelector('[data-preflight-row-action]')?.getAttribute('data-preflight-row-action') ?? '',
      hasRowAction: !!li.querySelector('[data-preflight-row-action]'),
    }));
    const nextBtn = el?.querySelector('[data-preflight-next-action]');
    return {
      exists: !!el,
      ready: el?.getAttribute('data-preflight-ready') ?? null,
      sim: el?.getAttribute('data-preflight-sim') ?? null,
      badge: norm(el?.querySelector('[data-preflight-badge]')?.textContent ?? ''),
      headline: norm(el?.querySelector('[data-preflight-headline]')?.textContent ?? ''),
      nextTitle: norm(el?.querySelector('[data-preflight-next-title]')?.textContent ?? ''),
      nextDetail: norm(el?.querySelector('[data-preflight-next-detail]')?.textContent ?? ''),
      nextAction: nextBtn?.getAttribute('data-preflight-next-action') ?? '',
      nextActionText: norm(nextBtn?.textContent ?? ''),
      checks,
      prefsValue: norm(el?.querySelector('[data-prefs-value]')?.textContent ?? ''),
      actual: norm(el?.querySelector('[data-preflight-actual]')?.textContent ?? ''),
      hasSim: !!el?.querySelector('[data-preflight-sim-vram]'),
      simChecked: !!el?.querySelector('[data-preflight-sim-vram]')?.checked,
      lastChange: [...(el?.querySelectorAll('[data-prefs-last-change] [data-prefs-diff-row]') ?? [])].map((r) => ({
        field: r.getAttribute('data-prefs-diff-row') ?? '',
        old: norm(r.querySelector('[data-diff-old]')?.textContent ?? ''),
        new: norm(r.querySelector('[data-diff-new]')?.textContent ?? ''),
      })),
      hasRevert: !!el?.querySelector('[data-prefs-revert]'),
      panelNo: document.querySelector('.shot-panel')?.getAttribute('data-shot-panel-no') ?? '',
      shotId: document.querySelector('.shot-panel')?.getAttribute('data-shot-panel') ?? '',
      durationText: norm(document.querySelector('.shot-panel .shot-facts .shot-fact:nth-child(2) b')?.textContent ?? ''),
      envOpen: !!document.querySelector('.view-env'),
    };
  });
const c = (snap, id) => snap.checks.find((x) => x.id === id) ?? null;
const mirror = (p = page) => p.evaluate(() => structuredClone(globalThis.__storydeskMockPrefs ?? null));
const modelsMirror = (p = page) => p.evaluate(() => structuredClone(globalThis.__storydeskMockModels ?? null));

const dialogSnap = (p = page) =>
  p.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const d = document.querySelector('[data-prefs-dialog]');
    const modal = document.querySelector('.modal');
    const body = document.querySelector('.modal-body');
    const applyBtn = d?.querySelector('[data-prefs-apply]');
    return {
      open: !!d,
      title: norm(modal?.querySelector('.modal-head h2')?.textContent ?? ''),
      suggest: norm(d?.querySelector('[data-prefs-suggest]')?.textContent ?? ''),
      selectedMp: d?.querySelector('[data-prefs-mp][aria-checked="true"]')?.getAttribute('data-prefs-mp') ?? '',
      selectedAudio: d?.querySelector('[data-prefs-audio][aria-checked="true"]')?.getAttribute('data-prefs-audio') ?? '',
      suggestedTag: d?.querySelector('.prefs-opt-tag')?.parentElement?.getAttribute('data-prefs-mp') ?? '',
      diffCount: Number(d?.querySelector('[data-prefs-diff]')?.getAttribute('data-diff-count') ?? -1),
      diffs: [...(d?.querySelectorAll('[data-prefs-diff] [data-prefs-diff-row]') ?? [])].map((r) => ({
        field: r.getAttribute('data-prefs-diff-row') ?? '',
        old: norm(r.querySelector('[data-diff-old]')?.textContent ?? ''),
        new: norm(r.querySelector('[data-diff-new]')?.textContent ?? ''),
      })),
      applyDisabled: applyBtn ? applyBtn.disabled : null,
      overflowX: body ? body.scrollWidth - body.clientWidth : null,
      text: norm(d?.textContent ?? '').slice(0, 200),
    };
  });

const openShot = async (p, no) => {
  await p.locator(`.shot-row[data-shot-no="${no}"]`).first().click();
  await p.waitForSelector(`.shot-panel[data-shot-panel-no="${no}"]`, { timeout: 8000 });
  await p.waitForSelector('[data-preflight][data-preflight-ready]', { timeout: 12000 });
  await p.waitForTimeout(150);
};

// ---------------------------------------------------------------------------
// 1. connected + video models installed, shot 1-2 has no first frame
// ---------------------------------------------------------------------------
await page.goto(`${base}/?mock=1&env=connected&models=video`, { waitUntil: 'load' });
await page.waitForSelector('.shot-row', { timeout: 15000 });
await page.waitForTimeout(500);
await openShot(page, '1-2');
const s1 = await pfSnap();
check(
  '1-2 无首帧: seven checks (incl. refs), files 待处理 highlighted as 缺首帧，选择图片, model & VRAM okay',
  s1.ready === 'false' &&
    s1.headline === '还不能跑：缺首帧' &&
    s1.nextTitle === '缺首帧，选择图片' &&
    s1.nextAction === 'select-frame' &&
    s1.nextActionText === '选择图片' &&
    s1.checks.length === 7 &&
    s1.checks.map((x) => x.id).join(',') === 'files,refs,characters,duration,aspect,model,vram' &&
    c(s1, 'refs').state === 'ok' &&
    c(s1, 'files').state === 'fix' &&
    c(s1, 'files').short === '缺首帧' &&
    c(s1, 'files').next === true &&
    c(s1, 'files').hasRowAction === false &&
    c(s1, 'model').state === 'ok' &&
    /FL2VA/.test(c(s1, 'model').msg) &&
    c(s1, 'vram').state === 'ok' &&
    c(s1, 'duration').state === 'ok' &&
    c(s1, 'aspect').state === 'ok' &&
    c(s1, 'characters').state === 'ok' &&
    /0\.98 MP · 1312×736/.test(s1.prefsValue) &&
    s1.hasSim === true &&
    s1.simChecked === false &&
    s1.panelNo === '1-2' &&
    s1.envOpen === false,
  {
    headline: s1.headline,
    nextTitle: s1.nextTitle,
    checks: s1.checks.map((x) => `${x.id}:${x.state}`),
    prefs: s1.prefsValue,
    actual: s1.actual,
  },
);
const m1 = await mirror();
check('preflight is read-only: it was called, nothing generated, no prefs saved yet', m1.preflightCalls >= 1 && m1.generateCalls === 0 && m1.prefsSaves === 0 && m1.lastPreflightShot === s1.shotId, m1);
await scrollPfTop();
await page.waitForTimeout(120);
await shot('round-09-ready-no-frame-1600.png');

// ---------------------------------------------------------------------------
// 2. next step 选择图片 opens the picker; picking a frame re-checks to ready
// ---------------------------------------------------------------------------
await page.click('[data-preflight-next-action="select-frame"]');
await page.waitForSelector('.pop .menu-item', { timeout: 8000 });
const pickLabels = await page.locator('.pop .menu-item').allInnerTexts();
await page.locator('.pop .menu-item').first().click();
await page.waitForSelector('[data-preflight-check="files"][data-check-state="ok"]', { timeout: 10000 });
await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 10000 });
await page.waitForTimeout(250);
const s2 = await pfSnap();
check(
  '添加首帧后: re-check passes (files ok, ready true, 预检通过), no generation started',
  pickLabels.some((t) => t.includes('雨夜灯塔 · 示例首帧')) &&
    s2.ready === 'true' &&
    s2.headline === '可以跑：预检通过' &&
    c(s2, 'files').state === 'ok' &&
    /雨夜灯塔 · 示例首帧/.test(c(s2, 'files').msg) &&
    /不会启动任务/.test(s2.nextDetail) &&
    s2.nextAction === '' &&
    s2.durationText === '5 秒' &&
    s2.prefsValue === s1.prefsValue,
  { pickLabels, headline: s2.headline, files: c(s2, 'files'), nextTitle: s2.nextTitle, duration: s2.durationText },
);
const m2 = await mirror();
check('after adding the frame: still no prefs change and no generation', m2.prefsSaves === 0 && m2.generateCalls === 0, m2);
await scrollPfTop();
await page.waitForTimeout(120);
await shot('round-09-ready-after-frame-1600.png');

// ---------------------------------------------------------------------------
// 3. mock VRAM switch → 显存紧张 suggests a lower resolution
// ---------------------------------------------------------------------------
await page.click('[data-preflight-sim-vram]');
await page.waitForSelector('[data-preflight-check="vram"][data-check-state="fix"]', { timeout: 10000 });
await page.waitForFunction(() => document.querySelector('[data-preflight]')?.getAttribute('data-preflight-ready') === 'false', null, { timeout: 8000 });
await page.waitForTimeout(200);
const s3 = await pfSnap();
check(
  '模拟显存冲突: VRAM 待处理 with 显存紧张，查看建议分辨率 and old → new tiers, nothing changed silently',
  s3.ready === 'false' &&
    s3.headline === '还不能跑：显存紧张' &&
    s3.nextTitle === '显存紧张，查看建议分辨率' &&
    s3.nextAction === 'open-resolution' &&
    s3.nextActionText === '查看建议分辨率' &&
    c(s3, 'vram').state === 'fix' &&
    c(s3, 'vram').short === '显存紧张' &&
    /0\.98 MP · 1312×736/.test(c(s3, 'vram').msg) &&
    /0\.7 MP · 1120×640/.test(c(s3, 'vram').msg) &&
    c(s3, 'files').state === 'ok' &&
    c(s3, 'model').state === 'ok' &&
    s3.durationText === '5 秒' &&
    s3.prefsValue === '0.98 MP · 1312×736 · 生成音轨',
  { headline: s3.headline, nextTitle: s3.nextTitle, vram: c(s3, 'vram'), prefs: s3.prefsValue },
);
const m3 = await mirror();
check('VRAM tight: prefs and project untouched, generation still 0', m3.prefsSaves === 0 && m3.generateCalls === 0 && m3.lastPrefs.videoMp === '0.98', m3);
await scrollPfTop();
await page.waitForTimeout(120);
await shot('round-09-vram-tight-1600.png');

// ---------------------------------------------------------------------------
// 4. 查看建议分辨率 opens the prefs dialog preloaded with the suggestion + diff; Esc cancels
// ---------------------------------------------------------------------------
await page.click('[data-preflight-next-action="open-resolution"]');
await page.waitForSelector('[data-prefs-dialog]', { timeout: 8000 });
await page.waitForTimeout(200);
const d1 = await dialogSnap();
check(
  '建议分辨率对话框: suggested tier preselected, old → new diff shown, footer stays inside the modal',
  d1.open &&
    /本机偏好/.test(d1.title) &&
    /显存紧张/.test(d1.suggest) &&
    d1.selectedMp === '0.7' &&
    d1.selectedAudio === 'generate' &&
    d1.suggestedTag === '0.7' &&
    d1.diffCount === 1 &&
    d1.diffs[0].field === 'resolution' &&
    d1.diffs[0].old === '0.98 MP · 1312×736' &&
    d1.diffs[0].new === '0.7 MP · 1120×640' &&
    d1.applyDisabled === false &&
    (d1.overflowX ?? 1) <= 1,
  d1,
);
await shot('round-09-prefs-suggest-1600.png');
await page.keyboard.press('Escape');
await page.waitForSelector('[data-prefs-dialog]', { state: 'detached', timeout: 5000 });
const afterEsc = await pfSnap();
const mEsc = await mirror();
check('Esc closes the dialog without applying: prefs stay 0.98, still VRAM 待处理', afterEsc.prefsValue === '0.98 MP · 1312×736 · 生成音轨' && afterEsc.ready === 'false' && mEsc.prefsSaves === 0 && mEsc.lastPrefs.videoMp === '0.98', { prefs: afterEsc.prefsValue, saves: mEsc.prefsSaves });

// ---------------------------------------------------------------------------
// 5. open via 修改, change both resolution and sound → two diff rows → apply
// ---------------------------------------------------------------------------
await page.click('[data-prefs-open]');
await page.waitForSelector('[data-prefs-dialog]', { timeout: 8000 });
await page.click('[data-prefs-mp="0.7"]');
await page.click('[data-prefs-audio="none"]');
await page.waitForTimeout(150);
const d2 = await dialogSnap();
check(
  '修改本机偏好: choosing 0.7 MP + 静音 shows both diffs before applying',
  d2.selectedMp === '0.7' &&
    d2.selectedAudio === 'none' &&
    d2.diffCount === 2 &&
    d2.diffs.some((r) => r.field === 'resolution' && r.old === '0.98 MP · 1312×736' && r.new === '0.7 MP · 1120×640') &&
    d2.diffs.some((r) => r.field === 'audio' && r.old === '生成音轨' && r.new === '静音') &&
    !d2.suggest,
  d2,
);
await shot('round-09-prefs-diff-1600.png');
await page.click('[data-prefs-apply]');
await page.waitForSelector('[data-prefs-dialog]', { state: 'detached', timeout: 8000 });
await page.waitForSelector('[data-preflight-check="vram"][data-check-state="ok"]', { timeout: 10000 });
await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 10000 });
await page.waitForTimeout(250);
const s5 = await pfSnap();
const m5 = await mirror();
check(
  '应用后: prefs saved locally, preflight passes at 0.7 MP on the simulated 6 GB card, diff note shown, project duration unchanged',
  s5.ready === 'true' &&
    s5.prefsValue === '0.7 MP · 1120×640 · 静音' &&
    s5.lastChange.length === 2 &&
    s5.lastChange.some((r) => r.field === 'resolution' && r.old === '0.98 MP · 1312×736' && r.new === '0.7 MP · 1120×640') &&
    s5.lastChange.some((r) => r.field === 'audio' && r.old === '生成音轨' && r.new === '静音') &&
    s5.hasRevert === true &&
    s5.durationText === '5 秒' &&
    m5.prefsSaves >= 1 &&
    m5.lastPrefs.videoMp === '0.7' &&
    m5.lastPrefs.audioMode === 'none' &&
    m5.generateCalls === 0,
  { headline: s5.headline, prefs: s5.prefsValue, lastChange: s5.lastChange, mirror: m5 },
);
await scrollPfTop();
await page.waitForTimeout(120);
await shot('round-09-after-prefs-1600.png');

// ---------------------------------------------------------------------------
// 6. 改回 restores the previous prefs (old → new disappears, VRAM trips again)
// ---------------------------------------------------------------------------
await page.click('[data-prefs-revert]');
await page.waitForSelector('[data-preflight-check="vram"][data-check-state="fix"]', { timeout: 10000 });
await page.waitForTimeout(250);
const s6 = await pfSnap();
check('改回: prefs return to 0.98 + 生成音轨, diff note clears, VRAM 待处理 again', s6.prefsValue === '0.98 MP · 1312×736 · 生成音轨' && s6.lastChange.length === 0 && s6.ready === 'false' && s6.nextTitle === '显存紧张，查看建议分辨率', { prefs: s6.prefsValue, lastChange: s6.lastChange, headline: s6.headline });

// apply again for the reload persistence check
await page.click('[data-prefs-open]');
await page.waitForSelector('[data-prefs-dialog]', { timeout: 8000 });
await page.click('[data-prefs-mp="0.7"]');
await page.click('[data-prefs-audio="none"]');
await page.click('[data-prefs-apply]');
await page.waitForSelector('[data-prefs-dialog]', { state: 'detached', timeout: 8000 });
await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 10000 });
await page.waitForTimeout(200);

// ---------------------------------------------------------------------------
// 7. reload: local prefs survive; mock project itself is in memory (so 1-2 has no frame again)
// ---------------------------------------------------------------------------
await page.reload({ waitUntil: 'load' });
await page.waitForSelector('.shot-row', { timeout: 15000 });
await page.waitForTimeout(400);
await openShot(page, '1-2');
const s7 = await pfSnap();
check(
  '刷新后: local prefs restored (0.7 MP · 静音) from this machine; shot needs a frame again (mock project not saved)',
  s7.prefsValue === '0.7 MP · 1120×640 · 静音' &&
    s7.ready === 'false' &&
    s7.nextTitle === '缺首帧，选择图片' &&
    s7.simChecked === false &&
    c(s7, 'files').state === 'fix' &&
    s7.hasSim === true,
  { prefs: s7.prefsValue, headline: s7.headline },
);

// ---------------------------------------------------------------------------
// 8. model-missing state (fresh mock, video models not installed) points to the model plan
// ---------------------------------------------------------------------------
const ctx2 = await newContext();
const page2 = await ctx2.newPage();
const errors2 = [];
page2.on('console', (m) => m.type() === 'error' && errors2.push(m.text().slice(0, 200)));
page2.on('pageerror', (e) => errors2.push(`pageerror: ${e.message.slice(0, 200)}`));
page2.setDefaultTimeout(15000);
await page2.goto(`${base}/?mock=1&env=connected`, { waitUntil: 'load' });
await page2.waitForSelector('.shot-row', { timeout: 15000 });
await page2.waitForTimeout(400);
await openShot(page2, '1-1');
const s8 = await pfSnap(page2);
check(
  '模型未装: model check is 待处理 with 还缺 6 个模型文件 and 去模型方案',
  s8.ready === 'false' &&
    c(s8, 'model').state === 'fix' &&
    c(s8, 'model').short === '模型未齐' &&
    /还缺 6 个模型文件/.test(c(s8, 'model').msg) &&
    c(s8, 'model').hasRowAction === false &&
    c(s8, 'model').next === true &&
    /模型未齐/.test(s8.headline) &&
    s8.nextAction === 'open-model-plan' &&
    /去模型方案/.test(s8.nextActionText),
  { headline: s8.headline, model: c(s8, 'model'), nextTitle: s8.nextTitle },
);
await page2.screenshot({ path: join(shotsDir, 'round-09-model-missing-1600.png') });
const mm = await modelsMirror(page2);
await page2.click('[data-preflight-next-action="open-model-plan"]');
await page2.waitForSelector('.view-env [data-env-state="connected"]', { timeout: 10000 });
const mmAfter = await modelsMirror(page2);
const mPrefs2 = await mirror(page2);
check(
  '去模型方案 opens 环境与模型 read-only: no download, no Studio settings write, no generation',
  mm.downloadCalls === 0 && mmAfter.downloadCalls === 0 && mmAfter.settingsWrites === 0 && mPrefs2.generateCalls === 0 && mPrefs2.preflightCalls >= 1,
  { before: mm.downloadCalls, after: mmAfter.downloadCalls, settingsWrites: mmAfter.settingsWrites },
);

// ---------------------------------------------------------------------------
// 9. console hint layout regression (使用自配 API / ZCode 对话 note uses the full width)
// ---------------------------------------------------------------------------
await page2.goto(`${base}/?mock=1&env=connected`, { waitUntil: 'load' });
await page2.waitForSelector('.shot-row', { timeout: 15000 });
await page2.locator('.dock-btn', { hasText: '剧本' }).first().click();
await page2.waitForTimeout(400);
await page2.locator('.dock-btn.is-ai').first().click();
await page2.waitForSelector('.modal .console-self-api', { timeout: 8000 });
await page2.waitForTimeout(200);
const consoleBox = await page2.evaluate(() => {
  const box = document.querySelector('.modal .console-self-api');
  const badge = box?.querySelector('.console-badge');
  const cs = box ? getComputedStyle(box) : null;
  const r = box?.getBoundingClientRect();
  const br = badge?.getBoundingClientRect();
  const modal = document.querySelector('.modal');
  const mr = modal?.getBoundingClientRect();
  const text = box?.textContent ?? '';
  return {
    display: cs?.display,
    w: Math.round(r?.width ?? 0),
    h: Math.round(r?.height ?? 0),
    modalW: Math.round(mr?.width ?? 0),
    badgeH: Math.round(br?.height ?? 0),
    badgeRight: Math.round(br?.right ?? 0),
    boxRight: Math.round(r?.right ?? 0),
    overflowX: box ? box.scrollWidth - box.clientWidth : null,
    text,
  };
});
await page2.screenshot({ path: join(shotsDir, 'round-09-console-fixed-1600.png') });
check(
  'console hint note: full-width block with inline badge (not a squeezed column beside the pill)',
  consoleBox.display === 'block' &&
    consoleBox.w > consoleBox.modalW * 0.7 &&
    consoleBox.h <= 60 &&
    consoleBox.badgeH === 18 &&
    consoleBox.badgeRight < consoleBox.boxRight &&
    (consoleBox.overflowX ?? 1) <= 1 &&
    /ZCode 对话/.test(consoleBox.text),
  consoleBox,
);
await page2.click('.modal [data-ai-mode="custom"]');
await page2.waitForSelector('.modal .console-badge:has-text("使用自配 API")', { timeout: 5000 });
const consoleCustom = await page2.evaluate(() => {
  const box = document.querySelector('.modal .console-self-api');
  const r = box?.getBoundingClientRect();
  return { h: Math.round(r?.height ?? 0), overflowX: box ? box.scrollWidth - box.clientWidth : null, text: (box?.textContent ?? '').replace(/\s+/g, ' ') };
});
await page2.screenshot({ path: join(shotsDir, 'round-09-console-custom-1600.png') });
check('使用自配 API note: same full-width note, no overflow', consoleCustom.h <= 120 && (consoleCustom.overflowX ?? 1) <= 1 && /使用自配 API/.test(consoleCustom.text) && /设置 → AI 服务/.test(consoleCustom.text), consoleCustom);
await ctx2.close();

// ---------------------------------------------------------------------------
// 10. dark + narrow 420 screenshots & no horizontal overflow
// ---------------------------------------------------------------------------
await page.click('[data-prefs-open]');
await page.waitForSelector('[data-prefs-dialog]', { timeout: 8000 });
await page.keyboard.press('Escape');
await page.waitForSelector('[data-prefs-dialog]', { state: 'detached', timeout: 5000 });
await page.emulateMedia({ colorScheme: 'dark' });
await page.waitForTimeout(250);
const darkBg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-preflight]') ?? document.body).backgroundColor);
await page.screenshot({ path: join(shotsDir, 'round-09-dark-1600.png') });
check('dark mode: preflight card renders with a dark surface', /^rgb/.test(darkBg) && darkBg !== 'rgb(255, 255, 255)', { darkBg });
await page.emulateMedia({ colorScheme: 'light' });

await page.setViewportSize({ width: 420, height: 900 });
await page.waitForTimeout(350);
const narrow = await page.evaluate(() => {
  const pf = document.querySelector('[data-preflight]');
  const panel = document.querySelector('.shot-panel');
  const body = panel?.querySelector('.shot-panel-body');
  const r = pf?.getBoundingClientRect();
  const pr = panel?.getBoundingClientRect();
  const next = pf?.querySelector('[data-preflight-next-action]');
  const nr = next?.getBoundingClientRect();
  return {
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panelOverflow: body ? body.scrollWidth - body.clientWidth : null,
    pfOverflow: pf ? pf.scrollWidth - pf.clientWidth : null,
    pfW: Math.round(r?.width ?? 0),
    panelW: Math.round(pr?.width ?? 0),
    btnInside: nr ? nr.left >= (pr?.left ?? 0) - 1 && nr.right <= (pr?.right ?? 0) + 1 : null,
    checks: document.querySelectorAll('[data-preflight-check]').length,
  };
});
check('narrow 420: preflight fits without horizontal scroll, action stays inside the panel', (narrow.docOverflow ?? 1) <= 1 && (narrow.panelOverflow ?? 1) <= 1 && (narrow.pfOverflow ?? 1) <= 1 && narrow.btnInside === true && narrow.checks === 7, narrow);
await page.screenshot({ path: join(shotsDir, 'round-09-narrow-420.png') });
await page.setViewportSize({ width: 1600, height: 1200 });

check('console is clean', errors.length === 0 && errors2.length === 0, { errors: errors.slice(0, 5), errors2: errors2.slice(0, 5) });

await browser.close();
server.close();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
