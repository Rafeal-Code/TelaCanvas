// Does the canvas really live inside a ZCode panel? Build the cage ZCode builds around a plugin
// panel — its content security policy, its sandbox flags, a top-level page on another site — put
// the real panel page (read from the real plugin server over stdio) in it, and drive the canvas
// there. Everything runs on a throwaway data folder and a host this script starts through the
// plugin itself; nothing of the user's is read or written, and that host is stopped at the end.
//
//   node plugin/dev/check-panel.mjs        (needs `node plugin/build.mjs --no-stage` first)
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium } from 'playwright-core';

const pluginDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktopDir = resolve(pluginDir, '..');
const serverBundle = join(pluginDir, 'dist', 'server.mjs');
const shotsDir = join(desktopDir, 'e2e', 'shots');
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));

let failed = 0;
const ok = (name) => console.log(`  ok   ${name}`);
const check = (name, passed, detail = '') => {
  if (passed) ok(name);
  else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

if (!existsSync(serverBundle)) {
  console.error('插件还没打包：先在 desktop 里运行 node plugin/build.mjs --no-stage');
  process.exit(1);
}
if (!EDGE) {
  console.error('没有找到 Microsoft Edge，无法做浏览器检查');
  process.exit(1);
}

// A data folder of our own: projects land in it, and Studio is pointed at a port nothing listens on.
const dataDir = mkdtempSync(join(tmpdir(), 'telacanvas-plugin-check-'));
mkdirSync(join(dataDir, 'projects'));
writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ projectsDir: join(dataDir, 'projects'), studioBaseUrl: 'http://127.0.0.1:1', studioDir: null }));
mkdirSync(shotsDir, { recursive: true });

let client = null;
let browser = null;
let shell = null;
let page = null;
const problems = [];
const frameUrls = [];

