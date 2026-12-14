import subprocess as sp
import os
import socket
import sys
import time
import webbrowser
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parent
os.chdir(here)
os.environ.update(PYTHONUTF8="1", TELA_NO_BROWSER="1")


def alive(port):
    with socket.socket() as s:
        s.settimeout(0.4)
        return s.connect_ex(("127.0.0.1", port)) == 0


def start(port, cmd, folder):
    if alive(port):
        return
    # A cold ComfyUI start can take minutes before binding its port.
    import psutil

    marker = here / (str(port) + ".starting")
    if marker.exists():
        try:
            pid, stamp = marker.read_text().split()
            child = psutil.Process(int(pid))
            if abs(child.create_time() - float(stamp)) < 0.01 and child.is_running():
                return
        except (ValueError, OSError, psutil.Error):
            pass
    with open(str(port) + ".log", "ab") as log:
        child = sp.Popen(
            cmd,
            cwd=root / folder,
            stdout=log,
            stderr=sp.STDOUT,
            creationflags=sp.CREATE_NO_WINDOW,
        )
    try:
        marker.write_text(f"{child.pid} {psutil.Process(child.pid).create_time()}")
    except (psutil.Error, OSError):
        pass


target = sys.argv[-1] if "--backend" in sys.argv else "all"
studio = root / "Tela"
mie = root / "MieTela"


def boot(port, cmd, folder):
    try:
        start(port, cmd, folder)
    except OSError as e:
        with (here / f"{port}.log").open("a", encoding="utf8") as f:
            print(e, file=f)


studio_python = studio / "studio/.venv/Scripts/python.exe"
if (
    target in ("all", "studio", "--backend")
    and studio_python.is_file()
    and not (studio / ".canvas-installing").exists()
):
    boot(17860, [studio_python, "-m", "studio.app"], "Tela")
if (
    target in ("all", "mie", "--backend")
    and (mie / "app/server.py").is_file()
    and not (mie / ".canvas-installing").exists()
):
    mie_py = os.getenv("MIE_PYTHON", sys.executable)
    if (mie / ".canvas-installed").is_file():
        mie_py = mie / ".venv/Scripts/python.exe"
        boot(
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
            "MieTela",
        )
    elif (mie / "Start-MieTela.ps1").is_file():
        boot(
            8191,
            [
                "powershell.exe",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                "Start-MieTela.ps1",
            ],
            "MieTela",
        )
    boot(17870, [mie_py, "app/server.py", "--port", "17870"], "MieTela")
if "--backend" not in sys.argv:
    start(17892, [sys.executable, "production.py"], here)
    start(17891, [sys.executable, "tools_host.py"], here)
    start(17890, [sys.executable, "vault.py"], here)
    start(17889, [sys.executable, "bridge.py"], here)
    start(17888, [sys.executable, "server.py"], here)
    for _ in range(50):
        if alive(17888):
            break
        time.sleep(0.2)
    webbrowser.open("http://127.0.0.1:17888")
