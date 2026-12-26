// Real-engine run: the real host service + the real Tela Studio on this machine + headless Edge.
// It creates a project, generates one picture and one short video on the GPU, and prints what the
// engine said along the way. Needs Studio already running on its usual port, a free GPU and a few
// minutes. The project it makes is thrown away afterwards (kept, under .cache, when something fails).
//
//   node e2e/real.mjs      (needs `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = join(root, 'dist-server', 'server.mjs');
const shotsDir = join(root, 'e2e', 'shots');
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));
const STUDIO = 'http://127.0.0.1:17860';
const IMAGE_TIMEOUT_MS = 12 * 60_000;
const VIDEO_TIMEOUT_MS = 20 * 60_000;

const results = [];
const ok = (name, detail = '') => {
  results.push({ name, pass: true });
  console.log(`[ok]   ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, detail = '') => {
  results.push({ name, pass: false, detail });
  console.log(`[FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
};
const check = (name, cond, detail = '') => (cond ? ok(name, detail) : fail(name, detail));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(bundle)) {
  console.error('dist-server/server.mjs is missing: run `npm run build` first');
  process.exit(2);
}
let studioUp = false;
try {
  studioUp = (await fetch(`${STUDIO}/api/task`, { signal: AbortSignal.timeout(3000) })).ok;
} catch {
  /* not running */
}
if (!studioUp) {
  console.error(`Tela Studio is not answering on ${STUDIO}: start it first (or use the canvas's own "启动引擎")`);
  process.exit(2);
}
mkdirSync(shotsDir, { recursive: true });

const tmp = join(root, '.cache', `real-${process.pid}`);
mkdirSync(join(tmp, 'data'), { recursive: true });
mkdirSync(join(tmp, 'projects'), { recursive: true });
// studioDir is left out on purpose: the default finds this machine's install, as it would for the user.
writeFileSync(
  join(tmp, 'data', 'settings.json'),
  JSON.stringify({ projectsDir: join(tmp, 'projects'), studioBaseUrl: STUDIO, ffmpegPath: null, libraryRoots: [], recentProjects: [], lastProjectDir: null, pollSeconds: 1 }, null, 2),
);

const host = spawn(process.execPath, [bundle, '--port=0', `--data=${join(tmp, 'data')}`, '--no-open'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let hostLog = '';
host.stdout.on('data', (d) => (hostLog += d));
host.stderr.on('data', (d) => (hostLog += d));
const url = await new Promise((resolveUrl, rejectUrl) => {
  const timer = setTimeout(() => rejectUrl(new Error(`host did not announce its URL:\n${hostLog}`)), 20000);
  const poll = setInterval(() => {
    const m = /TELACANVAS_URL=(\S+)/.exec(hostLog);
    if (m) {
      clearTimeout(timer);
      clearInterval(poll);
      resolveUrl(m[1]);
    }
  }, 100);
});
const token = url.split('#k=')[1];
const base = url.split('/#')[0];
const rpc = async (method, params = {}) => {
  const res = await fetch(`${base}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ method, params }) });
  return res.json();
};

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--disable-extensions', '--hide-scrollbars', '--force-color-profile=srgb'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const consoleErrors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300));
});
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${String(err).slice(0, 300)}`));
const shot = async (name) => {
  await page.screenshot({ path: join(shotsDir, name) });
};
const appear = (locator, timeout = 40_000) => locator.first().waitFor({ state: 'visible', timeout });

/**
 * Wait until the run of `nodeId` has settled, going by the host's own record (a node shows
 * little preview pictures long before it has a result, so the DOM alone proves nothing).
 */
async function waitForResult(node, nodeId, timeoutMs) {
  const started = Date.now();
  let run = null;
  let lastPrint = '';
  while (Date.now() - started < timeoutMs) {
    const list = await rpc('run.list');
    run = (list.result?.runs ?? []).filter((r) => r.nodeId === nodeId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0] ?? null;
    const line = run ? `${run.state}/${run.stage} ${run.message ?? ''}${run.progressText ? ` | ${run.progressText}` : ''}` : 'no run yet';
    if (line !== lastPrint) {
      lastPrint = line;
      console.log(`      ${Math.round((Date.now() - started) / 1000)}s  ${line}`);
    }
    if (run && run.state === 'done') {
      await node.locator('[class*="group/r"]').first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
      return { done: true, run, afterMs: Date.now() - started };
    }
    if (run && (run.state === 'failed' || run.state === 'unknown' || run.state === 'archive_failed')) return { done: false, run, afterMs: Date.now() - started };
    if (!run && Date.now() - started > 60_000) break;
    await sleep(3000);
  }
  const shown = (await node.innerText().catch(() => '')).split('\n').filter(Boolean).slice(-6).join(' / ');
  return { done: false, run, afterMs: Date.now() - started, shown };
}

const why = (r) => `${Math.round(r.afterMs / 1000)} 秒${r.run?.error ? ` · ${JSON.stringify(r.run.error).slice(0, 400)}` : ''}${r.shown ? ` · 节点上显示：${r.shown}` : ''}`;

let succeeded = false;
try {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await appear(page.getByTestId('no-project'));
  const status = await rpc('engine.status');
  check('引擎就绪（真实 Studio）', status.result?.status?.state === 'connected', `${status.result?.status?.message ?? JSON.stringify(status).slice(0, 120)}`);

  await page.getByRole('button', { name: '新建画布' }).click();
  await page.getByPlaceholder('比如：基石 · 夜港栈桥').fill('Real engine run');
  await page.locator('[role="dialog"]').getByRole('button', { name: '新建', exact: true }).click();
  await appear(page.getByText('从这里开始创作'));

  // 1. a picture
  await page.mouse.click(640, 560, { button: 'right' });
  await appear(page.getByTestId('context-menu'));
  await page.getByRole('menuitem', { name: '生图节点' }).click();
  const imageNode = page.locator('.react-flow__node').first();
  await appear(imageNode);
  await imageNode.locator('textarea').first().fill('雨后的夜港栈桥，暖黄路灯倒映在积水里，远处一座灯塔，电影感，冷蓝色调。');
  await imageNode.getByRole('button', { name: '生成', exact: true }).click();
  const imageId = await imageNode.getAttribute('data-id');
  const image = await waitForResult(imageNode, imageId, IMAGE_TIMEOUT_MS);
  await sleep(800);
  await shot('real-01-image.png');
  check('真实生图完成', image.done, why(image));

  if (!image.done) throw new Error('图片未完成，停止提交视频');
  // 2. a short video with that picture as its first frame (pull a wire from the picture onto
  //    empty canvas and pick "use it as the first frame", as a user would)
  await sleep(600);
  const handle = imageNode.locator('.tc-handle-out');
  await imageNode.hover();
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 60, hb.y + 120, { steps: 6 });
  await page.mouse.move(1180, 740, { steps: 12 });
  await page.mouse.up();
  await appear(page.getByTestId('quick-add'));
  await page.getByRole('menuitem', { name: '当首帧，生成视频' }).click();
  const videoNode = page.locator('.react-flow__node').nth(1);
  await appear(videoNode);
  await sleep(600);
  await videoNode.locator('select[aria-label="时长"]').selectOption('2.5');
  await videoNode.locator('textarea').first().fill('海风吹动路灯下的雨丝，远处灯塔的光缓缓扫过海面，镜头缓缓推进。');
  await videoNode.getByRole('button', { name: '生成', exact: true }).click();
  const targetId = await videoNode.getAttribute('data-id');
  const video = await waitForResult(videoNode, targetId, VIDEO_TIMEOUT_MS);
  await sleep(800);
  await shot('real-02-video.png');
  check('真实视频完成（按首帧生成 2.5 秒）', video.done, why(video));

  if (video.done) {
    const media = video.run.versions[0]?.media;
    check('生成视频已归档', !!media && existsSync(resolve(tmp, 'projects', readdirSync(join(tmp,'projects'))[0], media.path)));
  }
  check('浏览器控制台没有报错', consoleErrors.length === 0, [...new Set(consoleErrors)].slice(0, 5).join(' | '));
  succeeded = results.every((r) => r.pass);
} catch (err) {
  fail('流程中途出错', String(err?.message ?? err).split('\n').slice(0, 6).join(' '));
  try {
    await shot('real-99-failure.png');
  } catch {
    /* page may be gone */
  }
  console.error(err);
} finally {
  await browser.close().catch(() => undefined);
  host.kill();
  await sleep(300);
  if (succeeded && !process.env.TELA_KEEP_TEST) rmSync(tmp, { recursive: true, force: true });
  else console.log(`kept the test project for inspection: ${join(tmp, 'projects', readdirSync(join(tmp, 'projects'))[0] ?? '')}`);
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map((f) => f.name).join('; ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
