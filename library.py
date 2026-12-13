import asyncio
import json
import os
import hashlib
import subprocess
import sys
import io
from pathlib import Path
from aiohttp import web
from PIL import Image, ImageOps

config = Path("libraries.json")
roots = json.loads(config.read_text("utf8")) if config.exists() else []
types = {
    ext: k
    for k, exts in dict(
        image="png jpg jpeg webp bmp",
        video="mp4 mov mkv avi webm",
        audio="wav mp3 m4a flac ogg",
    ).items()
    for ext in exts.split()
}
cache = {}


def key(path):
    return hashlib.sha256(str(path).encode()).hexdigest()[:24]


def scan(root):
    if not root.is_dir():
        raise web.HTTPNotFound(text="素材目录不可用，请检查磁盘")
    items = []
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(
            d
            for d in dirs
            if not d.startswith(".") and not os.path.isjunction(os.path.join(folder, d))
        )
        for name in sorted(files):
            p = Path(folder) / name
            ext = p.suffix[1:].lower()
            if ext not in types or p.is_symlink():
                continue
            items.append(
                dict(
                    name=name,
                    path=str(p),
                    rel=str(p.relative_to(root)),
                    kind=types[ext],
                    url="/lib/file/" + key(root) + "/" + key(p) + "." + ext,
                )
            )
    return items


def thumbnail(p):
    out = io.BytesIO()
    with Image.open(p) as im:
        im.thumbnail((360, 260))
        ImageOps.exif_transpose(im).convert("RGB").save(out, "JPEG", quality=85)
    return out.getvalue()


def choose():
    script = "import tkinter as t;from tkinter import filedialog;r=t.Tk();r.withdraw();r.attributes('-topmost',True);print(filedialog.askdirectory(title='选择要接入的素材文件夹',parent=r));r.destroy()"
    return (
        subprocess.check_output(
            [sys.executable, "-X", "utf8", "-c", script],
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        .decode()
        .strip()
    )


async def handle(r):
    if r.path == "/lib/roots":
        if r.method == "POST":
            data = await r.json()
            if data.get("pick"):
                path = await asyncio.to_thread(choose)
                if path:
                    p = str(Path(path).resolve())
                    if p not in roots:
                        roots.append(p)
            elif data.get("remove") in roots:
                p = data["remove"]
                roots.remove(p)
                cache.pop(key(p), None)
            config.write_text(json.dumps(roots, ensure_ascii=False), "utf8")
        return web.json_response(roots)
    if r.path == "/lib/search":
        if r.query.get("root") not in roots:
            raise web.HTTPForbidden()
        root = Path(r.query["root"])
        k = key(root)
        if k not in cache or r.query.get("refresh"):
            items = await asyncio.to_thread(scan, root)
            cache[k] = {a["url"]: a for a in items}
        terms = r.query.get("q", "").casefold().split()
        kind = r.query.get("kind", "")
        items = [
            i
            for i in cache[k].values()
            if (not kind or i["kind"] == kind)
            and all(t in i["rel"].casefold() for t in terms)
        ]
        offset = max(0, int(r.query.get("skip", 0)))
        return web.json_response(
            dict(items=items[offset : offset + 36], total=len(items))
        )
    for p in roots:
        k = key(p)
        if r.path.startswith("/lib/file/" + k + "/"):
            if k not in cache:
                cache[k] = {a["url"]: a for a in await asyncio.to_thread(scan, Path(p))}
            item = cache[k].get(r.path)
            if not item:
                break
            f = Path(item["path"]).resolve()
            if not f.is_relative_to(Path(p).resolve()) or not f.is_file():
                break
            if "thumb" in r.query and item["kind"] == "image":
                return web.Response(
                    body=await asyncio.to_thread(thumbnail, f),
                    content_type="image/jpeg",
                    headers={"Cache-Control": "private, max-age=300"},
                )
            return web.FileResponse(f)
    raise web.HTTPNotFound(text="素材未找到")
