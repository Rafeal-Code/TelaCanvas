// Preview-only host: serves the real static UI through the e2e mock backend,
// seeds a demo board, and reloads the page when frontend files change.
// The real CanvasHost (server.py) and its runtime paths are untouched.

import http from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMockHost } from "../tests/e2e/mock-host.mjs";
import { parseScriptText, scriptDocToText } from "../js/script-doc.js";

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
- 素材：角色·林默｜必需｜参考｜1；道具·黄铜钥匙｜可选｜参考｜2；道具·旧车票｜可选｜参考｜3
- 参考：角色卡·林默；场景卡·S1；首帧·picture1

Close-up of his hand clutching a torn ticket, rain dripping from the sleeve, shallow depth of field, flickering sign light.`;

const DEMO_SCRIPT_TEXT = `场 1｜内景·站台·夜
摘要：雨夜，林默在末班车前找回丢失的车票。

△ 顶灯忽明忽暗，雨水顺着玻璃往下爬。
林默（低声）：I thought you'd be gone.
LIN MO: 车票还在我手里。
广播（画外）：Last train to Harbor, boarding now.
音效：远处列车进站，铁轨震动。
转场：切至站台外。

场 2｜外景·站台外·清晨
摘要：雨停了，站台只剩一盏灯。

CUT TO: 雨停了。
他抬头看向电子屏，屏幕只剩一行英文。
字幕：三年前
转场：切至黑场。

场 3｜内景·车厢·夜
摘要：车票过期三年，他还是上了车。

