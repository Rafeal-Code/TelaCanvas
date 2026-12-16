"""Unified local backend and canvas host process supervision."""

from __future__ import annotations

import errno
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import BinaryIO, Callable, Sequence

import psutil

from backend.media_workspace import resolve_tela_dir
from backend.system_probe import HIDDEN_FLAGS, SystemProbe

STRIPPED_ENV_KEYS = frozenset(
    {"PYTHONHOME", "UV_INTERNAL__PYTHONHOME", "VIRTUAL_ENV", "PYTHONPATH"}
)


def clean_child_env(base_env: dict[str, str] | None = None) -> dict[str, str]:
    source = os.environ if base_env is None else base_env
    return {k: v for k, v in source.items() if k not in STRIPPED_ENV_KEYS}


def _claim_start(marker: BinaryIO) -> bool:
    """Hold the port's marker through Popen and flush. Closing the handle releases it."""
    marker.seek(0)
    try:
        if os.name == "nt":
            import msvcrt

            # Windows can lock a byte beyond EOF, including an empty marker.
            msvcrt.locking(marker.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(marker, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as exc:
        if exc.errno in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
            return False
        raise
    return True


class ProcessSupervisor:
    """Single owner of starting Studio, Mie, ComfyUI, SeedVR2, AI Writer, and CanvasHost."""

    def __init__(
        self,
        here: Path,
        root: Path | None = None,
        *,
        probe: SystemProbe | None = None,
        popen_fn: Callable[..., object] | None = None,
        which_fn: Callable[[str], str | None] | None = None,
        process_lookup_fn: Callable[[int], object] | None = None,
        python_exe: str | Path | None = None,
    ) -> None:
        self.here = Path(here).resolve()
        self.root = Path(root).resolve() if root else self.here.parent
        self.probe = probe or SystemProbe(self.here)
        self._popen = popen_fn or subprocess.Popen
        self._which = which_fn or shutil.which
        self._process_lookup = process_lookup_fn or psutil.Process
        self.python_exe = str(python_exe or sys.executable)
        self._processes: dict[int, object] = {}

    def _child_running(self, port: int) -> bool:
        poll = getattr(self._processes.get(port), "poll", None)
        return callable(poll) and poll() is None

    def process_exited(self, port: int) -> bool:
        """Return True when neither this launcher nor another one has a live child."""
        if self._child_running(port):
            return False
        try:
            with (self.here / f"{port}.starting").open("r+b") as marker:
                # A different launcher may still be inside Popen.
                return _claim_start(marker) and not self._marker_alive(marker)
        except FileNotFoundError:
            return True

    def _marker_alive(self, marker: BinaryIO) -> bool:
        try:
            pid_s, stamp_s = marker.read().split()
            child = self._process_lookup(int(pid_s))
            created = child.create_time()
            if stamp_s.startswith(b"<="):
                # When the exact creation time was inaccessible, only a newer
                # process can prove the recorded PID has since been reused.
                same_pid = created <= float(stamp_s[2:]) + 0.01
            else:
                same_pid = abs(created - float(stamp_s)) < 0.01
            if not same_pid or not child.is_running():
                return False
            status = getattr(child, "status", None)
            return not callable(status) or status() != psutil.STATUS_ZOMBIE
        except psutil.AccessDenied:
            # No permission to confirm a stale owner. Do not launch a second copy.
            return True
        except (ValueError, OverflowError, psutil.NoSuchProcess):
            return False

    def start(
        self,
        port: int,
        cmd: Sequence[str | Path],
        cwd: Path | str,
        *,
        clean_env: bool = False,
        log_name: str | None = None,
    ) -> bool:
        """Start a detached local process unless the port is already open or starting."""
        # Do not truncate or replace the file before acquiring its lock. A
        # separate launcher must observe the same handle until the child is recorded.
        with (self.here / f"{port}.starting").open("a+b") as marker:
            if not _claim_start(marker) or self.probe.port_open(port):
                return False
            if self._child_running(port) or self._marker_alive(marker):
                return False
            env = clean_child_env() if clean_env else None
            log_path = self.here / (log_name or f"{port}.log")
            cwd_path = Path(cwd)
            if not cwd_path.is_absolute():
                cwd_path = self.root / cwd_path
            with log_path.open("ab") as log:
                child = self._popen(
                    [str(x) for x in cmd],
                    cwd=cwd_path,
                    env=env,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    creationflags=HIDDEN_FLAGS,
                )
            self._processes[port] = child
            try:
                stamp = self._process_lookup(child.pid).create_time()
            except psutil.AccessDenied:
                # Popen succeeded. Record an upper bound while still holding the
                # launch lock, so another launcher will not duplicate the child.
                stamp = f"<={time.time()}"
            except psutil.NoSuchProcess:
                # Already exited. There is no live child for a later launcher to adopt.
                return True
            marker.seek(0)
            marker.truncate()
            marker.write(f"{child.pid} {stamp}".encode("ascii"))
        return True

    def boot(
        self,
        port: int,
        cmd: Sequence[str | Path],
        cwd: Path | str,
        *,
        clean_env: bool = True,
    ) -> bool:
        try:
            return self.start(port, cmd, cwd, clean_env=clean_env)
        except OSError as exc:
            with (self.here / f"{port}.log").open("a", encoding="utf8") as f:
                print(exc, file=f)
            return False

    def boot_studio(self) -> bool:
        studio = self.root / "Tela"
        studio_python = studio / "studio/.venv/Scripts/python.exe"
        if studio_python.is_file() and not (studio / ".canvas-installing").exists():
            return self.boot(17860, [studio_python, "-m", "studio.app"], studio)
        cu134 = self.root / "tela-cu134"
        if (
            (cu134 / "run_tela.py").is_file()
            and (cu134 / "studio/app.py").is_file()
            and not (cu134 / ".canvas-installing").exists()
        ):
            py_launcher = self._which("py")
            if py_launcher:
                return self.boot(17860, [py_launcher, "-3", "run_tela.py"], cu134)
        return False

    def boot_mie(self) -> bool:
        mie = self.root / "MieTela"
        if not (mie / "app/server.py").is_file() or (mie / ".canvas-installing").exists():
            return False
        mie_py: str | Path = os.getenv("MIE_PYTHON", self.python_exe)
        if (mie / ".canvas-installed").is_file():
            mie_py = mie / ".venv/Scripts/python.exe"
            self.boot(
                8191,
                [
                    mie_py,
                    "ComfyUI/main.py",
                    "--base-directory",
                    mie,
                    "--extra-model-paths-config",
                    mie / "extra_model_paths.yaml",
                    "--listen",
                    "127.0.0.1",
                    "--port",
                    "8191",
                    "--disable-auto-launch",
                    "--disable-all-custom-nodes",
                    "--whitelist-custom-nodes",
                    "ComfyUI-Mie-Tela",
                    "MieTela-H3Upscale",
                    "MieTela-Workbench",
                    "--offline",
                    "--disable-assets",
                    "--cache-none",
                    "--disable-pinned-memory",
                    "--reserve-vram",
                    "1.0",
                ],
                mie,
            )
        elif (mie / "Start-MieTela.ps1").is_file():
            self.boot(
                8191,
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    "Start-MieTela.ps1",
                ],
                mie,
            )
        return self.boot(17870, [mie_py, "app/server.py", "--port", "17870"], mie)

    def boot_seedvr2(self) -> bool:
        seed_dir = self.root / "SeedVR2"
        if not (seed_dir / "Start-SeedVR2.ps1").is_file():
            raise FileNotFoundError("未找到 SeedVR2/Start-SeedVR2.ps1")
        return self.start(
            8192,
            [
                "powershell.exe",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                "Start-SeedVR2.ps1",
            ],
            seed_dir,
            clean_env=True,
            log_name="8192-start.log",
        )

    def boot_ai_writer(self, tela_dir: Path | None = None) -> None:
        target_tela = Path(tela_dir) if tela_dir else resolve_tela_dir(self.root)
        script = target_tela / "scripts" / "start-ai-writer.ps1"
        if not script.is_file():
            raise ValueError(
                "未找到本地写词启动脚本（scripts/start-ai-writer.ps1），请检查 Tela 安装"
            )
        self._popen(
            [
                "powershell.exe",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                "scripts/start-ai-writer.ps1",
            ],
            cwd=target_tela,
            env=clean_child_env(),
            creationflags=HIDDEN_FLAGS,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    def boot_backend(self, target: str) -> None:
        if target in ("all", "studio", "--backend"):
            self.boot_studio()
        if target in ("all", "mie", "--backend"):
            self.boot_mie()

    def boot_canvas_host(self) -> bool:
        """Start the single unified CanvasHost process serving :17888 and :17891."""
        return self.start(17888, [self.python_exe, "server.py"], self.here, clean_env=False)

    def wait_for_port(self, port: int, attempts: int = 50, interval: float = 0.2) -> bool:
        for _ in range(attempts):
            if self.probe.port_open(port):
                return True
            poll = getattr(self._processes.get(port), "poll", None)
            if callable(poll) and poll() is not None:
                return False
            time.sleep(interval)
        return False

    def launch_cpu_sensor(self) -> None:
        self._popen(
            ["cmd.exe", "/c", "开启CPU温度.cmd"],
            cwd=self.here,
            creationflags=HIDDEN_FLAGS,
        )
