import asyncio
import ctypes
import json
import os
import subprocess
import psutil
import gc
from pathlib import Path
from aiohttp import web, ClientSession, ClientTimeout
from media import stage, root
from urllib.parse import urlsplit

canvas = "http://127.0.0.1:17888"
host = "http://127.0.0.1:17891"
studio = "http://127.0.0.1:17860"
tela = root / "Tela"
hidden = subprocess.CREATE_NO_WINDOW
writers = 0
active = asyncio.Lock()


def config():
    if not (tela / "studio_config.json").is_file():
        return dict(base="", model="", hasKey=False)
    s = json.loads((tela / "studio_config.json").read_text(encoding="utf-8-sig"))
    return dict(
        base=s.get("llm_api_base", ""),
        model=s.get("llm_model", ""),
        hasKey=bool(s.get("llm_api_key")),
    )


def local(base):
    return urlsplit(base).hostname in ("127.0.0.1", "localhost", "::1")


async def get(c, url, timeout=2):
    try:
        async with c.get(url, timeout=timeout) as r:
            if r.ok:
                return await r.json()
    except Exception:
        pass
    return {}


async def discover(c):
    models = {}
    for path, port in [
        (tela / "ai_models" / "ollama", 11435),
        (Path.home() / ".ollama" / "models", 11434),
        (
            Path(os.getenv("OLLAMA_MODELS") or str(Path.home() / ".ollama" / "models")),
            11434,
        ),
    ]:
        for f in (path / "manifests").glob("*/*/*/*"):
            if not f.is_file():
                continue
            org, name, tag = f.parts[-3:]
            name = ("" if org == "library" else org + "/") + name + ":" + tag
            models[port, name] = False

    async def probe(port):
        for d in (await get(c, f"http://127.0.0.1:{port}/v1/models")).get("data", []):
            if isinstance(d, dict) and d.get("id"):
                models[port, d["id"]] = True

    await asyncio.gather(*(probe(i) for i in (11435, 11434, 1234, 8080, 8000)))
    return [
        dict(base=f"http://127.0.0.1:{p}/v1", model=name, online=online)
        for (p, name), online in models.items()
    ]


async def ensure(c, base):
    if not local(base):
        return
    port = urlsplit(base).port
    if port not in (11434, 11435) or await get(c, base.rstrip("/") + "/models"):
        return
    async with active:
        if await get(c, base.rstrip("/") + "/models"):
            return
        if port == 11435:
            subprocess.Popen(
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    "scripts/start-ai-writer.ps1",
                ],
                cwd=tela,
                creationflags=hidden,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        else:
            raise ValueError("请先启动本地 Ollama 服务")
        for _ in range(30):
            if await get(c, base.rstrip("/") + "/models"):
                return
            await asyncio.sleep(1)
        raise ValueError("本地写词服务未就绪，请检查 Tela 日志")


async def release(c):
    task = await get(c, studio + "/api/task", 6)
    if (
        not task
        or task.get("running")
        or task.get("queue", {}).get("pending_count")
        or writers
    ):
        raise ValueError("任务运行中或服务未就绪，请稍后再释放")
    before = psutil.virtual_memory().available
    actions = []
    for port in (8191, 8192):
        base = f"http://127.0.0.1:{port}"
        q = await get(c, base + "/queue")
        if q and not q.get("queue_running") and not q.get("queue_pending"):
            async with c.post(
                base + "/free", json=dict(unload_models=True, free_memory=True)
            ) as r:
                if r.ok:
                    actions.append("Mie" if port == 8191 else "SeedVR2")
    cfg = config()
    if cfg["model"] and local(cfg["base"]) and urlsplit(cfg["base"]).port == 11434:
        name = cfg["model"]
        base = "http://127.0.0.1:11434"
        if any(
            i.get("name") == name
            for i in (await get(c, base + "/api/ps")).get("models", [])
        ):
            async with c.post(
                base + "/api/generate", json=dict(model=name, keep_alive=0)
            ) as r:
                if r.ok:
                    actions.append(name)
    gc.collect()
    ctypes.windll.psapi.EmptyWorkingSet(ctypes.c_void_p(-1))
    await asyncio.sleep(2)
    return dict(
        before=round(before / 2**30, 2),
        after=round(psutil.virtual_memory().available / 2**30, 2),
        actions=actions,
    )


