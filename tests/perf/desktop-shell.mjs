// Windows-only shell probe. Run from the repo root with verified local binaries:
// node tests/perf/desktop-shell.mjs <chrome.exe> <electron.exe> <python-with-psutil>
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { createMockHost } from "../e2e/mock-host.mjs";

assert.equal(process.argv.length, 5, "Provide local Chrome, Electron and Python executable paths");
const [chrome, electron, python] = process.argv.slice(2).map(file => path.resolve(file));
const output = path.resolve("output/playwright");
await mkdir(output, { recursive: true });
const run = await mkdtemp(path.join(output, "shell-"));
console.log(run);
const appFile = path.join(run, "app.cjs");
await writeFile(appFile, `
const {app, BrowserWindow} = require("electron");
app.setPath("userData", process.env.PROFILE);
app.setPath("sessionData", process.env.PROFILE);
app.setAppLogsPath(process.env.PROFILE);
let window;
setTimeout(() => app.quit(), 30000).unref();
app.whenReady().then(() => {
  const url = new URL(process.env.BENCH_URL);
  window = new BrowserWindow({
    show: false, useContentSize: true, width: Number(process.env.WIDTH), height: Number(process.env.HEIGHT),
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false,
    },
  });
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: new URL(details.url).origin !== url.origin && !details.url.startsWith("data:") });
  });
  window.loadURL(url.href);
});
`);
const host = createMockHost();
const server = await host.listen(0);
const base = "http://127.0.0.1:" + server.address().port;
const html = await readFile("index.html", "utf8");
const fixture = html.replace("<title>", `<script>
localStorage.telaBoards = JSON.stringify({
  index: 0, boards: [{ title: "晚班列车", x: 22, y: 34, z: 0.9, nodes: [
    {id:"s", k:"text", links:[], x:0, y:58, p:{}, text:"雨后，晚班列车驶进站台。"},
    {id:"v", k:"video", links:["s"], x:410, y:22, p:{seconds:5, mp:"0.5", aspect:"16:9"}},
    {id:"h", k:"hd", links:["v"], x:848, y:22, p:{target_mp:2, denoise:0.3}},
  ] }],
});
localStorage.themeChoice = "light";
window.addEventListener("load", async () => {
  await document.fonts.ready;
  for (let i = 0; i < 2; i++) await new Promise(resolve => requestAnimationFrame(resolve));
  const cards = [...document.querySelectorAll("#cards article")];
  const data = {
    pageMs: performance.now(), viewport: [innerWidth, innerHeight, devicePixelRatio],
    cards: cards.filter(a=>a.offsetWidth>0).map(a=>a.id), wires:document.querySelectorAll("#lines .wireBase").length,
    ua:navigator.userAgent,
  };
  await fetch("/__desktop-ready", { method:"POST", body:JSON.stringify(data) });
});
</script><title>`);
let ready;
let viewport;
const [serve] = server.listeners("request");
server.off("request", serve);
server.on("request", async (req, res) => {
  if (req.url === "/__desktop-ready" && req.method === "POST" && req.headers.origin === base) {
    const end = performance.now();
    let body = "";
    for await (const chunk of req) body += chunk;
    try { ready.resolve({ end, page: JSON.parse(body) }); } catch (error) { ready.reject(error); }
    res.writeHead(204).end();
  } else if (req.url === "/desktop") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'self' 'unsafe-inline' data:; connect-src 'self'",
    }).end(fixture);
  } else if (!/^\/(?:js\/|[\w-]+\.css|icons\.js|t\/api\/|t\/openapi.json|m\/api\/|paths|ports|metrics|vault\/moves|backups)/.test(req.url)) {
    res.writeHead(404).end();
  } else serve(req, res);
});

async function directorySize(directory) {
  let bytes = 0;
  for (const f of await readdir(directory, { withFileTypes: true })) {
    const name = path.join(directory, f.name);
    if (f.isFile()) bytes += (await stat(name)).size;
    if (f.isDirectory()) bytes += await directorySize(name);
  }
  return bytes;
}

