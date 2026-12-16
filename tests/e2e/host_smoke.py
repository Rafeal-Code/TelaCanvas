"""Launch the real canvas app twice with one isolated backup directory."""
import asyncio
import json
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory

from aiohttp.test_utils import TestServer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from server import CanvasHost, STATIC_ROOT_FILES


async def smoke():
    with TemporaryDirectory(prefix="Tela 画布 ") as tmp:
        here = Path(tmp) / "TelaCanvas"
        here.mkdir()
        shutil.copytree(ROOT / "js", here / "js")
        for name in STATIC_ROOT_FILES:
            filename = name.lstrip("/") or "index.html"
            dest = here / filename
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / filename, dest)
        for mode in ("save", "restore"):
            host = CanvasHost(here=here, expected_host=None)
            async with TestServer(host.create_main_app()) as server:
                process = await asyncio.create_subprocess_exec(
                    "node", str(ROOT / "tests/e2e/host-smoke.mjs"), str(server.make_url("/")), mode
                )
                if await process.wait():
                    raise RuntimeError(f"Chrome host smoke failed during {mode}")
            files = list((here / ".canvas-backups").glob("*-manual-*.json"))
            if len(files) != 1 or json.loads(files[0].read_bytes())["boards"][0]["title"] != "本机回读":
                raise AssertionError("磁盘备份缺失、被覆盖或内容不一致")
        print("PASS Python 主宿主重启，空浏览器从磁盘恢复，原备份仍可读取")


if __name__ == "__main__":
    asyncio.run(smoke())
