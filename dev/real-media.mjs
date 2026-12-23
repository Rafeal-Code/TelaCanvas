// Round 10 real check (whole-page HTTP, real server + real FFmpeg, temporary project only):
//   - a >8 MiB clip and a >100 MiB clip are imported into a temp project copy
//   - real posters are built, /media honors Range/206 on the big file, media URLs never carry the
//     long-lived service key
//   - cards mount no <video> until clicked; click plays; dragging the progress bar seeks to the
//     middle of both clips; switching views/shots unloads players; two canvas nodes never play at
//     once; repeated play → switch shot → return leaves no video / blob URL and no runaway memory
//   - corrupt and missing originals show 原片已保存 / 预览失败 vs 原片文件丢失, and 重建预览 really
//     calls the server with rebuild:true (still failing cleanly for the corrupt file)
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-media.mjs
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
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
const MiB = 1024 * 1024;
const base = mkdtempSync(join(tmpdir(), 'storydesk-realmedia-'));
const mediaDir = join(base, 'media');
mkdirSync(mediaDir, { recursive: true });
const shotsDir = join(root, 'dev', 'shots');
mkdirSync(shotsDir, { recursive: true });

let server;
const cleanup = () => {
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
};
process.on('exit', cleanup);

const ffmpeg = (args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', ...args], { stdio: 'pipe' });

// ---- test clips (single-thread FFmpeg, short low-res source; big = stream-copied loop) ----------
const smallPath = join(mediaDir, 'clip_small.mp4');
ffmpeg([
  '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=20',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '4M', '-minrate', '4M', '-maxrate', '4M', '-bufsize', '8M',
  '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', smallPath,
]);
const bigPath = join(mediaDir, 'clip_big.mp4');
ffmpeg(['-stream_loop', '11', '-i', smallPath, '-c', 'copy', '-movflags', '+faststart', bigPath]);
const smallSize = statSync(smallPath).size;
const bigSize = statSync(bigPath).size;
const portraitPath = join(mediaDir, 'clip_portrait.mp4');
ffmpeg([
  '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24:duration=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', portraitPath,
]);
const portraitSize = statSync(portraitPath).size;
const corruptPath = join(mediaDir, 'corrupt.mp4');
writeFileSync(corruptPath, 'this is not a playable video file');
const gonePath = join(mediaDir, 'gone.mp4');
writeFileSync(gonePath, 'placeholder that will be imported and then removed');

// ---- real server in web mode ----------------------------------------------------------------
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

const loaded = await rpc('sample.load', {});
if (!loaded.ok) throw new Error(`sample.load failed: ${JSON.stringify(loaded).slice(0, 300)}`);
const imported = await rpc('assets.importPaths', { paths: [smallPath, bigPath, portraitPath, corruptPath, gonePath] });
if (!imported.ok) throw new Error(`import failed: ${JSON.stringify(imported).slice(0, 300)}`);
const idOf = (name) => imported.assets.find((a) => a.name === name)?.id;
const ids = { small: idOf('clip_small.mp4'), big: idOf('clip_big.mp4'), portrait: idOf('clip_portrait.mp4'), corrupt: idOf('corrupt.mp4'), gone: idOf('gone.mp4') };
const smallRec = imported.assets.find((a) => a.id === ids.small);
const portraitRec = imported.assets.find((a) => a.id === ids.portrait);
const projectFile = imported.path;
const projectDir = dirname(projectFile);

// remove the imported "gone" original to test the source-missing state (temp project only)
const goneAsset = imported.assets.find((a) => a.id === ids.gone);
unlinkSync(join(projectDir, goneAsset.file));

// put both playable clips on the canvas so the single-active / switch-shot checks can use nodes
const ep = imported.project.episodes[0];
await rpc('project.commit', {
  ops: [
    {
      op: 'set_layout',
      episodeId: ep.id,
      nodes: {
        [`asset:${ids.small}`]: { x: 80, y: 620, w: 320, h: 280 },
        [`asset:${ids.big}`]: { x: 470, y: 620, w: 320, h: 280 },
        [`asset:${ids.portrait}`]: { x: 860, y: 620, w: 260, h: 280 },
      },
    },
  ],
});
const projectBefore = readFileSync(projectFile, 'utf8');
const previewsDir = join(projectDir, '.previews');

// ---- server-side media checks with the real big file ---------------------------------------
const prepared = await rpc('media.prepare', { assetId: ids.small, kinds: ['poster'] });
const preparedBig = await rpc('media.prepare', { assetId: ids.big, kinds: ['poster'] });
check(
  'importing clips records real dimensions/duration (ffprobe) so previews can match the clip shape',
  smallRec?.width === 640 && smallRec?.height === 360 && Math.round(smallRec?.duration ?? 0) === 20 &&
    portraitRec?.width === 360 && portraitRec?.height === 640 && Math.round(portraitRec?.duration ?? 0) === 3,
  { small: { w: smallRec?.width, h: smallRec?.height, d: smallRec?.duration }, portrait: { w: portraitRec?.width, h: portraitRec?.height, d: portraitRec?.duration } },
);
check(
  '>8 MiB and >100 MiB clips are real test files and both get real FFmpeg posters',
  smallSize > 8 * MiB && bigSize > 100 * MiB && prepared.ok && prepared.preview.poster?.ok && preparedBig.preview.poster?.ok &&
    existsSync(join(previewsDir, `${ids.small}-poster.jpg`)) && existsSync(join(previewsDir, `${ids.big}-poster.jpg`)),
  { smallBytes: smallSize, bigBytes: bigSize, posterSmall: prepared.preview?.poster, posterBig: preparedBig.preview?.poster },
);
const bigGrantRes = await rpc('media.grant', { assetId: ids.big, variant: 'original' });
const bigGrant = bigGrantRes;
const bigHead = await fetch(bigGrant.url, { method: 'HEAD' });
const bigRange = await fetch(bigGrant.url, { headers: { range: 'bytes=104857600-104857699' } });
const bigRangeBuf = await bigRange.arrayBuffer();
check(
  'controlled /media streams the >100 MiB original with HEAD and Range 206, without the service key',
  bigGrantRes.ok &&
    new URL(bigGrant.url).origin === panel.origin &&
    new URL(bigGrant.url).hash === '' &&
    !bigGrant.url.includes(serviceKey) &&
    bigHead.status === 200 &&
    Number(bigHead.headers.get('content-length')) === bigSize &&
    bigRange.status === 206 &&
    bigRange.headers.get('content-range') === `bytes 104857600-104857699/${bigSize}` &&
    bigRangeBuf.byteLength === 100,
  { status: bigRange.status, range: bigRange.headers.get('content-range'), headLength: bigHead.headers.get('content-length'), urlHasKey: bigGrant.url.includes(serviceKey) },
);

// ---- browser: full-page HTTP entry ---------------------------------------------------------
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
    localStorage.removeItem('storydesk:board-mode:v1');
    localStorage.removeItem('storydesk:canvas-prefs:v1');
  } catch {
    /* opaque origin */
  }
  const created = URL.createObjectURL.bind(URL);
  const revoked = URL.revokeObjectURL.bind(URL);
  window.__mediaBlobStats = { created: 0, revoked: 0 };
  URL.createObjectURL = (blob) => {
    window.__mediaBlobStats.created++;
    return created(blob);
  };
  URL.revokeObjectURL = (url) => {
    window.__mediaBlobStats.revoked++;
    return revoked(url);
  };
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 220)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 220)}`));
page.setDefaultTimeout(20000);
const mediaResponses = [];
page.on('response', (r) => {
  if (r.url().includes('/media/')) {
    mediaResponses.push({ url: r.url(), status: r.status(), type: r.headers()['content-type'] ?? '' });
  }
});
const prepareRequests = [];
page.on('request', (r) => {
  if (r.method() === 'POST' && r.url().endsWith('/api/media.prepare')) {
    try {
      prepareRequests.push(r.postDataJSON());
    } catch {
      /* ignore */
    }
  }
});
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });
const clickShot = (no) =>
  page.evaluate((n) => {
    const el = document.querySelector(`.shot-row[data-shot-no="${n}"]`);
    if (!el) throw new Error(`missing shot row ${n}`);
    el.click();
  }, no);
const dragSeek = async (ratio) => {
  const seek = page.locator('.detail-preview [data-video-seek]');
  const box = await seek.boundingBox();
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * ratio, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
};

try {
  await page.goto(panelUrl, { waitUntil: 'load' });
  await page.waitForSelector('.topbar', { timeout: 20000 });
  await page.waitForSelector('.node', { timeout: 20000 });
  const heap0 = await page.evaluate(() => (performance).memory?.usedJSHeapSize ?? null);

  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('.asset-card');
  await page.waitForFunction(
    () => document.querySelectorAll('.asset-video-poster img').length >= 3 && document.querySelectorAll('.asset-video-failed').length >= 2,
    null,
    { timeout: 15000 },
  );
  const cards = await page.evaluate(() => ({
    cards: document.querySelectorAll('.asset-card').length,
    posterImgs: document.querySelectorAll('.asset-video-poster img').length,
    failed: [...document.querySelectorAll('[data-video-card-failed]')].map((el) => el.textContent?.trim() ?? ''),
    videos: document.querySelectorAll('video').length,
  }));
  const videoMediaBeforeClick = mediaResponses.filter((r) => r.type.startsWith('video/')).length;
  check(
    'cards show posters only: no <video>, no original media fetched, failures labelled 原片已保存 vs 原片文件丢失',
    cards.cards === 5 && cards.posterImgs === 3 && cards.videos === 0 && videoMediaBeforeClick === 0 &&
      cards.failed.some((t) => t.includes('预览失败') && t.includes('原片已保存')) &&
      cards.failed.some((t) => t.includes('原片文件丢失')),
    { ...cards, videoMediaBeforeClick },
  );
  await shot('round-10-real-assets-1600.png');

  // ---- portrait clip: detail and canvas previews take the clip's 9:16 shape -----------------
  await page.locator('.asset-card', { hasText: 'clip_portrait.mp4' }).click();
  await page.waitForSelector('.detail-preview [data-video-poster-img]');
  await page.waitForFunction(() => {
    const el = document.querySelector('.detail-preview [data-video-player]');
    const img = document.querySelector('.detail-preview img');
    return !!el && el.getAttribute('data-video-state') === 'poster' && img?.naturalWidth === 360 && Math.abs(el.getBoundingClientRect().width / el.getBoundingClientRect().height - 360 / 640) < 0.03;
  }, null, { timeout: 10000 });
  const portraitDetail = await page.evaluate(() => {
    const el = document.querySelector('.detail-preview [data-video-player]');
    const r = el.getBoundingClientRect();
    return { ratio: +(r.width / r.height).toFixed(4), dataRatio: el.getAttribute('data-video-ratio'), w: Math.round(r.width), h: Math.round(r.height) };
  });
  await shot('round-10-real-portrait-detail-1600.png');
  check(
    'portrait clip: asset detail adapts its preview box to 9:16 instead of a fixed wide box',
    Math.abs(portraitDetail.ratio - 360 / 640) < 0.03 && portraitDetail.ratio < 0.7,
    portraitDetail,
  );

  // ---- play the >8 MiB clip, pause, drag to middle -----------------------------------------
  await page.locator('.asset-card', { hasText: 'clip_small.mp4' }).click();
  await page.waitForSelector('.detail-preview [data-video-poster-img]');
  check('detail starts poster-only before the click', (await page.locator('video').count()) === 0);
  await page.click('.detail-preview [data-video-poster]');
  await page.waitForSelector('.detail-preview [data-video-el]', { timeout: 10000 });
  await page.waitForFunction(() => {
    const v = document.querySelector('.detail-preview video');
    return !!v && v.currentTime > 0.5;
  }, null, { timeout: 10000 });
  const smallPlaying = await page.evaluate(() => {
    const el = document.querySelector('.detail-preview [data-video-player]');
    const v = document.querySelector('.detail-preview video');
    return {
      state: el?.getAttribute('data-video-state'),
      variant: el?.getAttribute('data-video-variant'),
      videos: document.querySelectorAll('video').length,
      src: v?.currentSrc ?? '',
      duration: v?.duration ?? 0,
      currentTime: v?.currentTime ?? 0,
      lastGrant: null,
    };
  });
  const smallUrl = new URL(smallPlaying.src);
  check(
    'clicking the poster plays the >8 MiB clip over full-page HTTP via /media (short-lived URL, no service key)',
    smallPlaying.state === 'playing' && smallPlaying.variant === 'original' && smallPlaying.videos === 1 &&
      smallUrl.pathname.startsWith('/media/') && smallUrl.hash === '' && !smallPlaying.src.includes(serviceKey) && smallPlaying.duration > 19,
    { ...smallPlaying, srcPath: smallUrl.pathname, hasKey: smallPlaying.src.includes(serviceKey) },
  );
  await page.locator('.detail-preview [data-video-toggle]').click();
  await page.waitForFunction(() => document.querySelector('.detail-preview video')?.paused === true, null, { timeout: 5000 });
  await dragSeek(0.6);
  const smallSeek = await page.evaluate(() => {
    const v = document.querySelector('.detail-preview video');
    return { t: v?.currentTime ?? 0, duration: v?.duration ?? 0, paused: v?.paused, text: document.querySelector('.detail-preview [data-video-time]')?.textContent?.trim() };
  });
  const range206 = mediaResponses.filter((r) => r.status === 206 && r.type.startsWith('video/')).length;
  check(
    'dragging the progress bar seeks the >8 MiB clip to 60% (paused), served with Range 206',
    smallSeek.paused === true && smallSeek.t > smallSeek.duration * 0.5 && smallSeek.t < smallSeek.duration * 0.72 && range206 >= 1,
    { ...smallSeek, range206 },
  );
  await shot('round-10-real-playing-small-1600.png');

  // ---- play the >100 MiB clip and jump to the middle ----------------------------------------
  await page.locator('.asset-card', { hasText: 'clip_big.mp4' }).click();
  await page.waitForSelector('.detail-preview [data-video-poster-img]');
  await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 6000 });
  await page.click('.detail-preview [data-video-poster]');
  await page.waitForSelector('.detail-preview [data-video-el]', { timeout: 12000 });
  await page.waitForFunction(() => {
    const v = document.querySelector('.detail-preview video');
    return !!v && v.currentTime > 0.5;
  }, null, { timeout: 12000 });
  await page.locator('.detail-preview [data-video-toggle]').click();
  await page.waitForFunction(() => document.querySelector('.detail-preview video')?.paused === true, null, { timeout: 5000 });
  await dragSeek(0.5);
  const bigSeek = await page.evaluate(() => {
    const v = document.querySelector('.detail-preview video');
    const el = document.querySelector('.detail-preview [data-video-player]');
    return {
      t: v?.currentTime ?? 0,
      duration: v?.duration ?? 0,
      paused: v?.paused,
      variant: el?.getAttribute('data-video-variant'),
      videos: document.querySelectorAll('video').length,
      text: document.querySelector('.detail-preview [data-video-time]')?.textContent?.trim(),
    };
  });
  const big206 = mediaResponses.filter((r) => r.status === 206 && r.type.startsWith('video/')).length;
  check(
    'the >100 MiB clip plays over HTTP and dragging jumps to the middle (≈120 s)',
    bigSeek.variant === 'original' && bigSeek.videos === 1 && bigSeek.paused === true && bigSeek.duration > 230 &&
      bigSeek.t > bigSeek.duration * 0.4 && bigSeek.t < bigSeek.duration * 0.62 && big206 >= 1,
    { ...bigSeek, big206 },
  );
  await shot('round-10-real-big-mid-1600.png');

  // ---- canvas: two nodes, one active player, switch shot unloads, memory stays flat ---------
  await page.click('.dock-btn[title="画布"]');
  const smallNode = `.node[data-node="asset:${ids.small}"]`;
  const bigNode = `.node[data-node="asset:${ids.big}"]`;
  const portraitNode = `.node[data-node="asset:${ids.portrait}"]`;
  await page.waitForSelector(smallNode);
  await page.waitForSelector(bigNode);
  await page.waitForSelector(portraitNode);
  await page.waitForFunction((sel) => {
    const el = document.querySelector(`${sel} [data-video-player]`);
    const r = el?.getBoundingClientRect();
    return !!el && r && r.height > 0 && Math.abs(r.width / r.height - 360 / 640) < 0.03;
  }, portraitNode, { timeout: 10000 });
  const portraitNodeRatio = await page.evaluate((sel) => {
    const el = document.querySelector(`${sel} [data-video-player]`);
    const r = el.getBoundingClientRect();
    return { ratio: +(r.width / r.height).toFixed(4), w: Math.round(r.width), h: Math.round(r.height), state: el.getAttribute('data-video-state') };
  }, portraitNode);
  check(
    'portrait clip: canvas asset card also shows the full 9:16 poster instead of cropping/letterboxing',
    Math.abs(portraitNodeRatio.ratio - 360 / 640) < 0.03 && portraitNodeRatio.state === 'poster',
    portraitNodeRatio,
  );
  await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 6000 });
  await page.evaluate((sel) => document.querySelector(`${sel} [data-video-poster]`)?.click(), smallNode);
  await page.waitForSelector(`${smallNode} video`, { timeout: 10000 });
  await page.waitForFunction((sel) => {
    const v = document.querySelector(`${sel} video`);
    return !!v && v.currentTime > 0.2;
  }, smallNode, { timeout: 8000 });
  await page.evaluate((sel) => document.querySelector(`${sel} [data-video-poster]`)?.click(), bigNode);
  await page.waitForSelector(`${bigNode} video`, { timeout: 12000 });
  await page.waitForFunction(
    (s) => document.querySelector(`${s} [data-video-player]`)?.getAttribute('data-video-state') === 'poster',
    smallNode,
    { timeout: 8000 },
  );
  const singleActive = await page.evaluate(
    ([s, b]) => ({
      videos: document.querySelectorAll('video').length,
      small: document.querySelector(`${s} [data-video-player]`)?.getAttribute('data-video-state'),
      big: document.querySelector(`${b} [data-video-player]`)?.getAttribute('data-video-state'),
    }),
    [smallNode, bigNode],
  );
  check(
    'playing a second canvas card stops/unloads the first: list never plays two clips at once',
    singleActive.videos === 1 && singleActive.small === 'poster' && singleActive.big === 'playing',
    singleActive,
  );
  await shot('round-10-real-canvas-single-1600.png');
  // switch shots while the big node plays
  await clickShot('1-2');
  await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 8000 });
  const afterShotSwitch = await page.evaluate(
    (b) => ({
      videos: document.querySelectorAll('video').length,
      big: document.querySelector(`${b} [data-video-player]`)?.getAttribute('data-video-state'),
    }),
    bigNode,
  );
  check('switching shot stops and unloads the canvas video (back to poster)', afterShotSwitch.videos === 0 && afterShotSwitch.big === 'poster', afterShotSwitch);

  // play → switch shot → return, 3 rounds; DOM videos must go back to zero every time
  let maxVideos = 0;
  for (let i = 0; i < 3; i++) {
    await clickShot(i % 2 === 0 ? '1-1' : '1-2');
    await page.waitForTimeout(120);
    await page.evaluate((sel) => document.querySelector(`${sel} [data-video-poster]`)?.click(), smallNode);
    await page.waitForSelector(`${smallNode} video`, { timeout: 10000 });
    maxVideos = Math.max(maxVideos, await page.locator('video').count());
    await clickShot(i % 2 === 0 ? '1-2' : '1-1');
    await page.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 8000 });
  }
  await page.waitForTimeout(700);
  const memory = await page.evaluate(([s, b]) => ({
    videos: document.querySelectorAll('video').length,
    videosInCanvas: document.querySelectorAll('.node video').length,
    small: document.querySelector(`${s} [data-video-player]`)?.getAttribute('data-video-state'),
    big: document.querySelector(`${b} [data-video-player]`)?.getAttribute('data-video-state'),
    blobStats: window.__mediaBlobStats,
    heap: (performance).memory?.usedJSHeapSize ?? null,
  }), [smallNode, bigNode]);
  check(
    'repeated play → switch shot → return leaves zero <video> elements, balanced blob URLs and no runaway JS heap',
    maxVideos <= 1 && memory.videos === 0 && memory.small === 'poster' && memory.big === 'poster' &&
      memory.blobStats.created === memory.blobStats.revoked && (heap0 == null || memory.heap == null || memory.heap - heap0 < 80 * MiB),
    { maxVideos, ...memory, heapDeltaMb: heap0 != null && memory.heap != null ? +((memory.heap - heap0) / MiB).toFixed(1) : null },
  );

  // ---- corrupt original: 原片已保存，预览失败 + 重建预览 really rebuilds ---------------------
  await page.click('.dock-btn[title="素材"]');
  await page.waitForSelector('.asset-card');
  await page.waitForFunction(() => document.querySelectorAll('.asset-video-failed').length >= 2, null, { timeout: 10000 });
  await page.locator('.asset-card', { hasText: 'corrupt.mp4' }).click();
  await page.waitForSelector('[data-video-poster-error]');
  const corruptNote = (await page.locator('[data-video-poster-error]').textContent()) ?? '';
  await page.click('.detail-preview [data-video-poster]');
  await page.waitForSelector('[data-video-error]', { timeout: 12000 });
  const corruptError = await page.evaluate(() => ({
    title: document.querySelector('[data-video-error-title]')?.textContent?.trim() ?? '',
    detail: document.querySelector('[data-video-error-detail]')?.textContent?.trim() ?? '',
    rebuild: document.querySelectorAll('[data-video-rebuild]').length,
    original: document.querySelectorAll('[data-video-original]').length,
    videos: document.querySelectorAll('video').length,
  }));
  await shot('round-10-real-error-1600.png');
  const rebuildBefore = prepareRequests.filter((r) => r.rebuild === true).length;
  await page.click('[data-video-rebuild]');
  await page.waitForFunction(() => document.querySelector('[data-video-rebuild]')?.textContent?.includes('重建预览') !== false, null, { timeout: 10000 });
  await page.waitForTimeout(700);
  const rebuildAfter = prepareRequests.filter((r) => r.rebuild === true).length;
  const corruptAfter = await page.evaluate(() => ({
    state: document.querySelector('[data-video-player]')?.getAttribute('data-video-state'),
    title: document.querySelector('[data-video-error-title]')?.textContent?.trim() ?? '',
  }));
  check(
    'corrupt original: detail says 原片已保存 · 预览失败; playback error separates 原片已保存/预览失败; 重建预览 calls server rebuild:true and still fails honestly',
    corruptNote.includes('原片已保存') && corruptNote.includes('预览失败') &&
      corruptError.title === '原片已保存，预览失败' && corruptError.rebuild === 1 && corruptError.original === 1 && corruptError.videos === 0 &&
      rebuildAfter > rebuildBefore && corruptAfter.state === 'error' && corruptAfter.title === '原片已保存，预览失败',
    { corruptNote, corruptError, rebuildBefore, rebuildAfter, corruptAfter },
  );

  // ---- missing original: clearly different from preview failure -----------------------------
  await page.locator('.asset-card', { hasText: 'gone.mp4' }).click();
  await page.waitForSelector('[data-video-poster-error]');
  const goneNote = (await page.locator('[data-video-poster-error]').textContent()) ?? '';
  await page.click('.detail-preview [data-video-poster]');
  await page.waitForSelector('[data-video-error]', { timeout: 12000 });
  const goneError = await page.evaluate(() => ({
    title: document.querySelector('[data-video-error-title]')?.textContent?.trim() ?? '',
    detail: document.querySelector('[data-video-error-detail]')?.textContent?.trim() ?? '',
    rebuild: document.querySelectorAll('[data-video-rebuild]').length,
    original: document.querySelectorAll('[data-video-original]').length,
  }));
  await shot('round-10-real-missing-1600.png');
  check(
    'missing original: card and error say 原片文件丢失 (not 原片已保存 / 预览失败) and offer no rebuild',
    goneNote.includes('原片文件丢失') && !goneNote.includes('预览失败') &&
      goneError.title === '原片文件丢失' && goneError.rebuild === 0 && goneError.original === 0,
    { goneNote, goneError },
  );

  // ---- disk invariants ---------------------------------------------------------------------
  const previewFiles = readdirSync(previewsDir).sort();
  const projectAfter = readFileSync(projectFile, 'utf8');
  const corruptPosterGone = !existsSync(join(previewsDir, `${ids.corrupt}-poster.jpg`));
  const noProxyInHttp = !previewFiles.some((f) => f.endsWith('-proxy.mp4'));
  check(
    'previews are cached outside project.json: only real posters for the two playable clips, originals/project unchanged',
    projectBefore === projectAfter &&
      statSync(join(projectDir, imported.assets.find((a) => a.id === ids.small).file)).size === smallSize &&
      statSync(join(projectDir, imported.assets.find((a) => a.id === ids.big).file)).size === bigSize &&
      corruptPosterGone && noProxyInHttp &&
      previewFiles.includes(`${ids.small}-poster.jpg`) && previewFiles.includes(`${ids.big}-poster.jpg`) && previewFiles.includes(`${ids.portrait}-poster.jpg`),
    { previewFiles, projectChanged: projectBefore !== projectAfter, corruptPosterGone, noProxyInHttp },
  );
  check('panel console is clean (only expected corrupt-file error paths)', errors.length === 0, { errors: errors.slice(0, 6) });
} finally {
  await browser.close();
}

const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
