"""Mie-Tela two-stage workbench: preview roulette, pick, high-res refine.

A small aiohttp service that drives the isolated ComfyUI instance on port 8191:

  stage 1  Tela Ref2VA (Pika 6-step or Euler) -> mp4 preview + H3 audio+video latent
  stage 2  H3 3D latent upscaler -> Tela FL2VA "input latent" low-denoise refine -> mp4

State lives on disk under ``projects/<session>/`` so a picked preview can be
refined after a restart (the latent is a ~2 MB safetensors file, not a re-roll).
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import math
from pathlib import Path
import random
import re
import shutil
import subprocess
import sys
import time
import uuid

import aiohttp
from aiohttp import web


ROOT = Path(__file__).resolve().parent.parent
PROJECTS = ROOT / "projects"
INPUT_DIR = ROOT / "input"
COMFY_OUTPUT = ROOT / "output"
CONFIG_FILE = ROOT / "config.json"
STATIC = ROOT / "static"

RUNTIME_DIR = ROOT / "custom_nodes" / "ComfyUI-Mie-Tela" / ".runtime"


def _runtime_version_key(path: Path) -> tuple[int, int, int]:
    match = re.search(r"v(\d+)\.(\d+)\.(\d+)", path.name)
    return tuple(int(part) for part in match.groups()) if match else (0, 0, 0)


def active_engine_exe() -> Path:
    """Resolve the Tela engine the Mie-Tela plugin is actually using.

    The plugin keeps every downloaded runtime under ``.runtime/tela-v<version>`` and
    records the active one in ``mie-tela-active.json``. Reading that file (instead of
    pinning a version here) keeps the workbench's engine badge honest after upgrades.
    """
    selection_name = ""
    with contextlib.suppress(OSError, ValueError):
        selection = json.loads((RUNTIME_DIR / "mie-tela-active.json").read_text(encoding="utf-8-sig"))
        if isinstance(selection, dict) and isinstance(selection.get("active"), str):
            selection_name = selection["active"]
    candidates: list[Path] = []
    if selection_name:
        candidates.append(RUNTIME_DIR / f"tela-{selection_name}" / "bin" / "tela.exe")
    for directory in sorted(RUNTIME_DIR.glob("tela-v*"), key=_runtime_version_key, reverse=True):
        candidates.append(directory / "bin" / "tela.exe")
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return RUNTIME_DIR / "tela-v0.5.8" / "bin" / "tela.exe"

DEFAULT_CONFIG = {
    "port": 17870,
    "comfy_url": "http://127.0.0.1:8191",
    "checkpoint_ref2va": "minimax-h3-ref2va-int4.safetensors",
    "checkpoint_fl2va": "minimax-h3-fl2va-int4.safetensors",
    "text_encoder_stage1": "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
    "text_encoder_stage2": "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
    "video_vae_stage1": "minimax_h3_video_vae_int8_convrot.safetensors",
    "video_vae_stage2": "minimax_h3_video_vae_fp16.safetensors",
    "audio_vae": "minimax_h3_audio_vae_fp32.safetensors",
    "pika_lora": "pika_h3_flex_ref2va_v1_bf16.safetensors",
    "upscaler": "minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors",
    "fps": 24,
}

ASPECTS = {"16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1.0, "4:3": 4 / 3, "3:4": 3 / 4}
OUTPUT_NODES = {"60", "61"}


# ----------------------------------------------------------------------------
# helpers


def load_config() -> dict:
    config = dict(DEFAULT_CONFIG)
    if CONFIG_FILE.is_file():
        with contextlib.suppress(Exception):
            config.update(json.loads(CONFIG_FILE.read_text(encoding="utf-8")))
    return config


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def new_session_id(title: str) -> str:
    stamp = time.strftime("%Y%m%d_%H%M%S")
    slug = re.sub(r"[^0-9A-Za-z]+", "", title or "")[:12] or "session"
    return f"s_{stamp}_{slug}"


def snap(value: int, step: int) -> int:
    return max(step, int(round(value / step)) * step)


def snap_frames(frames: int) -> int:
    frames = int(frames)
    return max(5, 17 * round((frames - 5) / 17) + 5)


def geometry(aspect: str, megapixels: float) -> tuple[int, int]:
    ratio = ASPECTS.get(aspect, 16 / 9)
    pixels = max(0.1, float(megapixels)) * 1_000_000
    width = snap(math.sqrt(pixels * ratio), 32)
    height = snap(pixels / width, 32)
    return width, height


def scale_geometry(width: int, height: int, target_mp: float) -> tuple[int, int]:
    ratio = width / max(1, height)
    pixels = max(0.1, float(target_mp)) * 1_000_000
    new_width = snap(math.sqrt(pixels * ratio), 32)
    new_height = snap(pixels / new_width, 32)
    return new_width, new_height


def random_seed() -> int:
    return random.randrange(0, 2**48)


def safe_name(text: str) -> str:
    return re.sub(r"[^0-9A-Za-z_.-]+", "_", text)


# ----------------------------------------------------------------------------
# ComfyUI client


class ComfyClient:
    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")
        self.session: aiohttp.ClientSession | None = None
        self.client_id = uuid.uuid4().hex
        self.object_info: dict | None = None
        self.object_info_at = 0.0
        self.listeners: dict[str, "Job"] = {}
        self.ws_task: asyncio.Task | None = None
        self.connected = False

    async def start(self):
        self.session = aiohttp.ClientSession()
        self.ws_task = asyncio.create_task(self._listen_forever())

    async def close(self):
        if self.ws_task:
            self.ws_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self.ws_task
        if self.session:
            await self.session.close()

    async def get_object_info(self, *, max_age: float = 30.0) -> dict:
        if self.object_info and time.time() - self.object_info_at < max_age:
            return self.object_info
        assert self.session
        async with self.session.get(f"{self.base_url}/object_info", timeout=60) as resp:
            resp.raise_for_status()
            self.object_info = await resp.json()
            self.object_info_at = time.time()
            return self.object_info

    async def submit(self, graph: dict) -> str:
        assert self.session
        payload = {"prompt": graph, "client_id": self.client_id}
        async with self.session.post(f"{self.base_url}/prompt", json=payload, timeout=60) as resp:
            body = await resp.json(content_type=None)
            if resp.status != 200:
                detail = body.get("error") if isinstance(body, dict) else body
                raise RuntimeError(f"ComfyUI 拒绝了工作流: {json.dumps(detail, ensure_ascii=False)[:800]}")
            return body["prompt_id"]

    async def history(self, prompt_id: str) -> dict | None:
        assert self.session
        async with self.session.get(f"{self.base_url}/history/{prompt_id}", timeout=30) as resp:
            if resp.status != 200:
                return None
            data = await resp.json()
        return data.get(prompt_id)

    async def interrupt(self):
        assert self.session
        with contextlib.suppress(Exception):
            async with self.session.post(f"{self.base_url}/interrupt", timeout=10):
                pass

    async def delete_queued(self, prompt_id: str):
        assert self.session
        with contextlib.suppress(Exception):
            async with self.session.post(f"{self.base_url}/queue", json={"delete": [prompt_id]}, timeout=10):
                pass

    async def _listen_forever(self):
        assert self.session
        url = self.base_url.replace("http://", "ws://").replace("https://", "wss://")
        url = f"{url}/ws?clientId={self.client_id}"
        while True:
            try:
                async with self.session.ws_connect(url, heartbeat=20, timeout=30) as ws:
                    self.connected = True
                    async for message in ws:
                        if message.type == aiohttp.WSMsgType.TEXT:
                            with contextlib.suppress(Exception):
                                self._dispatch(json.loads(message.data))
                        elif message.type in (aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                            break
            except asyncio.CancelledError:
                raise
            except Exception:
                pass
            self.connected = False
            await asyncio.sleep(3)

    def _dispatch(self, payload: dict):
        kind = payload.get("type")
        data = payload.get("data") or {}
        prompt_id = data.get("prompt_id")
        job = self.listeners.get(prompt_id) if prompt_id else None
        if job is None:
            return
        if kind == "progress":
            value, maximum = data.get("value") or 0, data.get("max") or 0
            job.note_progress(data.get("node"), value, maximum)
        elif kind == "executing":
            job.note_node(data.get("node"))
        elif kind == "execution_error":
            job.note_error(str(data.get("exception_message") or "执行失败"))
        elif kind == "execution_interrupted":
            job.note_cancelled()


# ----------------------------------------------------------------------------
# jobs


class Job:
    def __init__(self, app: "Workbench", kind: str, label: str, session_id: str, **extra):
        self.app = app
        self.id = "j_" + uuid.uuid4().hex[:10]
        self.kind = kind
        self.label = label
        self.session_id = session_id
        self.attempt_id = extra.get("attempt_id", "")
        self.refine_id = extra.get("refine_id", "")
        self.status = "queued"
        self.progress = 0.0
        self.phase = "排队中"
        self.elapsed = 0.0
        self.error = ""
        self.created = now_iso()
        self.started_at: float | None = None
        self.prompt_id: str | None = None
        self.result: dict | None = None
        self.task: asyncio.Task | None = None
        self.current_node = ""
        self.progress_state = (0, 0)

    def to_dict(self) -> dict:
        elapsed = self.elapsed
        if self.started_at and self.status in ("running", "queued"):
            elapsed = time.monotonic() - self.started_at
        return {
            "id": self.id,
            "kind": self.kind,
            "label": self.label,
            "status": self.status,
            "session_id": self.session_id,
            "attempt_id": self.attempt_id,
            "refine_id": self.refine_id,
            "progress": round(self.progress, 3),
            "phase": self.phase,
            "elapsed_sec": round(elapsed, 1),
            "error": self.error,
            "created": self.created,
        }

    # -- progress bookkeeping ------------------------------------------------
    def note_node(self, node: str | None):
        self.current_node = node or ""
        self.phase = self.app.phase_for(self, node or "")
        self._push()

    def note_progress(self, node: str | None, value: int, maximum: int):
        if maximum <= 0:
            return
        self.note_node(node)
        if node == self.app.sampler_node_for(self.kind):
            self.progress = min(0.92, 0.06 + 0.86 * value / maximum)
        self._push()

    def note_error(self, message: str):
        self.error = message

    def note_cancelled(self):
        if self.status == "running":
            self.error = "已取消"

    def _push(self):
        self.app.publish(self)


# ----------------------------------------------------------------------------
# workbench


class Workbench:
    def __init__(self, config: dict):
        self.config = config
        self.comfy = ComfyClient(config["comfy_url"])
        self.jobs: dict[str, Job] = {}
        self.queue: asyncio.Queue[Job] = asyncio.Queue()
        self.worker: asyncio.Task | None = None
        self.subscribers: set[asyncio.Queue] = set()
        self.engine_version = ""
        self.engine_at = 0.0

        self.stage1_nodes = {"sampler": "30", "latent": "40", "video": "50", "save": "60"}
        self.stage2_nodes = {"load": "1", "upscale": "20", "sampler": "40", "video": "50", "save": "60"}

    # -- lifecycle -----------------------------------------------------------
    async def start(self):
        PROJECTS.mkdir(parents=True, exist_ok=True)
        INPUT_DIR.mkdir(parents=True, exist_ok=True)
        await self.comfy.start()
        self.worker = asyncio.create_task(self._run_worker())

    async def stop(self):
        if self.worker:
            self.worker.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self.worker
        await self.comfy.close()

    def publish(self, job: Job):
        payload = json.dumps(job.to_dict(), ensure_ascii=False)
        for subscriber in list(self.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                subscriber.put_nowait(payload)

    # -- node mapping --------------------------------------------------------
    def sampler_node_for(self, kind: str) -> str:
        return self.stage2_nodes["sampler"] if kind == "refine" else self.stage1_nodes["sampler"]

    def phase_for(self, job: Job, node: str) -> str:
        stages = self.stage2_nodes if job.kind == "refine" else self.stage1_nodes
        if node == stages["sampler"]:
            return "Tela 采样中"
        if job.kind == "refine" and node == stages["upscale"]:
            return "3D latent 放大"
        if node == stages["video"]:
            return "合成音画"
        if node == stages["save"]:
            return "写盘"
        return job.phase if job.phase != "排队中" else "准备中"

    # -- sessions ------------------------------------------------------------
    def session_dir(self, session_id: str) -> Path:
        if not isinstance(session_id, str) or not re.fullmatch(r"s_[\w-]+", session_id):
            raise web.HTTPBadRequest(text="无效会话编号")
        base = PROJECTS.resolve()
        target = (base / session_id).resolve()
        if not target.is_relative_to(base) or target == base:
            raise web.HTTPBadRequest(text="无效会话编号")
        return target

    def load_session(self, session_id: str) -> dict:
        path = self.session_dir(session_id) / "session.json"
        if not path.is_file():
            raise web.HTTPNotFound(text="会话不存在")
        return json.loads(path.read_text(encoding="utf-8"))

    def save_session(self, session: dict):
        path = self.session_dir(session["id"]) / "session.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(session, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)

    def list_sessions(self) -> list[dict]:
        out = []
        for path in sorted(PROJECTS.glob("s_*/session.json"), reverse=True):
            with contextlib.suppress(Exception):
                session = json.loads(path.read_text(encoding="utf-8"))
                out.append(self.session_summary(session))
        return out

    def session_summary(self, session: dict) -> dict:
        attempts = session.get("attempts") or []
        thumb = attempts[-1]["video_url"] if attempts else ""
        return {
            "id": session["id"],
            "title": session.get("title") or session["id"],
            "prompt": refine_prompt(session),
            "created": session.get("created"),
            "refs": session.get("refs", []),
            "params": session.get("params", {}),
            "attempt_count": len(attempts),
            "refine_count": len(session.get("refines") or []),
            "thumb": thumb,
        }

    def copy_refs(self, session_id: str, refs: list[str]) -> list[str]:
        target = self.session_dir(session_id) / "refs"
        target.mkdir(parents=True, exist_ok=True)
        copied = []
        for raw in refs:
            source = Path(raw).expanduser()
            if not source.is_file():
                continue
            digest = hashlib.sha256(str(source).encode("utf-8")).hexdigest()[:10]
            destination = target / f"{digest}_{safe_name(source.name)}"
            if not destination.is_file():
                shutil.copy2(source, destination)
            copied.append(str(destination))
        return copied

    def register_input_image(self, session_id: str, source: Path) -> str:
        """Copy an image into ComfyUI's input dir; return the LoadImage-relative name."""
        folder = INPUT_DIR / "mie" / session_id
        folder.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(source.read_bytes()).hexdigest()[:8]
        name = f"{digest}_{safe_name(source.name)}"
        destination = folder / name
        if not destination.is_file():
            shutil.copy2(source, destination)
        return f"mie/{session_id}/{name}".replace("\\", "/")

    # -- workflows -----------------------------------------------------------
    def stage1_graph(self, session: dict, attempt: dict, params: dict) -> dict:
        config = self.config
        width, height = attempt["width"], attempt["height"]
        frames = attempt["frames"]
        seed = attempt["seed"]
        prompt = session.get("prompt", "")

        graph: dict = {
            "10": {
                "class_type": "EmptyMiniMaxH3LatentAV",
                "inputs": {"width": width, "height": height, "length": frames},
            },
        }
        lora_links = []
        link_id = 20
        sampler = params.get("sampler", "pika_6")
        if sampler == "pika_6":
            graph[str(link_id)] = {
                "class_type": "MieTelaAddLoRA",
                "inputs": {"lora": config["pika_lora"], "strength": 1.0, "apply_mode": "branch"},
            }
            lora_links.append(str(link_id))
            link_id += 1
        extra_lora = params.get("extra_lora") or "none"
        if extra_lora and extra_lora != "none":
            inputs = {
                "lora": extra_lora,
                "strength": float(params.get("extra_lora_strength", 1.0)),
                "apply_mode": "branch",
            }
            if lora_links:
                inputs["stack"] = [lora_links[-1], 0]
            graph[str(link_id)] = {"class_type": "MieTelaAddLoRA", "inputs": inputs}
            lora_links.append(str(link_id))
            link_id += 1

        sampler_inputs = {
            "samples": ["10", 0],
            "checkpoint": config["checkpoint_ref2va"],
            "text_encoder": config["text_encoder_stage1"],
            "video_vae": config["video_vae_stage1"],
            "audio_vae": config["audio_vae"],
            "start_from": "empty latent",
            "sampler": sampler,
            "steps": int(params.get("steps", 6)),
            "denoise": 1.0,
            "seed": seed,
            "vram_budget": params.get("vram_budget", "8gb"),
            "video_shift": 12.0,
            "attention_mode": params.get("attention_mode", "default"),
            "prompt": prompt,
        }
        if lora_links:
            sampler_inputs["lora_stack"] = [lora_links[-1], 0]

        refs = attempt.get("ref_images") or []
        for index, name in enumerate(refs):
            node_id = f"ref{index}"
            graph[node_id] = {"class_type": "LoadImage", "inputs": {"image": name}}
            sampler_inputs[f"ref_image_{index}"] = [node_id, 0]

        graph["30"] = {"class_type": "MieTelaRef2VASampler", "inputs": sampler_inputs}
        # The Tela latent carries video only. Keep the soundtrack as a WAV (like the
        # upstream two-stage example, which muxes the stage-1 audio in the final
        # CreateVideo) instead of round-tripping it through the audio VAE.
        graph["45"] = {
            "class_type": "MieTelaSaveAudio",
            "inputs": {"audio": ["30", 1], "path": attempt.get("audio_path") or attempt["latent_path"].replace("latent.safetensors", "audio.wav")},
        }
        graph["40"] = {
            "class_type": "MieTelaSaveAVLatent",
            "inputs": {"samples": ["30", 0], "path": attempt["latent_path"]},
        }
        graph["50"] = {
            "class_type": "CreateVideo",
            "inputs": {"images": ["30", 2], "audio": ["30", 1], "fps": float(config["fps"])},
        }
        graph["60"] = {
            "class_type": "SaveVideo",
            "inputs": {
                "video": ["50", 0],
                "filename_prefix": f"mie_tela/{session['id']}/{attempt['id']}",
                "format": "mp4",
                "codec": "auto",
            },
        }
        return graph

    def stage2_graph(self, session: dict, refine: dict) -> dict:
        config = self.config
        params = refine["params"]
        graph: dict = {
            "1": {"class_type": "MieTelaLoadAVLatent", "inputs": {"path": refine["latent_path"]}},
        }
        if refine.get("no_upscale"):
            latent_source = ["1", 0]
        else:
            graph["20"] = {
                "class_type": "MieTelaH3LatentUpscale",
                "inputs": {
                    "samples": ["1", 0],
                    "model_name": config["upscaler"],
                    "width": refine["width"],
                    "height": refine["height"],
                },
            }
            latent_source = ["20", 0]
        lora_links = []
        if params.get("lora") and params["lora"] != "none":
            graph["30"] = {
                "class_type": "MieTelaAddLoRA",
                "inputs": {
                    "lora": params["lora"],
                    "strength": float(params.get("lora_strength", 1.0)),
                    "apply_mode": "branch",
                },
            }
            lora_links.append("30")

        sampler_inputs = {
            "samples": latent_source,
            "checkpoint": config["checkpoint_fl2va"],
            "text_encoder": config["text_encoder_stage2"],
            "video_vae": config["video_vae_stage2"],
            "audio_vae": config["audio_vae"],
            "start_from": "input latent",
            "sampler": params.get("sampler", "euler"),
            "steps": int(params.get("steps", 4)),
            "denoise": float(params.get("denoise", 0.3)),
            "seed": refine["seed"],
            "vram_budget": params.get("vram_budget", "8gb"),
            "video_shift": 12.0,
            "attention_mode": params.get("attention_mode", "default"),
            "prompt": session.get("prompt", ""),
        }
        if lora_links:
            sampler_inputs["lora_stack"] = [lora_links[-1], 0]
        first_frame = refine.get("first_frame")
        if first_frame:
            graph["2"] = {"class_type": "LoadImage", "inputs": {"image": first_frame}}
            sampler_inputs["first_frame"] = ["2", 0]

        graph["40"] = {"class_type": "MieTelaFL2VASampler", "inputs": sampler_inputs}
        audio_source = ["40", 1]
        audio_file = refine.get("audio_path") or ""
        if audio_file and Path(audio_file).is_file():
            graph["45"] = {"class_type": "MieTelaLoadAudio", "inputs": {"path": audio_file}}
            audio_source = ["45", 0]
        graph["50"] = {
            "class_type": "CreateVideo",
            "inputs": {"images": ["40", 2], "audio": audio_source, "fps": float(config["fps"])},
        }
        graph["60"] = {
            "class_type": "SaveVideo",
            "inputs": {
                "video": ["50", 0],
                "filename_prefix": f"mie_tela/{session['id']}/{refine['id']}",
                "format": "mp4",
                "codec": "auto",
            },
        }
        return graph

    # -- job execution -------------------------------------------------------
    async def run_job(self, job: Job):
        job.status = "running"
        job.started_at = time.monotonic()
        job.phase = "准备中"
        self.publish(job)
        try:
            session = self.load_session(job.session_id)
            if job.kind == "preview":
                graph = self.build_preview_graph(session, job)
            else:
                graph = self.build_refine_graph(session, job)
            prompt_id = await self.comfy.submit(graph)
            job.prompt_id = prompt_id
            self.comfy.listeners[prompt_id] = job
            history = await self._wait_history(prompt_id, job)
            if job.status == "canceled" or job.error:
                raise RuntimeError(job.error or "已取消")
            await self._collect(job, session, history)
            job.status = "done"
            job.progress = 1.0
            job.phase = "完成"
        except asyncio.CancelledError:
            job.status = "canceled"
            job.error = job.error or "已取消"
            raise
        except Exception as error:  # noqa: BLE001 - surfaced to the UI
            job.status = "canceled" if job.status == "canceled" else "error"
            job.error = str(error)[:1500]
            job.phase = "已取消" if job.status == "canceled" else "失败"
            self._mark_failed(job)
        finally:
            if job.started_at:
                job.elapsed = time.monotonic() - job.started_at
            if job.prompt_id:
                self.comfy.listeners.pop(job.prompt_id, None)
            self.publish(job)
            self.save_job_cache(job)

    def build_preview_graph(self, session: dict, job: Job) -> dict:
        attempt = next(item for item in session["attempts"] if item["id"] == job.attempt_id)
        return self.stage1_graph(session, attempt, attempt["params"])

    def build_refine_graph(self, session: dict, job: Job) -> dict:
        refine = next(item for item in (session.get("refines") or []) if item["id"] == job.refine_id)
        return self.stage2_graph(session, refine)

    async def _wait_history(self, prompt_id: str, job: Job) -> dict:
        deadline = time.monotonic() + 60 * 120
        while time.monotonic() < deadline:
            if job.status == "canceled":
                raise RuntimeError(job.error or "已取消")
            history = await self.comfy.history(prompt_id)
            if history:
                status = history.get("status") or {}
                if status.get("status_str") == "error":
                    messages = status.get("messages") or []
                    raise RuntimeError(format_execution_error(messages))
                return history
            await asyncio.sleep(1.5)
        raise RuntimeError("等待 ComfyUI 结果超时")

    async def _collect(self, job: Job, session: dict, history: dict):
        outputs = history.get("outputs") or {}
        video_rel = first_video(outputs)
        if not video_rel:
            raise RuntimeError("ComfyUI 没有返回视频输出")
        source = COMFY_OUTPUT / video_rel
        if not source.is_file():
            raise RuntimeError(f"成片文件不存在: {source}")
        if job.kind == "preview":
            attempt = next(item for item in session["attempts"] if item["id"] == job.attempt_id)
            target_dir = self.session_dir(session["id"]) / "attempts" / attempt["id"]
            target_dir.mkdir(parents=True, exist_ok=True)
            move_with_retry(source, target_dir / "preview.mp4")
            attempt["video_url"] = f"/media/{session['id']}/attempts/{attempt['id']}/preview.mp4"
            attempt["status"] = "done"
            attempt["elapsed_sec"] = round(time.monotonic() - (job.started_at or time.monotonic()), 1)
            self.make_thumb(target_dir / "preview.mp4", target_dir / "thumb.jpg")
            if (target_dir / "thumb.jpg").is_file():
                attempt["thumb_url"] = f"/media/{session['id']}/attempts/{attempt['id']}/thumb.jpg"
            attempt["meta_url"] = f"/media/{session['id']}/attempts/{attempt['id']}/meta.json"
            write_attempt_meta(target_dir / "meta.json", session, attempt)
        else:
            refine = next(item for item in session["refines"] if item["id"] == job.refine_id)
            target_dir = self.session_dir(session["id"]) / "refines" / refine["id"]
            target_dir.mkdir(parents=True, exist_ok=True)
            move_with_retry(source, target_dir / "final.mp4")
            refine["video_url"] = f"/media/{session['id']}/refines/{refine['id']}/final.mp4"
            refine["status"] = "done"
            refine["elapsed_sec"] = round(time.monotonic() - (job.started_at or time.monotonic()), 1)
        self.save_session(session)

    def _mark_failed(self, job: Job):
        with contextlib.suppress(Exception):
            session = self.load_session(job.session_id)
            if job.kind == "preview":
                for item in session.get("attempts") or []:
                    if item["id"] == job.attempt_id:
                        item["status"] = "error"
            else:
                for item in session.get("refines") or []:
                    if item["id"] == job.refine_id:
                        item["status"] = "error"
            self.save_session(session)

    def save_job_cache(self, job: Job):
        with contextlib.suppress(Exception):
            folder = self.session_dir(job.session_id)
            folder.mkdir(parents=True, exist_ok=True)
            path = folder / "jobs.json"
            cached = []
            if path.is_file():
                with contextlib.suppress(Exception):
                    cached = json.loads(path.read_text(encoding="utf-8"))
            cached = [item for item in cached if item.get("id") != job.id]
            cached.append(job.to_dict())
            path.write_text(json.dumps(cached[-200:], ensure_ascii=False, indent=2), encoding="utf-8")

    @staticmethod
    def make_thumb(video: Path, target: Path):
        if not shutil.which("ffmpeg"):
            return
        with contextlib.suppress(Exception):
            subprocess.run(
                [shutil.which("ffmpeg"), "-y", "-ss", "0.2", "-i", str(video), "-frames:v", "1",
                 "-vf", "scale=480:-1", str(target)],
                check=False, capture_output=True, timeout=60,
            )

    # -- queue worker --------------------------------------------------------
    async def _run_worker(self):
        while True:
            job = await self.queue.get()
            try:
                if job.status == "canceled":
                    continue
                job.task = asyncio.current_task()
                await self.run_job(job)
            except asyncio.CancelledError:
                raise
            except Exception as error:  # noqa: BLE001
                job.status = "error"
                job.error = str(error)[:1500]
                self.publish(job)
            finally:
                self.queue.task_done()

    # -- health --------------------------------------------------------------
    async def engine_info(self) -> dict:
        if time.time() - self.engine_at < 60 and self.engine_version:
            return {"version": self.engine_version, "ok": True}
        exe = active_engine_exe()
        version = ""
        ok = False
        if exe.is_file():
            with contextlib.suppress(Exception):
                proc = await asyncio.create_subprocess_exec(
                    str(exe), "--version", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
                )
                out, _ = await asyncio.wait_for(proc.communicate(), timeout=20)
                version = out.decode("utf-8", "replace").strip()
                ok = bool(version)
        self.engine_version = version
        self.engine_at = time.time()
        return {"version": version, "ok": ok}

    async def health(self) -> dict:
        warnings = []
        models = {"checkpoints": [], "encoders": [], "video_vaes": [], "audio_vaes": [], "loras": [], "upscalers": []}
        comfy_ok = False
        comfy_version = ""
        try:
            info = await self.comfy.get_object_info(max_age=15)
            comfy_ok = True
            comfy_version = (await self.comfy_version()) or ""
            sampler = info.get("MieTelaRef2VASampler", {}).get("input", {})
            required_inputs = sampler.get("required", {})
            models["checkpoints"] = (required_inputs.get("checkpoint", [{}, {}])[1].get("options") or [])
            models["encoders"] = (required_inputs.get("text_encoder", [{}, {}])[1].get("options") or [])
            models["video_vaes"] = (required_inputs.get("video_vae", [{}, {}])[1].get("options") or [])
            models["audio_vaes"] = (required_inputs.get("audio_vae", [{}, {}])[1].get("options") or [])
            lora = info.get("MieTelaAddLoRA", {}).get("input", {}).get("required", {}).get("lora", [{}, {}])[1]
            models["loras"] = lora.get("options") or []
            upscaler = info.get("MieTelaH3LatentUpscale", {}).get("input", {}).get("required", {}).get("model_name", [{}, {}])[1]
            models["upscalers"] = upscaler.get("options") or []
        except Exception as error:  # noqa: BLE001
            warnings.append(f"ComfyUI 不可用: {error}")
        for key in ("checkpoints", "encoders", "video_vaes", "audio_vaes", "loras", "upscalers"):
            models[key] = [name for name in models[key] if not str(name).startswith("(")]
        required = {
            "checkpoints": self.config["checkpoint_ref2va"],
            "encoders": self.config["text_encoder_stage2"],
            "video_vaes": self.config["video_vae_stage2"],
            "audio_vaes": self.config["audio_vae"],
            "loras": self.config["pika_lora"],
            "upscalers": self.config["upscaler"],
        }
        for key, filename in required.items():
            if comfy_ok and filename not in models[key]:
                warnings.append(f"缺少 {key} 里的 {filename}")
        if comfy_ok:
            # The two precision variants share the same 3D-Conv model.
            if self.config["upscaler"] not in models["upscalers"]:
                for file in models["upscalers"]:
                    if "3d_conv_v1" in file:
                        self.config["upscaler"]=file
                        warnings=[w for w in warnings if "upscalers" not in w]
                        break
            for key,field in [("checkpoints","checkpoint_fl2va"),("video_vaes","video_vae_stage1"),("encoders","text_encoder_stage1")]:
                if self.config[field] not in models[key]:
                    warnings.append("缺少 " + self.config[field])
            for node in ["MieTelaRef2VASampler","MieTelaFL2VASampler","MieTelaLoadAVLatent","MieTelaSaveAVLatent","MieTelaH3LatentUpscale","MieTelaSaveAudio","MieTelaLoadAudio"]:
                if node not in info: warnings.append("未加载节点 " + node)
        engine = await self.engine_info()
        return {
            "ok": comfy_ok and engine["ok"],
            "comfy": {"url": self.config["comfy_url"], "ok": comfy_ok, "version": comfy_version},
            "engine": engine,
            "models": models,
            "warnings": warnings,
        }

    async def comfy_version(self) -> str:
        with contextlib.suppress(Exception):
            assert self.comfy.session
            async with self.comfy.session.get(f"{self.comfy.base_url}/system_stats", timeout=15) as resp:
                data = await resp.json()
                return str((data.get("system") or {}).get("comfyui_version") or "")
        return ""