乘客（画外）：Mind the gap.
乘务员：This ticket expired three years ago.
林默：我知道。
音效：车门合拢。`;

const DEMO_SCRIPT_DOC = parseScriptText(DEMO_SCRIPT_TEXT);
const DEMO_SCRIPT_SYNC = scriptDocToText(DEMO_SCRIPT_DOC);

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
      {
        key: "prop.旧车票",
        role: "道具",
        name: "旧车票",
        aliases: ["车票"],
        brief: "边缘撕裂、雨水浸软",
        views: ["特写"],
        requirement: "可选",
        generate: { kind: "image", prompt: "湿透的旧车票特写，冷光" },
      },
    ],
    textFiles: [{ name: "旁白.md", text: "列车进站时，林默想起了那封没寄出的信。" }],
    prepTab: "md",
  },
  { id: "demo-text", k: "text", x: 1020, y: 40, links: [], p: {}, text: "霓虹雨夜，镜头缓慢推进，湿润路面反射招牌。" },
  { id: "demo-ref", k: "file", assetKey: "char.林默", assetName: "林默", x: 1020, y: 300, path: "E:/preview/ref.png", url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='152' height='96'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%2367e8f9'/%3E%3Cstop offset='1' stop-color='%233b82f6'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='152' height='96' fill='url(%23g)'/%3E%3Ccircle cx='112' cy='30' r='14' fill='%23fff' opacity='.55'/%3E%3C/svg%3E", links: [], p: {} },
  { id: "demo-set", k: "shotset", x: 980, y: 900, links: [], p: {}, owner: "demo-story", createdBy: "storyboard", portCount: 3, ports: [] },
  { id: "demo-desk", k: "story", x: 20, y: 1120, links: [], p: {}, deskSkeleton: true, deskInput: "", assets: [], textFiles: [] },
  { id: "demo-script", k: "story", x: 20, y: 1760, links: [], p: {}, deskSkeleton: true, deskSent: true, deskInput: "", script: DEMO_SCRIPT_SYNC, scriptDoc: DEMO_SCRIPT_DOC, assets: [], textFiles: [] },
  { id: "demo-video", k: "video", x: 1430, y: 40, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "standard" } },
  { id: "demo-extend", k: "video", x: 1430, y: 380, links: ["demo-text"], p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "extend" } },
  { id: "demo-image", k: "image", x: 1430, y: 720, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", megapixels: "4mp", image_submode: "inpaint" } },
  { id: "demo-mie", k: "mie", x: 1860, y: 40, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", frames: 107, mp: 0.5, steps: 6, seed: -1 } },
  { id: "demo-hd", k: "hd", x: 2290, y: 40, links: ["demo-mie"], p: { target_mp: 2, denoise: 0.3, steps: 4, seed: -1 } },
  { id: "demo-seedvr", k: "seedvr", x: 1860, y: 380, links: ["demo-video"], p: { resolution: 1088, batch_size: 5, temporal_overlap: 1, seed: 42, color_correction: "lab" } },
];

const BOOTSTRAP = `<script>
(() => {
  if (localStorage.getItem("telaPreviewSeed") !== "storyboard-5") {
    localStorage.setItem("telaBoards", JSON.stringify({
      index: 0,
      boards: [{
        title: "预览 · 分镜契约",
        x: 60,
        y: 40,
        z: 0.72,
        storyStrict: true,
        nodes: ${JSON.stringify(DEMO_NODES)},
      }],
    }));
    localStorage.setItem("telaPreviewSeed", "storyboard-5");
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

const PREVIEW_VAULT = "S:/MieTela/vault";
const previewAssets = [
  {
    id: "tmp_pv_image1",
    kind: "image",
    state: "temp",
    media: { path: "S:/MieTela/outputs/img_1216_101500_2560x1440.png", ext: ".png", size: 3355443, digest: "9f2c41ab77d0e511" },
    meta: { size: "2560x1440", aspect: "16:9", megapixels: "4mp", seed: 815623, prompt: "灰底三视图，冷光，林默" },
    job: { engine: "studio", state: "done" },
    leases: [],
    attempts: 0,
    lastError: null,
    createdAtIso: "2026-12-16T10:15:00",
  },
  {
    id: "tmp_pv_video1",
    kind: "video",
    state: "temp",
    media: { path: "S:/MieTela/outputs/shot3_upscaled.mp4", ext: ".mp4", size: 18874368, digest: "5a77be01cc9d3f22" },
    meta: {
      size: "1792x1056",
      base_size: "928x544",
      seconds: 5,
      frames: 124,
      upscaler: "seedvr2",
      params: { audio_mode: "generate", video_submode: "fl2va" },
    },
    job: { engine: "studio", state: "done" },
    leases: [{ boardId: "b1", nodeId: "v1" }],
    attempts: 0,
    lastError: null,
    createdAtIso: "2026-12-16T10:20:00",
  },
  {
    id: "tmp_pv_model1",
    kind: "model",
    state: "temp",
    media: { path: "S:/MieTela/outputs/scene_kitchen.blend", ext: ".blend", size: 5242880, digest: "77c1de90aa21b3e4" },
    meta: null,
    job: { engine: "blender", state: "done" },
    leases: [],
    attempts: 0,
    lastError: null,
    createdAtIso: "2026-12-16T10:24:00",
  },
  {
    id: "tmp_pv_pending",
    kind: "image",
    state: "keep_pending",
    media: { path: "S:/MieTela/outputs/img_1216_105000_1920x1080.png", ext: ".png", size: 2097152, digest: "ab12cd34ef567890" },
    meta: { size: "1920x1080", aspect: "16:9", megapixels: "2mp", seed: -1 },
    job: { engine: "studio", state: "done" },
    leases: [],
    attempts: 1,
    lastError: "目标目录不存在",
    createdAtIso: "2026-12-16T10:50:00",
  },
  {
    id: "tmp_pv_failed",
    kind: "image",
    state: "delete_failed",
    media: { path: "S:/MieTela/outputs/img_1216_110500_1024x1024.png", ext: ".png", size: 1048576, digest: "0011aabbccdd2233" },
    meta: { size: "1024x1024", aspect: "1:1", megapixels: "1mp", seed: 7 },
    job: { engine: "studio", state: "done" },
    leases: [],
    attempts: 2,
    lastError: "关闭清理时文件被其他程序占用",
    createdAtIso: "2026-12-16T11:05:00",
  },
];

function previewCounts() {
  const counts = { image: 0, video: 0, model: 0 };
  for (const item of previewAssets) counts[item.kind] = (counts[item.kind] || 0) + 1;
  return counts;
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(raw || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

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
  // 创作台骨架：预览里给本地模型配置与一份剧本回复，对话流程可点通。
  if (url.pathname === "/tools/config") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ base: "http://127.0.0.1:17888", model: "preview-mock", hasKey: false }));
  }
  if (url.pathname === "/prod/ai") {
    await readBody(req);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({
      text: JSON.stringify({
        script:
          "主线：雨夜里，林默要在列车进站前找回丢失的旧车票，全长约 30 秒。\n\n" +
          "场 1｜外景·站台·夜｜0–12 秒\n雨水压住顶灯，林默冲上站台，手在风衣口袋里反复摸索，口袋空了。他停住，回头看向刚经过的长椅。\n\n" +
          "场 2｜外景·站台·夜｜12–24 秒\n长椅下，一张湿透的旧车票贴着地面。林默蹲下，指尖刚碰到车票，列车进站的风把车票掀起。\n\n" +
          "场 3｜外景·站台·夜｜24–30 秒\n他用手掌把车票按回地面，捏紧。车灯扫过他的脸，他抬头，列车门在身后打开。",
        inventory: "参考 1 角色卡·林默：黑短发、左侧眉尾旧疤、深灰长风衣。参考 2 场景卡·S1：雨夜站台、冷白顶灯、湿地面反光。",
        missing: "道具·旧车票：可选，需要一张湿透、边缘撕裂的车票特写。",
      }),
    }));
  }
  // 资产页 P2：预览里给出一份和 /prod/temp 同结构的清单，保留流程可点通。
  if (url.pathname === "/prod/temp" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ items: previewAssets, counts: previewCounts() }));
  }
  if (url.pathname === "/prod/temp/keep" && req.method === "POST") {
    const body = await readBody(req);
    const record = previewAssets.find((item) => item.id === body.assetId);
    if (!record) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ detail: "素材未找到" }));
    }
    if (!String(body.targetDir || "").startsWith(PREVIEW_VAULT)) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ detail: "目标目录不在已接入的素材库内" }));
    }
    if (["kept", "keep_pending", "missing", "delete_failed"].includes(record.state)) {
      res.writeHead(409, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ detail: `${record.state} 状态的素材不能保留` }));
    }
    const name = String(record.media.path).split(/[\\/]/).pop();
    record.state = "kept";
    record.lastError = null;
    record.keep = {
      targetDir: String(body.targetDir),
      mediaPath: `${String(body.targetDir).replace(/\/$/, "")}/${name}`,
      digest: record.media.digest,
    };
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ ok: true, state: "kept", item: record }));
  }
  if (url.pathname === "/lib/roots") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify([PREVIEW_VAULT]));
  }
  // 素材库按名搜索：预览里只放一张 S1 场景图，演示扩源索引与只读引用节点。
  if (url.pathname === "/lib/search") {
    const q = String(url.searchParams.get("q") || "").trim().toLowerCase();
    const items =
      q && ("s1".includes(q) || q.includes("s1"))
        ? [
            {
              name: "S1.png",
              path: `${PREVIEW_VAULT}/shots/S1.png`,
              rel: "shots/S1.png",
              kind: "image",
              url: "/lib/file/preview/S1.png",
            },
          ]
        : [];
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ items, total: items.length }));
  }
  if (url.pathname.startsWith("/lib/file/")) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="152" height="96"><rect width="152" height="96" fill="#18202e"/><rect y="40" width="152" height="2" fill="#67e8f9"/><text x="12" y="70" fill="#cbd5e1" font-family="sans-serif" font-size="13">S1 素材库</text></svg>`;
    res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" });
    return res.end(svg);
  }
  if (url.pathname === "/vault/tree") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(["shots", "refs", "build"]));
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
