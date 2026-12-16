"""Offline upgrade and rollback rehearsal in fresh directories and browser profiles."""
import asyncio
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
TOKEN = "00000000-0000-0000-0000-000000000001"


async def exercise(mode):
    # A fresh interpreter imports only the unpacked application and the test environment.
    here = Path.cwd()
    if not (here / ".portable-smoke-fixture").is_file() or mode not in ("save", "restore"):
        raise RuntimeError("只允许在临时解压的测试目录运行")
    sys.path.insert(0, str(here))
    from aiohttp.test_utils import TestServer
    try:
        from backend.host_identity import verify_host
        from backend.job_receipts import JobReceipts
        from backend.server import CanvasHost
    except ImportError:
        from host_identity import verify_host
        from job_receipts import JobReceipts
        from server import CanvasHost

    host = CanvasHost(here=here, expected_host=None, native_host=None)
    async with TestServer(host.create_main_app()) as main, TestServer(host.create_native_app()) as native:
        running = await asyncio.to_thread(verify_host, here, main.port, native.port)
        print("双端口已核验", here.name, running["version"], running["build"][:12], flush=True)
        receipts = JobReceipts(here / ".job-receipts.sqlite3")
        if receipts._reserve(TOKEN) != (mode == "save"):
            raise AssertionError("升级或回滚后重复登记同一个提交")
        browser = await asyncio.create_subprocess_exec(
            "node", str(ROOT / "tests/e2e/host-smoke.mjs"), str(main.make_url("/")), mode
        )
        if await browser.wait():
            raise RuntimeError("开发包浏览器回归失败")


def rehearse(previous):
    sys.path.insert(0, str(ROOT))
    from scripts import portable
    with TemporaryDirectory(prefix="画布 升级回滚 ") as tmp:
        base = Path(tmp)
        current = portable.build(base)
        old = current
        if previous:
            rev = portable.git("rev-parse", "--verify", "--end-of-options", previous + "^{commit}").decode().strip()
            portable.git("merge-base", "--is-ancestor", rev, "HEAD")
            old = base / "previous.zip"
            old.write_bytes(portable.archive(rev, portable.sources(rev)))
        source = None
        for package, folder in ((old, base / "原安装"), (current, base / "新版"), (old, base / "回滚")):
            commit, _ = portable.unpack(package, folder)
            (folder / ".portable-smoke-fixture").touch(exist_ok=False)
            print(folder.name, commit[:12], flush=True)
            if source is not None:
                # Only copy test data between stopped test installations.
                shutil.copytree(source / ".canvas-backups", folder / ".canvas-backups")
                shutil.copyfile(source / ".job-receipts.sqlite3", folder / ".job-receipts.sqlite3")
            subprocess.run([sys.executable, "-IB", "-X", "utf8", str(Path(__file__).resolve()),
                            "--inside", "save" if source is None else "restore"], cwd=folder, check=True)
            files = list((folder / ".canvas-backups").glob("*-manual-*.json"))
            if len(files) != 1 or json.loads(files[0].read_bytes())["boards"][0]["title"] != "本机回读":
                raise AssertionError("手动备份缺失或内容改变")
            if source is None:
                original = files[0]
                saved = original.read_bytes()
            if files[0].read_bytes() != saved or original.read_bytes() != saved:
                raise AssertionError("原备份被覆盖")
            source = folder
        print("PASS 开发包双端口、跨目录恢复、回执去重、回滚、旧备份保留")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--inside"]:
        asyncio.run(exercise(sys.argv[2]))
    else:
        rehearse(sys.argv[1] if len(sys.argv) > 1 else None)