def format_execution_error(messages: list) -> str:
    for entry in messages or []:
        if isinstance(entry, list) and len(entry) == 2 and entry[0] == "execution_error":
            data = entry[1] or {}
            return str(data.get("exception_message") or data.get("exception_type") or "执行失败")[:1200]
    return "ComfyUI 执行失败"


def first_video(outputs: dict) -> str | None:
    for node_output in outputs.values():
        node_output = node_output or {}
        for key in ("images", "videos", "gifs"):
            for item in node_output.get(key) or []:
                filename = (item or {}).get("filename")
                if not filename:
                    continue
                subfolder = item.get("subfolder") or ""
                return str(Path(subfolder) / filename).replace("\\", "/") if subfolder else filename
    return None



def move_with_retry(source: Path, target: Path, attempts: int = 12) -> None:
    """Move a freshly written mp4 into the session folder.

    On Windows SaveVideo can still hold the file for a moment (PyAV/Defender),
    which surfaced as WinError 32 and killed an otherwise finished render.
    """
    last_error = None
    for index in range(attempts):
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(source), str(target))
            return
        except OSError as error:
            last_error = error
            time.sleep(0.5 + 0.25 * index)
    with contextlib.suppress(OSError):
        shutil.copyfile(str(source), str(target))
    if target.is_file():
        with contextlib.suppress(OSError):
            source.unlink()
        return
    raise last_error if last_error else RuntimeError("could not move the rendered video")


