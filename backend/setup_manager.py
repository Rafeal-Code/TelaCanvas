"""Instantiable backend installer, diagnostics, and Studio model download preflight."""

from __future__ import annotations

import hashlib
import json
import platform
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable, Sequence

from backend.atomic_io import sha256_file
from backend.media_workspace import resolve_tela_dir
from backend.process_supervisor import ProcessSupervisor, clean_child_env
from backend.system_probe import HIDDEN_FLAGS, SystemProbe

PACKAGES: dict[str, tuple[str, str]] = {
    "engine": (
        "sfumato-ai/tela/releases/download/v0.5.20/tela-windows-x86_64.zip",
        "5d75428e4c04ff92f2f535a30825bc18baa607284d01f0b460bff7813f8e86f9",
    ),
    # The Studio side runs a newer engine build than the Mie side.
    "engine_studio": (
        "sfumato-ai/tela/releases/download/v0.5.21/tela-windows-x86_64.zip",
        "5070637e50f69696ae19f60f13c9c3c858047b8c7a573b9738405f701bc98f30",
    ),
    "studio": (
        "panxxpan/Tela-H3-Studio/archive/refs/tags/v0.5.0.zip",
        "e2f6be03da4a097044d50b2d4ba6e294ae8a2eebae7335c80e6d8a1e58791643",
    ),
    "comfy": (
        "Comfy-Org/ComfyUI/archive/refs/tags/v0.43.0.zip",
        "8abcf52bdb09e5eedbd049ecbe58943bcecf72cddfd42da586b2a2f911861fd1",
    ),
    "mie": (
        "MieMieeeee/ComfyUI-Mie-Tela/archive/a0bd0e4a0032743ebeede10e7fc84d4f99447ce0.zip",
        "bf075d0c9f0dac63c2091509fc39ad5458296c9e4ac3bcd214ba7016754f16a8",
    ),
}
FOLDERS: dict[str, str] = {"studio": "Tela", "mie": "MieTela"}
SOURCES: dict[str, tuple[str, str]] = {
    "direct": ("", "https://pypi.org/simple"),
    "mirror": ("https://gh-proxy.com/", "https://mirrors.aliyun.com/pypi/simple"),
}
MODEL_SOURCES = frozenset({"auto", "huggingface", "hf_mirror", "modelscope"})


# Re-exported from atomic_io for compatibility; prefer backend.atomic_io.sha256_file.


def safe_unpack_zip(zip_path: Path, dest: Path) -> None:
    """Extract zip safely, blocking zip-slip, absolute paths, and NTFS ADS (:)."""
    dest_resolved = dest.resolve()
    with zipfile.ZipFile(zip_path) as archive:
        for entry in archive.infolist():
            name = entry.filename
            if (
                ":" in name
                or name.startswith(("/", "\\"))
                or ".." in Path(name).parts
                or not (dest / name).resolve().is_relative_to(dest_resolved)
            ):
                raise ValueError("压缩包路径异常")
        archive.extractall(dest)


class PkgFetcher:
    """Hash-verified package downloader seam."""

    def __init__(
        self,
        cache_dir: Path,
        *,
        urlopen_fn: Callable[..., object] | None = None,
    ) -> None:
        self.cache_dir = Path(cache_dir)
        self._urlopen = urlopen_fn or urllib.request.urlopen

    def fetch(
        self,
        name: str,
        source: str,
        on_progress: Callable[[str], None] | None = None,
    ) -> Path:
        path, expected_sha = PACKAGES[name]
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        target = self.cache_dir / f"{name}-{expected_sha[:12]}.zip"
        if target.is_file() and sha256_file(target) == expected_sha:
            return target
        url = SOURCES[source][0] + "https://github.com/" + path
        part = target.with_suffix(".part")
        if on_progress:
            on_progress("正在连接 " + name)
        req = urllib.request.Request(url, headers={"User-Agent": "TelaCanvas/1"})
        with self._urlopen(req, timeout=60) as resp, part.open("wb") as out:
            total = int(resp.headers.get("Content-Length") or 0)
            while block := resp.read(1024 * 1024):
                out.write(block)
                if on_progress:
                    on_progress(
                        f"下载 {name} · {out.tell() // 1048576} MB"
                        + (f" / {total // 1048576} MB" if total else "")
                    )
        if sha256_file(part) != expected_sha:
            part.unlink(missing_ok=True)
            raise ValueError(name + " 文件校验失败，未执行。请切换下载渠道后重试")
        part.replace(target)
        return target


