// The engine setup, end to end on throwaway folders: the real host service on a random port, a
// local stand-in for GitHub (release lists only, no file is ever served), and the fake Tela Studio
// — which the host itself launches through the install's launcher script, exactly as it would the
// real one. Nothing here can reach 17880, 17860 or a real install: the host is told that only
// files inside the temp folder exist (TELACANVAS_EXISTS_ROOT), and every process is ended by its
// own PID. Screenshots of the dialog land in e2e/shots.
//
//   node e2e/setup.mjs            (needs `npm run build` first; an NVIDIA driver, as a real install does)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { FAKE_SECRET } from './fake-studio.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = join(root, 'dist-server', 'server.mjs');
const fakeStudioScript = join(root, 'e2e', 'fake-studio.mjs');
const shotsDir = join(root, 'e2e', 'shots');
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));

const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? '[ok]  ' : '[FAIL]'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(probe, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await probe();
    if (last) return last;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${what}${last ? ` (last: ${JSON.stringify(last).slice(0, 200)})` : ''}`);
}

if (!existsSync(bundle)) {
  console.error('dist-server/server.mjs is missing: run `npm run build` first');
  process.exit(2);
}
if (!EDGE) {
  console.error('Microsoft Edge was not found');
  process.exit(2);
}

// --- the stand-in GitHub: release lists only -----------------------------------------------
let fileRequests = 0;
let apiRequests = 0;
const github = createServer((req, res) => {
  const json = (body) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.url.startsWith('/api/repos/sfumato-ai/tela/releases')) {
    apiRequests++;
    return json([{ tag_name: 'v0.6.4', prerelease: false, draft: false, assets: [{ name: 'tela-windows-x86_64-cu134.zip', size: 486_000_000, digest: `sha256:${'0'.repeat(64)}`, browser_download_url: `${filesBase}/sfumato-ai/tela/releases/download/v0.6.4/tela-windows-x86_64-cu134.zip` }] }]);
  }
  if (req.url.startsWith('/api/repos/panxxpan/Tela-H3-Studio/releases')) {
    apiRequests++;
    return json([{ tag_name: 'v0.5.9', prerelease: false, draft: false, assets: [{ name: 'Tela-H3-Studio-v0.5.9.zip', size: 1_552_003, digest: `sha256:${'0'.repeat(64)}` }] }]);
  }
  fileRequests++;
  res.writeHead(404);
  res.end('not found');
});
await new Promise((done) => github.listen(0, '127.0.0.1', done));
const githubPort = github.address().port;
const filesBase = `http://127.0.0.1:${githubPort}`;

// --- a free port for the fake Studio, and the throwaway install that launches it ---------------
const probe = createServer();
await new Promise((done) => probe.listen(0, '127.0.0.1', done));
const studioPort = probe.address().port;
await new Promise((done) => probe.close(() => done()));

const tmp = mkdtempSync(join(tmpdir(), 'telacanvas-setup-e2e-'));
// Every fake Studio this run starts (through the launcher script) makes itself a media scratch folder in the temp
// dir; it cannot clean up after itself when it is ended by PID, so the ones that appear during the run go here.
const scratchBefore = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('fake-studio-')));
const install = join(tmp, 'AI', 'Tela');
const pidfile = join(tmp, 'fake-studio.pid');
mkdirSync(join(install, 'studio'), { recursive: true });
mkdirSync(join(install, 'bin'), { recursive: true });
writeFileSync(join(install, 'studio', 'app.py'), '# a stand-in install: the canvas must never write here\n');
writeFileSync(join(install, 'bin', 'tela.exe'), 'not a real engine');
writeFileSync(join(install, 'notes.txt'), 'untouched');
// The old launcher name: the launch chain picks it when there is no studio\.venv.
writeFileSync(
  join(install, '启动TelaStudio.bat'),
  `@echo off\r\n"${process.execPath}" "${fakeStudioScript}" --port=%TELA_PORT% --step=250 --pidfile="${pidfile}"\r\n`,
);