def write_attempt_meta(path: Path, session: dict, attempt: dict):
    payload = {
        "session": session["id"],
        "attempt": attempt["id"],
        "created": attempt.get("created"),
        "seed": attempt.get("seed"),
        "width": attempt.get("width"),
        "height": attempt.get("height"),
        "frames": attempt.get("frames"),
        "elapsed_sec": attempt.get("elapsed_sec"),
        "prompt": session.get("prompt", ""),
        "params": attempt.get("params"),
        "refs": session.get("refs", []),
        "latent": attempt.get("latent_path"),
        "engine": "Tela " + active_engine_exe().parent.parent.name.replace("tela-", "") + " via ComfyUI-Mie-Tela",
    }
    with contextlib.suppress(Exception):
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


# ----------------------------------------------------------------------------
# HTTP routes


def json_response(payload, status: int = 200):
    return web.json_response(payload, status=status, dumps=lambda value: json.dumps(value, ensure_ascii=False))


async def read_json(request: web.Request) -> dict:
    try:
        return await request.json()
    except Exception:
        return {}


def workbench(request: web.Request) -> Workbench:
    return request.app["workbench"]


async def api_health(request: web.Request):
    return json_response(await workbench(request).health())


async def api_sessions(request: web.Request):
    bench = workbench(request)
    if request.method == "GET":
        return json_response(bench.list_sessions())
    body = await read_json(request)
    session_id = new_session_id(body.get("title") or "")
    params = dict(body.get("params") or {})
    params.setdefault("aspect", "16:9")
    params.setdefault("mp", 0.5)
    params.setdefault("frames", 107)
    params.setdefault("steps", 6)
    params.setdefault("sampler", "pika_6")
    params.setdefault("vram_budget", "8gb")
    params.setdefault("attention_mode", "default")
    params.setdefault("extra_lora", "none")
    params.setdefault("extra_lora_strength", 1.0)
    session = {
        "id": session_id,
        "title": body.get("title") or "未命名会话",
        "prompt": body.get("prompt") or "",
        "created": now_iso(),
        "refs": bench.copy_refs(session_id, [str(item) for item in (body.get("refs") or [])]),
        "params": params,
        "attempts": [],
        "refines": [],
    }
    bench.save_session(session)
    return json_response(bench.session_summary(session))


