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
import canvas_setup as setup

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
    if path in [
        "/",
        "/ui.js",
        "/style.css",
        "/icons.js",
        "/studio-tools.js",
        "/nodes.css",
        "/skins.css",
        "/story-skill.js",
        "/setup-ui.js",
        "/setup-ui.css",
    ]:
        return web.FileResponse(
            path[1:] or "index.html", headers={"Cache-Control": "no-store"}
        )
    if path == "/metrics":
        return web.json_response(await asyncio.to_thread(metrics))
    if path == "/paths":
        return web.json_response(
            {"projects": (here.parent / "MieTela" / "projects").as_posix() + "/"}
        )
    if path == "/setup/check":
        return web.json_response(await asyncio.to_thread(setup.diagnostics))
    if path == "/setup/progress":
        return web.json_response(setup.state.copy())
    if path in ("/setup/install", "/setup/models"):
        if (
            r.method != "POST"
            or r.headers.get("Origin") != origin
            or r.content_type != "application/json"
        ):
            raise web.HTTPForbidden()
        try:
            d = await r.json()
            if path == "/setup/install" and d.get("kind") == "studio":
                return web.json_response(setup.begin("studio", d["source"], None))
            async with ClientSession(timeout=ClientTimeout(total=60)) as c:
                async with c.get(
                    "http://127.0.0.1:17860/api/status", allow_redirects=False
                ) as response:
                    status = await response.json()
                directory = status["config"].get("models_dir")
                if not directory:
                    raise ValueError("请打开 Studio 原生设置，先选择模型目录")
                models = Path(directory)
                if path == "/setup/install":
                    if d.get("kind") != "mie":
                        raise ValueError("未知安装项")
                    return web.json_response(setup.begin("mie", d["source"], models))
                src = d["source"]
                if src not in ("auto", "huggingface", "hf_mirror", "modelscope"):
                    raise ValueError("未知模型源")
                catalog = {f["id"]: f for f in status["models"]["catalog"]}
                ids = list(dict.fromkeys(d["ids"]))
                if not ids or any(k not in catalog for k in ids):
                    raise ValueError("请重新检测模型列表")
                ids = [k for k in ids if not catalog[k]["installed"]]
                if not ids:
                    return web.json_response({"skipped": True})
                size = sum(catalog[k].get("size_gb") or 0 for k in ids)
                if setup.available(models) < size + 1:
                    raise ValueError("模型盘空间不足，请先腾出空间")
                if status["task"]["running"]:
                    raise ValueError("Studio 正在执行任务，请稍后重试")
                async with c.post(
                    "http://127.0.0.1:17860/api/download-models",
                    json={"model_ids": ids, "download_source": src},
                    allow_redirects=False,
                ) as response:
                    return web.json_response(
                        await response.json(), status=response.status
                    )
        except Exception as e:
            return web.json_response(
                {"detail": str(e) or "连接 Studio 超时"}, status=400
            )
    if path == "/graph":
        try:
            from app import server as mie
        except ImportError:
            raise web.HTTPServiceUnavailable(text="Mie 工作台未安装或缺少依赖")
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
                    safe = {
                        k: s[k]
                        for k in (
                            "version",
                            "models",
                            "video_size_map",
                            "image_size_map",
                        )
                        if k in s
                    }
                    env = s.get("env", {})
                    safe["environment"] = {
                        k: env.get(k)
                        for k in (
                            "driver",
                            "gpus",
                            "active_gpu_device",
                            "tela_exe_ok",
                            "cublas_ok",
                            "cuda_missing_dlls",
                            "ffmpeg_ok",
                            "ffmpeg_has_libx264",
                            "commit_avail_gb",
                            "pagefile_gb",
                        )
                    }
                    safe["environment"]["engine"] = env.get("doctor", {}).get(
                        "tela_version"
                    )
                    folder = s.get("config", {}).get("models_dir")
                    safe["modelFree"] = (
                        setup.available(Path(folder)) if folder else None
                    )
                    return web.json_response(safe)
                return web.Response(
                    body=data, status=res.status, content_type=res.content_type
                )
    except Exception as e:
        return web.json_response({"detail": f"服务 {port} 暂未连接 · {e}"}, status=502)


app.router.add_route("*", "/{path:.*}", handle)
if __name__ == "__main__":
    web.run_app(app, host="127.0.0.1", port=17888, access_log=None)
