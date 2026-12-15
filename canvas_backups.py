"""Local, append-only canvas snapshots. Only the host selects file names."""

import asyncio
import hashlib
import json
import os
import re
from datetime import datetime
from pathlib import Path
from tempfile import NamedTemporaryFile

from aiohttp import web

NAME = re.compile(r"(\d{8}-\d{6}-\d{6})-(auto|manual)-(\w{16})\.json")
STAMP = "%Y%m%d-%H%M%S-%f"
LIMIT = 16 * 1024 * 1024


def validate_backup(data):
    if (not isinstance(data, dict) or data.get("kind") != "tela-canvas-backup"
            or data.get("version") != 1 or not isinstance(data.get("boards"), list)
            or not data["boards"]):
        raise ValueError("不是受支持的画布备份")
    for board in data["boards"]:
        if not isinstance(board, dict) or not isinstance(board.get("nodes"), list):
            raise ValueError("画布缺少节点列表")
        seen = set()
        for node in board["nodes"]:
            if (not isinstance(node, dict) or not isinstance(node.get("id"), str)
                    or not node["id"] or node["id"] in seen
                    or not isinstance(node.get("k"), str) or not node["k"]
                    or not isinstance(node.get("links"), list)):
                raise ValueError("画布节点无效")
            if node.get("p") is not None and not isinstance(node["p"], dict):
                raise ValueError("节点参数无效")
            for field in ("shots", "targets", "auditLog"):
                if node.get(field) is not None and not isinstance(node[field], list):
                    raise ValueError("分镜字段无效")
            if any(not isinstance(target, dict) for target in node.get("targets") or []):
                raise ValueError("分镜引用无效")
            batch = node.get("batch")
            if batch and (not isinstance(batch, dict) or not isinstance(batch.get("queue"), list)
                          or batch.get("audit") is not None and not isinstance(batch["audit"], list)):
                raise ValueError("托管字段无效")
            seen.add(node["id"])


class CanvasBackups:
    def __init__(self, directory: Path):
        self.directory = directory
        self.lock = asyncio.Lock()

    def _list(self):
        rows = []
        for path in self.directory.glob("*.json"):
            match = NAME.fullmatch(path.name)
            if not match or path.is_symlink() or not path.is_file():
                continue
            try:
                time = datetime.strptime(match[1], STAMP).isoformat()
            except ValueError:
                continue
            rows.append({"id": path.name, "time": time,
                         "auto": match[2] == "auto", "bytes": path.stat().st_size})
        return sorted(rows, key=lambda item: item["id"], reverse=True)

    def _save(self, body, auto):
        validate_backup(json.loads(body))
        now = datetime.now()
        self.directory.mkdir(parents=True, exist_ok=True)
        if auto:
            prefix = now.strftime("%Y%m%d")
            if any(row["auto"] and row["id"].startswith(prefix) for row in self._list()):
                return {"created": False}
        digest = hashlib.sha256(body).hexdigest()[:16]
        name = f"{now.strftime(STAMP)}-{'auto' if auto else 'manual'}-{digest}.json"
        # An interrupted write must never be offered for restore.
        with NamedTemporaryFile(dir=self.directory, suffix=".tmp", delete=False) as tmp:
            try:
                tmp.write(body)
                tmp.flush()
                os.fsync(tmp.fileno())
                tmp.close()
                os.rename(tmp.name, self.directory / name)
            finally:
                tmp.close()
                Path(tmp.name).unlink(missing_ok=True)
        return {"created": True, "id": name}

    def _read(self, name):
        match = NAME.fullmatch(name)
        path = self.directory / name
        if not match or path.is_symlink() or not path.is_file():
            raise web.HTTPNotFound()
        body = path.read_bytes()
        if hashlib.sha256(body).hexdigest()[:16] != match[3]:
            raise ValueError("备份校验失败")
        validate_backup(json.loads(body))
        return body

    async def handle(self, request):
        headers = {"Cache-Control": "no-store"}
        try:
            if request.method == "POST":
                body = await request.clone(client_max_size=LIMIT).read()
                async with self.lock:
                    result = await asyncio.to_thread(self._save, body, request.query.get("auto") == "1")
                return web.json_response(result, headers=headers)
            if "name" in request.match_info:
                body = await asyncio.to_thread(self._read, request.match_info["name"])
                return web.Response(body=body, content_type="application/json", headers=headers)
            return web.json_response(await asyncio.to_thread(self._list), headers=headers)
        except (ValueError, RecursionError) as exc:
            raise web.HTTPBadRequest(text="备份内容无效或已损坏") from exc
        except OSError as exc:
            raise web.HTTPServiceUnavailable(text="无法读写本机备份，请检查磁盘空间和目录权限") from exc
