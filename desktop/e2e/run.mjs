// End-to-end run: the real host service + the fake Tela Studio + headless Edge.
// It creates a project, generates a picture, wires it as the first frame of a video node,
// generates the video, reloads the page and checks everything survived. Screenshots land in
// e2e/shots for a full-resolution layout check.
//
//   node e2e/run.mjs            (needs `npm run build` first; ffmpeg on PATH for real media)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { FAKE_LAN_TOKEN, FAKE_SECRET, startFakeStudio } from './fake-studio.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = join(root, 'dist-server', 'server.mjs');
const shotsDir = join(root, 'e2e', 'shots');
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));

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
const projectsRoot = () => join(tmp, 'projects');
const projectDirOf = () => join(projectsRoot(), readdirSync(projectsRoot())[0]);

if (!existsSync(bundle)) {
  console.error('dist-server/server.mjs is missing: run `npm run build` first');
  process.exit(2);
}
if (!EDGE) {
  console.error('Microsoft Edge was not found');
  process.exit(2);
}
mkdirSync(shotsDir, { recursive: true });

const fake = await startFakeStudio({ port: 0, stepMs: 500 });
const tmp = join(tmpdir(), `telacanvas-e2e-${process.pid}`);
mkdirSync(join(tmp, 'data'), { recursive: true });
mkdirSync(join(tmp, 'projects'), { recursive: true });
writeFileSync(
  join(tmp, 'data', 'settings.json'),
  JSON.stringify({ projectsDir: join(tmp, 'projects'), studioBaseUrl: fake.baseUrl, studioDir: null, ffmpegPath: null, libraryRoots: [], recentProjects: [], lastProjectDir: null, pollSeconds: 1 }, null, 2),
);