const hosts = [];
const hostEnv = { ...process.env, TELACANVAS_SETUP_GITHUB_API: `${filesBase}/api`, TELACANVAS_SETUP_GITHUB: filesBase, TELACANVAS_EXISTS_ROOT: tmp };
async function startHost(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, 'projects'), { recursive: true });
  const host = spawn(process.execPath, [bundle, '--port=0', `--data=${dataDir}`, '--no-open'], { cwd: root, env: hostEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  hosts.push(host);
  let log = '';
  host.stdout.on('data', (d) => (log += d));
  host.stderr.on('data', (d) => (log += d));
  const url = await until(() => /TELACANVAS_URL=(\S+)/.exec(log)?.[1] ?? null, 20_000, 'the host to announce its URL').catch((err) => {
    throw new Error(`${err.message}\n${log}`);
  });
  const port = Number(/127\.0\.0\.1:(\d+)/.exec(url)[1]);
  const token = /#k=(\S+)/.exec(url)[1];
  const rpc = async (method, params = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ method, params }) });
    const body = await res.json();
    if (!body.ok) throw new Error(`${method} failed: ${body.error?.message ?? res.status}`);
    return body.result;
  };
  return { host, url, port, token, rpc, log: () => log };
}
/** Read the host's event stream for `ms` (what a page's EventSource would get); resolves with the events seen. */
function listenEvents(h, ms) {
  return new Promise((done) => {
    const events = [];
    const finish = () => done(events);
    fetch(`http://127.0.0.1:${h.port}/events?k=${h.token}`)
      .then(async (res) => {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let text = '';
        setTimeout(() => {
          reader.cancel().catch(() => undefined);
          finish();
        }, ms);
        try {
          for (;;) {
            const { value, done: ended } = await reader.read();
            if (ended) break;
            text += decoder.decode(value, { stream: true });
            let cut;
            while ((cut = text.indexOf('\n\n')) >= 0) {
              const frame = text.slice(0, cut);
              text = text.slice(cut + 2);
              const data = /^data: (.*)$/m.exec(frame)?.[1];
              if (data) {
                try {
                  events.push(JSON.parse(data));
                } catch {
                  /* a partial frame */
                }
              }
            }
          }
        } catch {
          /* cancelled by the timer */
        } finally {
          finish();
        }
      })
      .catch(() => finish());
  });
}
const writeSettings = (dataDir, over) => {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(
    join(dataDir, 'settings.json'),
    JSON.stringify({ projectsDir: join(dataDir, 'projects'), studioBaseUrl: `http://127.0.0.1:${studioPort}`, studioDir: null, ffmpegPath: null, libraryRoots: [], recentProjects: [], lastProjectDir: null, pollSeconds: 1, githubMirror: 'off', ...over }, null, 2),
  );
};
const studioPid = () => (existsSync(pidfile) ? Number(readFileSync(pidfile, 'utf8')) : null);
const fakeState = async () => (await fetch(`http://127.0.0.1:${studioPort}/__fake/state`)).json();
/** End exactly the fake Studio this run launched (by the PID it wrote), never by image name. */
async function stopStudio() {
  const pid = studioPid();
  if (!pid) return false;
  try {
    process.kill(pid);
  } catch {
    /* already gone */
  }
  rmSync(pidfile, { force: true });
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 10_000, 'the fake Studio to exit').catch(() => undefined);
  return true;
}
/** The engine's state, or what went wrong asking (so a failing wait says which). */
const engineState = async (h) => {
  try {
    return (await h.rpc('engine.status', { fresh: true })).status;
  } catch (err) {
    return { state: `error: ${err instanceof Error ? err.message : String(err)}` };
  }
};
/** `ONLY=a,d` runs just those cases while iterating. */
const ONLY = (process.env.ONLY ?? '').split(',').filter(Boolean);
const skipped = new Set();

