import os
import socket
import subprocess as sp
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


studio_python = root / "Tela" / "studio" / ".venv" / "Scripts" / "python.exe"
if studio_python.is_file():
    start(17860, [studio_python, "-m", "studio.app"], "Tela")
if (root / "MieTela" / "Start-MieTela.ps1").is_file():
    start(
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
if (root / "MieTela" / "app" / "server.py").is_file():
    start(
        17870,
        [os.getenv("MIE_PYTHON", sys.executable), "app/server.py", "--port", "17870"],
        "MieTela",
    )
if "--backend" not in sys.argv:
    start(17892, [sys.executable, "production.py"], "TelaCanvas")
    start(17891, [sys.executable, "tools_host.py"], "TelaCanvas")
    start(17890, [sys.executable, "vault.py"], "TelaCanvas")
    start(17889, [sys.executable, "bridge.py"], "TelaCanvas")
    start(17888, [sys.executable, "server.py"], "TelaCanvas")
    for _ in range(50):
        if alive(17888):
            break
        time.sleep(0.2)
    webbrowser.open("http://127.0.0.1:17888")