async def api_session(request: web.Request):
    bench = workbench(request)
    session_id = request.match_info["session_id"]
    if request.method == "DELETE":
        shutil.rmtree(bench.session_dir(session_id), ignore_errors=True)
        return json_response({"ok": True})
    if request.method == "PATCH":
        session = bench.load_session(session_id)
        body = await read_json(request)
        for key in ("title", "prompt"):
            if key in body:
                session[key] = body[key]
        if "params" in body:
            session["params"].update(body["params"] or {})
        if "refs" in body:
            session["refs"] = bench.copy_refs(session_id, [str(item) for item in body["refs"]])
        bench.save_session(session)
        return json_response(bench.session_summary(session))
    session = bench.load_session(session_id)
    payload = bench.session_summary(session)
    payload["attempts"] = session.get("attempts") or []
    payload["refines"] = session.get("refines") or []
    return json_response(payload)


def prepare_attempt(bench: Workbench, session: dict, params: dict, index: int) -> dict:
    width, height = None, None
    if params.get("width") and params.get("height"):
        width, height = snap(int(params["width"]), 32), snap(int(params["height"]), 32)
    else:
        width, height = geometry(params.get("aspect", "16:9"), float(params.get("mp", 0.5)))
    frames = snap_frames(int(params.get("frames", 107)))
    seed = params.get("seed")
    seed = int(seed) if seed not in (None, "", -1, "-1") else random_seed()
    attempt_id = f"a{index:03d}"
    attempt_dir = bench.session_dir(session["id"]) / "attempts" / attempt_id
    latent_path = attempt_dir / "latent.safetensors"
    audio_path = attempt_dir / "audio.wav"
    latent_path.parent.mkdir(parents=True, exist_ok=True)
    ref_names = []
    for ref in session.get("refs") or []:
        ref_names.append(bench.register_input_image(session["id"], Path(ref)))
    attempt = {
        "id": attempt_id,
        "index": index,
        "seed": seed,
        "width": width,
        "height": height,
        "frames": frames,
        "created": now_iso(),
        "status": "running",
        "video_url": "",
        "latent_path": str(latent_path),
        "audio_path": str(audio_path),
        "ref_images": ref_names,
        "params": {
            "sampler": params.get("sampler", "pika_6"),
            "steps": int(params.get("steps", 6)),
            "vram_budget": params.get("vram_budget", "8gb"),
            "attention_mode": params.get("attention_mode", "default"),
            "extra_lora": params.get("extra_lora", "none"),
            "extra_lora_strength": params.get("extra_lora_strength", 1.0),
        },
    }
    return attempt