try {
  mkdirSync(shotsDir, { recursive: true });
  /** One case per throwaway data folder; a case that throws is reported and does not stop the others. */
  const case_ = async (id, body) => {
    if (ONLY.length && !ONLY.includes(id)) {
      console.log(`[skip] case ${id.toUpperCase()}`);
      return;
    }
    try {
      fileRequests = 0;
      apiRequests = 0;
      await body();
    } catch (err) {
      check(`${id.toUpperCase()}: the case ran to its end`, false, err instanceof Error ? err.stack ?? err.message : String(err));
    } finally {
      await stopStudio();
    }
  };

  // --- A: "start with the canvas" on, an install known: the host brings Studio up by itself ------
  await case_('a', async () => {
    const data = join(tmp, 'a', 'data');
    writeSettings(data, { studioDir: install, autoStartStudio: true });
    const h = await startHost(data);
    check('A: the host picked a random port, not the live 17880 / 17860', h.port !== 17880 && studioPort !== 17860 && studioPort !== 17880, `host ${h.port}, fake Studio ${studioPort}`);
    const pid = await until(studioPid, 20_000, 'the host to launch Studio');
    check('A: Studio was launched through the install\'s launcher script (TELA_PORT honoured)', pid > 0, `pid ${pid}`);
    const status = await until(async () => ((await engineState(h)).state === 'connected' ? engineState(h) : null), 40_000, 'the engine to connect').catch(async () => engineState(h));
    check('A: the engine reports connected without anyone asking', status.state === 'connected', JSON.stringify({ state: status.state, message: status.message, detail: status.detail }));
    const again = await h.rpc('engine.status', { fresh: true });
    check('A: exactly one Studio was started', studioPid() === pid && again.status.state === 'connected');
    const setup = await h.rpc('setup.status', { fresh: true });
    check('A: detection reads the install: Studio running, engine present, launcher = bat', setup.status.studio.state === 'running' && setup.status.engine.present === true && setup.status.studio.launch === 'bat', JSON.stringify({ studio: setup.status.studio.state, launch: setup.status.studio.launch, engine: setup.status.engine.present }));
    check('A: detection never looked at a real install outside the temp folder', setup.status.studio.dir.toLowerCase() === install.toLowerCase() && setup.status.studio.others.length === 0, setup.status.studio.dir);
    const secrets = JSON.stringify(setup);
    check('A: nothing secret in the detection answer', !secrets.includes(FAKE_SECRET) && !secrets.includes('lan-fake-secret'), '');
  });

  // --- B: off: nothing is started; switching it on starts Studio right away ---------------------
  await case_('b', async () => {
    const data = join(tmp, 'b', 'data');
    writeSettings(data, { studioDir: install, autoStartStudio: false });
    const h = await startHost(data);
    await sleep(1500);
    const idle = await engineState(h);
    check('B: with the setting off nothing was launched', studioPid() === null && idle.state !== 'connected', `state ${idle.state}`);
    const listening = listenEvents(h, 6000);
    await h.rpc('settings.set', { patch: { autoStartStudio: true } });
    const pid = await until(studioPid, 20_000, 'the setting to launch Studio');
    await until(async () => ((await engineState(h)).state === 'connected' ? true : null), 40_000, 'the engine to connect');
    check('B: switching the setting on launched Studio at once', pid > 0, `pid ${pid}`);
    const events = await listening;
    const heard = events.map((e) => e.event === 'engine.status' ? `engine.status:${e.data.status.state}` : e.event);
    check('B: a page listening would have heard the setting change and the engine coming up', heard.includes('settings.changed') && heard.includes('engine.status:connected'), heard.join(' | ').slice(0, 300));
    await h.rpc('settings.set', { patch: { autoStartStudio: false } });
    await h.rpc('settings.set', { patch: { autoStartStudio: true } });
    await h.rpc('settings.set', { patch: { pollSeconds: 2 } });
    await sleep(500);
    check('B: on → off → on while Studio is already up starts nothing more', studioPid() === pid);
  });

  // --- C: on, but no install anywhere (as far as this host can see): nothing happens --------------
  await case_('c', async () => {
    const data = join(tmp, 'c', 'data');
    writeSettings(data, { studioDir: null, autoStartStudio: true });
    const h = await startHost(data);
    await sleep(1500);
    const status = await h.rpc('engine.status', { fresh: true });
    check('C: no install → nothing launched, engine says so', studioPid() === null && status.status.state === 'not-found' && status.status.canLaunch === false, status.status.state);
    const setup = await h.rpc('setup.status', { fresh: true });
    check('C: the detection found no install and did not invent one', setup.status.studio.state === 'not-installed' && setup.status.studio.dir === null, JSON.stringify(setup.status.studio));
    check('C: the hardware was read from the real driver', setup.status.hardware.gpu !== null && typeof setup.status.hardware.gpu.name === 'string' && setup.status.hardware.cudaPackage !== null, JSON.stringify(setup.status.hardware));
    const plan = await h.rpc('setup.plan', { dir: join(tmp, 'AI') });
    check('C: planning the parent folder reuses the stand-in install', plan.plan.kind === 'reuse' && plan.plan.dir.toLowerCase() === install.toLowerCase(), plan.plan.message);
    const outside = await h.rpc('setup.plan', { dir: install }).catch((e) => e.message);
    check('C: the install folder itself is a reuse too', typeof outside === 'object' && outside.plan.kind === 'reuse');
    const forbidden = await h.rpc('settings.set', { patch: { studioDir: 'E:\\small model\\Tela' } });
    const blind = await h.rpc('engine.status', { fresh: true });
    check('C: a real install path outside the temp folder cannot be launched by this host', forbidden.settings.studioDir === 'E:\\small model\\Tela' && blind.status.state !== 'connected' && blind.status.canLaunch === false, `state ${blind.status.state}, canLaunch ${blind.status.canLaunch}`);
    // Started from the API into an empty folder: the packages would have to come from GitHub, and the stand-in serves none.
    const start = await h.rpc('setup.start', { request: { dir: join(tmp, 'nowhere'), models: 'image', source: 'auto', autoStart: true } });
    const run = await until(async () => ((await h.rpc('setup.run', {})).run.state !== 'running' ? (await h.rpc('setup.run', {})).run : null), 60_000, 'the install to stop at the download');
    check('C: a fresh install whose packages cannot be fetched fails at the engine download, launching nothing', start.run.state === 'running' && run.state === 'failed' && run.step === 'engine' && run.done.join(',') === 'precheck' && studioPid() === null && !existsSync(join(tmp, 'nowhere', 'Tela')), JSON.stringify({ state: run.state, step: run.step, done: run.done, error: run.error }));
    check('C: the failure names the route and the status, and says how to retry', /HTTP 404/.test(run.error ?? '') && /重试本步/.test(run.detail ?? ''), JSON.stringify({ error: run.error, detail: run.detail }));
    check('C: the stand-in GitHub saw the release lists and the file request, nothing else', apiRequests === 2 && fileRequests >= 1 && fileRequests <= 3, `api ${apiRequests}, files ${fileRequests}`);
    const stateFile = JSON.parse(readFileSync(join(data, 'setup-state.json'), 'utf8'));
    check('C: what came through is kept for a retry (state file, partial download folder)', stateFile.request.dir === join(tmp, 'nowhere') && stateFile.done.join(',') === 'precheck' && existsSync(join(data, 'setup')), JSON.stringify(stateFile).slice(0, 200));
    const retry = await h.rpc('setup.retry', {});
    await until(async () => ((await h.rpc('setup.run', {})).run.state !== 'running' ? true : null), 60_000, 'the retry to fail the same way');
    const again2 = await h.rpc('setup.run', {});
    check('C: retrying asks GitHub again and fails the same way, nothing launched', retry.run.state === 'running' && again2.run.state === 'failed' && again2.run.step === 'engine' && studioPid() === null);
    await h.rpc('setup.dismiss', {});
    const dismissed = await h.rpc('setup.run', {});
    check('C: dismissing drops the saved state', dismissed.run.request === null && !existsSync(join(data, 'setup-state.json')));
    await h.rpc('settings.set', { patch: { studioDir: null } });
  });

  // --- D: the dialog in a real browser: adopt the install, run it to "engine ready" ----------------
  await case_('d', async () => {
    const data = join(tmp, 'd', 'data');
    writeSettings(data, { studioDir: null, autoStartStudio: false });
    const h = await startHost(data);
    const browser = await chromium.launch({ executablePath: EDGE, headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      await page.goto(h.url);
      await page.getByTestId('engine-pill').click();
      await page.getByTestId('engine-popover').waitFor();
      await page.getByTestId('engine-install').click();
      await page.getByTestId('setup-form').waitFor();
      await page.getByTestId('setup-studio-state').waitFor();
      check('D: the dialog shows the machine as not having Studio', (await page.getByTestId('setup-studio-state').textContent()).includes('没找到安装'));
      check('D: nothing was fetched from GitHub before the install starts', fileRequests === 0, `files ${fileRequests}`);
      await page.screenshot({ path: join(shotsDir, 'setup-dialog-form.png') });
      await page.getByTestId('setup-dir').fill(join(tmp, 'AI'));
      await until(async () => (await page.getByTestId('setup-plan').textContent())?.includes('已经是一套 Tela'), 10_000, 'the plan to read as reuse');
      check('D: the folder is recognised as an existing install', true);
      const startLabel = await page.getByTestId('setup-start').textContent();
      check('D: the button says "adopt", not "install"', startLabel.includes('接入这套安装'), startLabel);
      await page.getByTestId('setup-models-image-video').click();
      await page.getByTestId('setup-start').click();
      await page.getByTestId('setup-run').waitFor({ timeout: 10_000 });
      // The install moves through launch (50 %) and env fix (55 %) before models (60 %): the page must show those, live.
      const sawRunning = await until(async () => {
        const bar = page.getByTestId('setup-run').locator('[role="progressbar"]');
        if (!(await bar.count())) return null;
        const value = Number(await bar.getAttribute('aria-valuenow'));
        return value >= 50 && value < 100 ? value : null;
      }, 60_000, 'the install to reach the launch step while running').catch(() => null);
      await page.screenshot({ path: join(shotsDir, 'setup-dialog-running.png') });
      check('D: progress was streamed to the page while it ran', sawRunning !== null, sawRunning !== null ? `percent ${sawRunning}` : '');
      // Closing the dialog must not stop the install: the engine button offers the way back.
      await page.keyboard.press('Escape');
      await page.getByTestId('setup-run').waitFor({ state: 'detached', timeout: 10_000 });
      await page.getByTestId('engine-pill').click();
      await page.getByTestId('engine-setup-progress').waitFor({ timeout: 10_000 });
      const words = await page.getByTestId('engine-setup-progress').textContent();
      check('D: with the dialog closed, the engine button shows the install and the way back', /正在安装引擎/.test(words) && words.includes('查看进度'), words);
      await page.getByTestId('engine-setup-progress').click();
      await page.getByTestId('setup-done').waitFor({ timeout: 90_000 });
      await page.screenshot({ path: join(shotsDir, 'setup-dialog-done.png') });
      const fake = await fakeState();
      check('D: Studio was asked to fix its environment, then to fetch the image+video bundle', fake.fixAllCalls === 1 && fake.bundleBodies.length === 1 && fake.bundleBodies[0].playstyles.join(',') === 'image,video' && fake.bundleBodies[0].download_source === 'auto', JSON.stringify(fake.bundleBodies[0]));
      check('D: the models dir the install chose was passed to Studio', fake.bundleBodies[0].path.toLowerCase() === join(install, 'models').toLowerCase(), fake.bundleBodies[0].path);
      const after = await h.rpc('settings.set', { patch: {} });
      check('D: settings now point at the install with auto-start on, as the form asked', after.settings.studioDir.toLowerCase() === install.toLowerCase() && after.settings.autoStartStudio === true, JSON.stringify({ dir: after.settings.studioDir, autoStart: after.settings.autoStartStudio }));
      const engine = await h.rpc('engine.status', { fresh: true });
      check('D: the engine is connected and the install folder was not written to', engine.status.state === 'connected' && readFileSync(join(install, 'studio', 'app.py'), 'utf8').startsWith('# a stand-in install') && readFileSync(join(install, 'notes.txt'), 'utf8') === 'untouched', engine.status.state);
      const run = await h.rpc('setup.run', {});
      // The versions are what the running Studio reports (a reused install keeps its own engine), not GitHub's latest.
      check('D: the run is done with both versions as Studio reports them', run.run.state === 'done' && run.run.step === 'done' && run.run.engineVersion === '0.5.26' && run.run.studioVersion === '0.5.9', JSON.stringify({ engine: run.run.engineVersion, studio: run.run.studioVersion }));
      check('D: no GitHub file was downloaded in a reuse', fileRequests === 0, `files ${fileRequests}`);
      // The summary re-read the machine after the run: Studio now shows as running.
      await until(async () => (await page.getByTestId('setup-studio-state').textContent())?.includes('正在运行'), 10_000, 'the summary to refresh').catch(() => null);
      check('D: the summary shows Studio running once the install is over', (await page.getByTestId('setup-studio-state').textContent()).includes('正在运行'));
      await page.getByTestId('setup-finish').click();
      await page.getByTestId('setup-done').waitFor({ state: 'detached', timeout: 10_000 });
      // Opening it again later starts from the form, not from last time's result.
      await page.getByTestId('engine-pill').click();
      await page.getByTestId('engine-popover').waitFor();
      await page.getByTestId('engine-setup').click();
      await page.getByTestId('setup-form').waitFor({ timeout: 10_000 });
      check('D: "完成" closes the dialog, and the next visit is back to the form', (await page.getByTestId('setup-done').count()) === 0);
      check('D: no page errors', pageErrors.length === 0, pageErrors.join(' | '));
    } finally {
      await browser.close();
    }
  });

  // --- E: a failed step in the browser: Studio's own words, retry continues ------------------------
  await case_('e', async () => {
    const data = join(tmp, 'e', 'data');
    writeSettings(data, { studioDir: null, autoStartStudio: false });
    // The fake Studio must already be up to arm its fault; the install is adopted by the install itself.
    const seeder = spawn(process.execPath, [fakeStudioScript, `--port=${studioPort}`, '--step=250', `--pidfile=${pidfile}`], { windowsHide: true, stdio: 'ignore' });
    seeder.unref();
    try {
      await until(studioPid, 15_000, 'the seeded fake Studio');
      await fetch(`http://127.0.0.1:${studioPort}/__fake/admin`, { method: 'POST', body: JSON.stringify({ op: 'fault', name: 'failNextDownload' }) });
      const h = await startHost(data);
      const browser = await chromium.launch({ executablePath: EDGE, headless: true });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(h.url);
        await page.getByTestId('engine-pill').click();
        await page.getByTestId('engine-popover').waitFor();
        await page.getByTestId('engine-setup').click();
        await page.getByTestId('setup-form').waitFor();
        await page.getByTestId('setup-dir').fill(join(tmp, 'AI'));
        await until(async () => (await page.getByTestId('setup-start').textContent())?.includes('接入'), 10_000, 'the plan to read as reuse');
        await page.getByTestId('setup-start').click();
        await page.getByTestId('setup-error').waitFor({ timeout: 120_000 });
        const error = await page.getByTestId('setup-error').textContent();
        const stepState = await page.getByTestId('setup-step-models').getAttribute('data-state');
        check('E: a failed model download shows Studio\'s own words on the models step', error.includes('模型 dit_image_int4 下载失败') && stepState === 'failed', error);
        await page.screenshot({ path: join(shotsDir, 'setup-dialog-failed.png') });
        await page.getByTestId('setup-retry').click();
        await page.getByTestId('setup-done').waitFor({ timeout: 120_000 });
        const fake = await fakeState();
        check('E: retry re-queued only the models (no second env fix)', fake.fixAllCalls === 1 && fake.bundleBodies.length === 2, JSON.stringify({ fix: fake.fixAllCalls, bundles: fake.bundleBodies.length }));
        check('E: the fake Studio never saw a forbidden call', fake.forbidden.length === 0, JSON.stringify(fake.forbidden));
      } finally {
        await browser.close();
      }
    } finally {
      seeder.kill();
    }
  });

  // --- F: the host went away mid-install: next start offers to continue --------------------------------
  await case_('f', async () => {
    const data = join(tmp, 'f', 'data');
    writeSettings(data, { studioDir: null, autoStartStudio: false });
    const h = await startHost(data);
    const started = await h.rpc('setup.start', { request: { dir: join(tmp, 'AI'), models: 'image', source: 'auto', autoStart: true } });
    check('F: the run started', started.run.state === 'running');
    // End the host while the install is still in its first steps: the saved state stays behind.
    await sleep(300);
    h.host.kill();
    await until(() => h.host.exitCode !== null || h.host.signalCode !== null, 15_000, 'the host to exit');
    await stopStudio();
    check('F: the interrupted install left its state file', existsSync(join(data, 'setup-state.json')));
    const again = await startHost(data);
    const run = await again.rpc('setup.run', {});
    check('F: the next host shows it as interrupted, not resumed on its own', run.run.state === 'interrupted' && run.run.request?.dir === join(tmp, 'AI') && studioPid() === null, JSON.stringify({ state: run.run.state, step: run.run.step }));
    const resumed = await again.rpc('setup.retry', {});
    check('F: "continue" starts the run again from the saved step', resumed.run.state === 'running' && resumed.run.done.length === run.run.done.length, `step ${resumed.run.step}, done ${resumed.run.done.join(',')}`);
    await until(async () => (await again.rpc('setup.run', {})).run.state === 'done', 120_000, 'the resumed install to finish');
    check('F: the resumed install finished', true);
    await again.rpc('setup.dismiss', {});
    const cleared = await again.rpc('setup.run', {});
    check('F: dismissing clears the record (the install folder stays)', cleared.run.request === null && existsSync(join(install, 'notes.txt')));
  });
} catch (err) {
  check('the run completed without an exception', false, err instanceof Error ? err.stack ?? err.message : String(err));
} finally {
  await stopStudio();
  for (const h of hosts) {
    if (h.exitCode === null && h.signalCode === null) h.kill();
  }
  await Promise.all(hosts.map((h) => (h.exitCode !== null || h.signalCode !== null ? Promise.resolve() : new Promise((done) => h.once('exit', done)))));
  await new Promise((done) => github.close(() => done()));
  for (const name of readdirSync(tmpdir())) if (name.startsWith('fake-studio-') && !scratchBefore.has(name)) rmSync(join(tmpdir(), name), { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL ${f.name}${f.detail ? ` — ${f.detail}` : ''}`);
  process.exit(1);
}
