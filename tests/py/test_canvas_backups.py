import asyncio
from pathlib import Path
import tempfile
import unittest

from aiohttp.test_utils import TestClient, TestServer

from backend.server import CanvasHost


def sample(title="中文🎞"):
    return {"kind": "tela-canvas-backup", "version": 1, "boards": [
        {"title": title, "nodes": [{"id": "clip", "k": "video", "links": [], "job": "abc"}]}
    ]}


class BackupRoutes(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.here = Path(tmp.name)
        self.folder = self.here / ".canvas-backups"
        app = CanvasHost(here=self.here, expected_host=None).create_main_app()
        self.client = TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.headers = {"Origin": str(self.client.make_url("/")).rstrip("/")}

    async def save(self, data, auto=False):
        return await self.client.post("/backups?auto=" + str(int(auto)), json=data, headers=self.headers)

    async def test_daily_is_atomic_manual_is_append_only(self):
        self.assertEqual(await (await self.client.get("/backups")).json(), [])
        results = await asyncio.gather(self.save(sample(), True), self.save(sample(), True))
        self.assertEqual(sorted([(await r.json())["created"] for r in results]), [False, True])
        self.assertEqual((await self.save(sample("下一版"))).status, 200)
        (self.folder / "00000000-000000-000000-auto-0123456789abcdef.json").write_bytes(b"{}")
        rows = await (await self.client.get("/backups")).json()
        self.assertEqual(len(rows), 2)
        for row in rows:
            response = await self.client.get("/backups/" + row["id"])
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            self.assertEqual(await response.json(), sample() if row["auto"] else sample("下一版"))
            self.assertEqual((await self.client.get("/.canvas-backups/" + row["id"])).status, 404)
        self.assertFalse(list(self.folder.glob("*.tmp")))

    async def test_reject_cross_origin_corrupt_or_invalid_snapshots(self):
        self.assertEqual((await self.client.post("/backups", json=sample())).status, 403)
        self.assertEqual((await self.save({"boards": []})).status, 400)
        self.assertEqual((await self.save(dict(sample(), version=9))).status, 400)
        for field in ({"p": []}, {"shots": {}}, {"batch": {"queue": "broken"}}):
            data = sample()
            data["boards"][0]["nodes"][0].update(field)
            self.assertEqual((await self.save(data)).status, 400)
        self.assertEqual((await self.client.get("/backups/seed.json")).status, 404)
        item = await (await self.save(sample())).json()
        (self.folder / item["id"]).write_bytes(b"{}")
        self.assertEqual((await self.client.get("/backups/" + item["id"])).status, 400)

    async def test_unwritable_folder(self):
        self.folder.write_bytes(b"occupied")
        self.assertEqual((await self.save(sample())).status, 503)
        self.assertEqual(self.folder.read_bytes(), b"occupied")
