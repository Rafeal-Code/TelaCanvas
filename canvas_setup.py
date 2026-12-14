"""Fixed, hash-checked Windows backend packages. Never update a user's existing checkout."""

import time
import hashlib
import json
import os
import platform
import shutil
import socket
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import psutil

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PACKAGES = {
    "engine": (
        "sfumato-ai/tela/releases/download/v0.5.20/tela-windows-x86_64.zip",
        "5d75428e4c04ff92f2f535a30825bc18baa607284d01f0b460bff7813f8e86f9",
    ),
    "studio": (
        "panxxpan/Tela-H3-Studio/archive/refs/tags/v0.4.15.zip",
        "5eb02bac6e66012e8cee9de523b0b52b3ea0c6e6968d466ccaf8a756f801095b",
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
FOLDERS = {"studio": "Tela", "mie": "MieTela"}
SOURCES = {
    "direct": ("", "https://pypi.org/simple"),
    "mirror": ("https://gh-proxy.com/", "https://mirrors.aliyun.com/pypi/simple"),
}
GIB = 1024**3
state = {"running": False, "message": ""}
pool = ThreadPoolExecutor(max_workers=1)


def progress(message):
    state.update(message=message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fetch(name, source):
    path, sha = PACKAGES[name]
    cache = HERE / ".packages"
    cache.mkdir(exist_ok=True)
    target = cache / (name + "-" + sha[:12] + ".zip")
    if target.is_file() and digest(target) == sha:
        return target
    url = SOURCES[source][0] + "https://github.com/" + path
    part = target.with_suffix(".part")
    progress("正在连接 " + name)
    req = urllib.request.Request(url, headers={"User-Agent": "TelaCanvas/1"})
    with urllib.request.urlopen(req, timeout=60) as r, part.open("wb") as f:
        total = int(r.headers.get("Content-Length") or 0)
        while block := r.read(1024 * 1024):
            f.write(block)
            progress(
                f"下载 {name} · {f.tell() // 1048576} MB"
                + (f" / {total // 1048576} MB" if total else "")
            )
    if digest(part) != sha:
        raise ValueError(name + " 文件校验失败，未执行。请切换下载渠道后重试")
    part.replace(target)
    return target


def unpack(path, to):
    with zipfile.ZipFile(path) as archive:
        for entry in archive.infolist():
            if ":" in entry.filename or not (
                to / entry.filename
            ).resolve().is_relative_to(to.resolve()):
                raise ValueError("压缩包路径异常")
        archive.extractall(to)


def available(path):
    while not path.exists():
        if path == path.parent:
            return 0
        path = path.parent
    return round(shutil.disk_usage(path).free / GIB, 1)


def port_open(port):
    with socket.socket() as s:
        s.settimeout(0.4)
        return s.connect_ex(("127.0.0.1", port)) == 0


def backend_status(kind):
    folder = ROOT / FOLDERS[kind]
    if (folder / ".canvas-installing").is_file():
        return "resume"
    if not folder.exists():
        return "new"
    if not folder.is_dir():
        return "occupied"
    if not any(folder.iterdir()):
        return "new"
    required = (
        ["studio/app.py", "bin/tela.exe"]
        if kind == "studio"
        else ["app/server.py", "custom_nodes/ComfyUI-Mie-Tela/__init__.py"]
    )
    return (
        "present" if all((folder / item).is_file() for item in required) else "occupied"
    )


def diagnostics():
    vm = psutil.virtual_memory()
    cards = []
    try:
        rows = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.free,driver_version,compute_cap",
                "--format=csv,noheader,nounits",
            ],
            timeout=5,
            text=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        for line in rows.splitlines():
            name, total, free, driver, cc = [x.strip() for x in line.split(",")]
            cards.append(
                dict(
                    name=name,
                    total=round(float(total) / 1024, 1),
                    free=round(float(free) / 1024, 1),
                    driver=driver,
                    cc=cc,
                )
            )
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    missing = []
    for k, path in {
        "Studio Python": "Tela/studio/.venv/Scripts/python.exe",
        "Tela 引擎": "Tela/bin/tela.exe",
        "Mie 工作台": "MieTela/app/server.py",
        "Mie 采样节点": "MieTela/custom_nodes/ComfyUI-Mie-Tela/__init__.py",
        "放大节点": "MieTela/custom_nodes/MieTela-H3Upscale/__init__.py",
        "读写节点": "MieTela/custom_nodes/MieTela-Workbench/__init__.py",
    }.items():
        if not (ROOT / path).is_file():
            missing.append(k)
    return dict(
        missing=missing,
        seed=(ROOT / "SeedVR2/Start-SeedVR2.ps1").is_file(),
        os=platform.platform(),
        arch=platform.machine(),
        python=platform.python_version(),
        ram=round(vm.total / GIB, 1),
        freeRam=round(vm.available / GIB, 1),
        gpu=cards,
        free=available(ROOT),
        root=str(ROOT),
        writable=os.access(ROOT, os.W_OK),
        tools={x: bool(shutil.which(x)) for x in ("ffmpeg", "ffprobe", "blender")},
        ports={
            str(p): port_open(p)
            for p in (17860, 17870, 8191, 8192, 17889, 17890, 17891, 17892)
        },
        packages={k: backend_status(k) for k in FOLDERS},
        install=state.copy(),
    )


def run_step(args, cwd):
    log = HERE / "install.log"
    tmp = HERE / ".packages" / "temp"
    tmp.mkdir(exist_ok=True, parents=True)
    with log.open("ab") as f:
        ret = subprocess.run(
            [str(v) for v in args],
            cwd=cwd,
            stdout=f,
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW,
            timeout=5400,
            env={
                **os.environ,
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
        raise RuntimeError(
            f"{state['message']}失败，查看 {log} 最后几行。可切换源后继续安装"
        )


def stage(kind, source, folder, models):
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".canvas-stage-") as tmp:
        base = Path(tmp)
        dest = base / "install"
        dest.mkdir()

        def source_tree(name):
            directory = base / name
            unpack(fetch(name, source), directory)
            (tree,) = directory.iterdir()
            return tree

        if kind == "studio":
            runtime = dest
            studio = source_tree("studio")
            shutil.copytree(studio / "studio", dest / "studio")
            for f in studio.glob("LICENSE*"):
                shutil.copyfile(f, dest / ("Studio-" + f.name))
            (dest / "models").mkdir()
            (dest / "studio_config.json").write_text(
                json.dumps(
                    {"models_dir": str(folder / "models"), "onboarding_done": True}
                ),
                encoding="utf8",
            )
        else:
            shutil.copytree(
                HERE / "mie-template",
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
            for sub in ["input", "output", "models", "projects", "user", "temp"]:
                (dest / sub).mkdir()
            cfg = (
                "tela:\n  base_path: "
                + json.dumps(str(models), ensure_ascii=False)
                + "\n"
            )
            cfg += "".join(
                f"  {k}: {k}\n"
                for k in [
                    "diffusion_models",
                    "text_encoders",
                    "vae",
                    "loras",
                    "latent_upscale_models",
                ]
            )
            (dest / "extra_model_paths.yaml").write_text(cfg, encoding="utf8")
        unpack(fetch("engine", source), runtime)
        if not (runtime / "bin/tela.exe").is_file():
            raise RuntimeError("引擎目录结构不匹配")
        (dest / ".canvas-installing").write_text(kind)
        if folder.exists():
            folder.rmdir()  # empty only
        dest.rename(folder)


def install(kind, source, models):
    try:
        folder = ROOT / FOLDERS[kind]
        status = backend_status(kind)
        if status not in ("new", "resume"):
            raise ValueError("已有同名项目，不会覆盖。请检查目录或启动已有服务")
        if (
            platform.machine().lower() not in ("amd64", "x86_64")
            or sys.platform != "win32"
        ):
            raise ValueError("安装包仅支持 Windows x64")
        if available(ROOT) < (12 if kind == "mie" else 4):
            raise ValueError("安装盘空间不足，请清理后重试")
        if status == "new":
            stage(kind, source, folder, models)
        marker = folder / ".canvas-installing"
        if marker.read_text() != kind:
            raise ValueError("安装记录不匹配")
        venv = folder / ("studio/.venv" if kind == "studio" else ".venv")
        py = venv / "Scripts/python.exe"
        progress("创建独立 Python 环境")
        run_step([sys.executable, "-m", "venv", venv], folder)
        pip = [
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
        uv = HERE / ".packages/uv.exe"
        uv = uv if uv.is_file() else shutil.which("uv")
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
            progress("安装 Studio 依赖")
            run_step(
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
            probe = "from studio.app import check_cuda_runtime_details as check;print(','.join(check()['missing_dlls']))"
            missing = subprocess.check_output(
                [py, "-c", probe],
                cwd=folder,
                creationflags=subprocess.CREATE_NO_WINDOW,
                timeout=70,
                text=True,
            )
            if "cublas64_12.dll" in missing:
                progress("正在补充 NVIDIA cuBLAS 12 运行库")
                run_step(pip + ["nvidia-cublas-cu12"], folder)

        else:
            progress("校验 Mie 插件与引擎接口")
            plugin = folder / "custom_nodes/ComfyUI-Mie-Tela"
            run_step(
                [
                    py,
                    "-c",
                    "from pathlib import Path;import install;root=Path.cwd();release=install.load_runtime_release(root);install.verify_runtime(root/'.runtime/tela-v0.5.20',release)",
                ],
                plugin,
            )
            progress("安装 CUDA 版 PyTorch，首次下载较大")
            torch = (
                "https://download.pytorch.org/whl/cu130"
                if source == "direct"
                else "https://mirrors.nju.edu.cn/pytorch/whl/cu130/"
            )
            args = pip + ["--extra-index-url", torch]
            run_step(
                args
                + [
                    "torch==2.11.0+cu130",
                    "torchvision==0.26.0+cu130",
                    "torchaudio==2.11.0+cu130",
                ],
                folder,
            )
            progress("安装 ComfyUI 与二阶段工作台依赖")
            run_step(pip + ["-r", "ComfyUI/requirements.txt"], folder)
            run_step(
                [py, "-c", "import av,torch,aiohttp;assert torch.version.cuda"], folder
            )
        marker.rename(folder / ".canvas-installed")
        progress("正在启动本机服务")
        run_step([sys.executable, HERE / "launch.py", "--backend", kind], HERE)
        ports = [17860] if kind == "studio" else [8191, 17870]
        for _ in range(90):
            if all(port_open(p) for p in ports):
                break
            time.sleep(1)
        offline = [str(p) for p in ports if not port_open(p)]
        if offline:
            raise RuntimeError(
                "组件已安装，服务未就绪。请查看端口日志 "
                + ", ".join(p + ".log" for p in offline)
            )
        state.update(
            message="服务已启动。请在模型页补齐工作流所需的模型。", success=True
        )
    except Exception as e:
        state.update(message=str(e), success=False)
    finally:
        state.update(running=False)


def begin(kind, source, models):
    if kind not in FOLDERS or source not in SOURCES:
        raise ValueError("未知组件或来源")
    if state["running"]:
        raise ValueError("已有安装正在执行")
    state.update(running=True, kind=kind, message="准备安装", success=False)
    pool.submit(install, kind, source, models)
    return state.copy()