// Process-tree working sets include shared pages. This is not unique memory.
function rss(pid) {
  const script = `
import json, psutil
root = psutil.Process(${pid})
sizes = []
for process in [root] + root.children(recursive=True):
    try:
        sizes.append(process.memory_info().rss)
    except psutil.NoSuchProcess:
        pass
print(json.dumps(dict(processes=len(sizes), rssBytes=sum(sizes))))
`;
  return JSON.parse(execFileSync(python, ["-c", script], { encoding: "utf8", windowsHide: true }));
}

async function sample(kind, id, save) {
  const profile = path.join(run, id);
  await mkdir(profile);
  const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, PROFILE: profile, BENCH_URL: base + "/desktop" };
  delete env.ELECTRON_RUN_AS_NODE;
  if (viewport) {
    env.WIDTH = String(viewport[0]);
    env.HEIGHT = String(viewport[1]);
  }
  const args = [
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "--disable-extensions", "--disable-default-apps",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--no-proxy-server",
    "--force-device-scale-factor=1", "--user-data-dir=" + profile, "--remote-debugging-port=0",
  ];
  const isChrome = kind === "chrome";
  if (isChrome) args.push("--headless=new", "--window-size=1366,855", env.BENCH_URL);
  else args.push(appFile);
  ready = Promise.withResolvers();
  const start = performance.now();
  const child = spawn(isChrome ? chrome : electron, args, { env, windowsHide: true, cwd: run });
  const exited = once(child, "exit");
  const debug = Promise.withResolvers();
  let log = "";
  child.stderr.on("data", chunk => {
    log += chunk;
    const ws = log.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:[^\s]+)/)?.[1];
    if (ws) debug.resolve(ws);
  });
  child.stdout.resume();
  let browser;
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("timeout " + log)), 20000);
    });
    const { end, page } = await Promise.race([
      ready.promise, timeout, exited.then(code => { throw Error("Exited " + code + " " + log); }),
    ]);
    await delay(1000);
    const memory = rss(child.pid);
    const data = { id, kind, startupMs: end - start, ...memory, ...page };
    console.log(JSON.stringify(data));
    assert.deepEqual(page.cards, ["s", "v", "h"]);
    assert.equal(page.wires, 2);
    assert(memory.processes >= 2);
    if (save) {
      browser = await chromium.connectOverCDP(await Promise.race([debug.promise, timeout]));
      const tab = browser.contexts()[0].pages().find(p => p.url() === env.BENCH_URL);
      await tab.screenshot({ path: path.join(run, id + ".png") });
    }
    return data;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) {
      const ws = await Promise.race([debug.promise, delay(1000).then(() => null)]);
      if (ws) {
        browser ??= await chromium.connectOverCDP(ws);
        if (isChrome) {
          const session = await browser.newBrowserCDPSession();
          await session.send("Browser.close").catch(() => {});
        } else {
          await browser.contexts()[0].pages()[0].close();
        }
      }
    }
    const [code] = await exited;
    assert.equal(code, 0, log);
  }
}

const results = { revision: execFileSync("git", ["rev-parse", "--short", "HEAD"], {encoding:"utf8"}).trim(),
  runtimeBytes: {}, samples: [] };
try {
  for (const [kind, binary] of Object.entries({chrome, electron})) {
    results.runtimeBytes[kind] = await directorySize(path.dirname(binary));
  }
  // Match the actual content viewport, not the requested outer window size.
  viewport = (await sample("chrome", "chrome-warm", true)).viewport;
  assert.deepEqual((await sample("electron", "electron-warm", true)).viewport, viewport);
  for (let i = 0; i < 4; i++) {
    for (const kind of i % 2 ? ["electron", "chrome"] : ["chrome", "electron"]) {
      const data = await sample(kind, kind + "-" + i, false);
      assert.deepEqual(data.viewport, viewport);
      results.samples.push(data);
    }
  }
  assert.equal(host.state.generateCalls + host.state.seedRuns, 0);
  results.medians = {};
  for (const kind of ["chrome", "electron"]) {
    const rows = results.samples.filter(s => s.kind === kind);
    const median = key => {
      const values = rows.map(s=>s[key]).sort((a,b)=>a-b);
      return (values[1] + values[2])/2;
    };
    results.medians[kind] = { startupMs: median("startupMs"), rssBytes: median("rssBytes") };
  }
  console.log(results.runtimeBytes, results.medians);
  await writeFile(path.join(run, "results.json"), JSON.stringify(results, null, 2));
} finally {
  await host.close();
}