REFINE_PROMPT = (
    "Refine the existing shot at higher resolution. Preserve the framing, camera movement, "
    "character identity and costume, pose, expression, colours and the existing audio exactly. "
    "Only add fine detail: hair strands, fabric texture, skin shading, eye highlights, "
    "background clarity. Do not change the action, do not cut, do not re-stage the scene."
)


def refine_prompt(session: dict) -> str:
    """Stage 2 must be told 'refine', not 'create' - the original prompt makes the model re-act the shot."""
    scene = " ".join((session.get("prompt") or "").split())
    if len(scene) > 220:
        scene = scene[:220] + "..."
    if scene:
        return f"{REFINE_PROMPT} Scene for reference only: {scene}"
    return REFINE_PROMPT


def next_refine_index(session: dict) -> int:
    numbers = []
    for item in session.get("refines") or []:
        match = re.fullmatch(r"r(\d+)", str((item or {}).get("id") or ""))
        if match:
            numbers.append(int(match.group(1)))
    return max(numbers) + 1 if numbers else 1


def extract_first_frame(video: Path, target: Path) -> bool:
    """Write frame 0 of the preview video to `target` (used as stage-2 first frame)."""
    try:
        import av  # PyAV is present in the ComfyUI environment

        with av.open(str(video)) as container:
            stream = container.streams.video[0]
            for frame in container.decode(stream):
                image = frame.to_image()
                target.parent.mkdir(parents=True, exist_ok=True)
                image.convert("RGB").save(target)
                return True
    except Exception as error:  # noqa: BLE001 - fall back to no first-frame conditioning
        print(f"[workbench] first-frame extraction failed: {error}", flush=True)
    return False