async def commands(c, r):
    global writers
    d = await r.json()
    if r.path == "/config":
        return config()
    if r.path == "/discover":
        return await discover(c)
    if r.path == "/release":
        return await release(c)
    if r.path == "/stage":
        return {x: await asyncio.to_thread(stage, x) for x in set(d["files"]) if x}
    if r.path == "/save":
        base = d["base"].strip().rstrip("/")
        u = urlsplit(base)
        if (
            u.username
            or u.password
            or u.query
            or u.fragment
            or not u.hostname
            or (u.scheme != "https" and not (u.scheme == "http" and local(base)))
        ):
            raise ValueError("云端请使用 HTTPS 地址，本地请使用 localhost 或 127.0.0.1")
        if not d["model"].strip():
            raise ValueError("请填写模型名称")
        data = {"llm_api_base": base, "llm_model": d["model"].strip()}
        if d.get("key"):
            data["llm_api_key"] = d["key"]
        elif base != config()["base"].rstrip("/") or d.get("clear"):
            data["clear_llm_key"] = True
        async with c.post(studio + "/api/settings", json=data) as res:
            if not res.ok:
                raise ValueError("Tela 保存设置失败")
        return config()
    if r.path in ("/write", "/test"):
        cfg = config()
        if cfg["base"] != d["base"] or cfg["model"] != d["model"]:
            raise ValueError("模型设置已变化，请重新打开写词窗口")
        if not local(cfg["base"]) and not d.get("consent"):
            raise ValueError("请确认云端调用")
        writers += 1
        try:
            await ensure(c, cfg["base"])
            path = (
                "/api/llm/test"
                if r.path == "/test"
                else "/api/ai-write-prompt"
                if d["method"] == "write"
                else "/api/polish-prompt"
            )
            async with c.post(studio + path, json=d.get("args", {})) as res:
                out = await res.json()
                if not res.ok:
                    raise ValueError(str(out.get("detail", "写词失败"))[:500])
                return out
        finally:
            writers -= 1
    raise web.HTTPNotFound()


async def native(c, r):
    if r.path not in ("/native", "/favicon.ico") and not r.path.startswith(
        ("/api/", "/static/", "/outputs/")
    ):
        raise web.HTTPNotFound()
    if r.method != "GET" and r.headers.get("Origin") != host:
        raise web.HTTPForbidden()
    page = r.path == "/native"
    async with c.request(
        r.method,
        studio + ("/" if page else r.raw_path),
        data=await r.read(),
        headers={k: r.headers[k] for k in ("Content-Type", "Range") if k in r.headers},
        allow_redirects=False,
    ) as upstream:
        headers = {
            k: upstream.headers[k]
            for k in ("Content-Type", "Content-Range", "Accept-Ranges")
            if k in upstream.headers
        }
        headers["Content-Security-Policy"] = "frame-ancestors " + canvas
        if page:
            html = await upstream.text()
            modal = (
                "modelsModal" if r.query.get("mode") == "models" else "settingsModal"
            )
            theme = "dark" if r.query.get("theme") == "dark" else "light"
            script = (
                """<script>window.addEventListener('load',()=>{
            let tries=0;const t=setInterval(()=>{if(typeof openModal==='function' && ((typeof appStatus!=='undefined'&&appStatus?.config)||++tries>=60)){
            clearInterval(t);openModal('%s')}},150)})</script>"""
                % modal
            )
            html = html.replace(
                "<head>",
                "<head><script>localStorage.setItem('tela.ui.theme','"
                + theme
                + "')</script>",
                1,
            )
            return web.Response(
                text=html.replace("</body>", script + "</body>"), headers=headers
            )
        stream = web.StreamResponse(status=upstream.status, headers=headers)
        await stream.prepare(r)
        try:
            async for chunk in upstream.content.iter_chunked(131072):
                await stream.write(chunk)
        except ConnectionError:
            pass
        return stream


async def handle(r):
    if r.host != "127.0.0.1:17891" or r.headers.get("Sec-Fetch-Site") == "cross-site":
        raise web.HTTPForbidden()
    async with ClientSession(timeout=ClientTimeout(total=600)) as c:
        if r.headers.get("Origin") == canvas and r.method in ("OPTIONS", "POST"):
            try:
                res = (
                    web.Response()
                    if r.method == "OPTIONS"
                    else web.json_response(await commands(c, r))
                )
            except ValueError as e:
                res = web.json_response({"detail": str(e)}, status=400)
            except Exception:
                res = web.json_response(
                    {"detail": "本地服务暂不可用，请检查 Studio 或模型服务"}, status=503
                )
            res.headers.update(
                {
                    "Access-Control-Allow-Origin": canvas,
                    "Access-Control-Allow-Headers": "Content-Type",
                    "Access-Control-Allow-Methods": "POST,OPTIONS",
                }
            )
            return res
        try:
            return await native(c, r)
        except ConnectionError:
            return web.Response(status=503, text="Studio 连接已关闭")


if __name__ == "__main__":
    app = web.Application(client_max_size=512 * 1024**2)
    app.router.add_route("*", "/{path:.*}", handle)
    web.run_app(app, host="127.0.0.1", port=17891, access_log=None)
