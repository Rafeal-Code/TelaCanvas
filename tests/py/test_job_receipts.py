import asyncio
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend.job_receipts import JobReceipts, parse_receipt
from backend.server import CanvasHost


class ReceiptTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.here = Path(tmp.name)
        self.calls = 0
        self.token = str(uuid4())
        self.url = f"/jobs/receipts/{self.token}"

        async def submit(session, payload, graph_only):
            self.calls += 1
            if payload.get("invalid"):
                raise ValueError("invalid input")
            if payload.get("outage"):
                raise asyncio.TimeoutError
            await asyncio.sleep(0.05)
            return {"id": "seed-job", "secret": "sensitive-content"}

        async def shutdown():
            pass

        host = CanvasHost(here=self.here, expected_host=None,
                          seed_gateway=SimpleNamespace(submit=submit, shutdown=shutdown))
        self.client = TestClient(TestServer(host.create_main_app()))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.headers = {"Origin": str(self.client.make_url("/")).rstrip("/"),
                        "X-Tela-Submission": self.token}

    async def post(self, **payload):
        return await self.client.post("/seed/run", headers=self.headers, json=payload)

    async def test_parallel_submission_dispatches_once_and_survives_reopen(self):
        a, b = await asyncio.gather(self.post(), self.post())
        self.assertEqual(sorted([a.status, b.status]), [200, 409])
        self.assertEqual(self.calls, 1)
        expected = {"state": "accepted", "job": {"id": "seed-job"}}
        response = await self.client.get(self.url)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(await response.json(), expected)
        path = self.here / ".job-receipts.sqlite3"
        self.assertEqual(JobReceipts(path)._get(self.token), expected)
        self.assertNotIn(b"sensitive-content", path.read_bytes())

    async def test_missing_receipt_and_timeout_never_grant_replay(self):
        self.assertEqual(await (await self.client.get(self.url)).json(), {"state": "unknown"})
        self.assertEqual((await self.post(outage=True)).status, 503)
        self.assertEqual(await (await self.client.get(self.url)).json(), {"state": "unknown"})
        self.assertEqual((await self.post()).status, 409)
        self.assertEqual(self.calls, 1)

    async def test_rejected_and_invalid_tokens(self):
        self.assertEqual((await self.post(invalid=True)).status, 400)
        self.assertEqual(await (await self.client.get(self.url)).json(), {"state": "rejected"})
        self.headers["X-Tela-Submission"] = "bad"
        self.assertEqual((await self.post()).status, 400)
        self.assertEqual(self.calls, 1)

    async def test_unwritable_registry_stops_dispatch(self):
        (self.here / ".job-receipts.sqlite3").mkdir()
        self.assertEqual((await self.post()).status, 503)
        self.assertEqual(self.calls, 0)

    def test_studio_and_mie_receipts(self):
        job = {"id": "A", "session_id": "B", "attempt_id": "C"}
        for path, data in [
            ("/t/api/generate/video", {"tasks": [job]}),
            ("/m/api/sessions/B/preview", {"jobs": [job]}),
            ("/m/api/sessions/B/refine", {"job": job}),
        ]:
            self.assertEqual(parse_receipt(path, web.json_response(data)),
                             {"state": "accepted", "job": job})
        for data in [{"id": "../"}, {"id": ""}, None, []]:
            self.assertIsNone(parse_receipt("/seed/run", web.json_response(data)))
