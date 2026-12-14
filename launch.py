"""Thin launcher CLI delegating backend and single-host startup to ProcessSupervisor."""

from __future__ import annotations

import os
import sys
import webbrowser
from pathlib import Path

from process_supervisor import ProcessSupervisor

HERE = Path(__file__).resolve().parent


def main(argv: list[str] | None = None) -> None:
    args = sys.argv[1:] if argv is None else argv
    os.chdir(HERE)
    os.environ.update(PYTHONUTF8="1", TELA_NO_BROWSER="1")

    supervisor = ProcessSupervisor(HERE)
    backend_only = "--backend" in args
    target = args[-1] if backend_only else "all"
    supervisor.boot_backend(target)

    if not backend_only:
        supervisor.boot_canvas_host()
        if not supervisor.wait_for_port(17888, attempts=50, interval=0.2):
            print(
                "画布服务未能在 17888 端口就绪，请检查 17888.log 以及 17888 / 17891 端口占用。",
                file=sys.stderr,
            )
            raise SystemExit(1)
        webbrowser.open("http://127.0.0.1:17888")


if __name__ == "__main__":
    main()
