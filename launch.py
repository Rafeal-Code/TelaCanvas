"""Thin launcher CLI delegating backend and single-host startup to ProcessSupervisor."""

from __future__ import annotations

import os
import sys
import webbrowser
from pathlib import Path

from backend.host_identity import APP_VERSION, identity, verify_host
from backend.process_supervisor import ProcessSupervisor

HERE = Path(__file__).resolve().parent


def main(argv: list[str] | None = None) -> None:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--version"]:
        print(f"TelaCanvas {APP_VERSION} · {identity(HERE)['build'][:12]}")
        return
    if args == ["--check"]:
        try:
            running = verify_host(HERE)
        except (OSError, RuntimeError) as error:
            print(error, file=sys.stderr)
            raise SystemExit(1) from error
        print(f"TelaCanvas {APP_VERSION} · {running['build'][:12]} · 17888 / 17891 已就绪")
        return
    if args and args != ["--backend"] and not (
        len(args) == 2 and args[0] == "--backend" and args[1] in ("studio", "mie", "all")
    ):
        print("用法：launch.py [--version | --check | --backend [studio|mie|all]]", file=sys.stderr)
        raise SystemExit(2)
    os.chdir(HERE)
    os.environ.update(PYTHONUTF8="1", TELA_NO_BROWSER="1")

    supervisor = ProcessSupervisor(HERE)
    if args:
        supervisor.boot_backend(args[1] if len(args) == 2 else "studio")
        return

    try:
        supervisor.boot_canvas_host()
        if not supervisor.wait_for_port(17888, attempts=50, interval=0.2):
            raise RuntimeError("画布主服务未就绪。")
        verify_host(HERE)
    except (OSError, RuntimeError) as error:
        print(f"{error} 请检查 17888.log 以及 17888 / 17891 端口占用。", file=sys.stderr)
        raise SystemExit(1) from error
    supervisor.boot_backend("studio")
    url = "http://127.0.0.1:17888"
    if not webbrowser.open(url):
        print(f"画布已启动，请在浏览器中打开 {url}")


if __name__ == "__main__":
    main()
