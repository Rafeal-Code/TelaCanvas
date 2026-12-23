// Round 22 旧作迁入 real-server browser check (temp project + Edge, no Studio needed).
// 1) project menu → 旧作迁入 → read-only scan preview: mappable shots with prompt/first frame/clip/params,
//    duplicate boards skipped, missing/unbound items in 待认领; project + backup bytes untouched.
// 2) import selected shots → new scene/shots, linked reference assets, copied candidate takes (not selected),
//    source backup/clips untouched; import result summary shown.
// 3) rescan same backup → already-imported + duplicate skipped, import disabled, no new scene/takes.
// 4) 素材库 shows 旧作迁入 · 待认领; claim adds linked asset; dismiss removes row.
// 5) 420px narrow layout has no horizontal overflow; console clean.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-round22.mjs
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const base = mkdtempSync(join(tmpdir(), 'storydesk-round22-'));
const shotsDir = join(root, 'dev', 'shots');
mkdirSync(shotsDir, { recursive: true });
let server;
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
const sha = (file) => readFileSync(file).toString('base64');

function makePng(name, color) {
  const dest = join(base, name);
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=0.1`, '-frames:v', '1', dest], { stdio: 'pipe' });
  return dest;
}
function makeClip(name, color, seconds = 0.9) {
  const dest = join(base, name);
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=${seconds}:r=24`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', dest],
    { stdio: 'pipe' },
  );
  return dest;
}

const mediaDir = join(base, 'old-media');
mkdirSync(mediaDir, { recursive: true });
const frameOne = makePng(join('old-media', 'frame-one.png'), 'navy');
const refTwo = makePng(join('old-media', 'ref-two.png'), 'teal');
const unboundThree = makePng(join('old-media', 'unbound-three.png'), 'purple');
const clipOne = makeClip(join('old-media', 'clip-one.mp4'), 'navy');
const clipTwo = makeClip(join('old-media', 'clip-two.mp4'), 'darkgreen');
const missingPng = join(mediaDir, 'gone.png');