class SetupManager:
    """Instantiable installer state machine, hardware diagnostics, and model download preflight."""

    def __init__(
        self,
        here: Path,
        root: Path | None = None,
        *,
        probe: SystemProbe | None = None,
        supervisor: ProcessSupervisor | None = None,
        fetcher: PkgFetcher | None = None,
        step_runner: Callable[[Sequence[str | Path], Path], None] | None = None,
        cuda_probe_fn: Callable[[Path, Path], str] | None = None,
        sleep_fn: Callable[[float], None] | None = None,
        platform_check_fn: Callable[[], bool] | None = None,
    ) -> None:
        self.here = Path(here).resolve()
        self.root = Path(root).resolve() if root else self.here.parent
        self.probe = probe or SystemProbe(self.here)
        self.supervisor = supervisor or ProcessSupervisor(self.here, self.root, probe=self.probe)
        self.fetcher = fetcher or PkgFetcher(self.here / ".packages")
        self._step_runner = step_runner
        self._cuda_probe_fn = cuda_probe_fn
        self._sleep = sleep_fn or time.sleep
        self._platform_check = platform_check_fn or (
            lambda: platform.machine().lower() in ("amd64", "x86_64") and sys.platform == "win32"
        )
        self._lock = threading.Lock()
        self._state: dict[str, object] = {"running": False, "message": ""}
        self._pool = ThreadPoolExecutor(max_workers=1)

    def get_state(self) -> dict[str, object]:
        with self._lock:
            return dict(self._state)

    def _update_state(self, **kwargs: object) -> dict[str, object]:
        with self._lock:
            self._state.update(kwargs)
            return dict(self._state)

    def _progress(self, message: str) -> None:
        self._update_state(message=message)

    def _backend_folder(self, kind: str) -> Path:
        primary = self.root / FOLDERS[kind]
        if kind == "studio":
            if (primary / ".canvas-installing").is_file():
                return primary
            if primary.exists() and (not primary.is_dir() or any(primary.iterdir())):
                return primary
            resolved = resolve_tela_dir(self.root)
            if resolved != primary:
                return resolved
        return primary

    def backend_status(self, kind: str) -> str:
        folder = self._backend_folder(kind)
        if (folder / ".canvas-installing").is_file():
            return "resume"
        if not folder.exists():
            return "new"
        if not folder.is_dir():
            return "occupied"
        if not any(folder.iterdir()):
            return "new"
        required = (
            ("studio/app.py", "bin/tela.exe")
            if kind == "studio"
            else ("app/server.py", "custom_nodes/ComfyUI-Mie-Tela/__init__.py")
        )
        return "present" if all((folder / item).is_file() for item in required) else "occupied"

    def diagnostics(self) -> dict[str, object]:
        info = self.probe.platform_info(self.root)
        cards = self.probe.gpu_inventory()
        studio_dir = resolve_tela_dir(self.root)
        missing: list[str] = []
        studio_py_ok = (studio_dir / "studio/.venv/Scripts/python.exe").is_file() or (
            (studio_dir / "run_tela.py").is_file()
            and (studio_dir / "studio/app.py").is_file()
            and bool(self.probe.which("py"))
        )
        if not studio_py_ok:
            missing.append("Studio Python")
        if not (studio_dir / "bin/tela.exe").is_file():
            missing.append("Tela 引擎")
        for label, rel_path in {
            "Mie 工作台": "MieTela/app/server.py",
            "Mie 采样节点": "MieTela/custom_nodes/ComfyUI-Mie-Tela/__init__.py",
            "放大节点": "MieTela/custom_nodes/MieTela-H3Upscale/__init__.py",
            "读写节点": "MieTela/custom_nodes/MieTela-Workbench/__init__.py",
        }.items():
            if not (self.root / rel_path).is_file():
                missing.append(label)
        return {
            **info,
            "missing": missing,
            "seed": (self.root / "SeedVR2/Start-SeedVR2.ps1").is_file(),
            "gpu": cards,
            "ports": {
                str(p): self.probe.port_open(p)
                for p in (17860, 17870, 8191, 8192, 17888, 17891)
            },
            "packages": {k: self.backend_status(k) for k in FOLDERS},
            "install": self.get_state(),
        }

    def plan_model_download(
        self,
        studio_status: dict[str, object],
        raw_ids: object,
        source: object,
    ) -> dict[str, object]:
        """Pure preflight validation for Studio model downloads."""
        config = studio_status.get("config") if isinstance(studio_status, dict) else None
        directory = config.get("models_dir") if isinstance(config, dict) else None
        if not directory:
            raise ValueError("请打开 Studio 原生设置，先选择模型目录")
        models_dir = Path(str(directory))
        if not isinstance(source, str) or source not in MODEL_SOURCES:
            raise ValueError("未知模型源")
        catalog_list = (studio_status.get("models") or {}).get("catalog") or []
        catalog = {entry["id"]: entry for entry in catalog_list if isinstance(entry, dict) and "id" in entry}
        if not isinstance(raw_ids, list) or not raw_ids:
            raise ValueError("请重新检测模型列表")
        ids = list(dict.fromkeys(str(k) for k in raw_ids))
        if any(k not in catalog for k in ids):
            raise ValueError("请重新检测模型列表")
        pending_ids = [k for k in ids if not catalog[k].get("installed")]
        if not pending_ids:
            return {"skipped": True, "ids": [], "source": str(source)}
        needed_gb = sum(float(catalog[k].get("size_gb") or 0) for k in pending_ids)
        if self.probe.available_gb(models_dir) < needed_gb + 1:
            raise ValueError("模型盘空间不足，请先腾出空间")
        if (studio_status.get("task") or {}).get("running"):
            raise ValueError("Studio 正在执行任务，请稍后重试")
        return {"skipped": False, "ids": pending_ids, "source": str(source)}

    def _run_step(self, args: Sequence[str | Path], cwd: Path) -> None:
        if self._step_runner is not None:
            self._step_runner(args, cwd)
            return
        log = self.here / "install.log"
        tmp = self.here / ".packages" / "temp"
        tmp.mkdir(exist_ok=True, parents=True)
        with log.open("ab") as f:
            ret = subprocess.run(
                [str(v) for v in args],
                cwd=cwd,
                stdout=f,
                stderr=subprocess.STDOUT,
                creationflags=HIDDEN_FLAGS,
                timeout=5400,
                env={
                    **clean_child_env(),
                    "TEMP": str(tmp),
                    "TMP": str(tmp),
                    "PIP_NO_CACHE_DIR": "1",
                    "UV_LINK_MODE": "copy",
                    "UV_CACHE_DIR": str(tmp.parent / "uv-cache"),
                    "PYTHONUTF8": "1",
                    "PIP_DISABLE_PIP_VERSION_CHECK": "1",
                },
            )
        if ret.returncode:
            msg = self.get_state().get("message", "")
            raise RuntimeError(
                f"{msg}失败，查看 {log} 最后几行。可切换源后继续安装"
            )

    def _probe_cuda_missing_dlls(self, py: Path, folder: Path) -> str:
        if self._cuda_probe_fn is not None:
            return self._cuda_probe_fn(py, folder)
        probe_cmd = (
            "from studio.app import check_cuda_runtime_details as check;"
            "print(','.join(check()['missing_dlls']))"
        )
        return subprocess.check_output(
            [str(py), "-c", probe_cmd],
            cwd=folder,
            env={**clean_child_env(), "PYTHONUTF8": "1"},
            creationflags=HIDDEN_FLAGS,
            timeout=70,
            encoding="utf-8",
            errors="replace",
        )

    def stage_package(
        self, kind: str, source: str, folder: Path, models: Path | None
    ) -> None:
        with tempfile.TemporaryDirectory(dir=self.root, prefix=".canvas-stage-") as tmp:
            base = Path(tmp)
            dest = base / "install"
            dest.mkdir()

            def source_tree(name: str) -> Path:
                directory = base / name
                safe_unpack_zip(
                    self.fetcher.fetch(name, source, self._progress), directory
                )
                (tree,) = directory.iterdir()
                return tree

            if kind == "studio":
                runtime = dest
                studio_tree = source_tree("studio")
                shutil.copytree(studio_tree / "studio", dest / "studio")
                for license_file in studio_tree.glob("LICENSE*"):
                    shutil.copyfile(license_file, dest / ("Studio-" + license_file.name))
                (dest / "models").mkdir()
                (dest / "studio_config.json").write_text(
                    json.dumps(
                        {"models_dir": str(folder / "models"), "onboarding_done": True}
                    ),
                    encoding="utf8",
                )
            else:
                shutil.copytree(
                    self.here / "mie-template",
                    dest,
                    dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns("__pycache__"),
                )
                source_tree("comfy").rename(dest / "ComfyUI")
                plugin = dest / "custom_nodes/ComfyUI-Mie-Tela"
                source_tree("mie").rename(plugin)
                runtime = plugin / ".runtime/tela-v0.5.20"
                runtime.mkdir(parents=True)
                (runtime.parent / "mie-tela-active.json").write_text(
                    '{"active":"v0.5.20"}', encoding="utf8"
                )
                for sub in ("input", "output", "models", "projects", "user", "temp"):
                    (dest / sub).mkdir()
                cfg = (
                    "tela:\n  base_path: "
                    + json.dumps(str(models), ensure_ascii=False)
                    + "\n"
                    + "".join(
                        f"  {k}: {k}\n"
                        for k in (
                            "diffusion_models",
                            "text_encoders",
                            "vae",
                            "loras",
                            "latent_upscale_models",
                        )
                    )
                )
                (dest / "extra_model_paths.yaml").write_text(cfg, encoding="utf8")

            safe_unpack_zip(
                self.fetcher.fetch("engine_studio" if kind == "studio" else "engine", source, self._progress),
                runtime,
            )
            if not (runtime / "bin/tela.exe").is_file():
                raise RuntimeError("引擎目录结构不匹配")
            (dest / ".canvas-installing").write_text(kind, encoding="utf8")
            if folder.exists():
                folder.rmdir()  # empty only
            dest.rename(folder)

    def install(self, kind: str, source: str, models: Path | None) -> dict[str, object]:
        try:
            folder = self._backend_folder(kind)
            status = self.backend_status(kind)
            if status not in ("new", "resume"):
                raise ValueError("已有同名项目，不会覆盖。请检查目录或启动已有服务")
            if not self._platform_check():
                raise ValueError("安装包仅支持 Windows x64")
            if self.probe.available_gb(self.root) < (12 if kind == "mie" else 4):
                raise ValueError("安装盘空间不足，请清理后重试")
            if status == "new":
                self.stage_package(kind, source, folder, models)
            marker = folder / ".canvas-installing"
            if not marker.is_file() or marker.read_text(encoding="utf8").strip() != kind:
                raise ValueError("安装记录不匹配")
            venv = folder / ("studio/.venv" if kind == "studio" else ".venv")
            py = venv / "Scripts/python.exe"
            self._progress("创建独立 Python 环境")
            self._run_step([sys.executable, "-m", "venv", venv], folder)
            pip: list[str | Path] = [
                py,
                "-m",
                "pip",
                "install",
                "--retries",
                "2",
                "--timeout",
                "18",
                "-i",
                SOURCES[source][1],
            ]
            local_uv = self.here / ".packages/uv.exe"
            uv = local_uv if local_uv.is_file() else self.probe.which("uv")
            if uv:
                pip = [
                    uv,
                    "pip",
                    "install",
                    "--python",
                    py,
                    "--index-url",
                    SOURCES[source][1],
                    "--quiet",
                ]
            if kind == "studio":
                self._progress("安装 Studio 依赖")
                self._run_step(
                    pip
                    + [
                        "fastapi",
                        "uvicorn",
                        "python-multipart",
                        "requests",
                        "pillow>=10",
                        "huggingface_hub",
                    ],
                    folder,
                )
                missing_dlls = self._probe_cuda_missing_dlls(py, folder)
                if "cublas64_12.dll" in missing_dlls:
                    self._progress("正在补充 NVIDIA cuBLAS 12 运行库")
                    self._run_step(pip + ["nvidia-cublas-cu12"], folder)
            else:
                self._progress("校验 Mie 插件与引擎接口")
                plugin = folder / "custom_nodes/ComfyUI-Mie-Tela"
                self._run_step(
                    [
                        py,
                        "-c",
                        "from pathlib import Path;import install;root=Path.cwd();"
                        "release=install.load_runtime_release(root);"
                        "install.verify_runtime(root/'.runtime/tela-v0.5.20',release)",
                    ],
                    plugin,
                )
                self._progress("安装 CUDA 版 PyTorch，首次下载较大")
                torch_url = (
                    "https://download.pytorch.org/whl/cu130"
                    if source == "direct"
                    else "https://mirrors.nju.edu.cn/pytorch/whl/cu130/"
                )
                args = pip + ["--extra-index-url", torch_url]
                self._run_step(
                    args
                    + [
                        "torch==2.11.0+cu130",
                        "torchvision==0.26.0+cu130",
                        "torchaudio==2.11.0+cu130",
                    ],
                    folder,
                )
                self._progress("安装 ComfyUI 与二阶段工作台依赖")
                self._run_step(pip + ["-r", "ComfyUI/requirements.txt"], folder)
                self._run_step(
                    [py, "-c", "import av,torch,aiohttp;assert torch.version.cuda"],
                    folder,
                )
            marker.rename(folder / ".canvas-installed")
            self._progress("正在启动本机服务")
            self.supervisor.boot_backend(kind)
            ports = [17860] if kind == "studio" else [8191, 17870]
            for _ in range(90):
                if all(self.probe.port_open(p) for p in ports):
                    break
                self._sleep(1)
            offline = [str(p) for p in ports if not self.probe.port_open(p)]
            if offline:
                raise RuntimeError(
                    "组件已安装，服务未就绪。请查看端口日志 "
                    + ", ".join(p + ".log" for p in offline)
                )
            return self._update_state(
                message="服务已启动。请在模型页补齐工作流所需的模型。",
                success=True,
                running=False,
            )
        except Exception as exc:
            return self._update_state(message=str(exc), success=False, running=False)

    def begin(self, kind: object, source: object, models: Path | None) -> dict[str, object]:
        if (
            not isinstance(kind, str)
            or not isinstance(source, str)
            or kind not in FOLDERS
            or source not in SOURCES
        ):
            raise ValueError("未知组件或来源")
        with self._lock:
            if self._state.get("running"):
                raise ValueError("已有安装正在执行")
            self._state.update(
                running=True, kind=kind, message="准备安装", success=False
            )
            snapshot = dict(self._state)
        self._pool.submit(self.install, kind, source, models)
        return snapshot

    def shutdown(self) -> None:
        self._pool.shutdown(wait=False)
