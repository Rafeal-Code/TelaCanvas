// Round 10 surface check (fake ZCode host, real MCP server + real clip):
//   1. ZCode 全屏 (hostContext displayMode fullscreen), direct localhost media allowed → original plays
//   2. ZCode 全屏, direct media blocked by the host → poster + small proxy fetched in RPC chunks,
//      "打开原片" appears and sends ui/open-link with a short-lived media URL; canvas review works
//   3. 内嵌面板 (displayMode inline), direct media blocked → proxy fallback works the same
// Records which surface entries work; the real ZCode host build is still NOT installed/tested here.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/surface-media.mjs
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

const base = mkdtempSync(join(tmpdir(), 'storydesk-surfacemedia-'));
const shotsDir = join(root, 'dev', 'shots');
mkdirSync(shotsDir, { recursive: true });
const env = { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') };
const clipPath = join(base, 'clip_surface.mp4');
execFileSync('ffmpeg', [
  '-v', 'error', '-nostdin', '-y', '-threads', '1',
  '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=6',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '4M', '-minrate', '4M', '-maxrate', '4M', '-bufsize', '8M',
  '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', clipPath,
], { stdio: 'pipe' });
const clipBytes = statSync(clipPath).size;

// ---- real plugin server (MCP mode; also opens an ephemeral web side-server) -----------------
const server = spawn(process.execPath, [join(root, 'dist', 'server.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
let serverErr = '';
let webOrigin = '';
server.stderr.on('data', (d) => {
  serverErr += d;
  const m = serverErr.match(/web side-server at (http:\/\/\S+)/);
  if (m) webOrigin = new URL(m[1]).origin;
});
const pending = new Map();
let seq = 0;
let buffer = '';
server.stdout.on('data', (d) => {
  buffer += d;
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id != null && pending.has(msg.id)) pending.get(msg.id)(msg);
  }
});
const send = (msg) => server.stdin.write(`${JSON.stringify(msg)}\n`);
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`mcp ${method} timed out`)), 20000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    send({ jsonrpc: '2.0', id, method, params });
  });