const boardNodes = [
  {
    id: 's1',
    k: 'story',
    md: '## 镜头 1\n- 时长：6 秒\n- 画幅：16:9\n- 素材：角色·甲；场景·仓库\n\n画面一：雨夜码头，甲点亮一盏灯，镜头缓慢推近。\n\n## 镜头 2\n\n画面二：仓库门被推开，甲回头。Approx. 5 seconds.',
    notes: { img1: '甲参考图' },
    links: ['img1'],
    p: {},
  },
  { id: 'img1', k: 'file', path: frameOne, links: [], p: {} },
  { id: 'ss1', k: 'shotset', owner: 's1', links: [], p: {}, ports: [{ id: 'p1', key: 'S1' }] },
  {
    id: 'vid1',
    k: 'video',
    links: ['ss1', 'txt1', 'img2'],
    sbSource: 'ss1',
    sbKey: 'S1',
    port: 'p1',
    p: { video_submode: 'fl2va', seconds: 6, aspect: '16:9', mp: '0.5', seed: 123, steps: 6, sampler: 'pika_6' },
    takes: [{ path: clipOne }],
    take: 0,
  },
  { id: 'txt1', k: 'text', text: '画面一：雨夜码头，甲点亮一盏灯，镜头缓慢推近。', links: [], p: {} },
  { id: 'img2', k: 'file', path: frameOne, links: [], p: {} },
  {
    id: 'vid2',
    k: 'video',
    links: ['txt2', 'img3', 'img4'],
    p: { video_submode: 'multiref', seconds: 4, aspect: '9:16', seed: -1, steps: 8, mp: '0.5' },
    takes: [{ path: clipTwo }],
    take: 0,
  },
  { id: 'txt2', k: 'text', text: '独立节点：两个人在仓库门口对峙，灯光晃动。', links: [], p: {} },
  { id: 'img3', k: 'file', path: refTwo, links: [], p: {} },
  { id: 'img4', k: 'file', path: missingPng, links: [], p: {} },
  { id: 'unbound', k: 'file', path: unboundThree, links: [], p: {} },
  { id: 'loose', k: 'text', text: '没有绑定到镜头的旧作备注文本', links: [], p: {} },
];
const dupNodes = structuredClone(boardNodes).map((n) => ({
  ...n,
  id: `dup_${n.id}`,
  ...(Array.isArray(n.links) ? { links: n.links.map((x) => `dup_${x}`) } : {}),
}));
{
  const ss = dupNodes.find((n) => n.id === 'dup_ss1');
  ss.owner = 'dup_s1';
  dupNodes.find((n) => n.id === 'dup_vid1').sbSource = 'dup_ss1';
}
const backup = {
  app: 'TelaCanvas',
  kind: 'tela-canvas-backup',
  version: 1,
  exportedAt: '2026-12-18T03:29:23.930Z',
  note: '仅备份画布结构、节点参数和素材引用路径，不包含媒体文件。',
  boards: [
    { title: '旧作测试 · 雨夜码头', nodes: boardNodes },
    { title: '旧作测试 · 雨夜码头', nodes: dupNodes },
  ],
};
const backupPath = join(mediaDir, 'old-backup.json');
writeFileSync(backupPath, JSON.stringify(backup, null, 2));
const backupBytes = sha(backupPath);
const clipBytes = { one: sha(clipOne), two: sha(clipTwo) };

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
  const created = await rpc('projects.create', { name: 'round22-legacy', title: '旧作迁入测试' });
  if (!created.ok) throw new Error(`projects.create failed: ${JSON.stringify(created).slice(0, 300)}`);
  const projectFile = created.path;
  const projectDir = dirname(projectFile);
  const ledgerFile = join(projectDir, '.storydesk', 'legacy.json');
  const takesFile = join(projectDir, '.storydesk', 'takes.json');
  const beforeProject = readFileSync(projectFile, 'utf8');

  const ctx = await browserless();
  async function browserless() {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const c = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    await c.addInitScript(() => {
      try {
        localStorage.clear();
      } catch {
        /* about:blank */
      }
    });
    return c;
  }
  const page = await ctx.newPage();
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(20000);
  await page.goto(panelUrl);
  await page.waitForSelector('.shot-row', { timeout: 20000 }).catch(() => undefined);
  await page.waitForSelector('.topbar', { timeout: 20000 });
  await page.screenshot({ path: join(shotsDir, 'round22-before-1600.png') });

  // open legacy dialog from project menu
  await page.click('.tb-btn[title^="切换 / 新建项目"]');
  await page.waitForSelector('[data-open-legacy]', { timeout: 8000 });
  await page.click('[data-open-legacy]');
  await page.waitForSelector('[data-legacy-dialog]', { timeout: 8000 });
  const dialogIntro = await page.evaluate(() => document.querySelector('.legacy-intro')?.textContent?.replace(/\s+/g, ' ').trim() ?? '');
  await page.fill('[data-legacy-path]', backupPath);
  await page.click('[data-legacy-scan]');
  await page.waitForSelector('[data-legacy-summary]', { timeout: 20000 });
  await page.waitForTimeout(350);

  const preview = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const shots = [...document.querySelectorAll('[data-legacy-shot]')].map((el) => ({
      id: el.getAttribute('data-legacy-shot') ?? '',
      selectable: el.getAttribute('data-legacy-shot-selectable') === '1',
      no: el.getAttribute('data-legacy-shot-no') ?? '',
      checked: el.querySelector('[data-legacy-check]')?.checked ?? false,
      first: el.querySelector('[data-legacy-first-frame]')?.getAttribute('data-legacy-first-frame') ?? '',
      clip: el.querySelector('[data-legacy-clip]')?.getAttribute('data-legacy-clip') ?? '',
      params: norm(el.querySelector('[data-legacy-params]')?.textContent ?? ''),
      prompt: norm(el.querySelector('[data-legacy-shot-prompt]')?.textContent ?? ''),
      badges: [...el.querySelectorAll('.badge')].map((b) => norm(b.textContent)),
    }));
    const unclaimed = [...document.querySelectorAll('[data-legacy-unclaimed]')].map((el) => ({
      kind: el.getAttribute('data-legacy-unclaimed-kind') ?? '',
      text: norm(el.textContent),
    }));
    const skipped = [...document.querySelectorAll('[data-legacy-skipped-item]')].map((el) => norm(el.textContent));
    return {
      summary: norm(document.querySelector('[data-legacy-summary]')?.textContent ?? ''),
      shots,
      unclaimed,
      skipped,
      importDisabled: document.querySelector('[data-legacy-import]')?.disabled ?? null,
      importText: norm(document.querySelector('[data-legacy-import]')?.textContent ?? ''),
    };
  });
  await page.screenshot({ path: join(shotsDir, 'round22-preview-1600.png') });
  const projectAfterScan = readFileSync(projectFile, 'utf8');
  const firstShot = preview.shots.find((s) => s.no === '1' && s.selectable);
  const standalone = preview.shots.find((s) => s.selectable && s.no === '');
  const unclaimedKinds = new Set(preview.unclaimed.map((u) => u.kind));
  check(
    'R22 preview: menu entry + read-only dialog; summary shows 3 selectable, 3 duplicates; first shot has prompt/frame/clip/params; standalone multiref; 待认领 lists unbound/missing/text; project & backup untouched',
    /只读扫描/.test(dialogIntro) &&
      /可导入镜头 3/.test(preview.summary) &&
      /带首帧 1/.test(preview.summary) &&
      /带片段 2/.test(preview.summary) &&
      /待认领 [1-9]/.test(preview.summary) &&
      /已跳过 3/.test(preview.summary) &&
      preview.shots.filter((s) => s.selectable).length === 3 &&
      !!firstShot &&
      firstShot.checked &&
      firstShot.first === 'ok' &&
      firstShot.clip === 'ok' &&
      /seed=123/.test(firstShot.params) &&
      /雨夜码头/.test(firstShot.prompt) &&
      /16:9/.test(firstShot.badges.join(' ')) &&
      !!standalone &&
      standalone.checked &&
      /多参考/.test(standalone.badges.join(' ')) &&
      /两个人在仓库门口对峙/.test(standalone.prompt) &&
      preview.shots.length === 3 &&
      preview.skipped.length === 3 &&
      unclaimedKinds.has('unbound-file') &&
      unclaimedKinds.has('missing-media') &&
      unclaimedKinds.has('unbound-text') &&
      preview.importDisabled === false &&
      /导入所选 3 镜/.test(preview.importText) &&
      projectAfterScan === beforeProject &&
      sha(backupPath) === backupBytes &&
      !existsSync(ledgerFile),
    {
      summary: preview.summary,
      firstShot,
      standalone,
      unclaimedKinds: [...unclaimedKinds],
      skipped: preview.skipped.length,
      importDisabled: preview.importDisabled,
      importText: preview.importText,
    },
  );

  await page.click('[data-legacy-import]');
  await page.waitForSelector('[data-legacy-result]', { timeout: 20000 });
  const resultInfo = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    return {
      summary: norm(document.querySelector('[data-legacy-result-summary]')?.textContent ?? ''),
      rows: [...document.querySelectorAll('[data-legacy-result-shot]')].map((el) => norm(el.textContent)),
      warnings: norm(document.querySelector('[data-legacy-result-warnings]')?.textContent ?? ''),
    };
  });
  await page.screenshot({ path: join(shotsDir, 'round22-result-1600.png') });
  await page.click('[data-legacy-close]');
  await page.waitForFunction(() => !document.querySelector('[data-legacy-dialog]'), null, { timeout: 5000 });
  await page.waitForTimeout(500);

  const afterImport = readJson(projectFile);
  const importedScene = Object.values(afterImport.scenes).find((s) => s.title === '旧作测试 · 雨夜码头');
  const importedShots = importedScene ? importedScene.shots.map((id) => afterImport.shots[id]) : [];
  const takesData = existsSync(takesFile) ? readJson(takesFile).takes ?? [] : [];
  const assetsList = Object.values(afterImport.assets);
  const shot1 = importedShots.find((s) => s.duration === 6);
  const standaloneImported = importedShots.find((s) => s.renderMode === 'multiref');
  const sceneCount = Object.keys(afterImport.scenes).length;
  check(
    'R22 import: result summary shown; new scene with 3 shots; linked first frame + ref asset; 2 candidate takes copied under takes/ (none auto-selected); backup & source clips untouched',
    /新建 1 场 · 3 个镜头/.test(resultInfo.summary) &&
      /候选片段 2 个/.test(resultInfo.summary) &&
      resultInfo.rows.length === 3 &&
      sceneCount === 2 &&
      importedShots.length === 3 &&
      !!shot1 &&
      !!shot1.firstFrame &&
      afterImport.assets[shot1.firstFrame]?.linked === true &&
      /旧作迁入/.test(shot1.notes) &&
      /seed=123/.test(shot1.notes) &&
      /旧作画幅：16:9/.test(shot1.notes) &&
      shot1.renderMode === 'fl2va' &&
      shot1.selectedTakeId === undefined &&
      !!standaloneImported &&
      standaloneImported.references?.length === undefined &&
      standaloneImported.refs.length === 1 &&
      afterImport.assets[standaloneImported.refs[0]]?.linked === true &&
      takesData.length === 2 &&
      takesData.every((t) => t.file.startsWith('takes/') && existsSync(join(projectDir, t.file)) && /旧作迁入/.test(t.modelLabel)) &&
      importedShots.every((s) => !s.selectedTakeId) &&
      sha(backupPath) === backupBytes &&
      sha(clipOne) === clipBytes.one &&
      sha(clipTwo) === clipBytes.two &&
      existsSync(ledgerFile),
    { summary: resultInfo.summary, rows: resultInfo.rows, sceneCount, shots: importedShots.map((s) => ({ id: s.id, duration: s.duration, renderMode: s.renderMode, firstFrame: s.firstFrame, refs: s.refs, notes: s.notes.slice(0, 80) })), takes: takesData.length, assets: assetsList.length },
  );

  // rescan same backup → all already imported / duplicate; no import possible, no new takes/scene
  const projectAfterImport = readFileSync(projectFile, 'utf8');
  const takesAfterImport = readFileSync(takesFile, 'utf8');
  await page.click('.tb-btn[title^="切换 / 新建项目"]');
  await page.waitForSelector('[data-open-legacy]', { timeout: 8000 });
  await page.click('[data-open-legacy]');
  await page.waitForSelector('[data-legacy-dialog]', { timeout: 8000 });
  await page.fill('[data-legacy-path]', backupPath);
  await page.click('[data-legacy-scan]');
  await page.waitForSelector('[data-legacy-summary]', { timeout: 20000 });
  await page.waitForTimeout(300);
  const rescan = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    return {
      summary: norm(document.querySelector('[data-legacy-summary]')?.textContent ?? ''),
      selectable: document.querySelectorAll('[data-legacy-shot-selectable="1"]').length,
      skipped: document.querySelectorAll('[data-legacy-skipped-item]').length,
      importDisabled: document.querySelector('[data-legacy-import]')?.disabled ?? null,
      importText: norm(document.querySelector('[data-legacy-import]')?.textContent ?? ''),
      skippedText: norm(document.querySelector('[data-legacy-skipped]')?.textContent ?? ''),
    };
  });
  await page.screenshot({ path: join(shotsDir, 'round22-rescan-1600.png') });
  await page.click('[data-legacy-cancel]');
  await page.waitForFunction(() => !document.querySelector('[data-legacy-dialog]'), null, { timeout: 5000 });
  await page.waitForTimeout(350);
  check(
    'R22 rescan: already imported 3 + duplicate 3 skipped, no selectable shots, import disabled, project/takes unchanged',
    /可导入镜头 0/.test(rescan.summary) &&
      /已导入过 3|已跳过 6/.test(rescan.summary) &&
      rescan.selectable === 0 &&
      rescan.skipped === 6 &&
      rescan.importDisabled === true &&
      /导入所选 0 镜/.test(rescan.importText) &&
      /已经导入过/.test(rescan.skippedText) &&
      readFileSync(projectFile, 'utf8') === projectAfterImport &&
      readFileSync(takesFile, 'utf8') === takesAfterImport,
    { summary: rescan.summary, selectable: rescan.selectable, skipped: rescan.skipped, importDisabled: rescan.importDisabled, importText: rescan.importText },
  );

  // 素材库 pending 待认领: claim one linked file, dismiss another
  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('[data-legacy-unclaimed-area]', { timeout: 12000 });
  const pendingBefore = await page.evaluate(() => [...document.querySelectorAll('[data-legacy-pending]')].map((el) => ({
    id: el.getAttribute('data-legacy-pending') ?? '',
    kind: el.getAttribute('data-legacy-pending-kind') ?? '',
    text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
  })));
  const claimRow = pendingBefore.find((p) => p.kind === 'unbound-file' && /unbound-three\.png/.test(p.text));
  const dismissRow = pendingBefore.find((p) => p.kind === 'unbound-text');
  await page.screenshot({ path: join(shotsDir, 'round22-assets-pending-1600.png') });
  await page.click(`[data-legacy-pending-claim="${claimRow.id}"]`);
  await page.waitForFunction((id) => !document.querySelector(`[data-legacy-pending="${id}"]`), claimRow.id, { timeout: 15000 });
  await page.click(`[data-legacy-pending-dismiss="${dismissRow.id}"]`);
  await page.waitForFunction((id) => !document.querySelector(`[data-legacy-pending="${id}"]`), dismissRow.id, { timeout: 12000 });
  await page.waitForTimeout(300);
  const pendingAfter = await page.evaluate(() => document.querySelectorAll('[data-legacy-pending]').length);
  const projectAfterClaim = readJson(projectFile);
  const claimedAsset = Object.values(projectAfterClaim.assets).find((a) => a.linked && a.file === unboundThree);
  check(
    'R22 assets view: 旧作迁入 · 待认领 lists pending items; claim turns file into linked asset (not copied); dismiss removes row',
    !!claimRow &&
      !!dismissRow &&
      pendingBefore.length >= 3 &&
      pendingAfter === pendingBefore.length - 2 &&
      !!claimedAsset &&
      claimedAsset.linked === true &&
      claimedAsset.file === unboundThree &&
      existsSync(unboundThree) &&
      sha(unboundThree).length > 0,
    { pendingBefore: pendingBefore.length, pendingAfter, claimedAsset: claimedAsset?.id },
  );

  // 420 narrow preview: no horizontal overflow inside dialog (wait for prior toasts to clear)
  await page.waitForTimeout(3200);
  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(300);
  await page.click('[data-assets-legacy]');
  await page.waitForSelector('[data-legacy-dialog]', { timeout: 8000 });
  await page.fill('[data-legacy-path]', backupPath);
  await page.click('[data-legacy-scan]');
  await page.waitForSelector('[data-legacy-summary]', { timeout: 20000 });
  await page.waitForTimeout(300);
  const narrow = await page.evaluate(() => {
    const modal = document.querySelector('.modal');
    const dlg = document.querySelector('[data-legacy-dialog]');
    return {
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      modalOverflow: modal ? modal.scrollWidth - modal.clientWidth : 0,
      dialogOverflow: dlg ? dlg.scrollWidth - dlg.clientWidth : 0,
      modalW: modal?.getBoundingClientRect().width ?? 0,
      vw: window.innerWidth,
    };
  });
  await page.screenshot({ path: join(shotsDir, 'round22-preview-420.png') });
  await page.click('[data-legacy-cancel]');
  await page.waitForTimeout(250);
  check(
    'R22 narrow 420: preview dialog fits without horizontal overflow, console clean',
    narrow.docOverflow <= 1 && narrow.modalOverflow <= 1 && narrow.dialogOverflow <= 1 && narrow.modalW <= narrow.vw && errors.length === 0,
    { narrow, errors },
  );

  const summary = { at: new Date().toISOString(), total: report.length, failed: report.filter((r) => !r.ok).length, checks: report };
  writeFileSync(join(shotsDir, 'round22-report.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ done: true, passed: report.filter((r) => r.ok).length, failed: report.filter((r) => !r.ok), report: join(shotsDir, 'round22-report.json') }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (e) {
  console.error('SCRIPT ERROR', e instanceof Error ? e.stack ?? e.message : String(e));
  report.push({ step: 'script-error', ok: false });
  writeFileSync(join(shotsDir, 'round22-report.json'), JSON.stringify({ at: new Date().toISOString(), error: String(e), checks: report }, null, 2));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  setTimeout(cleanup, 200);
}
