"""Unified local hardware, filesystem, and port probing behind mockable seams."""

from __future__ import annotations

import asyncio
import os
import platform
import shutil
import socket
import subprocess
import time
from pathlib import Path
from typing import Callable, Iterable

import psutil

GIB = 1024**3
HIDDEN_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class SystemProbe:
    """Single owner of nvidia-smi, CPU/RAM/disk metrics, tool lookup, and TCP port checks."""

    def __init__(
        self,
        here: Path,
        *,
        check_output_fn: Callable[..., str | bytes] | None = None,
        which_fn: Callable[[str], str | None] | None = None,
        disk_usage_fn: Callable[[Path | str], object] | None = None,
        port_open_fn: Callable[[int], bool] | None = None,
        time_fn: Callable[[], float] | None = None,
        virtual_memory_fn: Callable[[], object] | None = None,
        cpu_percent_fn: Callable[[float], float] | None = None,
    ) -> None:
        self.here = Path(here).resolve()
        self._check_output = check_output_fn or subprocess.check_output
        self._which = which_fn or shutil.which
        self._disk_usage = disk_usage_fn or shutil.disk_usage
        self._port_open = port_open_fn
        self._time = time_fn or time.time
        self._virtual_memory = virtual_memory_fn or psutil.virtual_memory
        self._cpu_percent = cpu_percent_fn or psutil.cpu_percent

    def which(self, name: str) -> str | None:
        return self._which(name)

    def available_gb(self, path: Path | str) -> float:
        target = Path(path)
        while not target.exists():
            if target == target.parent:
                return 0.0
            target = target.parent
        return round(self._disk_usage(target).free / GIB, 1)

    def free_bytes(self, path: Path | str) -> int:
        return int(self._disk_usage(path).free)

    def port_open(self, port: int, timeout: float = 0.4) -> bool:
        if self._port_open is not None:
            return bool(self._port_open(port))
        with socket.socket() as sock:
            sock.settimeout(timeout)
            return sock.connect_ex(("127.0.0.1", int(port))) == 0

    async def async_port_open(self, port: int, timeout: float = 0.25) -> bool:
        if self._port_open is not None:
            return bool(self._port_open(port))
        try:
            _, writer = await asyncio.wait_for(
                asyncio.open_connection("127.0.0.1", int(port)), timeout=timeout
            )
            writer.close()
            await writer.wait_closed()
            return True
        except (OSError, asyncio.TimeoutError):
            return False

    async def ports_status(self, ports: Iterable[int]) -> dict[str, bool]:
        port_list = [int(p) for p in ports]
        states = await asyncio.gather(*(self.async_port_open(p) for p in port_list))
        return {str(p): state for p, state in zip(port_list, states)}

    def _query_nvidia_smi(self, fields: str, timeout: float = 4.0) -> list[str]:
        raw = self._check_output(
            [
                "nvidia-smi",
                f"--query-gpu={fields}",
                "--format=csv,noheader,nounits",
            ],
            timeout=timeout,
            creationflags=HIDDEN_FLAGS,
        )
        text = raw.decode(errors="replace") if isinstance(raw, bytes) else str(raw)
        return [line.strip() for line in text.splitlines() if line.strip()]

    def gpu_metrics(self) -> dict[str, int]:
        out: dict[str, int] = {}
        try:
            lines = self._query_nvidia_smi(
                "utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw",
                timeout=3.0,
            )
            if not lines:
                return out
            for key, value in zip(
                ("gpu", "temp", "used", "total", "power"), lines[0].split(",")
            ):
                try:
                    out[key] = round(float(value.strip()))
                except ValueError:
                    pass
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
        return out

    def gpu_inventory(self) -> list[dict[str, object]]:
        cards: list[dict[str, object]] = []
        try:
            lines = self._query_nvidia_smi(
                "name,memory.total,memory.free,driver_version,compute_cap",
                timeout=5.0,
            )
            for line in lines:
                parts = [part.strip() for part in line.split(",")]
                if len(parts) != 5:
                    continue
                name, total, free, driver, cc = parts
                cards.append(
                    {
                        "name": name,
                        "total": round(float(total) / 1024, 1),
                        "free": round(float(free) / 1024, 1),
                        "driver": driver,
                        "cc": cc,
                    }
                )
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
        return cards

    def read_cpu_temp(self) -> int | None:
        cpu_file = self.here / "cpu.txt"
        try:
            if self._time() - cpu_file.stat().st_mtime < 7:
                temp = int(cpu_file.read_text(encoding="utf8").strip())
                if 0 < temp < 130:
                    return temp
        except (OSError, ValueError):
            pass
        return None

    def available_memory_bytes(self) -> int:
        return int(self._virtual_memory().available)

    def system_metrics(self) -> dict[str, object]:
        try:
            (self.here / "active.txt").touch()
        except OSError:
            pass
        data: dict[str, object] = {
            "cpu": self._cpu_percent(0.15),
            "ram": self._virtual_memory().percent,
            "disk": self.available_gb(self.here),
        }
        data.update(self.gpu_metrics())
        ct = self.read_cpu_temp()
        if ct is not None:
            data["ct"] = ct
        return data

    def platform_info(self, root: Path) -> dict[str, object]:
        vm = self._virtual_memory()
        return {
            "os": platform.platform(),
            "arch": platform.machine(),
            "python": platform.python_version(),
            "ram": round(vm.total / GIB, 1),
            "freeRam": round(vm.available / GIB, 1),
            "free": self.available_gb(root),
            "root": str(root),
            "writable": os.access(root, os.W_OK),
            "tools": {
                tool: bool(self.which(tool))
                for tool in ("ffmpeg", "ffprobe", "blender")
            },
        }