def next_attempt_index(session: dict) -> int:
    """Next aNNN number that is not already taken (deleting a card must not recycle ids)."""
    numbers = []
    for item in session.get("attempts") or []:
        match = re.fullmatch(r"a(\d+)", str((item or {}).get("id") or ""))
        if match:
            numbers.append(int(match.group(1)))
    return max(numbers) + 1 if numbers else 1


async def api_preview(request: web.Request):
    bench = workbench(request)
    session = bench.load_session(request.match_info["session_id"])
    body = await read_json(request)
    count = max(1, min(8, int(body.get("count", 1))))
    base = dict(session["params"])
    base.update({key: body[key] for key in body if key in {
        "mp", "width", "height", "frames", "steps", "sampler", "vram_budget",
        "attention_mode", "extra_lora", "extra_lora_strength", "seed",
    }})
    jobs = []
    start = next_attempt_index(session)
    for offset in range(count):
        params = dict(base)
        attempt = prepare_attempt(bench, session, params, start + offset)
        session.setdefault("attempts", []).append(attempt)
        job = Job(bench, "preview", f"预览 {attempt['id']}", session["id"], attempt_id=attempt["id"])
        bench.jobs[job.id] = job
        bench.queue.put_nowait(job)
        jobs.append(job.to_dict())
        bench.publish(job)
    bench.save_session(session)
    return json_response({"jobs": jobs})


