"""Single-process CanvasHost module serving :17888 (Canvas + all APIs) and :17891 (/native iframe seam)."""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import shutil
from pathlib import Path
from typing import Any
from urllib.parse import quote

from aiohttp import ClientError, ClientSession, ClientTimeout, web
from PIL import UnidentifiedImageError

from engine_adapters import (
    CANVAS_ORIGIN,
    PROXY_ALLOWLIST,
    MieGateway,
    SeedVR2Gateway,
    StudioGateway,
    has_unsafe_path_tokens,
)
from canvas_backups import CanvasBackups
from job_receipts import JobReceipts
from media_cli import CHECK_NAMES, MediaCLI
from media_workspace import (
    MediaWorkspace,
    PathSecurityError,
    ResourceNotFoundError,
    media_digest,
)
from process_supervisor import ProcessSupervisor
from render_planner import RenderPlanner
from setup_manager import SetupManager
from system_probe import SystemProbe

HERE = Path(__file__).resolve().parent
FAVICON_SVG = (
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'>"
    "<rect width='28' height='28' rx='8' fill='#111111'/>"
    "<path d='M6 9h17M10 13h10M15 10l-4 11' stroke='white' stroke-width='2.8' fill='none'/>"
    "</svg>"
)

STATIC_ROOT_FILES = frozenset(
    {
        "/",
        "/style.css",
        "/nodes.css",
        "/skins.css",
        "/setup-ui.css",
        "/icons.js",
    }
)
JS_MODULE_PATTERN = re.compile(r"^/js/([a-z0-9-]+\.js)$")
MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
AUDIO_CONTENT_TYPES = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
}
SUBTITLE_CONTENT_TYPES = {"srt": "text/plain", "ass": "text/x-ssa"}
MIX_DUCKING_DEFAULTS = {"threshold": 0.02, "ratio": 10.0, "attack": 20.0, "release": 400.0}
MIX_LOUDNORM_DEFAULTS = {"I": -16.0, "TP": -1.5, "LRA": 11.0}