try {
  // 1. The plugin server as ZCode starts it, over stdio.
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverBundle],
    env: { ...process.env, TELACANVAS_DATA_DIR: dataDir },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (d) => process.stderr.write(`[plugin] ${d}`));
  client = new Client({ name: 'telacanvas-plugin-check', version: '0' });
  await client.connect(transport);

  const first = await client.callTool({ name: 'open_canvas', arguments: {} });
  check('open_canvas 第一次：把画布服务拉了起来', first.structuredContent?.ok === true && first.structuredContent.started === true, JSON.stringify(first.content));
  const url = first.structuredContent?.url ?? '';
  const origin = new URL(url).origin;
  check('返回的是本机回环地址', /^http:\/\/127\.0\.0\.1:\d+\/#k=[a-f0-9]{32}$/.test(url), url);

  const second = await client.callTool({ name: 'open_canvas', arguments: {} });
  check('open_canvas 第二次：接上同一个服务，不再起新的', second.structuredContent?.started === false && second.structuredContent?.url === url);

  // 2. The panel page, exactly as ZCode reads it.
  const resource = await client.readResource({ uri: 'ui://telacanvas/panel.html' });
  const html = resource.contents[0].text;
  const frameDomains = resource._meta?.ui?.csp?.frameDomains ?? [];
  check('面板资源写明只放行画布服务这一个地址', frameDomains.length === 1 && frameDomains[0] === origin, JSON.stringify(frameDomains));
  check('面板页里嵌的就是画布地址', html.includes(`src="${url}"`));

  // 3. The cage, copied from ZCode's buildPluginSandboxCsp and its plugin frame attributes.
  let shellOrigin = '';
  const pluginCsp = () =>
    [
      "default-src 'none'",
      "script-src 'self' 'unsafe-inline' blob: data:",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'none'",
      `frame-src ${frameDomains.join(' ') || "'none'"}`,
      "base-uri 'self'",
      "worker-src 'self' blob:",
      "object-src 'none'",
      `frame-ancestors ${shellOrigin}`,
      "form-action 'none'",
    ].join('; ');
  const permissionsPolicy = ['camera=()', 'microphone=()', 'geolocation=()', 'display-capture=()', 'payment=()', 'usb=()', 'clipboard-read=()'].join(', ');
  shell = createServer((req, res) => {
    if (req.url === '/plugin-frame') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': pluginCsp(), 'permissions-policy': permissionsPolicy });
      res.end(html);
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; frame-src ${shellOrigin}`,
    });
    res.end(
      '<!doctype html><body style="margin:0;background:#1e1e1e">' +
        '<iframe sandbox="allow-scripts allow-same-origin allow-forms" src="/plugin-frame" title="plugin" style="display:block;width:100vw;height:100vh;border:0"></iframe>' +
        '</body>',
    );
  });
  await new Promise((done) => shell.listen(0, 'localhost', done));
  shellOrigin = `http://localhost:${shell.address().port}`;
  console.log(`  fake ZCode shell at ${shellOrigin}, canvas at ${origin}`);

  // 4. Drive the canvas inside it.
  browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--disable-extensions', '--hide-scrollbars', '--force-color-profile=srgb'] });
  page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(msg.text().slice(0, 300));
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${String(err).slice(0, 300)}`));
  page.on('requestfailed', (req) => problems.push(`request failed: ${req.url().slice(0, 120)}`));
  const rpcStatuses = [];
  page.on('response', (res) => {
    if (res.url().startsWith(origin)) rpcStatuses.push(`${new URL(res.url()).pathname} ${res.status()}`);
  });
  // Every frame, including the nested canvas, reports a blocked thing as a console error.
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI} in ${location.href.slice(0, 60)}`);
    });
  });

  await page.goto(`${shellOrigin}/`, { waitUntil: 'domcontentloaded' });
  const canvas = page.frameLocator('iframe[title="plugin"]').frameLocator('iframe[title="TelaCanvas 画布"]');
  await canvas.getByRole('button', { name: '新建画布', exact: true }).waitFor({ state: 'visible', timeout: 40_000 });
  ok('画布在面板里显示了第一屏');

  await canvas.getByRole('button', { name: '新建画布', exact: true }).click();
  await canvas.getByPlaceholder('比如：基石 · 夜港栈桥').fill('插件面板检查');
  await canvas.getByRole('dialog').getByRole('button', { name: '新建', exact: true }).click();
  await canvas.getByText('双击或右键添加节点').first().waitFor({ state: 'visible', timeout: 20_000 });
  ok('在面板里新建了一个画布（在临时文件夹里）');

  await canvas.getByRole('button', { name: '添加节点', exact: true }).click();
  await canvas.getByTestId('context-menu').waitFor({ state: 'visible', timeout: 5000 });
  await canvas.getByRole('button', { name: '生成图片', exact: true }).click();
  await canvas.locator('.react-flow__node').first().waitFor({ state: 'visible', timeout: 10_000 });
  ok('菜单能点，节点加上了');

  await canvas.getByRole('button', { name: '设置', exact: true }).click();
  await canvas.getByRole('dialog').waitFor({ state: 'visible', timeout: 5000 });
  await page.keyboard.press('Escape');
  ok('设置弹窗能开能关');

  await sleep(400);
  await page.screenshot({ path: join(shotsDir, 'plugin-panel.png') });
  await page.setViewportSize({ width: 560, height: 900 });
  await sleep(500);
  await page.screenshot({ path: join(shotsDir, 'plugin-panel-narrow.png') });

  const csp = problems.filter((p) => /Content Security Policy|CSP violation/i.test(p));
  check('没有任何内容被安全策略拦下', csp.length === 0, csp.slice(0, 3).join(' | '));
  const errors = problems.filter((p) => !/Content Security Policy|CSP violation/i.test(p) && !/127\.0\.0\.1:1\b/.test(p));
  check('面板里的画布没有报错', errors.length === 0, errors.slice(0, 3).join(' | '));
  const denied = rpcStatuses.filter((s) => / (401|403)$/.test(s));
  check('画布服务认得面板里带来的钥匙', rpcStatuses.some((s) => s.startsWith('/rpc ') && s.endsWith(' 200')) && denied.length === 0, [...new Set(rpcStatuses)].slice(0, 6).join(', '));
} catch (err) {
  failed += 1;
  console.log(`  FAIL 检查没跑完：${err instanceof Error ? err.message : String(err)}`);
  if (page) {
    for (const f of page.frames()) console.log(`    frame: ${f.url().slice(0, 90)}`);
    for (const m of problems.slice(0, 12)) console.log(`    problem: ${m}`);
    await page.screenshot({ path: join(shotsDir, 'plugin-panel-fail.png') }).catch(() => {});
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (shell) await new Promise((done) => shell.close(() => done()));
  if (client) await client.close().catch(() => {});
  // Stop the host this script caused to be started: the record in our own throwaway folder, and
  // only while /healthz still answers with that instance.
  try {
    const record = JSON.parse(readFileSync(join(dataDir, 'host.json'), 'utf8'));
    const health = await fetch(`http://127.0.0.1:${record.port}/healthz`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json());
    if (health?.app === 'telacanvas' && health.instance === record.instance) {
      process.kill(record.pid);
      console.log(`  stopped the check's own host (pid ${record.pid}, port ${record.port})`);
    }
  } catch {
    /* no host record: nothing was started */
  }
  await sleep(500);
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(failed ? `\nplugin panel check: ${failed} failed` : '\nplugin panel check: all passed');
console.log(`screenshots: ${join(shotsDir, 'plugin-panel.png')}, ${join(shotsDir, 'plugin-panel-narrow.png')}`);
process.exit(failed ? 1 : 0);