const host = spawn(process.execPath, [bundle, '--port=0', `--data=${join(tmp, 'data')}`, '--no-open'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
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

// Starting again on the same data folder must not bring up a second service on the next port:
// it hands back the address of the one that is running and exits.
{
  const again = spawn(process.execPath, [bundle, '--port=0', `--data=${join(tmp, 'data')}`, '--no-open'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  again.stdout.on('data', (d) => (out += d));
  again.stderr.on('data', (d) => (out += d));
  const code = await new Promise((done, reject) => {
    const timer = setTimeout(() => {
      again.kill();
      reject(new Error(`the second start did not exit:\n${out}`));
    }, 15000);
    again.on('exit', (c) => {
      clearTimeout(timer);
      done(c);
    });
  });
  check('重复启动不会再开一个服务，而是回到已经在跑的那个', code === 0 && out.includes(`TELACANVAS_URL=${url}`) && /已经在运行/.test(out), `exit ${code}`);
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--disable-extensions', '--hide-scrollbars', '--force-color-profile=srgb'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const consoleErrors = [];
const secretHits = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300));
});
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${String(err).slice(0, 300)}`));
page.on('response', async (res) => {
  const type = res.headers()['content-type'] ?? '';
  if (!type.includes('json')) return;
  try {
    const text = await res.text();
    if (text.includes(FAKE_SECRET) || text.includes(FAKE_LAN_TOKEN)) secretHits.push(res.url().slice(0, 120));
  } catch {
    /* body gone */
  }
});

const shot = async (name) => {
  await page.screenshot({ path: join(shotsDir, name) });
};
/** Wait until `locator` shows up (default 40 s). */
const appear = (locator, timeout = 40_000) => locator.first().waitFor({ state: 'visible', timeout });

try {
  // 1. first screen with nothing open
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await appear(page.getByTestId('no-project'));
  await shot('01-no-project.png');
  ok('首屏：没有打开画布时给出「新建画布」');

  // the top bar's buttons sit over the canvas and must take clicks themselves
  await page.getByTestId('engine-pill').click();
  await appear(page.getByText(/Tela Studio 已连接|Tela Studio 没有在运行/), 5000);
  ok('顶栏「引擎」按钮可以点开');
  await page.keyboard.press('Escape');
  await page.mouse.click(700, 820);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await appear(page.getByRole('dialog').getByText('Tela Studio', { exact: true }), 5000);
  ok('顶栏「设置」按钮可以点开');
  await page.keyboard.press('Escape');

  // 2. create a project
  await page.getByRole('button', { name: '新建画布' }).click();
  await page.getByPlaceholder('比如：基石 · 夜港栈桥').fill('E2E 夜港栈桥');
  await page.locator('[role="dialog"]').getByRole('button', { name: '新建', exact: true }).click();
  await appear(page.getByText('右键新建节点开始创作'));
  check('新建画布后标题显示在顶栏', (await page.getByTitle('双击改名').textContent()) === 'E2E 夜港栈桥');

  // 3. add an image node from the canvas menu and give it a prompt
  await page.mouse.click(700, 780, { button: 'right' });
  await appear(page.getByTestId('context-menu'));
  await shot('02-add-menu.png');
  await page.getByRole('menuitem', { name: '生图节点' }).click();
  const imageNode = page.locator('.react-flow__node').first();
  await appear(imageNode);
  await imageNode.locator('textarea').first().fill('雨后的夜港栈桥，暖黄路灯倒映在积水里。');
  {
    // autosave is debounced on the renderer and written a moment later
    let saved = null;
    for (let i = 0; i < 40 && !saved; i++) {
      await sleep(250);
      try {
        saved = JSON.parse(readFileSync(join(join(tmp, 'projects'), readdirSync(join(tmp, 'projects'))[0], 'canvas.json'), 'utf8'));
      } catch {
        /* mid-write */
      }
      if (saved && saved.nodes.length !== 1) saved = null;
    }
    check('画布已自动保存到文件', !!saved);
  }

  // 4. generate the picture on the (fake) engine
  await imageNode.getByRole('button', { name: '生成', exact: true }).click();
  await appear(imageNode.locator('img[src*="/media"]'), 60_000);
  await sleep(600);
  await shot('03-image-done.png');
  ok('生图节点：提交 → 生成 → 结果出现在节点里');

  // 5. pull a wire from the picture onto empty canvas and pick "use it as the first frame"
  // (a node made from the menu is slid into view on its own; give the slide a moment)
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
  await shot('04-quick-add.png');
  await page.getByRole('menuitem', { name: '当首帧，生成视频' }).click();
  const videoNode = page.locator('.react-flow__node').nth(1);
  await appear(videoNode);
  await sleep(600);
  check('拉线后一键接上「视频」节点，首帧已连好', (await videoNode.locator('.react-flow__handle.connected').count()) >= 1);
  check('连线上画布了', (await page.locator('.react-flow__edge').count()) === 1);

  // 6. generate the video
  await videoNode.locator('textarea').first().fill('白毛少女拎着一盏灯从画面右侧缓缓走来。');
  await videoNode.getByRole('button', { name: '生成', exact: true }).click();
  await appear(page.locator('[data-testid="queue-pill"], [data-testid="zoom-bar"]'));
  await appear(videoNode.locator('img[src*="/media"]'), 90_000);
  await sleep(800);
  await shot('05-video-done.png');
  ok('视频节点：按首帧生成了视频');

  // 7. the script tab turns lines into a chain of video nodes
  await page.getByTestId('left-tab-script').click();
  await page.getByRole('button', { name: '填入示例' }).click();
  const before = await page.locator('.react-flow__node').count();
  check('画布上的节点全部都在页面里（这样「适应屏幕」不会漏掉谁）', before === 2, String(before));
  await page.getByRole('button', { name: /把 \d+ 个镜头放到画布/ }).click();
  await sleep(700);
  const after = await page.locator('.react-flow__node').count();
  // the example has 3 shots: 3 video nodes and a tail-frame node between each pair
  check('剧本转分镜：一行一镜，镜头之间自动加「抽尾帧」节点', after === before + 5, `${before} → ${after} 个节点`);
  check('放好之后整条分镜都在视野里', (await page.locator('.react-flow__node').evaluateAll((els) => els.every((el) => { const r = el.getBoundingClientRect(); return r.left >= 80 && r.right <= innerWidth && r.top >= 56 && r.bottom <= innerHeight; }))) === true);
  await shot('06-script-chain.png');
  {
    const t0 = Date.now();
    let count = -1;
    while (Date.now() - t0 < 6000) {
      try {
        count = JSON.parse(readFileSync(join(projectDirOf(), 'canvas.json'), 'utf8')).nodes.length;
      } catch {
        /* mid-write */
      }
      if (count === after) break;
      await sleep(200);
    }
    check('分镜放上去之后已经自动保存', count === after, `canvas.json 里 ${count} 个节点，等了 ${Date.now() - t0} 毫秒`);
  }

  // 8. reload: the project reopens with everything in place
  await page.reload({ waitUntil: 'domcontentloaded' });
  await appear(page.locator('.react-flow__node').first(), 30_000);
  await page.keyboard.press('f'); // nodes outside the view are not in the DOM
  await appear(imageNode.locator('img[src*="/media"]'), 30_000);
  await appear(videoNode.locator('img[src*="/media"]'), 30_000);
  check('刷新页面后工程自动打开，两个结果都还在', (await page.locator('.react-flow__node').count()) === after);
  await sleep(2600);
  await shot('07-after-reload.png');
  check('顶栏显示已自动保存', (await page.getByText('已自动保存').count()) === 1, (await page.locator('.pointer-events-auto.flex.min-w-0').first().textContent()) ?? '');
  await shot('07-after-reload.png');

  // 9. what the engine saw, and what never left the host
  const state = fake.state();
  check('引擎收到 1 次生图和 1 次视频任务', state.generateCalls === 2, `generate 调用 ${state.generateCalls} 次`);
  check('提交前先向引擎核对过参数', state.previewCalls >= 2, `preview-cmd 调用 ${state.previewCalls} 次`);
  // every /api/status makes the real Studio start an engine self-check, so it must be read rarely
  check('没有反复拉起引擎自检（状态接口读得很少）', state.statusCalls <= 3, `status 调用 ${state.statusCalls} 次，task 调用 ${state.requests.filter((r) => r.url === '/api/task').length} 次`);
  check('没有碰过引擎的取消 / 删除 / 暂停接口', state.forbidden.length === 0, JSON.stringify(state.forbidden));
  check('上传给引擎的文件名全是英文数字', state.uploads.every((u) => /^[\x20-\x7e]+$/.test(u.name)), state.uploads.map((u) => u.name).join(', '));
  check('引擎的密钥没有进到页面', secretHits.length === 0, secretHits.join(' '));
  check('视频任务带的是首帧（不是纯文生视频）', state.lastGenerate?.params?.first_frame ? String(state.lastGenerate.params.first_frame).length > 0 : false);

  // 10. files on disk
  const projectDir = join(tmp, 'projects', readdirSync(join(tmp, 'projects'))[0]);
  const files = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
  const images = files(join(projectDir, 'outputs', 'images'));
  const videos = files(join(projectDir, 'outputs', 'videos'));
  const runs = files(join(projectDir, 'runs'));
  check('结果归档进了工程的 outputs/images 和 outputs/videos', images.length === 1 && videos.length === 1, `${images.join(', ')} | ${videos.join(', ')}`);
  check('归档文件名纯英文数字', [...images, ...videos, ...runs].every((f) => /^[\x20-\x7e]+$/.test(f)), [...images, ...videos].join(', '));
  const canvas = JSON.parse(readFileSync(join(projectDir, 'canvas.json'), 'utf8'));
  check('素材只记路径，工程里没有复制任何原文件', canvas.nodes.every((n) => !n.data?.source), '');

  check('浏览器控制台没有报错', consoleErrors.length === 0, [...new Set(consoleErrors)].slice(0, 5).join(' | '));
} catch (err) {
  fail('流程中途出错', String(err?.message ?? err).split('\n').slice(0, 6).join(' '));
  try {
    await shot('99-failure.png');
  } catch {
    /* page may be gone */
  }
  console.error(err);
} finally {
  await browser.close().catch(() => undefined);
  host.kill();
  await fake.close();
  await sleep(300);
  rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; failed: ${failed.map((f) => f.name).join('; ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
