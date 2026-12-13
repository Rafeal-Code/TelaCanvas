import os
import time
import subprocess
import psutil
import re
import json
import sys
import asyncio
from pathlib import Path
from aiohttp import web, ClientSession, ClientTimeout

here = Path(__file__).resolve().parent
os.chdir(here)
sys.path.insert(0, str(here.parent / "MieTela"))
mie = None
if (here.parent / "MieTela" / "app" / "server.py").is_file():
    from app import server as mie
app = web.Application(client_max_size=512 * 1024**2)
origin = "http://127.0.0.1:17888"


def metrics():
    Path("active.txt").touch()
    d = dict(
        cpu=psutil.cpu_percent(0.15),
        ram=psutil.virtual_memory().percent,
        disk=round(psutil.disk_usage(".").free / 2**30, 1),
    )
    try:
        line = (
            subprocess.check_output(
                [
                    "nvidia-smi",
                    "--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw",
                    "--format=csv,noheader,nounits",
                ],
                timeout=3,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            .decode()
            .splitlines()[0]
        )
        for k, v in zip(["gpu", "temp", "used", "total", "power"], line.split(",")):
            try:
                d[k] = round(float(v))
            except ValueError:
                pass
    except Exception:
        pass
    try:
        p = Path("cpu.txt")
        if time.time() - p.stat().st_mtime < 7:
            t = int(p.read_text().strip())
            if 0 < t < 130:
                d["ct"] = t
    except Exception:
        pass
    return d


async def handle(r):
    path = r.path
    if (
        r.host != "127.0.0.1:17888"
        or r.headers.get("Origin", origin) != origin
        or r.headers.get("Sec-Fetch-Site") == "cross-site"
    ):
        raise web.HTTPForbidden()
    if path in ["/", "/ui.js", "/style.css", "/icons.js"]:
        return web.FileResponse(
            path[1:] or "index.html", headers={"Cache-Control": "no-store"}
        )
    if path == "/metrics":
        return web.json_response(await asyncio.to_thread(metrics))
    if path == "/paths":
        return web.json_response(
            {"projects": (here.parent / "MieTela" / "projects").as_posix() + "/"}
        )
    if path == "/graph":
        if mie is None:
            raise web.HTTPServiceUnavailable(text="未安装 MieTela 工作台")
        sid = r.query["sid"]
        if not re.fullmatch(r"s_[\w-]+", sid):
            raise web.HTTPBadRequest()
        b = mie.Workbench(mie.load_config())
        s = b.load_session(sid)
        hd = r.query.get("hd") == "true"
        a = next(
            (i for i in s["refines" if hd else "attempts"] if i["id"] == r.query["id"]),
            None,
        )
        if not a:
            raise web.HTTPNotFound(text="这条记录已经移除，请从历史重新选择")
        return web.json_response(
            b.stage2_graph(s, a) if hd else b.stage1_graph(s, a, a["params"])
        )
    name, _, tail = path[1:].partition("/")
    if name not in ("t", "m", "c") or ".." in tail or "\\" in tail:
        raise web.HTTPNotFound()
    if not re.fullmatch(
        {
            "t": r"openapi.json|api/(status|preview-cmd|generate/[\w-]+|upload|task(/cancel)?|history(/[\w-]+)?|queue/[\w-]+)",
            "m": r"api/(health|sessions(/[\w-]+(/(preview|refine))?)?|jobs(/[\w-]+/cancel)?)",
            "c": "system_stats",
        }[name],
        tail,
    ):
        raise web.HTTPNotFound()
    if r.method == "DELETE" and not tail.startswith("api/queue/"):
        raise web.HTTPForbidden()
    port = dict(t=17860, m=17870, c=8191)[name]
    try:
        async with ClientSession(
            timeout=ClientTimeout(total=120), trust_env=False
        ) as client:
            async with client.request(
                r.method,
                f"http://127.0.0.1:{port}/{tail}",
                params=r.query,
                data=await r.read(),
                headers={
                    "Content-Type": r.content_type
                    if not r.content_type.startswith("multipart")
                    else r.headers["Content-Type"]
                },
                allow_redirects=False,
            ) as res:
                data = await res.read()
                if tail == "api/status" and res.ok:
                    s = json.loads(data)
                    return web.json_response(
                        {
                            k: s[k]
                            for k in (
                                "version",
                                "models",
                                "video_size_map",
                                "image_size_map",
                            )
                            if k in s
                        }
                    )
                return web.Response(
                    body=data, status=res.status, content_type=res.content_type
                )
    except Exception as e:
        return web.json_response({"detail": f"服务 {port} 暂未连接 · {e}"}, status=502)


app.router.add_route("*", "/{path:.*}", handle)
web.run_app(app, host="127.0.0.1", port=17888, access_log=None)
