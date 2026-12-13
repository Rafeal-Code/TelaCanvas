import asyncio
import json
import subprocess
import shutil
import uuid
import re
from pathlib import Path
from aiohttp import ClientSession, ClientTimeout, web
import library

base = Path.cwd().parent / "SeedVR2"
url = "http://127.0.0.1:8192"
process = None
state = {}


async def ready(c):
    global process
    for _ in range(100):
        try:
            async with c.get(url + "/system_stats") as r:
                if r.ok:
                    return
        except Exception:
            pass
        if not process or process.poll() is not None:
            if _:
                break
            process = subprocess.Popen(
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    "Start-SeedVR2.ps1",
                ],
                cwd=base,
                stdout=open("8192-start.log", "ab"),
                stderr=subprocess.STDOUT,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        await asyncio.sleep(2)
    raise web.HTTPServiceUnavailable(text="SeedVR2 启动超时，请检查 8192-start.log")


def graph(p, source):
    g = json.loads(Path("seed.json").read_text())
    g["1"]["inputs"]["file"] = source
    g["7"]["inputs"]["filename_prefix"] = "seedvr2/Canvas"
    for k in (
        "resolution",
        "max_resolution",
        "batch_size",
        "temporal_overlap",
        "seed",
        "color_correction",
        "input_noise_scale",
        "latent_noise_scale",
    ):
        if k in p:
            g["5"]["inputs"][k] = p[k]
    return g


async def monitor(cid):
    try:
        async with (
            ClientSession() as c,
            c.ws_connect(url + "/ws?clientId=" + cid) as ws,
        ):
            async for msg in ws:
                if not isinstance(msg.data, str):
                    continue
                m = msg.json()
                d = m["data"]
                if m["type"] == "progress" and d.get("max"):
                    state[d["prompt_id"]] = round(100 * d["value"] / d["max"])
                if m["type"] in (
                    "execution_success",
                    "execution_error",
                    "execution_interrupted",
                ):
                    break
    except Exception:
        pass


async def submit(c, r):
    p = await r.json()
    src = Path(p.get("input_path") or "").resolve()
    allowed = [Path(x).resolve() for x in library.roots] + [
        base / "input",
        base / "output",
        base.parent / "Tela" / "outputs",
        base.parent / "MieTela" / "projects",
    ]
    if (
        not src.is_file()
        or not any(src.is_relative_to(a) for a in allowed)
        or library.types.get(src.suffix[1:].lower()) != "video"
    ):
        raise web.HTTPBadRequest(text="请接入一个有效的视频文件")
    name = "canvas_" + library.key(str(src) + str(src.stat().st_mtime_ns)) + src.suffix
    g = graph(p, name)
    if r.path == "/seed/graph":
        return web.json_response(g)
    await ready(c)
    dst = base / "input" / name
    if not dst.exists() or dst.stat().st_size != src.stat().st_size:
        await asyncio.to_thread(shutil.copyfile, src, dst)
    cid = uuid.uuid4().hex
    task = asyncio.create_task(monitor(cid))
    async with c.post(url + "/prompt", json={"prompt": g, "client_id": cid}) as resp:
        j = await resp.json()
        if "prompt_id" not in j:
            task.cancel()
            raise web.HTTPBadRequest(text=json.dumps(j, ensure_ascii=False)[:900])
    return web.json_response({"id": j["prompt_id"]})


async def handle(r):
    if r.path.startswith("/seed/output/"):
        p = (base / "output" / "seedvr2" / Path(r.path).name).resolve()
        if (
            p.parent == base / "output" / "seedvr2"
            and p.suffix == ".mp4"
            and p.is_file()
        ):
            return web.FileResponse(p)
        raise web.HTTPNotFound()
    async with ClientSession(timeout=ClientTimeout(total=20)) as c:
        if r.path in ("/seed/run", "/seed/graph") and r.method == "POST":
            return await submit(c, r)
        i = r.path.split("/")[-1]
        if not re.fullmatch("[a-f0-9-]{36}", i):
            raise web.HTTPBadRequest()
        try:
            q = await (await c.get(url + "/queue")).json()
            active = any(a[1] == i for a in q["queue_running"])
            queued = any(a[1] == i for a in q["queue_pending"])
            if r.method == "POST":
                if active:
                    await c.post(url + "/interrupt", json={"prompt_id": i})
                elif queued:
                    await c.post(url + "/queue", json={"delete": [i]})
                return web.json_response({})
            if active or queued:
                return web.json_response(
                    dict(
                        status="running",
                        progress_text="SeedVR2 超分中" if active else "排队中",
                        pct=state.get(i),
                    )
                )
            j = (await (await c.get(url + "/history/" + i)).json()).get(i, {})
        except OSError:
            raise web.HTTPServiceUnavailable(text="Seed 服务断开")
        state.pop(i, None)
        for items in j.get("outputs", {}).get("7", {}).values():
            if not isinstance(items, list):
                continue
            for item in items:
                if isinstance(item, dict) and item.get("filename", "").endswith(".mp4"):
                    name = Path(item["filename"]).name
                    return web.json_response(
                        dict(
                            status="done",
                            path=str(base / "output" / "seedvr2" / name),
                            url="/seed/output/" + name,
                        )
                    )
        errors = [
            d.get("exception_message")
            for k, d in j.get("status", {}).get("messages", [])
            if k == "execution_error"
        ]
        return web.json_response(
            dict(
                status="error",
                error=next(iter(errors), None) or "已停止或无输出，请检查 Seed 服务",
            )
        )
