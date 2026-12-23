// Direct-reference assets browser check (real server + temp project + headless Edge).
// 1) 素材库「引用文件或文件夹」 dialog: paste a file path + a folder path → linked assets recorded
//    in place, no files copied into the project's assets/ folder; unsupported explicit path shows
//    an inline error and keeps the dialog open.
// 2) Linked cards show 引用 badge, image previews load through /media (no service key in src),
//    detail shows the original path; copy-on-demand creates a project copy and drops the link.
// 3) Removing a linked asset only drops the reference; the original file stays on disk.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-linked-assets.mjs
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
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

const base = mkdtempSync(join(tmpdir(), 'storydesk-linked-e2e-'));
const extDir = join(base, 'external');
const folder = join(extDir, 'folder');
mkdirSync(folder, { recursive: true });
const makePng = (dest, color) => {
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:d=0.1`, '-frames:v', '1', dest], { stdio: 'pipe' });
  return dest;
};
const img = makePng(join(extDir, 'external-ref.png'), 'teal');
const folderImg = makePng(join(folder, 'folder-ref.png'), 'orange');
const txt = join(folder, 'notes.txt');
writeFileSync(txt, '直接引用的文本素材');
const unsupported = join(extDir, 'ignored.xyz');
writeFileSync(unsupported, 'not supported');

let server;
let browser;
let ok = false;
try {
  server = spawn(process.execPath, [join(root, 'dist', 'server.mjs'), '--web=0'], {
    env: { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  const panelUrl = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start: ${serverLog.slice(-400)}`)), 15000);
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
  const created = await rpc('projects.create', { name: 'linked-assets-test', title: '直接引用素材测试' });
  if (!created.ok) throw new Error(`projects.create failed: ${JSON.stringify(created).slice(0, 300)}`);
  const projectFile = created.path;
  const projectDir = dirname(projectFile);
  const readProject = () => JSON.parse(readFileSync(projectFile, 'utf8'));
  const assetsDir = join(projectDir, 'assets');
  const assetsOnDisk = () => (existsSync(assetsDir) ? readdirSync(assetsDir) : []);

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
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(15000);
  await page.goto(panelUrl);
  await page.waitForSelector('.dock-btn[title="素材"]', { timeout: 15000 });
  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('[data-assets-reference]');

  // --- 1. unsupported explicit path shows an inline error and does not close the dialog --------
  await page.click('[data-assets-reference]');
  await page.waitForSelector('[data-ref-path-dialog]');
  await page.fill('[data-ref-path-input]', unsupported);
  await page.click('[data-ref-paths-submit]');
  await page.waitForSelector('[data-ref-path-error]');
  const errText = await page.evaluate(() => document.querySelector('[data-ref-path-error]')?.textContent?.trim() ?? '');
  const dialogStill = await page.locator('[data-ref-path-dialog]').count();
  check('unsupported explicit file: inline error, dialog stays open, nothing imported', dialogStill === 1 && /不支持|ignored\.xyz/.test(errText) && Object.keys(readProject().assets).length === 0, { errText, dialogStill, assets: Object.keys(readProject().assets).length });

  // --- 2. paste file path + folder path → linked, no copy ------------------------------------
  await page.fill('[data-ref-path-input]', `${img}\n${folder}`);
  await page.click('[data-ref-paths-submit]');
  await page.waitForFunction(() => !document.querySelector('[data-ref-path-dialog]'), null, { timeout: 8000 });
  await page.waitForSelector('[data-asset-card]');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset-card]').length === 3, null, { timeout: 8000 });
  const projAfterRef = readProject();
  const assetsAfterRef = Object.values(projAfterRef.assets);
  const linkedAll = assetsAfterRef.length === 3 && assetsAfterRef.every((a) => a.linked === true);
  const names = assetsAfterRef.map((a) => a.name).sort();
  const resolvedPaths = assetsAfterRef.map((a) => resolve(a.file)).sort();
  const expectPaths = [img, folderImg, txt].map((p) => resolve(p)).sort();
  check(
    'referencePaths: 3 linked assets (file + folder scan, unsupported skipped), absolute originals, no copy in project assets/',
    linkedAll &&
      JSON.stringify(names) === JSON.stringify(['external-ref.png', 'folder-ref.png', 'notes.txt']) &&
      JSON.stringify(resolvedPaths) === JSON.stringify(expectPaths) &&
      assetsOnDisk().length === 0,
    { names, resolvedPaths, assetsOnDisk: assetsOnDisk() },
  );
  const cards1 = await page.evaluate(() => [...document.querySelectorAll('[data-asset-card]')].map((el) => ({
    linked: el.getAttribute('data-asset-card-linked'),
    badge: el.querySelector('[data-asset-linked-badge]')?.textContent?.trim() ?? '',
    title: el.getAttribute('title') ?? '',
    hasImg: !!el.querySelector('.asset-thumb img'),
  })));
  check(
    'asset cards: all 3 show 引用 badge + linked flag; image cards render <img>; title includes original path',
    cards1.length === 3 && cards1.every((c) => c.linked === '1' && c.badge === '引用') && cards1.filter((c) => c.hasImg).length === 2 && cards1.some((c) => c.title.includes(resolve(img))),
    { cards1 },
  );
  await page.waitForFunction(() => [...document.querySelectorAll('.asset-thumb img')].every((im) => im.complete && im.naturalWidth > 0), null, { timeout: 12000 });

  // --- 3. detail preview via /media, no service key; copy-on-demand --------------------------
  const imgCardId = assetsAfterRef.find((a) => a.name === 'external-ref.png').id;
  await page.click(`[data-asset-card="${imgCardId}"]`);
  await page.waitForSelector(`[data-asset-detail="${imgCardId}"]`);
  await page.waitForFunction(() => {
    const im = document.querySelector('[data-asset-detail] .detail-preview img');
    return !!im && im.complete && im.naturalWidth > 0;
  }, null, { timeout: 12000 });
  const detail1 = await page.evaluate(() => {
    const d = document.querySelector('[data-asset-detail]');
    const im = d?.querySelector('.detail-preview img');
    return {
      linked: d?.getAttribute('data-asset-detail-linked'),
      path: d?.querySelector('[data-asset-linked-path]')?.textContent?.trim() ?? '',
      src: im?.getAttribute('src') ?? '',
      natural: im?.naturalWidth ?? 0,
    };
  });
  check(
    'detail: linked info + original path shown, preview image loads via /media URL without the service key',
    detail1.linked === '1' && resolve(detail1.path) === resolve(img) && detail1.natural > 0 && detail1.src.includes('/media/') && !detail1.src.includes(serviceKey),
    detail1,
  );
  await page.click('[data-asset-copy-to-project]');
  await page.waitForSelector(`[data-asset-detail="${imgCardId}"][data-asset-detail-linked="0"]`, { timeout: 8000 });
  const projAfterCopy = readProject();
  const copiedAsset = projAfterCopy.assets[imgCardId];
  const copiedAbs = join(projectDir, copiedAsset.file || '');
  const cardAfterCopy = await page.evaluate((id) => ({
    linked: document.querySelector(`[data-asset-card="${id}"]`)?.getAttribute('data-asset-card-linked'),
    badges: document.querySelectorAll('[data-asset-linked-badge]').length,
  }), imgCardId);
  const copyBytesSame = existsSync(copiedAbs) && statSync(copiedAbs).size === statSync(img).size && existsSync(img);
  check(
    'copy-on-demand: project gets assets/ copy, linked flag + badge cleared for that asset, other 2 stay linked, original intact',
    copiedAsset.linked !== true &&
      /^assets\//.test(copiedAsset.file || '') &&
      copyBytesSame &&
      cardAfterCopy.linked === '0' &&
      cardAfterCopy.badges === 2 &&
      Object.values(projAfterCopy.assets).filter((a) => a.linked).length === 2 &&
      assetsOnDisk().length === 1,
    { file: copiedAsset.file, cardAfterCopy, assetsOnDisk: assetsOnDisk(), copyBytesSame },
  );
  await page.waitForFunction(() => {
    const im = document.querySelector('[data-asset-detail] .detail-preview img');
    return !!im && im.complete && im.naturalWidth > 0;
  }, null, { timeout: 12000 });

  // --- 4. remove a linked asset: reference dropped, original untouched ------------------------
  const txtId = projAfterCopy.assets && Object.values(projAfterCopy.assets).find((a) => a.name === 'notes.txt').id;
  await page.click(`[data-asset-card="${txtId}"]`);
  await page.waitForSelector(`[data-asset-detail="${txtId}"][data-asset-detail-linked="1"]`);
  await page.getByRole('button', { name: '解除引用', exact: true }).click();
  await page.waitForSelector('.modal');
  await page.locator('.modal').getByRole('button', { name: '解除引用', exact: true }).click();
  await page.waitForFunction((id) => !document.querySelector(`[data-asset-card="${id}"]`), txtId, { timeout: 8000 });
  const projAfterRemove = readProject();
  const toastText = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent?.trim() ?? '').join(' | '));
  check(
    'remove linked asset: only the reference is dropped (project record gone), original txt still on disk, no trash copy',
    !projAfterRemove.assets[txtId] && existsSync(txt) && !existsSync(join(projectDir, '.trash')) && /原文件没有动/.test(toastText),
    { toastText, left: Object.keys(projAfterRemove.assets).length },
  );
  check('browser console has no errors', errors.length === 0, { errors });
  ok = report.every((r) => r.ok) && errors.length === 0;
} catch (e) {
  console.error('SCRIPT ERROR', e);
  report.push({ step: 'script-error', ok: false, error: e instanceof Error ? e.stack?.slice(0, 600) : String(e) });
} finally {
  writeFileSync(join(root, 'dev', 'shots', 'linked-assets-report.json'), JSON.stringify(report, null, 2));
  const failed = report.filter((r) => !r.ok);
  console.log(JSON.stringify({ summary: `${report.length - failed.length}/${report.length}`, failed: failed.map((r) => r.step) }));
  await browser?.close().catch(() => undefined);
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  process.exit(ok ? 0 : 1);
}
