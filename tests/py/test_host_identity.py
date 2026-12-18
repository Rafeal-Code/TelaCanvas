import asyncio
import io
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

import launch
from backend.host_identity import APP_VERSION, STATUS_PATH, identity, verify_host
from backend.server import CanvasHost


class IdentityTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        root = TemporaryDirectory(prefix="画布 健康检查 ")
        self.addCleanup(root.cleanup)
        self.here = Path(root.name) / "应用"
        self.here.mkdir()
        (self.here / "index.html").write_text("A", encoding="utf8")
        self.host = CanvasHost(self.here, expected_host=None, native_host=None)

    async def test_version_and_install_match_both_origins(self):
        async with TestServer(self.host.create_main_app()) as main, TestServer(self.host.create_native_app()) as native:
            data = await asyncio.to_thread(verify_host, self.here, main.port, native.port)
            self.assertEqual(data["version"], APP_VERSION)
            self.assertNotIn(self.here.name, str(data))
            self.assertEqual(data["build"], identity(self.here)["build"])
            with self.assertRaisesRegex(RuntimeError, "其他目录"):
                await asyncio.to_thread(verify_host, self.here.parent, main.port, native.port)
            (self.here / "index.html").write_text("B", encoding="utf8")
            with self.assertRaisesRegex(RuntimeError, "版本不一致"):
                await asyncio.to_thread(verify_host, self.here, main.port, native.port)
            (self.here / "index.html").write_text("A", encoding="utf8")
            restored = await asyncio.to_thread(verify_host, self.here, main.port, native.port)
            self.assertEqual(data, restored)

    async def test_separate_hosts_rejected_even_with_identical_files(self):
        peer = CanvasHost(self.here, expected_host=None, native_host=None)
        async with TestServer(self.host.create_main_app()) as main, TestServer(peer.create_native_app()) as native:
            with self.assertRaisesRegex(RuntimeError, "不属于同一个"):
                await asyncio.to_thread(verify_host, self.here, main.port, native.port)

    async def test_unrelated_http_server_not_followed_or_opened(self):
        hits = []

        async def unrelated(request):
            hits.append(request.path)
            raise web.HTTPFound("/redirect")

        app = web.Application()
        app.router.add_get("/{path:.*}", unrelated)
        async with TestServer(app) as server:
            with self.assertRaisesRegex(RuntimeError, "无法确认"):
                await asyncio.to_thread(verify_host, self.here, server.port, server.port)
        self.assertEqual(hits, [STATUS_PATH])

    async def test_diagnosis_compares_disk_with_loaded_files(self):
        async with TestClient(TestServer(self.host.create_main_app())) as client:
            async def diagnose():
                return await (await client.get(STATUS_PATH + "?check=1")).json()

            original = await diagnose()
            self.assertIs(original["update"], False)
            (self.here / "index.html").write_text("B", encoding="utf8")
            changed = await diagnose()
            self.assertIs(changed["update"], True)
            self.assertEqual(changed["build"], original["build"])
            with patch("backend.server.identity", side_effect=PermissionError):
                self.assertIsNone((await diagnose())["update"])
                self.assertNotIn("update", await (await client.get(STATUS_PATH)).json())

    async def test_no_cross_site_and_no_cache(self):
        for app in (self.host.create_main_app(), self.host.create_native_app()):
            async with TestClient(TestServer(app)) as client:
                result = await client.get(STATUS_PATH, headers={"Sec-Fetch-Site": "cross-site"})
                self.assertEqual(result.status, 403)
                result = await client.get(STATUS_PATH)
                self.assertEqual(result.headers["Cache-Control"], "no-store")


class LaunchTests(unittest.TestCase):
    def test_open_port_alone_never_starts_inference_or_opens_browser(self):
        supervisor = Mock()
        supervisor.boot_canvas_host.return_value = False
        supervisor.wait_for_port.return_value = True
        with patch.object(launch, "ProcessSupervisor", return_value=supervisor), \
                patch.object(launch, "verify_host", side_effect=RuntimeError("端口冲突")), \
                patch.object(launch.webbrowser, "open") as browser, redirect_stderr(io.StringIO()) as error:
            with self.assertRaises(SystemExit) as raised:
                launch.main([])
            self.assertEqual(raised.exception.code, 1)
            self.assertIn("端口冲突", error.getvalue())
            browser.assert_not_called()
            supervisor.boot_backend.assert_not_called()

    def test_mistyped_diagnostic_never_starts_services(self):
        with patch.object(launch, "ProcessSupervisor") as create, redirect_stderr(io.StringIO()):
            for args in (["--chek"], ["--check", "--backend"], ["--backend", "unknown"]):
                with self.assertRaises(SystemExit) as raised:
                    launch.main(args)
                self.assertEqual(raised.exception.code, 2)
            create.assert_not_called()
            for args, target in ((["--backend"], "studio"), (["--backend", "mie"], "mie")):
                launch.main(args)
                create.return_value.boot_backend.assert_called_with(target)
            create.return_value.boot_canvas_host.assert_not_called()

    def test_check_only_and_healthy_reuse(self):
        supervisor = Mock()
        supervisor.boot_canvas_host.return_value = False
        supervisor.wait_for_port.return_value = True
        with patch.object(launch, "ProcessSupervisor", return_value=supervisor), \
                patch.object(launch, "verify_host", return_value={"build": "example"}) as probe, \
                patch.object(launch.webbrowser, "open") as browser, redirect_stdout(io.StringIO()) as info:
            launch.main(["--version"])
            probe.assert_not_called()
            launch.main(["--check"])
            probe.assert_called_once()
            self.assertIn(APP_VERSION, info.getvalue())
            browser.assert_not_called()
            self.assertFalse(supervisor.mock_calls)
            launch.main([])
            supervisor.boot_backend.assert_called_once_with("studio")
            browser.assert_called_once_with("http://127.0.0.1:17888")
