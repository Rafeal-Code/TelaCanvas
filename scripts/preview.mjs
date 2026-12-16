// Preview-only host: serves the real static UI through the e2e mock backend,
// seeds a demo board, and reloads the page when frontend files change.
// The real CanvasHost (server.py) and its runtime paths are untouched.

import http from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMockHost } from "../tests/e2e/mock-host.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.TELA_PREVIEW_PORT || 4310);
const host = process.env.TELA_PREVIEW_HOST || "0.0.0.0";

const DEMO_STORY_MD = `## 镜头 1
- 时长：5 秒
- 模式：文生 / 单图
- 状态：待生成
- 素材：角色·林默｜必需｜参考｜1；场景·S1｜必需｜参考｜2
- 参考：角色卡·林默；场景卡·S1

A soaked man in a grey trench coat steps onto the platform, neon signs reflecting on the wet floor, slow push-in, cold top light.

## 镜头 2
- 时长：4 秒
- 模式：首尾帧
- 状态：待生成
- 素材：角色·林默｜必需｜参考｜1；道具·黄铜钥匙｜可选｜参考｜2
- 参考：角色卡·林默；场景卡·S1；首帧·picture1

Close-up of his hand clutching a torn ticket, rain dripping from the sleeve, shallow depth of field, flickering sign light.`;