def _srt_timecode(seconds: float) -> str:
    total_ms = int(round(float(seconds) * 1000))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def _ass_timecode(seconds: float) -> str:
    total_cs = int(round(float(seconds) * 100))
    hours, rem = divmod(total_cs, 360_000)
    minutes, rem = divmod(rem, 6000)
    secs, centis = divmod(rem, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{centis:02d}"


def _render_srt(cues: list[dict[str, Any]]) -> str:
    blocks = [
        f"{index}\n{_srt_timecode(cue['start'])} --> {_srt_timecode(cue['end'])}\n{cue['text']}\n"
        for index, cue in enumerate(cues, 1)
    ]
    return "\n".join(blocks) + "\n"


def _render_ass(cues: list[dict[str, Any]], width: int = 1920, height: int = 1080) -> str:
    head = (
        "[Script Info]\n"
        "; Tela Canvas subtitle\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {width}\n"
        f"PlayResY: {height}\n"
        "WrapStyle: 0\n"
        "ScaledBorderAndShadow: yes\n"
        "\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        "Style: Default,Arial,54,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,"
        "0,0,0,0,100,100,0,0,1,2,1,2,60,60,60,1\n"
        "\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = [
        "Dialogue: 0,{},{},Default,,0,0,0,,{}".format(
            _ass_timecode(cue["start"]),
            _ass_timecode(cue["end"]),
            str(cue["text"]).replace("\n", r"\N"),
        )
        for cue in cues
    ]
    return head + "\n".join(lines) + "\n"


HTTP_CLIENT_KEY: web.AppKey[ClientSession] = web.AppKey("http_client", ClientSession)
HOST_KEY: web.AppKey["CanvasHost"] = web.AppKey("host", object)


class CanvasHost:
    """Deep host module unifying routes, shared HTTP pool, locks, and asset cache in one process."""

    def __init__(
        self,
        here: Path = HERE,
        root: Path | None = None,
        *,
        probe: SystemProbe | None = None,
        cli: MediaCLI | None = None,
        workspace: MediaWorkspace | None = None,
        supervisor: ProcessSupervisor | None = None,
        setup_manager: SetupManager | None = None,
        studio_gateway: StudioGateway | None = None,
        mie_gateway: MieGateway | None = None,
        seed_gateway: SeedVR2Gateway | None = None,
        render_planner: RenderPlanner | None = None,
        comfy_url: str = "http://127.0.0.1:8191",
        expected_host: str | None = "127.0.0.1:17888",
        native_host: str | None = "127.0.0.1:17891",
    ) -> None:
        self.here = Path(here).resolve()
        self.root = Path(root).resolve() if root else self.here.parent
        self.probe = probe or SystemProbe(self.here)
        self.cli = cli or MediaCLI()
        self.workspace = workspace or MediaWorkspace(self.here, self.root, cli=self.cli)
        self.supervisor = supervisor or ProcessSupervisor(
            self.here, self.root, probe=self.probe
        )
        self.setup_manager = setup_manager or SetupManager(
            self.here, self.root, probe=self.probe, supervisor=self.supervisor
        )
        self.studio = studio_gateway or StudioGateway(
            self.workspace, self.probe, self.supervisor, self.cli
        )
        self.mie = mie_gateway or MieGateway()
        self.seed = seed_gateway or SeedVR2Gateway(
            self.here, self.workspace, self.supervisor
        )
        self.planner = render_planner or RenderPlanner(
            self.workspace, self.cli, free_bytes_fn=self.probe.free_bytes
        )
        self.comfy_url = comfy_url.rstrip("/")
        self.expected_host = expected_host
        self.native_host = native_host
        self.book_path = self.here / "托管工作手册.md"
        self.mix_gate = asyncio.Lock()

    def _origin_for(self, request: web.Request, expected_host: str | None) -> str:
        host = expected_host or request.host
        return f"http://{host}"

    def _check_local_request(
        self, request: web.Request, expected_host: str | None, *, require_origin_on_mutating: bool = True
    ) -> None:
        if expected_host is not None and request.host != expected_host:
            raise web.HTTPForbidden()
        if request.headers.get("Sec-Fetch-Site") == "cross-site":
            raise web.HTTPForbidden()
        expected_origin = self._origin_for(request, expected_host)
        origin = request.headers.get("Origin")
        if origin is not None and origin != expected_origin:
            raise web.HTTPForbidden()
        if require_origin_on_mutating and request.method in MUTATING_METHODS:
            if origin != expected_origin:
                raise web.HTTPForbidden()

    def _session(self, request: web.Request) -> ClientSession:
        return request.app[HTTP_CLIENT_KEY]

    # ---------- Static & System Routes ----------

    async def handle_static(self, request: web.Request) -> web.StreamResponse:
        path = request.path
        if path == "/favicon.ico":
            return web.Response(
                text=FAVICON_SVG,
                content_type="image/svg+xml",
                headers={"Cache-Control": "public, max-age=86400"},
            )
        if path in STATIC_ROOT_FILES:
            filename = "index.html" if path == "/" else path.lstrip("/")
            target = self.here / filename
            if not target.is_file():
                raise web.HTTPNotFound()
            return web.FileResponse(target, headers={"Cache-Control": "no-store"})
        match = JS_MODULE_PATTERN.fullmatch(path)
        if match:
            target = (self.here / "js" / match.group(1)).resolve()
            js_root = (self.here / "js").resolve()
            if not target.is_relative_to(js_root) or not target.is_file():
                raise web.HTTPNotFound()
            return web.FileResponse(
                target,
                headers={
                    "Cache-Control": "no-store",
                    "Content-Type": "text/javascript; charset=utf-8",
                },
            )
        raise web.HTTPNotFound()

    async def handle_ports(self, request: web.Request) -> web.Response:
        ports = (17860, 17870, 8191, 8192, 17888, 17891)
        return web.json_response(await self.probe.ports_status(ports))

    async def handle_metrics(self, request: web.Request) -> web.Response:
        return web.json_response(await asyncio.to_thread(self.probe.system_metrics))

    async def handle_paths(self, request: web.Request) -> web.Response:
        return web.json_response(
            {"projects": self.workspace.mie_projects_dir.as_posix() + "/"}
        )

    # ---------- Setup & Model Download Routes ----------

    async def handle_setup_check(self, request: web.Request) -> web.Response:
        return web.json_response(await asyncio.to_thread(self.setup_manager.diagnostics))

    async def handle_setup_progress(self, request: web.Request) -> web.Response:
        return web.json_response(self.setup_manager.get_state())

    async def handle_setup_action(self, request: web.Request) -> web.Response:
        if request.method != "POST" or request.content_type != "application/json":
            raise web.HTTPForbidden()
        try:
            payload = await request.json()
            if not isinstance(payload, dict):
                raise ValueError("请求体必须为 JSON 对象")
            if request.path == "/setup/install" and payload.get("kind") == "studio":
                return web.json_response(
                    self.setup_manager.begin("studio", payload["source"], None)
                )
            session = self._session(request)
            raw_status = await self.studio.fetch_raw_status(session)
            if request.path == "/setup/install":
                if payload.get("kind") != "mie":
                    raise ValueError("未知安装项")
                directory = (raw_status.get("config") or {}).get("models_dir")
                if not directory:
                    raise ValueError("请打开 Studio 原生设置，先选择模型目录")
                return web.json_response(
                    self.setup_manager.begin("mie", payload["source"], Path(directory))
                )
            plan = await asyncio.to_thread(
                self.setup_manager.plan_model_download,
                raw_status,
                payload.get("ids"),
                payload.get("source"),
            )
            if plan["skipped"]:
                return web.json_response({"skipped": True})
            status_code, body = await self.studio.start_model_download(
                session, plan["ids"], plan["source"]
            )
            return web.json_response(body, status=status_code)
        except (ClientError, ConnectionError, asyncio.TimeoutError):
            return web.json_response(
                {
                    "detail": "未连接 Tela Studio（17860）。"
                    "请先在「全局设置 → 环境安装」安装或启动 Studio，再重试。"
                },
                status=503,
            )
        except Exception as exc:
            return web.json_response(
                {"detail": str(exc) or "连接 Studio 超时"}, status=400
            )

    # ---------- Graph & Engine Proxy Routes (/graph, /t, /m, /c) ----------

    async def handle_graph(self, request: web.Request) -> web.Response:
        sid = request.query.get("sid", "")
        item_id = request.query.get("id", "")
        hd = request.query.get("hd") == "true"
        return await self.mie.get_graph(self._session(request), sid, item_id, hd)

    async def handle_engine_proxy(self, request: web.Request) -> web.Response:
        name = request.match_info["engine"]
        tail = request.match_info["tail"]
        if (
            name not in PROXY_ALLOWLIST
            or ".." in tail
            or "\\" in tail
            or has_unsafe_path_tokens(request.path, request.raw_path)
        ):
            raise web.HTTPNotFound()
        if not PROXY_ALLOWLIST[name].fullmatch(tail):
            raise web.HTTPNotFound()
        if request.method == "DELETE" and not tail.startswith("api/queue/"):
            raise web.HTTPForbidden()
        upstream_base = {
            "t": self.studio.studio_url,
            "m": self.mie.mie_url,
            "c": self.comfy_url,
        }[name]
        session = self._session(request)
        try:
            content_type = request.headers.get("Content-Type")
            req_body = await request.read()
            async with session.request(
                request.method,
                f"{upstream_base}/{tail}",
                params=request.query,
                data=req_body or None,
                headers={"Content-Type": content_type} if content_type else None,
                timeout=ClientTimeout(total=120),
                allow_redirects=False,
            ) as resp:
                body = await resp.read()
                if name == "t" and tail == "api/status" and resp.ok:
                    return web.json_response(self.studio.sanitize_status(json.loads(body)))
                return web.Response(
                    body=body, status=resp.status, content_type=resp.content_type
                )
        except Exception as exc:
            label = {"t": "Tela Studio", "m": "Mie 工作台", "c": "ComfyUI"}[name]
            return web.json_response(
                {
                    "detail": f"未连接 {label}（{upstream_base}）。"
                    f"请在「全局设置 → 环境安装」检查或安装对应后端 · {exc}"
                },
                status=502,
            )

    # ---------- Library & Vault Routes (/lib/*, /vault/*) ----------

    async def handle_lib(self, request: web.Request) -> web.StreamResponse:
        path = request.path
        try:
            if path == "/lib/roots":
                if request.method == "POST":
                    data = await request.json()
                    if not isinstance(data, dict):
                        raise ValueError("请求体必须为 JSON 对象")
                    if data.get("pick"):
                        roots = await asyncio.to_thread(self.workspace.pick_and_add_root)
                    elif data.get("remove"):
                        roots = await asyncio.to_thread(
                            self.workspace.remove_root, data["remove"]
                        )
                    elif "add" in data:
                        raise web.HTTPForbidden(text="不允许直接注册路径，请使用目录选择器")
                    else:
                        roots = self.workspace.roots
                    return web.json_response(roots)
                return web.json_response(self.workspace.roots)

            if path == "/lib/search":
                res = await asyncio.to_thread(
                    self.workspace.search_library,
                    request.query.get("root"),
                    q=request.query.get("q", ""),
                    kind=request.query.get("kind", ""),
                    skip=int(request.query.get("skip", 0)),
                    refresh=bool(request.query.get("refresh")),
                )
                return web.json_response(res)

            if path.startswith("/lib/file/"):
                file_path, item = await asyncio.to_thread(
                    self.workspace.resolve_library_file, path
                )
                if "thumb" in request.query and item["kind"] == "image":
                    try:
                        tag = "thumb-v1-" + await asyncio.to_thread(media_digest, file_path)
                        headers = {"Cache-Control": "private, no-cache", "ETag": f'W/"{tag}"'}
                        if any(item.value == tag for item in request.if_none_match or ()):
                            return web.Response(status=304, headers=headers)
                        thumb = await asyncio.to_thread(self.workspace.thumbnail, file_path)
                    except (UnidentifiedImageError, OSError):
                        raise web.HTTPBadRequest(text="图片文件损坏或无法生成缩略图")
                    return web.Response(
                        body=thumb,
                        content_type="image/jpeg",
                        headers=headers,
                    )
                return web.FileResponse(file_path)
        except PathSecurityError:
            raise web.HTTPForbidden()
        except ResourceNotFoundError as exc:
            raise web.HTTPNotFound(text=str(exc))
        except ValueError as exc:
            raise web.HTTPBadRequest(text=str(exc))
        raise web.HTTPNotFound(text="素材未找到")

    async def handle_vault(self, request: web.Request) -> web.Response:
        sub = request.path[len("/vault") :]
        try:
            if sub == "/moves":
                return web.json_response(await asyncio.to_thread(self.workspace.moves_map))
            if request.method == "POST":
                data: Any = await request.json()
                if not isinstance(data, dict):
                    raise ValueError("请求体必须为 JSON 对象")
            else:
                data = request.query
            root = data.get("root")
            if sub == "/tree":
                return web.json_response(
                    await asyncio.to_thread(self.workspace.list_folders, root)
                )
            if sub == "/browse":
                res = await asyncio.to_thread(
                    self.workspace.browse_folder,
                    root,
                    folder=data.get("folder", ""),
                    kind=data.get("kind", ""),
                    skip=int(data.get("skip", 0)),
                )
                return web.json_response(res)
            if request.method != "POST":
                raise web.HTTPForbidden()
            if sub == "/mkdir":
                await asyncio.to_thread(
                    self.workspace.mkdir, root, data.get("folder", ""), data.get("name", "")
                )
                return web.json_response({"ok": True})
            if sub == "/move":
                await asyncio.to_thread(
                    self.workspace.move_file,
                    root,
                    data.get("folder", ""),
                    data.get("file", ""),
                )
                return web.json_response({"ok": True})
            raise web.HTTPNotFound()
        except PathSecurityError:
            raise web.HTTPForbidden()
        except ResourceNotFoundError as exc:
            raise web.HTTPNotFound(text=str(exc))
        except FileExistsError:
            return web.Response(status=409, text="目标已存在同名文件或目录，未覆盖")
        except (ValueError, OSError) as exc:
            return web.Response(status=400, text=str(exc))

    # ---------- SeedVR2 Routes (/seed/*) ----------

    async def handle_seed(self, request: web.Request) -> web.StreamResponse:
        path = request.path
        if path.startswith("/seed/output/"):
            filename = path[len("/seed/output/") :]
            try:
                target = self.workspace.resolve_seed_output(filename)
            except ResourceNotFoundError:
                raise web.HTTPNotFound()
            return web.FileResponse(target)
        session = self._session(request)
        try:
            if path in ("/seed/run", "/seed/graph"):
                if request.method != "POST":
                    raise web.HTTPMethodNotAllowed(request.method, {"POST"})
                payload = await request.json()
                if not isinstance(payload, dict):
                    raise ValueError("请求体必须为 JSON 对象")
                result = await self.seed.submit(
                    session, payload, graph_only=(path == "/seed/graph")
                )
                return web.json_response(result)
            prompt_id = path.split("/")[-1]
            result = await self.seed.job_status_or_cancel(
                session, prompt_id, cancel=(request.method == "POST")
            )
            return web.json_response(result)
        except web.HTTPException:
            raise
        except (ClientError, asyncio.TimeoutError, OSError):
            raise web.HTTPServiceUnavailable(text="Seed 服务断开")
        except ValueError as exc:
            raise web.HTTPBadRequest(text=str(exc))

    # ---------- Tools Routes (/tools/*) ----------

    async def handle_tools(self, request: web.Request) -> web.Response:
        if request.method != "POST":
            raise web.HTTPForbidden()
        sub = request.path[len("/tools") :]
        session = self._session(request)
        try:
            raw_body = await request.read()
            payload = json.loads(raw_body) if raw_body.strip() else {}
            if not isinstance(payload, dict):
                raise ValueError("请求体必须为 JSON 对象")
            if sub == "/config":
                return web.json_response(self.studio.read_llm_config())
            if sub == "/discover":
                return web.json_response(await self.studio.discover_local_llms(session))
            if sub == "/release":
                return web.json_response(await self.studio.release_memory(session))
            if sub == "/stage":
                files = payload.get("files") or []
                staged = {
                    item: await asyncio.to_thread(self.workspace.stage_media, item)
                    for item in set(files)
                    if item
                }
                return web.json_response(staged)
            if sub == "/save":
                return web.json_response(await self.studio.save_llm_settings(session, payload))
            if sub in ("/write", "/test"):
                return web.json_response(
                    await self.studio.run_llm_writer(session, sub.lstrip("/"), payload)
                )
            raise web.HTTPNotFound()
        except web.HTTPException:
            raise
        except ValueError as exc:
            return web.json_response({"detail": str(exc)}, status=400)
        except Exception:
            return web.json_response(
                {"detail": "本地服务暂不可用，请检查 Studio 或模型服务"}, status=503
            )

    # ---------- Production / Director Routes (/prod/*) ----------

    async def handle_prod(self, request: web.Request) -> web.StreamResponse:
        sub = request.path[len("/prod") :]
        try:
            if sub == "/capabilities":
                return web.json_response(
                    {"story_refs": True, "busy": self.studio.ai_gate.locked()}
                )
            if sub == "/catalog":
                return web.json_response(
                    await asyncio.to_thread(self.workspace.production_catalog)
                )
            if sub == "/book":
                text = self.book_path.read_text(encoding="utf-8-sig")
                return web.json_response({"text": text})
            if sub.startswith("/movie/"):
                parts = sub[len("/movie/") :].split("/", 1)
                if len(parts) != 2:
                    raise ValueError("无效视频")
                file_path = self.workspace.resolve_movie_file(parts[0], parts[1])
                return web.FileResponse(file_path)
            if sub.startswith("/frame/"):
                frame = await asyncio.to_thread(
                    self.workspace.resolve_frame_file, sub[len("/frame/") :]
                )
                return web.FileResponse(frame)
            if sub.startswith("/audio/"):
                audio = await asyncio.to_thread(
                    self.workspace.resolve_audio_file, sub[len("/audio/") :]
                )
                response = web.FileResponse(audio)
                response.content_type = AUDIO_CONTENT_TYPES.get(
                    audio.suffix.lower().lstrip("."), "application/octet-stream"
                )
                return response
            if sub.startswith("/subtitle/"):
                subtitle = await asyncio.to_thread(
                    self.workspace.resolve_subtitle_file, sub[len("/subtitle/") :]
                )
                response = web.FileResponse(subtitle)
                response.content_type = SUBTITLE_CONTENT_TYPES.get(
                    subtitle.suffix.lower().lstrip("."), "text/plain"
                )
                response.charset = "utf-8"
                return response
            if request.method != "POST":
                raise ValueError("无效操作")
            payload = await request.json()
            if not isinstance(payload, dict):
                raise ValueError("请求体必须为 JSON 对象")
            if sub == "/budget":
                return web.json_response(
                    await asyncio.to_thread(self.planner.estimate_budget, payload)
                )
            if sub == "/trash":
                return web.json_response(
                    await asyncio.to_thread(self.workspace.archive_or_restore, payload)
                )
            if sub == "/tts":
                return web.json_response(
                    await asyncio.to_thread(self._prod_tts, payload)
                )
            if sub == "/subtitle":
                return web.json_response(
                    await asyncio.to_thread(self._prod_subtitle, payload)
                )
            if sub == "/mix":
                if self.mix_gate.locked():
                    raise ValueError("已有混音任务，请稍后再试")
                async with self.mix_gate:
                    result = await asyncio.to_thread(self._prod_mix, payload)
                return web.json_response(result)
            if sub == "/frame":
                src = await asyncio.to_thread(
                    self.workspace.resolve_generated_source,
                    str(payload.get("path") or ""),
                    exists=True,
                )
                raw_at = payload.get("at")
                at = 0.98
                if raw_at is not None:
                    try:
                        at = float(raw_at)
                    except (TypeError, ValueError):
                        raise ValueError("抽帧位置无效")
                dst = await asyncio.to_thread(self.workspace.frame_dest, src, at, payload.get("name"))
                if not dst.is_file():
                    await asyncio.to_thread(self.cli.export_frame, src, at, dst)
                return web.json_response(
                    {"path": str(dst), "url": "/prod/frame/" + quote(dst.name, safe="")}
                )
            if sub == "/check":
                return web.json_response(await asyncio.to_thread(self._prod_check, payload))
            if sub == "/cpu":
                self.supervisor.launch_cpu_sensor()
                return web.json_response({})
            if self.studio.ai_gate.locked():
                raise ValueError("已有创作任务，请稍后再试")
            async with self.studio.ai_gate:
                if sub == "/ai":
                    book_text = self.book_path.read_text(encoding="utf-8-sig")
                    result = await self.studio.chat_director(
                        self._session(request), payload, book_text
                    )
                elif sub == "/render":
                    result = await asyncio.to_thread(self.planner.render, payload["clips"])
                elif sub == "/scene":
                    result = await asyncio.to_thread(
                        self.planner.export_scene, payload["boxes"]
                    )
                else:
                    raise ValueError("未知操作")
                return web.json_response(result)
        except web.HTTPException:
            raise
        except ResourceNotFoundError as exc:
            raise web.HTTPNotFound(text=str(exc))
        except Exception as exc:
            return web.json_response(
                {"detail": str(exc) or "服务超时或格式错误"}, status=400
            )

    # ---------- Defect self-check (round-8, L78-L81) ----------

    def _prod_check(self, payload: dict[str, Any]) -> dict[str, Any]:
        src = self.workspace.resolve_generated_source(
            str(payload.get("path") or ""), exists=True
        )
        raw_checks = payload.get("checks")
        if raw_checks is None:
            checks = list(CHECK_NAMES)
        else:
            if not isinstance(raw_checks, list) or not raw_checks:
                raise ValueError("检查项必须为非空数组")
            checks = []
            for item in raw_checks:
                name = str(item or "").strip().lower()
                if name not in CHECK_NAMES:
                    raise ValueError(f"未知检查项：{name}")
                if name not in checks:
                    checks.append(name)
        raw_expect = payload.get("expect")
        if raw_expect is None:
            expect: dict[str, Any] = {}
        elif isinstance(raw_expect, dict):
            expect = dict(raw_expect)
        else:
            raise ValueError("expect 必须为 JSON 对象")
        raw_cuts = expect.get("cuts")
        cuts: list[float] = []
        if raw_cuts is not None:
            if not isinstance(raw_cuts, list):
                raise ValueError("预期切点必须递增")
            previous: float | None = None
            for item in raw_cuts:
                try:
                    cut = float(item)
                except (TypeError, ValueError):
                    raise ValueError("预期切点必须递增")
                if not math.isfinite(cut) or cut < 0 or (previous is not None and cut <= previous):
                    raise ValueError("预期切点必须递增")
                previous = cut
                cuts.append(round(cut, 3))
        expect["cuts"] = cuts
        raw_fps = expect.get("fps", 24)
        try:
            fps = int(raw_fps)
        except (TypeError, ValueError):
            raise ValueError("帧率无效")
        if fps <= 0 or fps > 240:
            raise ValueError("帧率无效")
        expect["fps"] = fps
        return self.cli.scan_defects(src, checks=checks, expect=expect, fps=fps)

    # ---------- Audio / Subtitle / Mix (round-4 MVP) ----------

    def _prod_tts(self, payload: dict[str, Any]) -> dict[str, Any]:
        engine = str(payload.get("engine") or "external").strip().lower()
        if engine != "external":
            raise ValueError("TTS 引擎待人类决策，本轮仅支持 external")
        lines = payload.get("lines")
        if not isinstance(lines, list) or not lines:
            raise ValueError("配音表为空")
        items: list[dict[str, Any]] = []
        total = 0.0
        for index, line in enumerate(lines, 1):
            if not isinstance(line, dict) or not str(line.get("path") or "").strip():
                raise ValueError(f"第 {index} 句缺少音频路径")
            src = self.workspace.resolve_audio_source(str(line["path"]))
            with src.open("rb") as handle:
                digest = hashlib.file_digest(handle, "sha1").hexdigest()
            dest = self.workspace.audio_dest(digest, src.suffix.lower().lstrip("."))
            if not dest.is_file() or dest.stat().st_size != src.stat().st_size:
                dest.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest.with_name("." + dest.name + ".tmp")
                try:
                    shutil.copyfile(src, tmp)
                    os.replace(tmp, dest)
                finally:
                    tmp.unlink(missing_ok=True)
            info = self.cli.probe_audio(dest)
            items.append(
                {
                    "id": str(line.get("id") or f"v{index}"),
                    "path": str(dest),
                    "url": "/prod/audio/" + quote(dest.name, safe=""),
                    "duration": round(float(info.duration), 3),
                    "sample_rate": int(info.sample_rate),
                    "channels": int(info.channels),
                }
            )
            total += float(info.duration)
        return {"items": items, "total": round(total, 3), "online": False}

    def _prod_subtitle(self, payload: dict[str, Any]) -> dict[str, str]:
        fmt = str(payload.get("format") or "srt").strip().lower()
        if fmt not in ("srt", "ass"):
            raise ValueError("格式仅支持 srt/ass")
        cues = payload.get("cues")
        if not isinstance(cues, list) or not cues:
            raise ValueError("字幕为空")
        parsed: list[dict[str, Any]] = []
        for index, cue in enumerate(cues, 1):
            if not isinstance(cue, dict):
                raise ValueError(f"第 {index} 条字幕无效")
            try:
                start = float(cue.get("start"))
                end = float(cue.get("end"))
            except (TypeError, ValueError):
                raise ValueError(f"第 {index} 条字幕时间无效")
            if not (math.isfinite(start) and math.isfinite(end)) or start < 0 or end <= start:
                raise ValueError(f"第 {index} 条字幕时间无效")
            text = (
                str(cue.get("text") or "")
                .replace("\r\n", "\n")
                .replace("\r", "\n")
                .strip()
            )
            if not text:
                raise ValueError(f"第 {index} 条字幕为空")
            parsed.append({"start": start, "end": end, "text": text})
        body = _render_srt(parsed) if fmt == "srt" else _render_ass(parsed)
        digest = hashlib.sha1(body.encode("utf8")).hexdigest()
        dest = self.workspace.subtitle_dest(digest, fmt, payload.get("name"))
        if not dest.is_file():
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name("." + dest.name + ".tmp")
            try:
                tmp.write_text(body, encoding="utf-8", newline="\n")
                os.replace(tmp, dest)
            finally:
                tmp.unlink(missing_ok=True)
        return {"path": str(dest), "url": "/prod/subtitle/" + quote(dest.name, safe="")}

    def _prod_mix(self, payload: dict[str, Any]) -> dict[str, str]:
        if payload.get("burn"):
            raise ValueError("硬字幕待 Windows 实机验证，本轮未启用")
        raw_video = str(payload.get("video") or "").strip()
        if not raw_video:
            raise ValueError("缺少成片路径")
        video = self.workspace.resolve_generated_source(raw_video, exists=True)
        if video.suffix.lower() != ".mp4":
            raise ValueError("本轮仅支持 mp4 成片")
        duration = float(self.cli.probe_video(video).duration)
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError("成片时长无效")
        narration = self._mix_narration(payload.get("narration"))
        bgm = self._mix_bgm(payload.get("bgm"))
        subtitle = self._mix_subtitle(payload.get("subtitle"))
        ducking = self._mix_ducking(payload.get("ducking"))
        loudnorm = self._mix_loudnorm(payload.get("loudnorm"))
        signature = {
            "video": self._file_signature(video),
            "narration": (
                {
                    "gain": narration["gain"],
                    "cues": [
                        {"start": cue["start"], "file": self._file_signature(cue["path"])}
                        for cue in narration["cues"]
                    ],
                }
                if narration and narration.get("cues")
                else (
                    {"gain": narration["gain"], "file": self._file_signature(narration["path"])}
                    if narration
                    else None
                )
            ),
            "bgm": (
                {
                    "gain": bgm["gain"],
                    "loop": bgm["loop"],
                    "file": self._file_signature(bgm["path"]),
                }
                if bgm
                else None
            ),
            "subtitle": self._file_signature(subtitle) if subtitle else None,
            "ducking": ducking,
            "loudnorm": loudnorm,
        }
        digest = hashlib.sha1(
            json.dumps(signature, ensure_ascii=False, sort_keys=True).encode("utf8")
        ).hexdigest()[:12]
        dest = self.workspace.exports_dir / f"mix_{digest}.mp4"
        if not dest.is_file():
            args = self._mix_command(
                video, duration, narration, bgm, subtitle, ducking, loudnorm
            )
            self.workspace.exports_dir.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name("." + dest.name)
            try:
                self.cli.run_ffmpeg(args + [str(tmp)], timeout=3600.0)
                self.cli.probe_video(tmp)
                tmp.rename(dest)
            finally:
                tmp.unlink(missing_ok=True)
        return {
            "path": str(dest),
            "url": "/prod/movie/剪辑成片/" + quote(dest.name, safe=""),
        }

    @staticmethod
    def _file_signature(path: Path) -> list[Any]:
        stat = path.stat()
        return [str(path), stat.st_size, stat.st_mtime_ns]

    @staticmethod
    def _number(value: float) -> str:
        text = f"{float(value):.6f}".rstrip("0").rstrip(".")
        return text or "0"

    @staticmethod
    def _mix_gain(raw: object, default: float) -> float:
        if raw is None:
            return default
        if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
            raise ValueError("音量参数无效")
        try:
            value = float(raw)
        except (TypeError, ValueError):
            raise ValueError("音量参数无效")
        if not math.isfinite(value) or value < 0:
            raise ValueError("音量参数无效")
        return value

    def _mix_narration(self, raw: object) -> dict[str, Any] | None:
        if raw is None or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("旁白参数无效")
        gain = self._mix_gain(raw.get("gain"), 1.0)
        cues = raw.get("cues")
        if cues is not None:
            if not isinstance(cues, list) or not cues:
                raise ValueError("旁白时间线为空")
            parsed: list[dict[str, Any]] = []
            for index, cue in enumerate(cues, 1):
                if not isinstance(cue, dict) or not str(cue.get("path") or "").strip():
                    raise ValueError(f"第 {index} 句缺少音频路径")
                try:
                    start = float(cue.get("start"))
                except (TypeError, ValueError):
                    raise ValueError(f"第 {index} 句起点无效")
                if not math.isfinite(start) or start < 0:
                    raise ValueError(f"第 {index} 句起点无效")
                parsed.append(
                    {
                        "path": self.workspace.resolve_audio_source(str(cue["path"])),
                        "start": start,
                    }
                )
            return {"cues": parsed, "gain": gain}
        path = str(raw.get("path") or "").strip()
        if not path:
            raise ValueError("缺少旁白音频路径")
        return {"path": self.workspace.resolve_audio_source(path), "gain": gain}

    def _mix_bgm(self, raw: object) -> dict[str, Any] | None:
        if raw is None or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("BGM 参数无效")
        path = str(raw.get("path") or "").strip()
        if not path:
            raise ValueError("缺少 BGM 音频路径")
        return {
            "path": self.workspace.resolve_audio_source(path),
            "gain": self._mix_gain(raw.get("gain"), 1.0),
            "loop": bool(raw.get("loop")),
        }

    def _mix_subtitle(self, raw: object) -> Path | None:
        text = str(raw or "").strip()
        if not text:
            return None
        candidate = Path(text)
        if candidate.is_absolute():
            if candidate.parent.resolve() != self.workspace.subtitles_dir.resolve():
                raise ValueError("字幕不在允许目录")
            return self.workspace.resolve_subtitle_file(candidate.name)
        return self.workspace.resolve_subtitle_file(text)

    @staticmethod
    def _mix_ducking(raw: object) -> dict[str, float] | None:
        if raw is None or raw is False or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("ducking 参数无效")
        params = dict(MIX_DUCKING_DEFAULTS)
        for key in params:
            value = raw.get(key)
            if value is None:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float, str)):
                raise ValueError("ducking 参数无效")
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ValueError("ducking 参数无效")
            if not math.isfinite(number) or number < 0:
                raise ValueError("ducking 参数无效")
            params[key] = number
        if params["threshold"] <= 0 or params["ratio"] <= 0:
            raise ValueError("ducking 参数无效")
        return params

    @staticmethod
    def _mix_loudnorm(raw: object) -> dict[str, float] | None:
        if raw is None or raw is False or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("响度参数无效")
        params = dict(MIX_LOUDNORM_DEFAULTS)
        for key in params:
            value = raw.get(key)
            if value is None:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float, str)):
                raise ValueError("响度参数无效")
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ValueError("响度参数无效")
            if not math.isfinite(number):
                raise ValueError("响度参数无效")
            params[key] = number
        return params

    def _mix_command(
        self,
        video: Path,
        duration: float,
        narration: dict[str, Any] | None,
        bgm: dict[str, Any] | None,
        subtitle: Path | None,
        ducking: dict[str, float] | None,
        loudnorm: dict[str, float] | None,
    ) -> list[str]:
        args: list[str] = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(video)]
        graphs: list[str] = []
        index = 1
        length = f"{duration:.3f}"
        if narration:
            gain = self._number(narration["gain"])
            if narration.get("cues"):
                labels: list[str] = []
                for pos, cue in enumerate(narration["cues"]):
                    args += ["-i", str(cue["path"])]
                    delay = int(round(cue["start"] * 1000))
                    graphs.append(
                        f"[{index}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                        f"volume={gain},adelay={delay}|{delay}[cue{pos}]"
                    )
                    labels.append(f"[cue{pos}]")
                    index += 1
                graphs.append(
                    "".join(labels)
                    + f"amix=inputs={len(labels)}:duration=longest:normalize=0,"
                    f"apad,atrim=0:{length},asetpts=PTS-STARTPTS[narr]"
                )
            else:
                args += ["-i", str(narration["path"])]
                graphs.append(
                    f"[{index}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                    f"volume={gain},apad,atrim=0:{length},asetpts=PTS-STARTPTS[narr]"
                )
                index += 1
        if bgm:
            if bgm["loop"]:
                args += ["-stream_loop", "-1"]
            args += ["-i", str(bgm["path"])]
            graphs.append(
                f"[{index}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                f"volume={self._number(bgm['gain'])},apad,atrim=0:{length},"
                f"asetpts=PTS-STARTPTS[bgm]"
            )
            index += 1

        tail = ""
        if loudnorm:
            tail = (
                f",loudnorm=I={self._number(loudnorm['I'])}:"
                f"TP={self._number(loudnorm['TP'])}:LRA={self._number(loudnorm['LRA'])},"
                "aresample=48000"
            )
        audio_label = None
        if narration and bgm:
            if ducking:
                graphs.append(
                    "[bgm][narr]sidechaincompress="
                    f"threshold={self._number(ducking['threshold'])}:"
                    f"ratio={self._number(ducking['ratio'])}:"
                    f"attack={self._number(ducking['attack'])}:"
                    f"release={self._number(ducking['release'])}[duck]"
                )
                graphs.append(
                    f"[duck][narr]amix=inputs=2:duration=first:normalize=0{tail}[a]"
                )
            else:
                graphs.append(
                    f"[bgm][narr]amix=inputs=2:duration=first:normalize=0{tail}[a]"
                )
            audio_label = "[a]"
        elif narration or bgm:
            source = "[narr]" if narration else "[bgm]"
            if loudnorm:
                graphs.append(
                    f"{source}loudnorm=I={self._number(loudnorm['I'])}:"
                    f"TP={self._number(loudnorm['TP'])}:"
                    f"LRA={self._number(loudnorm['LRA'])},aresample=48000[a]"
                )
            else:
                graphs.append(f"{source}anull[a]")
            audio_label = "[a]"

        sub_index = None
        if subtitle:
            args += ["-i", str(subtitle)]
            sub_index = index

        args += ["-map", "0:v"]
        if audio_label:
            args += ["-filter_complex", ";".join(graphs), "-map", audio_label, "-c:a", "aac"]
        else:
            args += ["-map", "0:a?", "-c:a", "copy"]
        if subtitle and sub_index is not None:
            args += ["-map", f"{sub_index}:s", "-c:s", "mov_text"]
        args += ["-c:v", "copy", "-movflags", "+faststart"]
        return args

    # ---------- App Factories ----------

    def create_main_app(self) -> web.Application:
        @web.middleware
        async def local_guard(request: web.Request, handler):
            self._check_local_request(request, self.expected_host)
            return await handler(request)

        app = web.Application(
            middlewares=[local_guard], client_max_size=512 * 1024**2
        )
        app[HOST_KEY] = self
        receipts = JobReceipts(self.here / ".job-receipts.sqlite3")
        app.middlewares.append(receipts.capture)
        app.router.add_get("/jobs/receipts/{token}", receipts.lookup)

        async def on_startup(a: web.Application) -> None:
            a[HTTP_CLIENT_KEY] = ClientSession(
                timeout=ClientTimeout(total=120), trust_env=False
            )

        async def on_cleanup(a: web.Application) -> None:
            await self.seed.shutdown()
            client = a.get(HTTP_CLIENT_KEY)
            if client is not None:
                await client.close()
            self.setup_manager.shutdown()

        app.on_startup.append(on_startup)
        app.on_cleanup.append(on_cleanup)

        backups = CanvasBackups(self.here / ".canvas-backups")
        app.router.add_get("/backups", backups.handle)
        app.router.add_post("/backups", backups.handle)
        app.router.add_get("/backups/{name}", backups.handle)
        app.router.add_get("/ports", self.handle_ports)
        app.router.add_get("/metrics", self.handle_metrics)
        app.router.add_get("/paths", self.handle_paths)
        app.router.add_get("/setup/check", self.handle_setup_check)
        app.router.add_get("/setup/progress", self.handle_setup_progress)
        app.router.add_post("/setup/install", self.handle_setup_action)
        app.router.add_post("/setup/models", self.handle_setup_action)
        app.router.add_get("/graph", self.handle_graph)
        app.router.add_route("*", "/{engine:t|m|c}/{tail:.*}", self.handle_engine_proxy)
        app.router.add_route("*", "/lib/{tail:.*}", self.handle_lib)
        app.router.add_route("*", "/vault/{tail:.*}", self.handle_vault)
        app.router.add_route("*", "/seed/{tail:.*}", self.handle_seed)
        app.router.add_route("*", "/tools/{tail:.*}", self.handle_tools)
        app.router.add_route("*", "/prod/{tail:.*}", self.handle_prod)
        app.router.add_get("/{path:.*}", self.handle_static)
        return app

    def create_native_app(self) -> web.Application:
        """Dedicated same-process origin seam for Studio iframe (/native on :17891)."""

        @web.middleware
        async def native_guard(request: web.Request, handler):
            if self.native_host is not None and request.host != self.native_host:
                raise web.HTTPForbidden()
            if request.headers.get("Sec-Fetch-Site") == "cross-site":
                raise web.HTTPForbidden()
            if has_unsafe_path_tokens(request.path, request.raw_path):
                raise web.HTTPNotFound()
            return await handler(request)

        app = web.Application(
            middlewares=[native_guard], client_max_size=512 * 1024**2
        )

        async def on_startup(a: web.Application) -> None:
            a[HTTP_CLIENT_KEY] = ClientSession(
                timeout=ClientTimeout(total=600), trust_env=False
            )

        async def on_cleanup(a: web.Application) -> None:
            client = a.get(HTTP_CLIENT_KEY)
            if client is not None:
                await client.close()

        app.on_startup.append(on_startup)
        app.on_cleanup.append(on_cleanup)

        async def handle_native(request: web.Request) -> web.StreamResponse:
            native_origin = self._origin_for(request, self.native_host)
            canvas_origin = (
                f"http://{self.expected_host}" if self.expected_host else CANVAS_ORIGIN
            )
            try:
                return await self.studio.proxy_native(
                    request.app[HTTP_CLIENT_KEY],
                    request,
                    native_origin=native_origin,
                    canvas_origin=canvas_origin,
                )
            except (ClientError, ConnectionError, asyncio.TimeoutError, OSError):
                return web.Response(status=503, text="Studio 连接已关闭")

        app.router.add_route("*", "/{path:.*}", handle_native)
        return app


async def run_host(
    main_port: int = 17888, native_port: int = 17891, host: str = "127.0.0.1"
) -> None:
    os.chdir(HERE)
    canvas_host = CanvasHost(
        HERE,
        expected_host=f"{host}:{main_port}",
        native_host=f"{host}:{native_port}",
    )
    main_runner = web.AppRunner(canvas_host.create_main_app(), access_log=None)
    native_runner = web.AppRunner(canvas_host.create_native_app(), access_log=None)
    main_ready = False
    native_ready = False
    try:
        await main_runner.setup()
        main_ready = True
        await native_runner.setup()
        native_ready = True
        await web.TCPSite(main_runner, host, main_port).start()
        await web.TCPSite(native_runner, host, native_port).start()
        await asyncio.Event().wait()
    finally:
        if native_ready:
            await native_runner.cleanup()
        if main_ready:
            await main_runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(run_host())
    except KeyboardInterrupt:
        pass