async def api_refine(request: web.Request):
    bench = workbench(request)
    session = bench.load_session(request.match_info["session_id"])
    body = await read_json(request)
    attempt_id = body.get("attempt_id")
    attempt = next((item for item in session.get("attempts") or [] if item["id"] == attempt_id), None)
    if attempt is None:
        raise web.HTTPBadRequest(text="找不到选中的预览")
    if not Path(attempt.get("latent_path") or "").is_file():
        raise web.HTTPBadRequest(text="该预览没有保存 latent，无法高清重建")
    no_upscale = bool(body.get("no_upscale"))
    if no_upscale:
        width, height = int(attempt["width"]), int(attempt["height"])
    elif body.get("width") and body.get("height"):
        width, height = snap(int(body["width"]), 32), snap(int(body["height"]), 32)
    else:
        width, height = scale_geometry(attempt["width"], attempt["height"], float(body.get("target_mp", 2.0)))
    seed = body.get("seed")
    seed = int(seed) if seed not in (None, "", -1, "-1") else random_seed()
    refine_id = f"r{next_refine_index(session):03d}"
    # 二采的首帧必须是「这条预览的第一帧」，不是参考图（参考图可能是三视图/设定图，
    # 拿它当 FL2VA 首帧会把画面往设定图那边拉，反而更糊）。
    first_frame = None
    first_frame_mode = str(body.get("first_frame_mode") or "none").lower()
    preview_path = bench.session_dir(session["id"]) / "attempts" / attempt_id / "preview.mp4"
    if first_frame_mode != "none" and preview_path.is_file():
        frame_png = bench.session_dir(session["id"]) / "attempts" / attempt_id / "first_frame.png"
        if frame_png.is_file() or extract_first_frame(preview_path, frame_png):
            first_frame = bench.register_input_image(session["id"], frame_png)
    if first_frame_mode == "ref" and not first_frame:
        first_frame = (attempt.get("ref_images") or [None])[0]
    refine = {
        "id": refine_id,
        "no_upscale": no_upscale,
        "attempt_id": attempt_id,
        "latent_path": attempt["latent_path"],
        "first_frame": first_frame,
        "first_frame_mode": first_frame_mode,
        "audio_path": attempt.get("audio_path") or "",
        "width": width,
        "height": height,
        "seed": seed,
        "created": now_iso(),
        "status": "running",
        "video_url": "",
        "params": {
            "sampler": body.get("sampler", "euler"),
            "steps": int(body.get("steps", 4)),
            "denoise": float(body.get("denoise", 0.3)),
            "lora": body.get("lora", "none"),
            "lora_strength": float(body.get("lora_strength", 1.0)),
            "vram_budget": body.get("vram_budget", "8gb"),
            "attention_mode": body.get("attention_mode", "default"),
            "target_mp": float(body.get("target_mp", 2.0)),
        },
    }
    session.setdefault("refines", []).append(refine)
    bench.save_session(session)
    job = Job(bench, "refine", f"高清 {refine_id} · {width}×{height}", session["id"], refine_id=refine_id)
    bench.jobs[job.id] = job
    bench.queue.put_nowait(job)
    bench.publish(job)
    return json_response({"job": job.to_dict()})


async def api_delete_attempt(request: web.Request):
    """Drop one preview from a session (used for failed/abandoned roulette cards)."""
    bench = workbench(request)
    session = bench.load_session(request.match_info["session_id"])
    attempt_id = request.match_info["attempt_id"]
    attempt = next((item for item in session.get("attempts") or [] if item["id"] == attempt_id), None)
    if attempt is None:
        raise web.HTTPNotFound(text="找不到这张预览")
    if any((item or {}).get("attempt_id") == attempt_id for item in session.get("refines") or []):
        raise web.HTTPBadRequest(text="这张预览已经生成过成片，不能删除")
    session["attempts"] = [item for item in session.get("attempts") or [] if item["id"] != attempt_id]
    bench.save_session(session)
    shutil.rmtree(bench.session_dir(session["id"]) / "attempts" / attempt_id, ignore_errors=True)
    for job in list(bench.jobs.values()):
        if job.kind == "preview" and job.attempt_id == attempt_id:
            bench.jobs.pop(job.id, None)
    return json_response({"ok": True})


async def api_delete_refine(request: web.Request):
    """Drop one failed/abandoned refine from a session."""
    bench = workbench(request)
    session = bench.load_session(request.match_info["session_id"])
    refine_id = request.match_info["refine_id"]
    refine = next((item for item in session.get("refines") or [] if item["id"] == refine_id), None)
    if refine is None:
        raise web.HTTPNotFound(text="找不到这条成片记录")
    session["refines"] = [item for item in session.get("refines") or [] if item["id"] != refine_id]
    bench.save_session(session)
    shutil.rmtree(bench.session_dir(session["id"]) / "refines" / refine_id, ignore_errors=True)
    for job in list(bench.jobs.values()):
        if job.kind == "refine" and job.refine_id == refine_id:
            bench.jobs.pop(job.id, None)
    return json_response({"ok": True})



async def api_promote(request: web.Request):
    """A) Keep the picked preview as the deliverable without a second pass."""
    bench = workbench(request)
    session = bench.load_session(request.match_info["session_id"])
    body = await read_json(request)
    attempt_id = body.get("attempt_id")
    attempt = next((item for item in session.get("attempts") or [] if item["id"] == attempt_id), None)
    if attempt is None or not attempt.get("video_url"):
        raise web.HTTPBadRequest(text="找不到可导出的预览")
    source = bench.session_dir(session["id"]) / "attempts" / attempt_id / "preview.mp4"
    if not source.is_file():
        raise web.HTTPBadRequest(text="预览文件不存在")
    refine_id = f"r{next_refine_index(session):03d}"
    target_dir = bench.session_dir(session["id"]) / "refines" / refine_id
    target_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target_dir / "final.mp4")
    refine = {
        "id": refine_id,
        "attempt_id": attempt_id,
        "latent_path": attempt.get("latent_path"),
        "first_frame": None,
        "width": attempt.get("width"),
        "height": attempt.get("height"),
        "seed": attempt.get("seed"),
        "created": now_iso(),
        "status": "done",
        "video_url": f"/media/{session['id']}/refines/{refine_id}/final.mp4",
        "elapsed_sec": 0,
        "note": "预览原样导出（未做二采）",
        "params": {
            "sampler": "preview",
            "steps": 0,
            "denoise": 0.0,
            "lora": "none",
            "lora_strength": 1.0,
            "vram_budget": "",
            "attention_mode": "",
            "target_mp": round((attempt.get("width") or 0) * (attempt.get("height") or 0) / 1_000_000, 2),
        },
    }
    session.setdefault("refines", []).append(refine)
    bench.save_session(session)
    return json_response({"refine": refine})