const tool = async (name, args) => {
  const r = await request('tools/call', { name, arguments: args });
  if (r.error) throw new Error(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`);
  return r.result;
};
const toolEnvelope = async (method, params = {}) => {
  const result = await tool('storydesk_app', { method, params });
  const text = result.content?.find((c) => c.type === 'text')?.text ?? '{}';
  let parsed = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text.slice(0, 200) };
  }
  if (result.isError) throw new Error(`${method}: ${parsed?.error?.message ?? text.slice(0, 200)}`);
  return parsed;
};

await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'zcode-fake-host', version: '0' } });
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
while (!webOrigin) await new Promise((r) => setTimeout(r, 50));
const html = (await request('resources/read', { uri: 'ui://storydesk/panel.html' })).result?.contents?.[0]?.text ?? '';
await toolEnvelope('sample.load');
const imported = await toolEnvelope('assets.importPaths', { paths: [clipPath] });
const assetId = imported.assets?.[0]?.id;
if (!assetId) throw new Error(`asset import failed: ${JSON.stringify(imported).slice(0, 300)}`);

// ---- fake ZCode host page -------------------------------------------------------------------
const log = [];
let hostDisplayMode = 'fullscreen';
const hostPage = () => `<!doctype html><meta charset="utf-8"><title>ZCode (fake host · ${hostDisplayMode})</title>
<style>html,body{margin:0;height:100%;background:#c9ccd1}iframe{display:block;width:100%;height:100%;border:0}</style>
<iframe id="app" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"></iframe>
<script>
const DISPLAY_MODE = ${JSON.stringify(hostDisplayMode)};
const iframe = document.getElementById('app');
const post = (msg) => iframe.contentWindow.postMessage(msg, '*');
window.addEventListener('message', async (e) => {
  if (e.source !== iframe.contentWindow) return;
  const msg = e.data;
  if (!msg || msg.jsonrpc !== '2.0') return;
  void fetch('/log', { method: 'POST', body: JSON.stringify({ dir: 'app->host', msg }) });
  if (msg.id === undefined || !msg.method) return;
  let result;
  let error;
  if (msg.method === 'ui/initialize') {
    result = { protocolVersion: msg.params.protocolVersion, hostInfo: { name: 'zcode-fake-host', version: '0' }, hostCapabilities: { tools: {}, resources: {}, openLinks: {} }, hostContext: { theme: 'light', displayMode: DISPLAY_MODE, availableDisplayModes: ['inline', 'fullscreen'], locale: 'zh-CN', platform: 'web' } };
  } else if (msg.method === 'tools/call' || msg.method === 'tools/list') {
    const r = await fetch('/rpc', { method: 'POST', body: JSON.stringify(msg) });
    const back = await r.json();
    result = back.result;
    error = back.error;
  } else {
    // ui/open-link, ui/request-display-mode, ... — the fake host accepts them and logs the request
    result = {};
  }
  post({ jsonrpc: '2.0', id: msg.id, ...(error ? { error } : { result }) });
});
(async () => {
  for (;;) {
    const r = await fetch('/poll');
    const j = await r.json();
    if (j.msg) post(j.msg);
  }
})();
(async () => {
  iframe.srcdoc = await (await fetch('/panel.html')).text();
})();
</script>`;
const host = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const body = async () => {
      let raw = '';
      for await (const c of req) raw += c;
      return raw ? JSON.parse(raw) : {};
    };
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(hostPage());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/panel.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/poll') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ msg: null }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/log') {
      log.push(await body());
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/rpc') {
      const msg = await body();
      const id = ++seq;
      const back = await new Promise((resolve) => {
        pending.set(id, resolve);
        send({ ...msg, id });
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...back, id: msg.id }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  })().catch((e) => {
    res.writeHead(500);
    res.end(String(e?.message ?? e));
  });
});
await new Promise((r) => host.listen(0, '127.0.0.1', r));
const hostBase = `http://127.0.0.1:${host.address().port}`;

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];

async function openHost(displayMode, blockDirect) {
  hostDisplayMode = displayMode;
  log.length = 0;
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(() => {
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
  if (blockDirect) {
    await page.route('**/*', (route) => {
      const req = route.request();
      const u = req.url();
      if (u.startsWith(`${webOrigin}/media/`)) {
        // true/'all' simulates no localhost access at all; 'video' simulates a host whose fetch
        // probe succeeds but whose <video> element requests are blocked (auto proxy fallback path)
        if (blockDirect !== 'video' || req.resourceType() === 'media') {
          void route.abort();
          return;
        }
      }
      void route.continue();
    });
  }
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.setDefaultTimeout(20000);
  await page.goto(`${hostBase}/`, { waitUntil: 'load' });
  await page.waitForSelector('iframe', { timeout: 10000 });
  const frame = await (await page.$('iframe')).contentFrame();
  await frame.waitForSelector('.topbar', { timeout: 20000 });
  await frame.waitForSelector('.node', { timeout: 15000 });
  const methods = () => log.filter((l) => l.msg?.method === 'tools/call').map((l) => l.msg.params?.arguments?.method);
  return { ctx, page, frame, methods };
}
const shot = (page, name) => page.screenshot({ path: join(shotsDir, name) });

try {
  // ---- 1. fullscreen, direct allowed ---------------------------------------------------------
  {
    const { ctx, page, frame, methods } = await openHost('fullscreen', false);
    await frame.click('.dock-btn[title="素材"]');
    await frame.waitForSelector('.asset-video-poster img', { timeout: 15000 });
    const callsBefore = methods();
    await frame.locator('.asset-card').first().click();
    await frame.waitForSelector('.detail-preview [data-video-poster-img]');
    await frame.click('.detail-preview [data-video-poster]');
    await frame.waitForSelector('.detail-preview [data-video-el]', { timeout: 12000 });
    await frame.waitForFunction(() => {
      const v = document.querySelector('.detail-preview video');
      return !!v && v.currentTime > 0.3;
    }, null, { timeout: 8000 });
    const state = await frame.evaluate(() => {
      const el = document.querySelector('.detail-preview [data-video-player]');
      const v = document.querySelector('.detail-preview video');
      return {
        variant: el?.getAttribute('data-video-variant'),
        state: el?.getAttribute('data-video-state'),
        src: v?.currentSrc ?? '',
        videos: document.querySelectorAll('video').length,
        note: document.querySelector('[data-video-note]')?.textContent?.trim() ?? '',
      };
    });
    const srcUrl = new URL(state.src);
    const calls = methods();
    check(
      'ZCode 全屏 (fake host, direct allowed): original plays directly from the side-server /media endpoint',
      state.state === 'playing' && state.variant === 'original' && state.videos === 1 && srcUrl.origin === webOrigin && srcUrl.pathname.startsWith('/media/') &&
        !state.src.includes('#k=') && !calls.some((m) => m === 'media.readChunk'),
      { ...state, srcPath: srcUrl.pathname, directCalls: callsBefore.slice(-6), calls: calls.filter((m) => m.startsWith('media.')) },
    );
    await shot(page, 'round-10-surface-fullscreen-direct-1420.png');
    await ctx.close();
  }

  // ---- 1b. fullscreen, direct probe works but <video> request is blocked → auto proxy fallback ---
  {
    const { ctx, page, frame, methods } = await openHost('fullscreen', 'video');
    await frame.click('.dock-btn[title="素材"]');
    await frame.waitForSelector('.asset-video-poster img', { timeout: 15000 });
    await frame.locator('.asset-card').first().click();
    await frame.waitForSelector('.detail-preview [data-video-poster-img]');
    await frame.click('.detail-preview [data-video-poster]');
    await frame.waitForSelector('.detail-preview [data-video-el]', { timeout: 30000 });
    await frame.waitForFunction(() => {
      const el = document.querySelector('.detail-preview [data-video-player]');
      const v = document.querySelector('.detail-preview video');
      return el?.getAttribute('data-video-variant') === 'proxy' && !!v && v.currentTime > 0.25;
    }, null, { timeout: 25000 });
    const state = await frame.evaluate(() => ({
      variant: document.querySelector('.detail-preview [data-video-player]')?.getAttribute('data-video-variant'),
      state: document.querySelector('.detail-preview [data-video-player]')?.getAttribute('data-video-state'),
      videos: document.querySelectorAll('video').length,
      note: document.querySelector('[data-video-note]')?.textContent?.trim() ?? '',
      originalBtn: document.querySelectorAll('.detail-preview [data-video-original]').length,
    }));
    const chunks = methods().filter((m) => m === 'media.readChunk').length;
    check(
      'ZCode 全屏 (fetch allowed, <video> blocked): playback error auto-falls back to the proxy clip',
      state.variant === 'proxy' && state.state === 'playing' && state.videos === 1 && state.originalBtn === 1 && chunks > 0,
      { ...state, chunks },
    );
    await shot(page, 'round-10-surface-fullscreen-autofallback-1420.png');
    await ctx.close();
  }

  // ---- 2. fullscreen, direct blocked → poster/proxy chunks + open original + canvas review ---
  {
    const { ctx, page, frame, methods } = await openHost('fullscreen', true);
    await frame.click('.dock-btn[title="素材"]');
    await frame.waitForSelector('.asset-video-poster img', { timeout: 20000 });
    const posterViaChunks = await frame.evaluate(() => ({
      poster: !!document.querySelector('.asset-video-poster img')?.getAttribute('src')?.startsWith('blob:'),
      videos: document.querySelectorAll('video').length,
    }));
    await frame.locator('.asset-card').first().click();
    await frame.waitForSelector('.detail-preview [data-video-poster-img]');
    await frame.click('.detail-preview [data-video-poster]');
    await frame.waitForSelector('.detail-preview [data-video-el]', { timeout: 30000 });
    await frame.waitForFunction(() => {
      const el = document.querySelector('.detail-preview [data-video-player]');
      const v = document.querySelector('.detail-preview video');
      return el?.getAttribute('data-video-variant') === 'proxy' && !!v && v.currentTime > 0.3;
    }, null, { timeout: 25000 });
    const proxy = await frame.evaluate(() => {
      const el = document.querySelector('.detail-preview [data-video-player]');
      const v = document.querySelector('.detail-preview video');
      return {
        variant: el?.getAttribute('data-video-variant'),
        state: el?.getAttribute('data-video-state'),
        src: v?.currentSrc ?? '',
        videos: document.querySelectorAll('video').length,
        note: document.querySelector('[data-video-note]')?.textContent?.trim() ?? '',
        originalBtn: document.querySelectorAll('.detail-preview [data-video-original]').length,
        blobStats: window.__mediaBlobStats,
      };
    });
    const calls = methods();
    const chunkCalls = calls.filter((m) => m === 'media.readChunk').length;
    // click 打开原片 → ui/open-link request with a short-lived /media URL
    await frame.click('.detail-preview [data-video-original]');
    await page.waitForFunction(() => true);
    await new Promise((r) => setTimeout(r, 400));
    const openLink = log.find((l) => l.msg?.method === 'ui/open-link');
    const openUrl = openLink?.msg?.params?.url ?? '';
    check(
      'ZCode 全屏 (direct blocked): poster + proxy fetched in bounded RPC chunks; proxy plays; 打开原片 sends ui/open-link with short-lived URL',
      posterViaChunks.poster && posterViaChunks.videos === 0 && proxy.variant === 'proxy' && proxy.state === 'playing' && proxy.videos === 1 &&
        proxy.src.startsWith('blob:') && proxy.note.includes('小代理片') && proxy.originalBtn === 1 && chunkCalls > 0 &&
        openUrl.startsWith(`${webOrigin}/media/`) && !openUrl.includes('#k=') && !openUrl.includes('k='),
      { ...proxy, posterViaChunks, chunkCalls, openUrlPath: openUrl ? new URL(openUrl).pathname : '', openLinkFound: !!openLink },
    );
    await shot(page, 'round-10-surface-fullscreen-proxy-1420.png');

    // canvas review inside fullscreen: 放到画布 → node plays the proxy, switch shot stops + revokes
    await frame.locator('.detail-preview').locator('xpath=ancestor::div[contains(@class,"card")][1]').locator('button:has-text("放到画布")').click();
    await frame.waitForSelector('.node .asset-preview.is-video', { timeout: 12000 });
    await frame.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 8000 });
    await frame.evaluate(() => document.querySelector('.node .asset-preview.is-video [data-video-poster]')?.click());
    await frame.waitForSelector('.node .asset-preview.is-video [data-video-el]', { timeout: 30000 });
    await frame.waitForFunction(() => {
      const el = document.querySelector('.node [data-video-player]');
      const v = document.querySelector('.node video');
      return el?.getAttribute('data-video-variant') === 'proxy' && !!v && v.currentTime > 0.25;
    }, null, { timeout: 25000 });
    const canvasPlay = await frame.evaluate(() => ({
      variant: document.querySelector('.node [data-video-player]')?.getAttribute('data-video-variant'),
      state: document.querySelector('.node [data-video-player]')?.getAttribute('data-video-state'),
      videos: document.querySelectorAll('video').length,
      blobStats: window.__mediaBlobStats,
    }));
    await shot(page, 'round-10-surface-fullscreen-canvas-proxy-1420.png');
    await frame.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-2"]')?.click());
    await frame.waitForFunction(() => document.querySelectorAll('video').length === 0, null, { timeout: 10000 });
    await frame.waitForTimeout(300);
    const stopped = await frame.evaluate(() => ({
      videos: document.querySelectorAll('video').length,
      state: document.querySelector('.node [data-video-player]')?.getAttribute('data-video-state'),
      blobStats: window.__mediaBlobStats,
    }));
    check(
      'surface fullscreen canvas: proxy plays in the canvas card; switching shot stops/unloads it and revokes the proxy blob (poster blob may stay cached)',
      canvasPlay.state === 'playing' && canvasPlay.variant === 'proxy' && canvasPlay.videos === 1 && stopped.videos === 0 && stopped.state === 'poster' &&
        stopped.blobStats.revoked >= 1 && stopped.blobStats.created - stopped.blobStats.revoked <= 1,
      { canvasPlay, stopped },
    );
    await ctx.close();
  }

  // ---- 3. inline panel, direct blocked -------------------------------------------------------
  {
    const { ctx, page, frame, methods } = await openHost('inline', true);
    await frame.click('.dock-btn[title="素材"]');
    await frame.waitForSelector('.asset-video-poster img', { timeout: 20000 });
    await frame.locator('.asset-card').first().click();
    await frame.waitForSelector('.detail-preview [data-video-poster-img]');
    await frame.click('.detail-preview [data-video-poster]');
    await frame.waitForSelector('.detail-preview [data-video-el]', { timeout: 30000 });
    await frame.waitForFunction(() => {
      const el = document.querySelector('.detail-preview [data-video-player]');
      const v = document.querySelector('.detail-preview video');
      return el?.getAttribute('data-video-variant') === 'proxy' && !!v && v.currentTime > 0.25;
    }, null, { timeout: 25000 });
    const inline = await frame.evaluate(() => ({
      variant: document.querySelector('.detail-preview [data-video-player]')?.getAttribute('data-video-variant'),
      state: document.querySelector('.detail-preview [data-video-player]')?.getAttribute('data-video-state'),
      videos: document.querySelectorAll('video').length,
      originalBtn: document.querySelectorAll('.detail-preview [data-video-original]').length,
      note: document.querySelector('[data-video-note]')?.textContent?.trim() ?? '',
    }));
    const chunkCalls = methods().filter((m) => m === 'media.readChunk').length;
    check(
      '内嵌面板 (fake host inline, direct blocked): proxy fallback plays with 打开原片 entry',
      inline.variant === 'proxy' && inline.state === 'playing' && inline.videos === 1 && inline.originalBtn === 1 && inline.note.includes('小代理片') && chunkCalls > 0,
      { ...inline, chunkCalls },
    );
    await shot(page, 'round-10-surface-inline-proxy-1420.png');
    await ctx.close();
  }

  // the deliberate route.abort() that simulates a host blocking localhost media makes Chrome log
  // net::ERR_FAILED for those blocked requests; everything else must be clean
  const unexpected = errors.filter((e) => !e.includes('net::ERR_FAILED'));
  check('surface console has no unexpected errors (only the simulated blocked-media abort)', unexpected.length === 0, { errors: errors.slice(0, 6), unexpected, clipBytes });
} finally {
  await browser.close();
  host.close();
  try {
    server.kill();
  } catch {
    /* gone */
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step), webOrigin, clipBytes }));
process.exit(failed.length ? 1 : 0);
