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

const DEMO_NODES = [
  { id: "demo-text", k: "text", x: 20, y: 40, links: [], p: {}, text: "霓虹雨夜，镜头缓慢推进，湿润路面反射招牌。" },
  { id: "demo-ref", k: "file", x: 20, y: 300, links: [], p: {} },
  { id: "demo-video", k: "video", x: 430, y: 40, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "standard" } },
  { id: "demo-extend", k: "video", x: 430, y: 380, links: ["demo-text"], p: { aspect: "16:9", mp: "0.5", seconds: 5, video_submode: "extend" } },
  { id: "demo-image", k: "image", x: 430, y: 720, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", megapixels: "4mp", image_submode: "inpaint" } },
  { id: "demo-mie", k: "mie", x: 860, y: 40, links: ["demo-text", "demo-ref"], p: { aspect: "16:9", frames: 107, mp: 0.5, steps: 6, seed: -1 } },
  { id: "demo-hd", k: "hd", x: 1290, y: 40, links: ["demo-mie"], p: { target_mp: 2, denoise: 0.3, steps: 4, seed: -1 } },
  { id: "demo-seedvr", k: "seedvr", x: 860, y: 380, links: ["demo-video"], p: { resolution: 1088, batch_size: 5, temporal_overlap: 1, seed: 42, color_correction: "lab" } },
];

const BOOTSTRAP = `<script>
(() => {
  if (!localStorage.getItem("telaBoards")) {
    localStorage.setItem("telaBoards", JSON.stringify({
      index: 0,
      boards: [{
        title: "预览 · 工作流一览",
        x: 60,
        y: 60,
        z: 0.72,
        nodes: ${JSON.stringify(DEMO_NODES)},
      }],
    }));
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

async function frontendStamps() {
  const files = ["index.html", "icons.js"];
  for (const name of await readdir(root)) {
    if (name.endsWith(".css")) files.push(name);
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
const page = html.replace(marker, `${BOOTSTRAP}${marker}`);
let version = await frontendStamps();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/__preview/version") {
    const next = await frontendStamps();
    if (next !== version) version = next;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ version }));
  }
  if (url.pathname === "/" || url.pathname === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(page);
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