async def api_reveal(request: web.Request):
    """Open the folder holding a generated file in Explorer."""
    body = await read_json(request)
    raw = str(body.get("path") or "")
    if not raw:
        raise web.HTTPBadRequest(text="缺少路径")
    target = Path(raw).expanduser()
    if not target.exists():
        raise web.HTTPNotFound(text=f"文件不存在: {target}")
    folder = target if target.is_dir() else target.parent
    try:
        subprocess.Popen(["explorer", str(folder)])
    except OSError as error:
        raise web.HTTPInternalServerError(text=f"无法打开文件夹: {error}") from error
    return json_response({"ok": True, "folder": str(folder)})


async def api_jobs(request: web.Request):
    bench = workbench(request)
    return json_response([job.to_dict() for job in bench.jobs.values()][-60:])


async def api_cancel(request: web.Request):
    bench = workbench(request)
    job = bench.jobs.get(request.match_info["job_id"])
    if job is None:
        raise web.HTTPNotFound(text="任务不存在")
    job.status = "canceled"
    if job.prompt_id and job.started_at:
        await bench.comfy.interrupt()
    bench.publish(job)
    return json_response({"ok": True})


async def api_upload(request: web.Request):
    bench = workbench(request)
    session_id = request.query.get("session") or "uploads"
    reader = await request.multipart()
    saved = []
    folder = bench.session_dir(session_id) / "refs"
    folder.mkdir(parents=True, exist_ok=True)
    while True:
        part = await reader.next()
        if part is None:
            break
        if part.name != "file":
            continue
        filename = safe_name(part.filename or f"upload_{len(saved)}.png")
        target = folder / f"{uuid.uuid4().hex[:8]}_{filename}"
        with target.open("wb") as handle:
            while True:
                chunk = await part.read_chunk(256 * 1024)
                if not chunk:
                    break
                handle.write(chunk)
        saved.append(str(target))
    return json_response({"paths": saved, "path": saved[0] if saved else ""})


async def api_events(request: web.Request):
    bench = workbench(request)
    queue: asyncio.Queue = asyncio.Queue(maxsize=500)
    bench.subscribers.add(queue)
    response = web.StreamResponse(
        status=200,
        headers={
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
    await response.prepare(request)
    try:
        for job in list(bench.jobs.values())[-10:]:
            await response.write(f"event: job\ndata: {json.dumps(job.to_dict(), ensure_ascii=False)}\n\n".encode("utf-8"))
        while True:
            try:
                payload = await asyncio.wait_for(queue.get(), timeout=15)
                await response.write(f"event: job\ndata: {payload}\n\n".encode("utf-8"))
            except asyncio.TimeoutError:
                await response.write(b": ping\n\n")
    except (ConnectionResetError, asyncio.CancelledError):
        pass
    finally:
        bench.subscribers.discard(queue)
    return response


async def api_session_graph(request: web.Request):
    bench = workbench(request)
    session_id = request.match_info["session_id"]
    item_id = request.query.get("id", "")
    if not item_id or not re.fullmatch(r"[\w-]+", item_id):
        raise web.HTTPBadRequest(text="无效记录编号")
    hd = request.query.get("hd") == "true"
    session = bench.load_session(session_id)
    bucket = session.get("refines" if hd else "attempts", [])
    item = next((entry for entry in bucket if isinstance(entry, dict) and entry.get("id") == item_id), None)
    if not item:
        raise web.HTTPNotFound(text="这条记录已经移除，请从历史重新选择")
    graph = (
        bench.stage2_graph(session, item)
        if hd
        else bench.stage1_graph(session, item, item.get("params") or {})
    )
    return json_response(graph)


async def media(request: web.Request):
    bench = workbench(request)
    session_id = request.match_info["session_id"]
    relative = request.match_info["path"]
    base = bench.session_dir(session_id).resolve()
    target = (base / relative).resolve()
    if not str(target).startswith(str(base)) or not target.is_file():
        raise web.HTTPNotFound()
    return web.FileResponse(target)


async def index(request: web.Request):
    # index.html 里带着 app.js/style.css 的版本号，绝不能被缓存成旧版本
    return web.FileResponse(STATIC / "index.html",
                            headers={"Cache-Control": "no-store, must-revalidate"})


async def on_startup(app: web.Application):
    bench: Workbench = app["workbench"]
    await bench.start()


async def on_cleanup(app: web.Application):
    bench: Workbench = app["workbench"]
    await bench.stop()


def create_app(config: dict | None = None) -> web.Application:
    config = config or load_config()
    @web.middleware
    async def only_canvas(request,handler):
        if request.host != "127.0.0.1:17870" or request.headers.get("Sec-Fetch-Site")=="cross-site" or request.headers.get("Origin") not in (None,"http://127.0.0.1:17888","http://127.0.0.1:17870"):
            raise web.HTTPForbidden()
        return await handler(request)
    app = web.Application(middlewares=[only_canvas],client_max_size=512 * 1024 * 1024)
    app["workbench"] = Workbench(config)
    app.router.add_get("/api/health", api_health)
    app.router.add_get("/api/events", api_events)
    app.router.add_route("*", "/api/sessions", api_sessions)
    app.router.add_route("*", "/api/sessions/{session_id}", api_session)
    app.router.add_route("*", "/api/sessions/{session_id}/preview", api_preview)
    app.router.add_route("*", "/api/sessions/{session_id}/refine", api_refine)
    app.router.add_get("/api/sessions/{session_id}/graph", api_session_graph)
    app.router.add_get("/api/jobs", api_jobs)
    app.router.add_post("/api/jobs/{job_id}/cancel", api_cancel)
    app.router.add_post("/api/sessions/{session_id}/promote", api_promote)
    app.router.add_get("/media/{session_id}/{path:.+}", media)
    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app


def main():
    config = load_config()
    port = int(sys.argv[sys.argv.index("--port") + 1]) if "--port" in sys.argv else int(config["port"])
    print(f"[Mie-Tela workbench] http://127.0.0.1:{port}  (ComfyUI: {config['comfy_url']})", flush=True)
    web.run_app(create_app(config), host="127.0.0.1", port=port, print=None)


if __name__ == "__main__":
    main()