const DEMO_NODES = [
  {
    id: "demo-story",
    k: "story",
    x: 20,
    y: 40,
    links: ["demo-text", "demo-ref"],
    p: {},
    idea: "雨夜站台，一个男人在列车进站前找回丢失的车票。",
    cast: "林默｜28｜黑短发、左侧眉尾旧疤｜深灰长风衣、白衬衫｜主角",
    scenes: "S1 站台·夜｜顶灯冷白、湿地面反光｜铁栅栏、长椅、电子屏｜站台东侧",
    md: DEMO_STORY_MD,
    assets: [
      {
        key: "char.linmo",
        role: "角色",
        name: "林默",
        aliases: ["阿默"],
        brief: "黑短发、左侧眉尾旧疤、深灰长风衣",
        views: ["正", "四分之三", "侧"],
        requirement: "必需",
        generate: { kind: "image", prompt: "灰底三视图，冷光，写实" },
      },
      {
        key: "loc.s1",
        role: "场景",
        name: "S1 站台·夜",
        aliases: ["站台"],
        brief: "顶灯冷白、湿地面反光、铁栅栏",
        views: ["全景", "中景"],
        requirement: "必需",
        generate: { kind: "image", prompt: "雨夜站台全景，冷白顶灯" },
      },
      {
        key: "prop.黄铜钥匙",
        role: "道具",
        name: "黄铜钥匙",
        aliases: ["钥匙"],
        brief: "齿纹磨损、铜色发暗",
        views: ["特写"],
        requirement: "可选",
        generate: { kind: "model3d", prompt: "黄铜钥匙 .blend + 三视图" },
      },
    ],
    textFiles: [{ name: "旁白.md", text: "列车进站时，林默想起了那封没寄出的信。" }],
    prepTab: "md",
  },
  { id: "demo-text", k: "text", x: 1020, y: 40, links: [], p: {}, text: "霓虹雨夜，镜头缓慢推进，湿润路面反射招牌。" },
  { id: "demo-ref", k: "file", x: 1020, y: 300, path: "E:/preview/ref.png", url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='152' height='96'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%2367e8f9'/%3E%3Cstop offset='1' stop-color='%233b82f6'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='152' height='96' fill='url(%23g)'/%3E%3Ccircle cx='112' cy='30' r='14' fill='%23fff' opacity='.55'/%3E%3C/svg%3E", links: [], p: {} },
  { id: "demo-video", k: "video", x: 1430, y: 40, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "standard" } },
  { id: "demo-extend", k: "video", x: 1430, y: 380, links: ["demo-text"], p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "extend" } },
  { id: "demo-image", k: "image", x: 1430, y: 720, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", megapixels: "4mp", image_submode: "inpaint" } },
  { id: "demo-mie", k: "mie", x: 1860, y: 40, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", frames: 107, mp: 0.5, steps: 6, seed: -1 } },
  { id: "demo-hd", k: "hd", x: 2290, y: 40, links: ["demo-mie"], p: { target_mp: 2, denoise: 0.3, steps: 4, seed: -1 } },
  { id: "demo-seedvr", k: "seedvr", x: 1860, y: 380, links: ["demo-video"], p: { resolution: 1088, batch_size: 5, temporal_overlap: 1, seed: 42, color_correction: "lab" } },
];

const BOOTSTRAP = `<script>
(() => {
  if (localStorage.getItem("telaPreviewSeed") !== "storyboard-1") {
    localStorage.setItem("telaBoards", JSON.stringify({
      index: 0,
      boards: [{
        title: "预览 · 分镜契约",
        x: 60,
        y: 40,
        z: 0.72,
        nodes: ${JSON.stringify(DEMO_NODES)},
      }],
    }));
    localStorage.setItem("telaPreviewSeed", "storyboard-1");
  }
  localStorage.setItem("themeChoice", "dark");
})();
<\/script>
<script>
(() => {
  let version = null;
  const tick = async () => {
    try {
      const res = await fetch("/__preview/version", { cache: "no-store" });
      const data = await res.json();
      if (version === null) version = data.version;
      else if (data.version !== version) location.reload();
    } catch {}
  };
  setInterval(tick, 700);
  tick();
})();
<\/script>
`;

// Preview-only service panel: switches the mocked /ports response so the
// three lamp states can be inspected without touching real endpoints.
const SERVICE_MODES = {
  all: { 17860: true, 17870: true, 8191: true, 8192: true },
  partial: { 17860: true, 17870: true, 8191: false, 8192: false },
  none: { 17860: false, 17870: false, 8191: false, 8192: false },
};
let serviceMode = "partial";

const servicePanel = (mode) => `<style>
#previewServices{position:fixed;left:12px;bottom:96px;z-index:9999;display:flex;gap:6px;align-items:center;padding:6px 8px;border-radius:10px;font:12px/1.2 system-ui;background:light-dark(#fff,#202024);color:light-dark(#1a1a1a,#eee);border:1px solid light-dark(#d9d9de,#3a3a40);box-shadow:0 6px 18px light-dark(rgba(0,0,0,.12),rgba(0,0,0,.4))}
#previewServices b{font-size:11px;font-weight:600;opacity:.65}
#previewServices button{border:1px solid light-dark(#d9d9de,#3a3a40);background:transparent;color:inherit;border-radius:6px;padding:2px 6px;font-size:11px;cursor:pointer}
#previewServices button[aria-pressed="true"]{background:light-dark(#1a1a1a,#eee);color:light-dark(#fff,#202024);border-color:transparent}
</style>
<div id="previewServices" role="group" aria-label="Mock 服务连接状态">
  <b>Mock 服务</b>
  <button data-mode="all" aria-pressed="${mode === "all"}">全连</button>
  <button data-mode="partial" aria-pressed="${mode === "partial"}">部分</button>
  <button data-mode="none" aria-pressed="${mode === "none"}">全断</button>
</div>
<script>
document.getElementById("previewServices").addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-mode]");
  if (!button) return;
  await fetch("/__preview/services?mode=" + button.dataset.mode);
  location.reload();
});
<\/script>
`;

async function frontendStamps() {
  const files = ["index.html", "vendor/icons.js"];
  for (const name of await readdir(path.join(root, "styles"))) {
    if (name.endsWith(".css")) files.push(path.join("styles", name));
  }
  for (const name of await readdir(path.join(root, "js"))) {
    if (name.endsWith(".js")) files.push(path.join("js", name));
  }
  const stamps = [];
  for (const name of files) {
    try {
      const info = await stat(path.join(root, name));
      stamps.push(`${name}:${info.mtimeMs}:${info.size}`);
    } catch {
      stamps.push(`${name}:0`);
    }
  }
  return stamps.join("|");
}

function proxy(req, res, target) {
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: target.address().port,
      path: req.url,
      method: req.method,
      headers: req.headers,
    },
    (answer) => {
      res.writeHead(answer.statusCode || 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on("error", () => {
    res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("mock 后端未响应");
  });
  req.pipe(upstream);
}

const mock = createMockHost({ root });
const upstream = await mock.listen(0);
const html = await readFile(path.join(root, "index.html"), "utf8");
const marker = '<script type="module" src="js/app.js"></script>';
if (!html.includes(marker)) throw Error("index.html 缺少 app.js 入口，预览脚本未注入");
const page = (mode) => html.replace(marker, `${BOOTSTRAP}${servicePanel(mode)}${marker}`);
let version = await frontendStamps();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/__preview/version") {
    const next = await frontendStamps();
    if (next !== version) version = next;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ version }));
  }
  if (url.pathname === "/__preview/services") {
    const mode = url.searchParams.get("mode");
    if (SERVICE_MODES[mode]) serviceMode = mode;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ mode: serviceMode, ports: SERVICE_MODES[serviceMode] }));
  }
  if (url.pathname === "/ports") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(SERVICE_MODES[serviceMode]));
  }
  if (url.pathname === "/" || url.pathname === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(page(serviceMode));
  }
  return proxy(req, res, upstream);
});

server.listen(port, host, () => {
  console.log(`Tela Canvas 预览（mock）: http://127.0.0.1:${port}/`);
  console.log(`监听 ${host}:${port} · 前端文件变更后页面自动刷新 · Ctrl+C 结束`);
});

const shutdown = () => {
  server.close();
  mock.close().finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
