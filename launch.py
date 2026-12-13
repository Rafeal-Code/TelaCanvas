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
    if not alive(port):
        sp.Popen(
            cmd,
            cwd=root / folder,
            stdout=open(str(port) + ".log", "ab"),
            stderr=sp.STDOUT,
            creationflags=sp.CREATE_NO_WINDOW,
        )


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
    start(17891, [sys.executable, "tools_host.py"], "TelaCanvas")
    start(17890, [sys.executable, "vault.py"], "TelaCanvas")
    start(17889, [sys.executable, "bridge.py"], "TelaCanvas")
    start(17888, [sys.executable, "server.py"], "TelaCanvas")
    for _ in range(50):
        if alive(17888):
            break
        time.sleep(0.2)
    webbrowser.open("http://127.0.0.1:17888")
