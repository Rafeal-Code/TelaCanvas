"""`/prod/check`、长片渲染与引擎代理的契约/故障注入测试（Linux，不依赖真实引擎）。

覆盖：正常响应、缺参/非法参、脏 JSON/非 JSON、单项超时、本地引擎缺失、
部分产物（不可解码/无音轨）、任务不存在 vs 路由不可用、上游不可达 vs 任务不存在。
所有引擎故障均由临时端口 mock 或注入的 CLI 异常模拟，不下载模型、不做真实推理。
"""

import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from uuid import uuid4

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.defect_inspector import CHECK_NAMES, CHECK_VERSION
from backend.media_cli import MediaCLI, VideoInfo
from backend.media_workspace import MediaWorkspace
from backend.render_planner import RenderPlanner
from backend.server import CanvasHost
from backend.system_probe import GIB, SystemProbe


class ContractCLI(MediaCLI):
    """只做契约断言的 CLI：检测/探针/渲染全部脚本化，不调用 ffmpeg。"""

    def __init__(self) -> None:
        super().__init__(which_fn=lambda name: None)
        self.main_info = VideoInfo(
            11.0, True, 640, 360, 24.0, "yuv420p", 48000, 2,
            video_duration=11.0, audio_duration=11.0,
        )
        self.frames = 264
        self.frames_error: Exception | None = None
        self.hash_result = {
            "sampled": 22,
            "step": 0.5,
            "min_hash": 1,
            "min_mad": 0.4,
            "duplicate_pairs": 0,
            "frozen": False,
        }
        self.probe_error: Exception | None = None
        self.timeouts: set[str] = set()
        self.filter_calls: list[str] = []
        self.render_calls: list[list[str]] = []
        self.render_error: Exception | None = None
        self.fail_on_call: int | None = None

    def probe_video(self, path):
        if self.probe_error is not None:
            raise self.probe_error
        name = Path(path).name
        if name.startswith(("seg_", ".seg_", ".cut_")):
            return VideoInfo(
                4.0, True, 640, 360, 24.0, "yuv420p", 48000, 2,
                video_duration=4.0, audio_duration=4.0,
            )
        return self.main_info

    def exec_capture(self, args, timeout=60.0):
        text = " ".join(str(a) for a in args)
        self.filter_calls.append(text)
        if "scale=320:-2" in text:
            if "hash" in self.timeouts:
                raise subprocess.TimeoutExpired(cmd="ffmpeg", timeout=timeout)
            from PIL import Image
            out_dir = Path(str(args[-1])).parent
            Image.new("RGB", (32, 32), (10, 10, 10)).save(out_dir / "f_0001.png")
            Image.new("RGB", (32, 32), (240, 240, 240)).save(out_dir / "f_0002.png")
            return 0, b"", b""
        if "blackdetect" in text and "black" in self.timeouts:
            raise subprocess.TimeoutExpired(cmd="ffmpeg", timeout=timeout)
        if "freezedetect" in text and "freeze" in self.timeouts:
            raise subprocess.TimeoutExpired(cmd="ffmpeg", timeout=timeout)
        if "silencedetect" in text and "silence" in self.timeouts:
            raise subprocess.TimeoutExpired(cmd="ffmpeg", timeout=timeout)
        if "ebur128" in text and "loudness" in self.timeouts:
            raise subprocess.TimeoutExpired(cmd="ffmpeg", timeout=timeout)
        return 0, b"", b""

    def count_frames(self, path, timeout=600.0):
        if self.frames_error is not None:
            raise self.frames_error
        if "frames" in self.timeouts:
            raise subprocess.TimeoutExpired(cmd="ffprobe", timeout=timeout)
        return self.frames

    def run_ffmpeg(self, args, timeout=3600.0):
        self.render_calls.append([str(a) for a in args])
        if self.render_error is not None:
            raise self.render_error
        Path(args[-1]).write_bytes(b"mp4")
        if self.fail_on_call is not None and len(self.render_calls) == self.fail_on_call:
            raise ValueError("ffmpeg failed")
        return b""


class ProdContractTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        (self.here / "托管工作手册.md").write_text("手册", encoding="utf8")
        self.tela = self.root / "Tela"
        self.vids = self.tela / "outputs" / "videos"
        self.edits = self.tela / "outputs" / "edits"
        self.vids.mkdir(parents=True)
        self.edits.mkdir(parents=True)
        self.src = self.edits / "src_abc123.mp4"
        self.src.write_bytes(b"mp4")
        self.txt = self.edits / "notes.txt"
        self.txt.write_text("not media", encoding="utf8")

        probe = SystemProbe(
            self.here,
            check_output_fn=lambda *a, **kw: b"",
            disk_usage_fn=lambda _: SimpleNamespace(free=40 * GIB),
            port_open_fn=lambda p: False,
            which_fn=lambda name: None,
        )
        self.cli = ContractCLI()
        ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=self.cli)
        planner = RenderPlanner(
            ws, self.cli, free_bytes_fn=lambda _: 8 * GIB, available_bytes_fn=lambda: 64 * GIB
        )
        self.host = CanvasHost(
            self.here,
            self.root,
            probe=probe,
            cli=self.cli,
            workspace=ws,
            render_planner=planner,
            comfy_url="http://127.0.0.1:8191",
            expected_host=None,
            native_host=None,
        )
        self.client = TestClient(TestServer(self.host.create_main_app()))
        await self.client.start_server()
        self.origin = f"http://127.0.0.1:{self.client.port}"

    async def asyncTearDown(self) -> None:
        await self.client.close()
        self._tmp.cleanup()

    # -- helpers ---------------------------------------------------------

    def _headers(self, content_type: str = "application/json") -> dict[str, str]:
        return {"Origin": self.origin, "Content-Type": content_type}

    def _check_payload(self, **overrides) -> dict[str, object]:
        payload: dict[str, object] = {
            "path": str(self.src),
            "expect": {"cuts": [3.042, 6.5, 8.0], "fps": 24, "duration": 11.0},
        }
        payload.update(overrides)
        return payload

    async def _post(self, path: str, payload: object, **kwargs):
        return await self.client.post(path, json=payload, headers=self._headers(), **kwargs)

    async def _post_raw(self, path: str, body: bytes, content_type: str = "application/json"):
        return await self.client.post(
            path, data=body, headers=self._headers(content_type)
        )

    def _enable_render_media(self) -> None:
        self.cli.main_info = VideoInfo(
            5.0, True, 640, 360, 24.0, "yuv420p", 48000, 2,
            video_duration=5.0, audio_duration=5.0,
        )

    def _clips(self, count: int) -> list[dict[str, object]]:
        return [{"path": str(self.src), "start": 0, "end": 2} for _ in range(count)]

    @staticmethod
    def _dead_port() -> int:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            return int(sock.getsockname()[1])

    # -- /prod/check: 正常契约 -------------------------------------------

    async def test_check_returns_v1_contract_with_all_default_checks(self) -> None:
        resp = await self._post("/prod/check", {"path": str(self.src)})
        self.assertEqual(resp.status, 200)
        self.assertTrue(resp.content_type.startswith("application/json"))
        body = await resp.json()
        self.assertEqual(
            set(body),
            {"path", "version", "elapsed", "probe", "frames", "defects", "checks", "expect"},
        )
        self.assertEqual(body["version"], CHECK_VERSION)
        self.assertEqual(body["path"], str(self.src))
        self.assertEqual(
            set(body["probe"]),
            {"duration", "video_duration", "audio_duration", "width", "height", "fps", "has_audio"},
        )
        self.assertEqual(body["probe"]["width"], 640)
        self.assertEqual(body["frames"], 264)
        self.assertEqual(set(body["checks"]), set(CHECK_NAMES))
        self.assertEqual(body["checks"]["frames"]["got"], 264)
        self.assertEqual(body["expect"], {"cuts_checked": 0, "cuts_missing": [], "cuts_extra": []})
        self.assertEqual(body["defects"], [])
        self.assertGreaterEqual(body["elapsed"], 0.0)

    async def test_check_subset_and_duplicate_checks_are_deduped(self) -> None:
        resp = await self._post(
            "/prod/check",
            {"path": str(self.src), "checks": ["frames", "frames"]},
        )
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertEqual(set(body["checks"]), {"frames"})
        self.assertEqual(body["checks"]["frames"]["ok"], None)
        self.assertEqual(body["checks"]["frames"]["got"], 264)
        self.assertEqual(self.cli.filter_calls, [])

    # -- /prod/check: 缺参 / 非法参 --------------------------------------

    async def test_check_rejects_missing_and_invalid_parameters(self) -> None:
        cases = (
            ({}, "只支持生成目录内的成品"),
            ({"path": ""}, "只支持生成目录内的成品"),
            ({"path": "/etc/passwd"}, "只支持生成目录内的成品"),
            ({"path": str(self.txt)}, "只支持生成目录内的成品"),
            ({"path": str(self.vids / "gone.mp4")}, "文件不存在或已经移入回收区"),
            ({"path": str(self.src), "checks": "frames"}, "检查项必须为非空数组"),
            ({"path": str(self.src), "checks": []}, "检查项必须为非空数组"),
            ({"path": str(self.src), "checks": ["bogus"]}, "未知检查项：bogus"),
            ({"path": str(self.src), "checks": [None]}, "未知检查项"),
            ({"path": str(self.src), "expect": []}, "expect 必须为 JSON 对象"),
            ({"path": str(self.src), "expect": "x"}, "expect 必须为 JSON 对象"),
            ({"path": str(self.src), "expect": {"cuts": "1,2"}}, "预期切点必须递增"),
            ({"path": str(self.src), "expect": {"cuts": [3, 3]}}, "预期切点必须递增"),
            ({"path": str(self.src), "expect": {"cuts": [4, 2]}}, "预期切点必须递增"),
            ({"path": str(self.src), "expect": {"cuts": [-1]}}, "预期切点必须递增"),
            ({"path": str(self.src), "expect": {"fps": 0}}, "帧率无效"),
            ({"path": str(self.src), "expect": {"fps": 241}}, "帧率无效"),
            ({"path": str(self.src), "expect": {"fps": "x"}}, "帧率无效"),
        )
        for payload, needle in cases:
            with self.subTest(payload=payload):
                resp = await self._post("/prod/check", payload)
                self.assertEqual(resp.status, 400, payload)
                self.assertIn(needle, (await resp.json())["detail"])

    async def test_check_dirty_json_and_non_json_bodies_are_400(self) -> None:
        cases = (
            (b"{bad", "application/json", None),
            (b"not json", "text/plain", None),
            (b"", "application/json", None),
            (b"[]", "application/json", "请求体必须为 JSON 对象"),
            (b"null", "application/json", "请求体必须为 JSON 对象"),
            (b'"text"', "application/json", "请求体必须为 JSON 对象"),
        )
        for body, content_type, needle in cases:
            with self.subTest(body=body, content_type=content_type):
                resp = await self._post_raw("/prod/check", body, content_type)
                self.assertEqual(resp.status, 400)
                self.assertTrue(resp.content_type.startswith("application/json"))
                detail = (await resp.json())["detail"]
                if needle is not None:
                    self.assertEqual(detail, needle)
                else:
                    self.assertTrue(detail)

    # -- /prod/check: 引擎不可达 / 超时 / 部分产物 -------------------------

    async def test_check_local_engine_missing_is_structured_200(self) -> None:
        self.cli.probe_error = ValueError("未找到 FFmpeg/FFprobe，请先加入系统 PATH")
        resp = await self._post("/prod/check", self._check_payload())
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertIsNone(body["probe"])
        self.assertFalse(body["checks"]["probe"]["ok"])
        self.assertIn("FFmpeg/FFprobe", body["checks"]["probe"]["detail"])
        self.assertEqual(body["defects"], [])

    async def test_check_item_timeouts_are_isolated_in_200(self) -> None:
        self.cli.timeouts = {"black", "frames", "hash"}
        resp = await self._post("/prod/check", self._check_payload())
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertEqual(body["checks"]["black"], {"ok": None, "detail": "超时"})
        self.assertEqual(body["checks"]["frames"], {"ok": None, "detail": "超时"})
        self.assertEqual(body["checks"]["hash"], {"ok": None, "detail": "超时"})
        self.assertTrue(body["checks"]["freeze"]["ok"])
        self.assertTrue(body["checks"]["sync"]["ok"])
        self.assertEqual([item["code"] for item in body["defects"]], [])

    async def test_check_unreadable_artifact_returns_200_probe_failure(self) -> None:
        self.cli.probe_error = ValueError("处理失败 invalid data")
        resp = await self._post("/prod/check", self._check_payload())
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertIsNone(body["probe"])
        self.assertEqual(set(body["checks"]), {"probe"})
        self.assertFalse(body["checks"]["probe"]["ok"])
        self.assertIn("invalid data", body["checks"]["probe"]["detail"])
        self.assertEqual(body["defects"], [])

    async def test_check_audio_less_artifact_marks_audio_checks_null(self) -> None:
        self.cli.main_info = VideoInfo(
            11.0, False, 640, 360, 24.0, "yuv420p", 0, 0,
            video_duration=11.0, audio_duration=0.0,
        )
        resp = await self._post("/prod/check", self._check_payload())
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertFalse(body["probe"]["has_audio"])
        for key in ("silence", "loudness", "sync"):
            self.assertIsNone(body["checks"][key]["ok"])
        self.assertEqual(body["checks"]["sync"]["detail"], "流时长不可用")
        self.assertTrue(body["checks"]["frames"]["ok"])

    # -- 任务不存在 / 路由不可用 / 服务不可用 -----------------------------

    async def test_missing_artifact_vs_unavailable_route_are_distinct(self) -> None:
        missing = await self._post(
            "/prod/check", {"path": str(self.edits / "gone.mp4")}
        )
        self.assertEqual(missing.status, 400)
        self.assertIn("文件不存在或已经移入回收区", (await missing.json())["detail"])

        movie = await self.client.get("/prod/movie/剪辑成片/gone.mp4")
        self.assertEqual(movie.status, 404)
        self.assertIn("视频文件不存在", await movie.text())

        unknown_post = await self._post("/prod/not-implemented", {})
        self.assertEqual(unknown_post.status, 400)
        self.assertEqual((await unknown_post.json())["detail"], "未知操作")

        unknown_get = await self.client.get("/prod/not-implemented")
        self.assertEqual(unknown_get.status, 400)
        self.assertEqual((await unknown_get.json())["detail"], "无效操作")

    async def test_studio_task_missing_route_missing_and_service_down(self) -> None:
        async def history(request: web.Request) -> web.Response:
            pid = request.match_info["pid"]
            if pid == "missing":
                return web.json_response({"detail": "任务不存在"}, status=404)
            if pid == "legacy":
                return web.json_response({"detail": "Not Found"}, status=404)
            return web.json_response({"task": {"id": pid, "status": "done"}})

        mock_app = web.Application()
        mock_app.router.add_get("/api/history/{pid}", history)
        mock_server = TestServer(mock_app)
        await mock_server.start_server()
        try:
            self.host.studio.studio_url = f"http://127.0.0.1:{mock_server.port}"
            task_missing = await self.client.get("/t/api/history/missing")
            self.assertEqual(task_missing.status, 404)
            self.assertEqual((await task_missing.json())["detail"], "任务不存在")

            route_missing = await self.client.get("/t/api/history/legacy")
            self.assertEqual(route_missing.status, 404)
            self.assertEqual((await route_missing.json())["detail"], "Not Found")

            ok = await self.client.get("/t/api/history/alive")
            self.assertEqual(ok.status, 200)
            self.assertEqual((await ok.json())["task"]["id"], "alive")
        finally:
            await mock_server.close()

        self.host.studio.studio_url = f"http://127.0.0.1:{self._dead_port()}"
        down = await self.client.get("/t/api/history/missing")
        self.assertEqual(down.status, 502)
        self.assertIn("未连接 Tela Studio", (await down.json())["detail"])

        # 本地自检不依赖 Studio，服务不可用时仍应可判定成片。
        check = await self._post("/prod/check", self._check_payload())
        self.assertEqual(check.status, 200)
        self.assertEqual((await check.json())["version"], CHECK_VERSION)

    async def test_seed_unknown_job_vs_service_down(self) -> None:
        async def queue(_request: web.Request) -> web.Response:
            return web.json_response({"queue_running": [], "queue_pending": []})

        async def history(_request: web.Request) -> web.Response:
            return web.json_response({})

        mock_app = web.Application()
        mock_app.router.add_get("/queue", queue)
        mock_app.router.add_get("/history/{pid}", history)
        mock_server = TestServer(mock_app)
        await mock_server.start_server()
        try:
            self.host.seed.seed_url = f"http://127.0.0.1:{mock_server.port}"
            unknown = await self.client.get(f"/seed/{uuid4()}")
            self.assertEqual(unknown.status, 200)
            body = await unknown.json()
            self.assertEqual(body["status"], "unknown")
            self.assertIn("暂未查到此任务", body["reason"])
        finally:
            await mock_server.close()

        self.host.seed.seed_url = f"http://127.0.0.1:{self._dead_port()}"
        down = await self.client.get(f"/seed/{uuid4()}")
        self.assertEqual(down.status, 503)
        self.assertIn("Seed 服务断开", await down.text())

    # -- /prod/render：长片与渲染契约 ------------------------------------

    async def test_render_returns_contract_and_serves_artifact(self) -> None:
        self._enable_render_media()
        resp = await self._post(
            "/prod/render", {"clips": [{"path": str(self.src), "start": 0, "end": 2}]}
        )
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertEqual(set(body), {"path", "url"})
        dest = Path(body["path"])
        self.assertTrue(dest.is_file())
        self.assertEqual(dest.parent, self.edits.resolve())
        self.assertEqual(body["url"], "/prod/movie/剪辑成片/" + dest.name)
        self.assertEqual(len(self.cli.render_calls), 1)

        served = await self.client.get(body["url"])
        self.assertEqual(served.status, 200)
        self.assertTrue(served.content_type.startswith("video/mp4"))
        self.assertEqual(await served.read(), b"mp4")

    async def test_render_long_timeline_batches_and_cleans_session(self) -> None:
        self._enable_render_media()
        resp = await self._post("/prod/render", {"clips": self._clips(33)})
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertTrue(Path(body["path"]).is_file())
        # 33 段 -> 17/16 两批 + 1 次汇编，全程脚本化 CLI，无真实 ffmpeg。
        self.assertEqual(len(self.cli.render_calls), 3)
        self.assertFalse(any("ffprobe" in call[0] for call in self.cli.render_calls))
        sessions = self.edits / ".segments"
        self.assertFalse(sessions.exists() and any(sessions.iterdir()))

    async def test_render_rejects_invalid_clips_without_side_effects(self) -> None:
        cases = (
            ({}, "一次合成 1–10000 段"),
            ({"clips": []}, "一次合成 1–10000 段"),
            ({"clips": "x"}, "一次合成 1–10000 段"),
            ({"clips": [{}]}, "第 1 段缺少视频路径"),
            ({"clips": [{"path": "/etc/passwd"}]}, "只支持生成目录内的成品"),
            (
                {"clips": [{"path": str(self.src), "start": 0, "end": 2}] * 10001},
                "一次合成最多 10000 段",
            ),
        )
        for payload, needle in cases:
            with self.subTest(needle=needle):
                resp = await self._post("/prod/render", payload)
                self.assertEqual(resp.status, 400)
                self.assertIn(needle, (await resp.json())["detail"])
        self.assertEqual(self.cli.render_calls, [])
        self.assertEqual(list(self.edits.glob("cut_*.mp4")), [])

    async def test_render_engine_missing_is_400_with_actionable_detail(self) -> None:
        self._enable_render_media()
        self.cli.render_error = ValueError("未找到 FFmpeg/FFprobe，请先加入系统 PATH")
        resp = await self._post(
            "/prod/render", {"clips": [{"path": str(self.src), "start": 0, "end": 2}]}
        )
        self.assertEqual(resp.status, 400)
        self.assertIn("FFmpeg/FFprobe", (await resp.json())["detail"])
        self.assertEqual(list(self.edits.glob("cut_*.mp4")), [])

    async def test_render_timeout_is_400_and_leaves_no_final_artifact(self) -> None:
        self._enable_render_media()
        self.cli.render_error = subprocess.TimeoutExpired(cmd="ffmpeg", timeout=3600)
        resp = await self._post(
            "/prod/render", {"clips": [{"path": str(self.src), "start": 0, "end": 2}]}
        )
        self.assertEqual(resp.status, 400)
        detail = (await resp.json())["detail"]
        self.assertTrue(detail)
        self.assertEqual(list(self.edits.glob("cut_*.mp4")), [])

    async def test_render_partial_batch_failure_keeps_finished_segment(self) -> None:
        self._enable_render_media()
        self.cli.fail_on_call = 2
        resp = await self._post("/prod/render", {"clips": self._clips(33)})
        self.assertEqual(resp.status, 400)
        self.assertEqual(list(self.edits.glob("cut_*.mp4")), [])
        sessions = [
            path
            for path in (self.edits / ".segments").iterdir()
            if path.is_dir()
        ]
        self.assertEqual(len(sessions), 1)
        self.assertTrue((sessions[0] / "manifest.json").is_file())
        self.assertTrue((sessions[0] / "seg_00.mp4").is_file())
        self.assertFalse((sessions[0] / "seg_01.mp4").exists())

    async def test_render_disk_gate_is_400(self) -> None:
        self._enable_render_media()
        self.host.planner._free_bytes = lambda _folder: 1
        resp = await self._post(
            "/prod/render", {"clips": [{"path": str(self.src), "start": 0, "end": 2}]}
        )
        self.assertEqual(resp.status, 400)
        self.assertIn("磁盘不足", (await resp.json())["detail"])

    # -- /prod/budget：长片预检的部分产物语义 -----------------------------

    async def test_budget_contract_lists_unreadable_clips_without_failing(self) -> None:
        self._enable_render_media()
        ok = await self._post(
            "/prod/budget", {"clips": [{"path": str(self.src), "start": 0, "end": 2}]}
        )
        self.assertEqual(ok.status, 200)
        body = await ok.json()
        self.assertEqual(
            set(body),
            {
                "model_version", "clips", "duration", "batches", "batched",
                "content_class", "content_bpp", "source_bytes", "final_bytes",
                "intermediate_bytes", "seconds", "unreadable_clips",
                "unreadable_reasons", "required_bytes", "disk_free_bytes", "degraded",
            },
        )
        self.assertEqual(body["clips"], 1)
        self.assertFalse(body["degraded"])
        self.assertEqual(body["unreadable_clips"], [])

        missing = await self._post(
            "/prod/budget",
            {"clips": [{"path": str(self.vids / "gone.mp4"), "start": 0, "end": 2}]},
        )
        self.assertEqual(missing.status, 200)
        broken = await missing.json()
        self.assertTrue(broken["degraded"])
        self.assertEqual(broken["unreadable_clips"], [1])
        self.assertIn("文件不存在或已经移入回收区", broken["unreadable_reasons"])

        invalid = await self._post("/prod/budget", {"clips": []})
        self.assertEqual(invalid.status, 400)


if __name__ == "__main__":
    unittest.main()
