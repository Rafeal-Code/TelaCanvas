from pathlib import Path
import os
import asyncio
import csv
import json
import re
from aiohttp import web
import library as lib

origin = "http://127.0.0.1:17888"
audit = Path("vault-moves.jsonl")


def roots():
    return json.loads(lib.config.read_text("utf8")) if lib.config.exists() else []


def inside(root, rel):
    path = root / rel
    if (
        not path.is_relative_to(root)
        or ".." in path.parts
        or ":" in str(path.relative_to(root))
    ):
        raise web.HTTPForbidden()
    for p in [path, *path.parents]:
        if p == root:
            break
        if p.is_symlink() or os.path.isjunction(p):
            raise web.HTTPForbidden()
    if not path.resolve().is_relative_to(root):
        raise web.HTTPForbidden()
    return path


def folders(root):
    result = []
    for folder, dirs, _ in os.walk(root):
        dirs[:] = [
            d
            for d in dirs
            if not d.startswith(".")
            and not os.path.isjunction(Path(folder) / d)
            and not (Path(folder) / d).is_symlink()
        ]
        result.extend(str((Path(folder) / d).relative_to(root)) for d in dirs)
    return result


def moves():
    result = []
    if Path("moves.csv").exists():
        with open("moves.csv", encoding="utf-8-sig") as f:
            result.extend([x["old"], x["new"]] for x in csv.DictReader(f))
    if audit.exists():
        result.extend(json.loads(x) for x in audit.read_text("utf8").splitlines() if x)
    mapping = {}
    for old, new in result:
        for key, val in list(mapping.items()):
            if val == old:
                mapping[key] = new
        mapping[old] = new
    out = {}
    for old, new in mapping.items():
        if old == new:
            continue
        for r in roots():
            if (
                Path(new).is_relative_to(r)
                and not Path(old).exists()
                and Path(new).is_file()
            ):
                out[old] = [
                    new,
                    "/lib/file/"
                    + lib.key(Path(r))
                    + "/"
                    + lib.key(Path(new))
                    + Path(new).suffix.lower(),
                ]
    return out


async def dispatch(r):
    if r.path == "/moves":
        return web.json_response(await asyncio.to_thread(moves))
    d = await r.json() if r.method == "POST" else r.query
    if d.get("root") not in roots():
        raise web.HTTPForbidden()
    root = Path(d["root"]).resolve()
    if not root.is_dir():
        raise web.HTTPNotFound(text="目录未连接")
    if r.path == "/tree":
        return web.json_response(await asyncio.to_thread(folders, root))
    if r.path == "/browse":
        folder = inside(root, d.get("folder", ""))
        items = []
        for p in sorted(folder.iterdir(), key=lambda x: x.name.casefold()):
            ext = p.suffix[1:].lower()
            if ext not in lib.types or p.is_symlink() or not p.is_file():
                continue
            if d.get("kind") and lib.types[ext] != d["kind"]:
                continue
            items.append(
                dict(
                    name=p.name,
                    path=str(p),
                    rel=str(p.relative_to(root)),
                    kind=lib.types[ext],
                    url="/lib/file/" + lib.key(root) + "/" + lib.key(p) + "." + ext,
                )
            )
        start = int(d.get("skip", 0))
        return web.json_response(
            dict(items=items[start : start + 36], total=len(items))
        )
    if r.method != "POST":
        raise web.HTTPForbidden()
    dest = inside(root, d["folder"])
    if not dest.is_dir():
        raise web.HTTPBadRequest(text="目标文件夹不存在")
    if r.path == "/mkdir":
        name = d["name"].strip()
        if (
            not name
            or name.startswith(".")
            or name.endswith(".")
            or re.search(r'[\\/:*?"<>|\x00-\x1f]', name)
            or os.path.isreserved(name)
        ):
            raise web.HTTPBadRequest(text="文件夹名称无效")
        (dest / name).mkdir()
    elif r.path == "/move":
        src = inside(root, d["file"])
        if not src.is_file() or src.suffix[1:].lower() not in lib.types:
            raise web.HTTPBadRequest(text="无法移动此文件")
        target = dest / src.name
        if target.exists():
            raise FileExistsError()
        with audit.open("a", encoding="utf8") as log:
            src.rename(target)
            log.write(json.dumps([str(src), str(target)], ensure_ascii=False) + "\n")
    else:
        raise web.HTTPNotFound()
    return web.json_response({"ok": True})


async def handle(r):
    if r.host != "127.0.0.1:17890" or r.headers.get("Origin") != origin:
        raise web.HTTPForbidden()
    try:
        res = web.Response() if r.method == "OPTIONS" else await dispatch(r)
    except web.HTTPException as ex:
        res = web.Response(status=ex.status, text=ex.text)
    except FileExistsError:
        res = web.Response(status=409, text="目标已存在同名文件或目录，未覆盖")
    except OSError as ex:
        res = web.Response(status=400, text=str(ex))
    res.headers.update(
        {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        }
    )
    return res


if __name__ == "__main__":
    app = web.Application()
    app.router.add_route("*", "/{path:.*}", handle)
    web.run_app(app, host="127.0.0.1", port=17890, access_log=None)
