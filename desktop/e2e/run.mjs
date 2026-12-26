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
  JSON.stringify({ projectsDir: join(tmp, 'projects'), studioBaseUrl: fake.baseUrl, studioDir: null, ffmpegPath: null, libraryRoots: [join(tmp,'assets')], recentProjects: [], lastProjectDir: null, pollSeconds: 1 }, null, 2),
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

// Starting again on the same data folder must not bring up a second service on the next port:
// it hands back the address of the one that is running and exits.
{
  const again = spawn(process.execPath, [bundle, '--port=0', `--data=${join(tmp, 'data')}`, '--no-open'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
  await appear(page.getByText('双击或右键添加节点'));
  check('新建画布后标题显示在顶栏', (await page.getByTitle('点击改名').textContent()) === 'E2E 夜港栈桥');

  for (const [width, height] of [[390,810], [1366,650], [2048,1160]]) {
    await page.setViewportSize({ width, height });
    await sleep(250);
    const inside = await page.locator('.tc-top button,.tc-rail button,.tc-start button,[data-testid="zoom-bar"]').evaluateAll(els => els.every(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0 && el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
    }));
    check('画布工具均可见且无遮挡 ' + width, inside);
    await shot('canvas-' + width + '.png');
    await page.getByRole('button', {name:'添加节点',exact:true}).click();
    const menu = page.getByTestId('context-menu');
    await appear(menu);
    await menu.hover();
    await page.mouse.wheel(0, 500);
    await sleep(250);
    await page.keyboard.press('End');
    check('滚动菜单保持打开并可用键盘跳到末项 ' + width, await menu.evaluate(el => el.contains(document.activeElement) && el.scrollTop + el.clientHeight >= el.scrollHeight - 80));
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({width:1600,height:900});
  await sleep(300);
  check('从窄屏恢复桌面时还原参数面板偏好', await page.getByRole('button',{name:'收起右侧参数面板'}).isVisible());
  await page.getByRole('button', { name: '生成图片', exact: true }).click();
  await appear(page.locator('.react-flow__node'));
  await sleep(600);
  await page.getByRole('button', {name:'撤销 (Ctrl+Z)'}).click();
  await appear(page.getByText('从这里开始创作'));
  ok('空画布可以直接生图，撤销后恢复空画布');

  // 3. add an image node from the canvas menu and give it a prompt
  await page.mouse.click(700, 780, { button: 'right' });
  await appear(page.getByTestId('context-menu'));
  await sleep(220);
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
  await imageNode.locator('textarea').first().press('Control+Enter');
  await appear(imageNode.locator('img[src*="/media"]'), 60_000);
  await sleep(600);
  await shot('03-image-done.png');
  ok('生图节点：提交 → 生成 → 结果出现在节点里');

  // Helpers for a canvas whose viewport moves on its own (new nodes are slid into view):
  // everything below is measured at the time, never assumed.
  const nodeBoxes = () =>
    page.locator('.react-flow__node').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.getAttribute('data-id'), x: r.x, y: r.y, w: r.width, h: r.height };
      }),
    );
  // The part of the window that is canvas: right of the left panel, left of the inspector, between the bars.
  const CANVAS = { left: 412, right: 1272, top: 70, bottom: 790 };
  /** A point on empty canvas right now: clear of every node. */
  const blankPoint = async (candidates) => {
    const boxes = await nodeBoxes();
    for (const [x, y] of candidates) {
      if (x < CANVAS.left || x > CANVAS.right || y < CANVAS.top || y > CANVAS.bottom) continue;
      if (boxes.some((b) => x >= b.x - 28 && x <= b.x + b.w + 28 && y >= b.y - 28 && y <= b.y + b.h + 28)) continue;
      return { x, y };
    }
    throw new Error(`no empty canvas spot left among ${candidates.length} candidates`);
  };
  /** A top-left corner with room for a box of `w × h` screen pixels, clear of every node. */
  const freeSpot = (w, h) =>
    page.evaluate(
      ({ w, h, CANVAS, boxes }) => {
        const fits = (x, y) => x >= CANVAS.left && y >= CANVAS.top && x + w <= CANVAS.right && y + h <= CANVAS.bottom && !boxes.some((b) => x < b.x + b.w + 24 && x + w > b.x - 24 && y < b.y + b.h + 24 && y + h > b.y - 24);
        for (let y = CANVAS.top; y <= CANVAS.bottom - h; y += 30) for (let x = CANVAS.left; x <= CANVAS.right - w; x += 30) if (fits(x, y)) return { x, y };
        return null;
      },
      { w, h, CANVAS, boxes: boxesNow },
    );
  let boxesNow = [];
  const spotFor = async (w, h) => {
    boxesNow = await nodeBoxes();
    const spot = await freeSpot(w, h);
    if (!spot) throw new Error(`no room left for a ${Math.round(w)}×${Math.round(h)} node`);
    return spot;
  };
  const zoomLevel = async () => Number((await page.locator('[data-testid="zoom-bar"]').getByText(/^\d+%$/).textContent()).replace('%', '')) / 100;
  const zoomOut = async (times) => {
    for (let i = 0; i < times; i++) {
      await page.getByRole('button', { name: '缩小', exact: true }).click();
      await sleep(300);
    }
  };
  /** A new node from the canvas menu, made with room for its whole box so nothing ends up underneath. */
  const addFromMenu = async (name, size) => {
    const z = await zoomLevel();
    const at = await spotFor(size.w * z, size.h * z);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await appear(page.getByTestId('context-menu'));
    await page.getByRole('menuitem', { name }).click();
    const made = page.locator('.react-flow__node').last();
    await appear(made);
    await sleep(700);
    return made;
  };
  const GEN_SIZE = { w: 440, h: 500 };
  const TEXT_SIZE = { w: 250, h: 170 };
  const nodeById = (id) => page.locator(`.react-flow__node[data-id="${id}"]`);
  /** Press on a handle and drag to `to`. Resolves with the "let go and it lands here" callout's text while still hovering. */
  const pullWire = async (handle, to) => {
    const hb = await handle.boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + 40, hb.y + 30, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 14 });
    await sleep(350);
    return page.getByTestId('link-callout').first().textContent({timeout: 600}).catch(() => null);
  };

  // 5. pull a wire from the finished picture onto empty canvas and pick "use it as the first frame"
  const dropAt = await blankPoint([[1180, 300], [1050, 300], [900, 250], [1180, 480], [1000, 480], [560, 250], [1180, 150]]);
  const overBlank = await pullWire(imageNode.locator('.tc-handle-out'), dropAt);
  await page.mouse.up();
  check('线拖在空白处时不提示"会接到哪里"', overBlank === null, String(overBlank));
  await appear(page.getByTestId('quick-add'));
  await shot('04-quick-add.png');
  await page.getByRole('menuitem', { name: '当首帧，生成视频' }).click();
  const videoId = await page.locator('.react-flow__node').last().getAttribute('data-id');
  const videoNode = nodeById(videoId);
  await appear(videoNode);
  await sleep(700);
  check('拉线后一键接上「视频」节点，首帧已连好', (await videoNode.locator('.react-flow__handle.connected').count()) >= 1);
  check('连线上画布了', (await page.locator('.react-flow__edge').count()) === 1);

  // 6. generate the video
  await videoNode.locator('textarea').first().fill('白毛少女拎着一盏灯从画面右侧缓缓走来。');
  await videoNode.getByRole('button', { name: '生成', exact: true }).click();
  await appear(page.locator('[data-testid="queue-pill"], [data-testid="zoom-bar"]'));
  await appear(videoNode.locator('[class*="group/r"] img[src*="/media"]'), 90_000);
  await sleep(800);
  await shot('05-video-done.png');
  ok('视频节点：按首帧生成了视频');

  await videoNode.locator('textarea').first().click();
  await sleep(360);
  check('点击提示词后仍选中正确的节点', await page.getByTestId('inspector').isVisible() && (await videoNode.getAttribute('class')).includes('selected'));
  await page.getByRole('button',{name:'接着做'}).first().click({timeout:5000});
  await appear(page.getByTestId('context-menu'),4000);
  await page.keyboard.press('Escape');
  check('Esc 只关闭接着做菜单，保留节点选择', !await page.getByTestId('context-menu').isVisible() && await page.getByTestId('inspector').isVisible());
  await videoNode.locator('textarea').first().click({button:'right'});
  check('在提示词框右键不弹出节点操作', !await page.getByTestId('context-menu').isVisible());

  // 7. let a wire go on a node itself, not on one of its rings: it goes to the input that fits.
  //    (Zoomed out first, so the two nodes already here leave room for the ones added below.)
  let secondId = '';
  await zoomOut(4);
  {
    // A point on the video node's title row, measured each time: selecting a new node can slide the canvas.
    const onVideoTitle = async () => {
      const vb = await videoNode.boundingBox();
      return { x: vb.x + vb.width * 0.5, y: vb.y + 8 * (await zoomLevel()) };
    };
    const secondImage = await addFromMenu('生图节点', GEN_SIZE);
    secondId = await secondImage.getAttribute('data-id');
    const callout = await pullWire(secondImage.locator('.tc-handle-out'), await onVideoTitle());
    check('拖到节点上时提示会接到哪里', (callout ?? '').includes('松开：接到「尾帧」'), String(callout));
    await shot('08-drop-on-node.png');
    await page.mouse.up();
    await sleep(400);
    check('松手就接上了：第二张图成了尾帧（首帧已被占用）', (await page.locator('.react-flow__edge').count()) === 2);

    // a text node let go on the same video node becomes its prompt
    const textNode = await addFromMenu('文本节点', TEXT_SIZE);
    const textCallout = await pullWire(textNode.locator('.tc-handle-out'), await onVideoTitle());
    await page.mouse.up();
    await sleep(400);
    check('文字拖到视频节点上 → 接到「提示词」', (textCallout ?? '').includes('松开：接到「提示词」') && (await page.locator('.react-flow__edge').count()) === 3, String(textCallout));
    await shot('08b-linked.png');
  }

  // 9. the other way round: pull from an input ring, let go on empty canvas, make what feeds it
  {
    const secondImage = nodeById(secondId);
    const edgesBefore = await page.locator('.react-flow__edge').count();
    const at = await blankPoint([[1180, 170], [1050, 170], [900, 170], [620, 240], [1180, 480], [1000, 480]]);
    const ring = secondImage.locator('.react-flow__handle[data-handleid="in:prompt"]');
    const hb = await ring.boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x - 60, hb.y - 40, { steps: 6 });
    await page.mouse.move(at.x, at.y, { steps: 14 });
    await page.mouse.up();
    await appear(page.getByTestId('quick-add'));
    check('从输入环拉线到空白处：问"接一个什么节点进来"', (await page.getByText('接一个什么节点进来当「提示词」？').count()) === 1);
    await shot('09-quick-add-in.png');
    await page.getByRole('menuitem', { name: '新建「文本」并连上' }).click();
    const newest = page.locator('.react-flow__node').last();
    await appear(newest);
    const newestId = await newest.getAttribute('data-id');
    let wire = null;
    for (let i = 0; i < 30 && !wire; i++) {
      await sleep(200);
      try {
        wire = JSON.parse(readFileSync(join(projectDirOf(), 'canvas.json'), 'utf8')).edges.find((e) => e.source === newestId && e.target === secondId) ?? null;
      } catch {
        /* mid-write */
      }
    }
    check('新文字节点已经连进那个「提示词」', wire?.targetHandle === 'in:prompt' && (await page.locator('.react-flow__edge').count()) === edgesBefore + 1, JSON.stringify(wire));
  }

  // Put the mouse on a wire where nothing covers it: walk along the wire's path until the topmost
  // element there belongs to the wire. Paths are drawn in flow coordinates, so screen coordinates
  // come from the path's own transform. Returns the point, or null when the wire is covered all along.
  const hoverWire = async (edgeId) => {
    const el = page.locator(`.react-flow__edge[data-id="${edgeId}"]`);
    for (const frac of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82, 0.1, 0.9]) {
      const pt = await el.evaluate((g, f) => {
        const p = g.querySelector('.react-flow__edge-interaction') ?? g.querySelector('path');
        const q = p.getPointAtLength(p.getTotalLength() * f);
        const s = new DOMPoint(q.x, q.y).matrixTransform(p.getScreenCTM());
        return { x: s.x, y: s.y };
      }, frac);
      const clear = await el.evaluate((edge, q) => document.elementFromPoint(q.x, q.y)?.closest('.react-flow__edge') === edge, pt);
      if (clear) {
        await page.mouse.move(pt.x, pt.y);
        return pt;
      }
    }
    return null;
  };

  // 10. double-click on empty canvas opens the same "add something" menu as right-click
  {
    const at = await blankPoint([[1180, 170], [1050, 170], [900, 170], [620, 240], [1180, 480]]);
    const zoom = await page.getByTestId('zoom-bar').textContent();
    await page.mouse.dblclick(at.x, at.y);
    await appear(page.getByTestId('context-menu'), 5000);
    await sleep(320);
    check('双击空白处只打开菜单，不改变画布缩放', zoom === await page.getByTestId('zoom-bar').textContent());
    await page.keyboard.press('Escape');
    await sleep(250);
  }

  // 11. a library item let go on a node: a source node is made for it, left of that node, already wired in
  {
    // Zooming out left the picture node behind the left panel; "fit" brings every node back into the open area.
    await page.getByRole('button', { name: '适应屏幕 (F)' }).click();
    await sleep(800);
    const nodesBefore = await page.locator('.react-flow__node').count();
    const edgesBefore = await page.locator('.react-flow__edge').count();
    await imageNode.click({ button: 'right' });
    await appear(page.getByTestId('context-menu'));
    await page.getByRole('menuitem', { name: '存入素材库' }).click();
    if (!await page.getByTestId('left-tab-assets').isVisible()) await page.getByTestId('rail-assets').click();
    await page.getByTestId('left-tab-assets').click();
    await page.locator('.tc-library').getByRole('button',{name:'图片',exact:true}).click();
    const cellSelector = 'button[draggable="true"][title*="· 结果"]';
    await appear(page.locator(cellSelector).first(), 10_000);
    const target = await videoNode.boundingBox();
    await page.dragAndDrop(cellSelector, `.react-flow__node[data-id="${videoId}"]`, { targetPosition: { x: target.width * 0.5, y: 30 } });
    await sleep(700);
    const added = page.locator('.react-flow__node').last();
    const addedId = await added.getAttribute('data-id');
    const addedClass = (await added.getAttribute('class')) ?? '';
    const box = await added.boundingBox();
    check('素材拖到节点上：新建了一个图片节点', (await page.locator('.react-flow__node').count()) === nodesBefore + 1 && /react-flow__node-image(\s|$)/.test(addedClass), addedClass);
    const others = (await nodeBoxes()).filter((b) => b.id !== addedId);
    const under = others.find((b) => box.x < b.x + b.w && box.x + box.width > b.x && box.y < b.y + b.h && box.y + box.height > b.y);
    check('新节点落在目标节点旁边，不压着任何节点', !under, under ? `压住了 ${under.id}` : `${Math.round(box.x)},${Math.round(box.y)}`);
    let wire = null;
    for (let i = 0; i < 30 && !wire; i++) {
      await sleep(200);
      try {
        wire = JSON.parse(readFileSync(join(projectDirOf(), 'canvas.json'), 'utf8')).edges.find((e) => e.source === addedId && e.target === videoId) ?? null;
      } catch {
        /* mid-write */
      }
    }
    check('并且已经接进视频节点（首帧、尾帧、提示词都占了，落到「参考」）', wire?.targetHandle?.startsWith('in:ref') === true && (await page.locator('.react-flow__edge').count()) === edgesBefore + 1, JSON.stringify(wire));
    const free = await hoverWire(wire.id);
    if (!free) throw new Error('没有找到可点击的目标连线');
    const wireEl = page.locator('.react-flow__edge[data-id="' + wire.id + '"]');
    const noCross = async () => (await page.locator('[data-testid="wire-cut"],[aria-label="断开这条连线"]').count()) === 0;
    await sleep(180);
    check('悬停连线没有删除叉号', await noCross());
    await page.mouse.click(free.x, free.y);
    await page.mouse.move(800, 50);
    await sleep(400);
    check('选中连线再移开鼠标没有悬浮叉号', await noCross() && await wireEl.count() === 1);
    const openDelete = async () => {
      const pt = await hoverWire(wire.id);
      if (!pt) throw new Error('找不到目标连线');
      await page.mouse.click(pt.x, pt.y, {button:'right'});
      const item = page.getByRole('menuitem', { name:'删除这条连线', exact:true });
      await appear(item, 4000);
      return item;
    };
    await openDelete();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Delete');
    check('取消菜单和按删除键都不误删连线', !await page.getByTestId('context-menu').isVisible() && await wireEl.count() === 1);
    const item = await openDelete();
    await sleep(250);
    await shot('11-wire-context.png');
    await item.click();
    await sleep(350);
    check('右键删除只断开目标连线，保留节点', !await wireEl.count() && await page.locator('.react-flow__edge').count() === edgesBefore && await page.locator('.react-flow__node').count() === nodesBefore + 1);
    await page.keyboard.press('Control+z');
    await sleep(600);
    check('断开的连线能撤销回来', await wireEl.count() === 1 && await noCross() && (await page.locator('.react-flow__edge').count()) === edgesBefore + 1, String(await page.locator('.react-flow__edge').count()));
    await shot('10-library-drop-on-node.png');
  }

  // 7. the script tab turns lines into a chain of video nodes
  await page.getByTestId('left-tab-script').click();
  await page.getByRole('button', { name: '填入示例' }).click();
  const before = await page.locator('.react-flow__node').count();
  check('画布上的节点全部都在页面里（这样「适应屏幕」不会漏掉谁）', before === 6, String(before));
  await page.getByRole('button', { name: /把 \d+ 个镜头放到画布/ }).click();
  await sleep(700);
  const after = await page.locator('.react-flow__node').count();
  // the example has 3 shots: 3 video nodes and a tail-frame node between each pair
  check('剧本转分镜：一行一镜，镜头之间自动加「抽尾帧」节点', after === before + 5, `${before} → ${after} 个节点`);
  // The canvas fits everything once the new nodes have a size and the slide has played; wait for it to settle.
  const allInView = () => page.locator('.react-flow__node').evaluateAll((els) => els.every((el) => { const r = el.getBoundingClientRect(); return r.left >= 80 && r.right <= innerWidth && r.top >= 56 && r.bottom <= innerHeight; }));
  let inView = false;
  let waited = 0;
  for (let i = 0; i < 50 && !inView; i++) {
    await sleep(200);
    waited += 200;
    inView = await allInView();
  }
  check('放好之后整条分镜都在视野里', inView, `等了 ${waited} 毫秒`);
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
  // A dropped library cell makes a node that points at a file: a link, and the only files inside the
  // project are the ones this canvas produced itself.
  const sources = canvas.nodes.filter((n) => n.data?.source).map((n) => resolve(n.data.source.path));
  const ownOutputs = join(resolve(projectDir), 'outputs').toLowerCase();
  check('素材只记路径，工程里没有复制任何原文件', sources.length > 0 && sources.every((p) => existsSync(p) && p.toLowerCase().startsWith(ownOutputs)), sources.join(', '));

  check('浏览器标签页写着画布的名字', (await page.title()) === 'E2E 夜港栈桥 · TelaCanvas', await page.title());
  await page.getByLabel('显示小地图').click();
  await appear(page.locator('.tc-map'));
  const lib=page.locator('.tc-library');
  await page.getByTestId('rail-assets').click();
  await lib.getByText('我的收藏',{exact:true}).click();
  await appear(lib.locator('article img').first());
  await lib.getByLabel('设置素材分类').first().selectOption('场景');
  await lib.getByLabel('收藏分类').selectOption('场景');
  await appear(lib.locator('article img').first());
  await lib.locator('article button[draggable=true]').first().click();
  await appear(page.getByRole('dialog',{name:'预览'}));
  await page.keyboard.press('Escape');
  ok('收藏重载、分类筛选和预览');
  await lib.getByText('当前画布',{exact:true}).click();
  await sleep(600);
  await shot('library-map.png');
  await lib.getByPlaceholder('搜索素材名称').fill('不存在的素材');
  await appear(lib.getByText('没有匹配的素材'));
  const dir = join(tmp,'assets');
  mkdirSync(join(dir,'角色'),{recursive:true});
  const img=readFileSync(join(projectDir,'outputs','images',images[0]));
  for(let i=1;i<=85;i++)writeFileSync(join(dir,'场景'+i+'.png'),img);
  await lib.getByText('本地文件夹',{exact:true}).click();
  await lib.getByRole('button',{name:dir,exact:true}).click();
  await appear(lib.getByText('角色',{exact:true}));
  await lib.getByText(/加载更多/).click();
  check('文件夹分页加载',await lib.locator('article').count()===85);
  await lib.getByPlaceholder('搜索素材名称').fill('场景85');
  await appear(lib.locator('article img'));
  check('本地文件名搜索',await lib.locator('article').count()===1);
  await lib.getByLabel('收起面板').click();
  await page.getByLabel('隐藏小地图').click();
  ok('素材搜索和小地图开关');
  await page.getByRole('button',{name:'设置',exact:true}).click();
  const dialog=page.getByRole('dialog');
  // Chromium reports the deliberately injected HTTP 400 as a console error.
  const beforeMismatch = consoleErrors.length;
  let simulateOldHost = true;
  const oldHost = async route => {
    if (simulateOldHost && route.request().postDataJSON()?.method === 'system.report') {
      simulateOldHost = false;
      await route.fulfill({status:400,json:{ok:false,error:{code:'bad_request',message:'未知的请求：system.report'}}});
    } else await route.continue();
  };
  await page.route('**/rpc',oldHost);
  await dialog.getByText('环境检测',{exact:true}).click();
  await appear(dialog.getByText(/画布服务版本较旧/));
  check('旧画布服务明确提示重启，不误报 Studio 未连接',!(await dialog.innerText()).includes('Studio 未连接'));
  await page.unroute('**/rpc',oldHost);
  if (!simulateOldHost && consoleErrors[beforeMismatch]?.includes('status of 400 (Bad Request)')) consoleErrors.splice(beforeMismatch,1);
  await dialog.getByText('重新检测',{exact:true}).click();
  await appear(dialog.getByText('处理器',{exact:true}));
  await dialog.getByText('模型下载',{exact:true}).click();
  await dialog.getByLabel('下载源',{exact:true}).selectOption('modelscope');
  await dialog.getByText('应用配置',{exact:true}).click();
  await appear(dialog.getByText('模型配置已应用'));
  await dialog.getByRole('checkbox').check();
  await dialog.getByText('开始下载',{exact:true}).click();
  await appear(dialog.getByText('已安装',{exact:true}).last(),10000);
  await page.waitForSelector('label input[type=checkbox]:checked:disabled',{timeout:10000});
  ok('环境检测、保存下载源、提交与回读安装状态');
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:810});
  await sleep(400);
  await page.getByRole('button',{name:'新建 / 打开画布'}).click();
  await page.getByRole('dialog').getByText('新建画布',{exact:true}).click();
  await page.getByPlaceholder('比如：基石 · 夜港栈桥').fill('窄屏项目');
  await page.getByRole('dialog').getByRole('button',{name:'新建',exact:true}).click();
  await page.getByRole('button', {name:'生成视频',exact:true}).click();
  const narrowNode = page.locator('.react-flow__node').first();
  await appear(narrowNode);
  await sleep(1000);
  const bounds = await narrowNode.boundingBox();
  check('窄屏视频节点完整可见',bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 118 && bounds.y + bounds.height < 743, JSON.stringify(bounds));
  await shot('mobile-node.png');
  await narrowNode.locator('textarea').first().fill('切换前的最后一次输入');
  await page.getByRole('button',{name:'新建 / 打开画布'}).click();
  await page.getByRole('dialog').getByText('E2E 夜港栈桥',{exact:true}).first().click();
  await appear(page.getByTitle('点击改名').filter({hasText:'E2E'}));
  await page.getByRole('button',{name:'新建 / 打开画布'}).click();
  await page.getByRole('dialog').getByText('窄屏项目',{exact:true}).first().click();
  await appear(page.getByTitle('点击改名').filter({hasText:'窄屏项目'}));
  check('切换工程再打开保留最后输入',await narrowNode.locator('textarea').first().inputValue() === '切换前的最后一次输入');
  await page.getByTestId('rail-assets').click();
  await lib.getByText('我的收藏',{exact:true}).click();
  await lib.locator('article img').first().waitFor({timeout:6000});
  await page.waitForFunction(()=>document.querySelector('article img')?.naturalWidth>0,null,{timeout:6000});
  await lib.getByTitle('添加到画布').first().click();
  await appear(page.locator('.react-flow__node-image'));
  ok('跨项目收藏可以重新加载并放置');
  check('模型和硬件响应不含 Studio 密钥',secretHits.length===0);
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
