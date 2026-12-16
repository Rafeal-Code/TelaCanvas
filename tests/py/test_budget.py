"""Round-7 成本预算单测：bpp 估算、字节化磁盘闸门、/prod/budget 只读契约。"""

import asyncio
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.media_cli import MediaCLI, VideoInfo
from backend.media_workspace import MediaWorkspace
from backend.render_planner import (
    ASSEMBLE_REENCODE_PER_SECOND,
    BUDGET_MODEL_VERSION,
    RenderPlanner,
    estimate_cost,
    measure_content_bpp,
    source_bytes_of,
)
from backend.server import CanvasHost
from backend.system_probe import GIB, SystemProbe

GIB_BYTES = 1024**3


def _clip(
    index: int = 0,
    *,
    end: float = 2.0,
    duration: float = 5.0,
    bytes_: float = 2_000_000,
    width: int = 1920,
    height: int = 1080,
    path: str | None = None,
) -> dict[str, object]:
    return {
        "path": path or f"/Tela/outputs/videos/c{index}.mp4",
        "start": 0.0,
        "end": end,
        "duration": duration,
        "bytes": bytes_,
        "width": width,
        "height": height,
        "fps": 24.0,
    }


def _clips(count: int, **kwargs) -> list[dict[str, object]]:
    return [_clip(i, **kwargs) for i in range(count)]


class EstimateCostPureTests(unittest.TestCase):
    def test_resolution_ratio_matches_measurements(self) -> None:
        base = estimate_cost(_clips(4), size=(1920, 1080))
        self.assertEqual(base["duration"], 8.0)
        for size, expected in (((1280, 720), 0.45), ((854, 480), 0.25), ((3840, 2160), 3.5)):
            got = estimate_cost(_clips(4), size=size)
            ratio = got["final_bytes"] / base["final_bytes"]
            self.assertLess(abs(ratio - expected) / expected, 0.2, (size, ratio))

    def test_crf_six_stops_halves_bytes(self) -> None:
        for crf in (12, 17, 20, 22, 26):
            heavy = estimate_cost(_clips(2), size=(1920, 1080), crf=crf)
            light = estimate_cost(_clips(2), size=(1920, 1080), crf=crf + 6)
            ratio = heavy["final_bytes"] / light["final_bytes"]
            self.assertLess(abs(ratio - 2.0) / 2.0, 0.25, (crf, ratio))

    def test_preset_only_trades_time_for_bytes(self) -> None:
        veryfast = estimate_cost(_clips(4), size=(1920, 1080))
        medium = estimate_cost(_clips(4), size=(1920, 1080), preset="medium")
        ultrafast = estimate_cost(_clips(4), size=(1920, 1080), preset="ultrafast")
        self.assertGreater(medium["seconds"], veryfast["seconds"] * 1.5)
        self.assertLess(medium["final_bytes"], veryfast["final_bytes"] * 1.2)
        self.assertGreater(ultrafast["final_bytes"], veryfast["final_bytes"] * 3)
        self.assertLess(ultrafast["seconds"], veryfast["seconds"])

    def test_batched_time_includes_assembly_floor(self) -> None:
        clips = _clips(40)
        single = estimate_cost(clips, size=(1920, 1080))
        batched = estimate_cost(clips, size=(1920, 1080), batched=True)
        self.assertEqual(batched["batches"], 3)
        self.assertTrue(batched["batched"])
        self.assertEqual(single["batches"], 1)
        self.assertFalse(single["batched"])
        self.assertGreater(batched["intermediate_bytes"], single["intermediate_bytes"])
        assemble_floor = batched["duration"] * ASSEMBLE_REENCODE_PER_SECOND
        self.assertGreaterEqual(batched["seconds"], assemble_floor + single["seconds"])
        self.assertGreaterEqual(batched["seconds"], single["seconds"] * 1.4)
        copied = estimate_cost(clips, size=(1920, 1080), batched=True, assemble="copy")
        self.assertLess(copied["seconds"], batched["seconds"])
        self.assertEqual(copied["final_bytes"], batched["final_bytes"])

    def test_batched_with_single_batch_is_not_batched(self) -> None:
        budget = estimate_cost(_clips(2), size=(1920, 1080), batched=True)
        self.assertEqual(budget["batches"], 1)
        self.assertFalse(budget["batched"])
        self.assertEqual(budget["intermediate_bytes"], 0)

    def test_content_classification_uses_source_bpp(self) -> None:
        self.assertAlmostEqual(measure_content_bpp(_clips(1, bytes_=1_000_000)), 0.03215, places=5)
        low = estimate_cost(_clips(1), size=(1920, 1080), content_bpp=0.004)
        ai = estimate_cost(_clips(1), size=(1920, 1080), content_bpp=0.019)
        heavy = estimate_cost(_clips(1), size=(1920, 1080), content_bpp=1.47)
        self.assertEqual(low["content_class"], "simple")
        self.assertEqual(ai["content_class"], "ai")
        self.assertEqual(heavy["content_class"], "complex")
        self.assertGreater(heavy["final_bytes"], ai["final_bytes"] * 5)
        self.assertLess(low["final_bytes"], ai["final_bytes"])
        self.assertEqual(ai["content_bpp"], 0.019)

    def test_source_bytes_dedupes_and_respects_trim(self) -> None:
        clips = [_clip(0, path="/a.mp4", end=2.5), _clip(1, path="/a.mp4", end=2.5)]
        self.assertEqual(source_bytes_of(clips, [2.5, 2.5]), 2_000_000)
        clips = [_clip(0, path="/a.mp4"), _clip(1, path="/b.mp4")]
        self.assertEqual(source_bytes_of(clips, [2.0, 2.0]), 1_600_000)

    def test_rejects_invalid_inputs_with_clear_errors(self) -> None:
        with self.assertRaisesRegex(ValueError, "一次合成 1–10000 段"):
            estimate_cost([], size=(1920, 1080))
        with self.assertRaisesRegex(ValueError, "第 1 段无效"):
            estimate_cost(["oops"], size=(1920, 1080))
        with self.assertRaisesRegex(ValueError, "分辨率无效"):
            estimate_cost(_clips(1), size=(0, 1080))
        with self.assertRaisesRegex(ValueError, "分辨率无效"):
            estimate_cost(_clips(1), size=(1920.0, 1080))
        with self.assertRaisesRegex(ValueError, "分辨率无效"):
            estimate_cost(_clips(1), size=(1920, 1080, 3))
        with self.assertRaisesRegex(ValueError, "未知 preset"):
            estimate_cost(_clips(1), size=(1920, 1080), preset="placebo")
        with self.assertRaisesRegex(ValueError, "CRF 无效"):
            estimate_cost(_clips(1), size=(1920, 1080), crf=99)
        with self.assertRaisesRegex(ValueError, "CRF 无效"):
            estimate_cost(_clips(1), size=(1920, 1080), crf=True)
        with self.assertRaisesRegex(ValueError, "未知汇编方式"):
            estimate_cost(_clips(1), size=(1920, 1080), batched=True, assemble="fast")
        with self.assertRaisesRegex(ValueError, "缺少目标分辨率"):
            estimate_cost([{"path": "x.mp4"}])
        with self.assertRaisesRegex(ValueError, "入出点超出片长"):
            estimate_cost([_clip(0, end=9.0)], size=(1920, 1080))
        with self.assertRaisesRegex(ValueError, "内容码率无效"):
            estimate_cost(_clips(1), size=(1920, 1080), content_bpp=0)

    def test_no_disk_or_ffmpeg_access(self) -> None:
        # 路径都不存在，纯函数仍给出估算：证明不 touch 磁盘、不调 ffmpeg
        budget = estimate_cost([_clip(0, path="/not/here.mp4")], size=(1920, 1080))
        self.assertGreater(budget["final_bytes"], 0)
        self.assertEqual(budget["model_version"], BUDGET_MODEL_VERSION)
        self.assertEqual(
            set(budget),
            {
                "model_version",
                "clips",
                "duration",
                "batches",
                "batched",
                "content_class",
                "content_bpp",
                "source_bytes",
                "final_bytes",
                "intermediate_bytes",
                "seconds",
            },
        )


class CountingCLI(MediaCLI):
    def __init__(self) -> None:
        super().__init__(which_fn=lambda name: None)
        self.probes: list[Path] = []
        self.calls: list[list[str]] = []

    def probe_video(self, path):
        self.probes.append(Path(path))
        name = Path(path).name
        if name.startswith("seg_") or name.startswith(".seg_"):
            return VideoInfo(4.0, True, 1920, 1080, 24.0, "yuv420p", 48000, 2)
        return VideoInfo(5.0, True, 1920, 1080, 24.0, "yuv420p", 48000, 2)

    def run_ffmpeg(self, args, timeout=3600.0):
        self.calls.append([str(a) for a in args])
        Path(args[-1]).write_bytes(b"mp4")
        return b""


class DiskGateTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        self.vids = self.tela / "outputs" / "videos"
        self.vids.mkdir(parents=True)
        self.ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela)

    def _sparse(self, name: str, size: int) -> Path:
        path = self.vids / name
        with path.open("wb") as handle:
            handle.truncate(size)
        return path

    def test_gate_counts_measured_source_bytes(self) -> None:
        big = self._sparse("big.mp4", 2 * GIB_BYTES)
        clips = [{"path": str(big), "start": 0, "end": 5}]
        planner = RenderPlanner(
            self.ws, CountingCLI(), free_bytes_fn=lambda _: 1_500 * 1024**2, available_bytes_fn=lambda: 64 * GIB
        )
        needed = planner._required_disk_bytes(clips)
        self.assertGreater(needed, 2 * GIB_BYTES)
        self.assertLess(needed, 3 * GIB_BYTES)
        with self.assertRaisesRegex(ValueError, r"磁盘不足，需要约 \d+\.\d GB"):
            planner.render(clips)

    def test_gate_keeps_minimum_floor(self) -> None:
        src = self._sparse("small.mp4", 1_000_000)
        clips = [{"path": str(src), "start": 0, "end": 2}]
        needed = RenderPlanner(
            self.ws, CountingCLI(), free_bytes_fn=lambda _: 8 * GIB, available_bytes_fn=lambda: 64 * GIB
        )._required_disk_bytes(clips)
        self.assertLess(needed, GIB_BYTES)
        planner = RenderPlanner(
            self.ws, CountingCLI(), free_bytes_fn=lambda _: 8 * GIB, available_bytes_fn=lambda: 64 * GIB
        )
        planner.render(clips)  # 1 GB 保底，8 GB 空闲盘放行
        with self.assertRaisesRegex(ValueError, r"磁盘不足，需要约 1\.0 GB"):
            RenderPlanner(
                self.ws, CountingCLI(), free_bytes_fn=lambda _: 512 * 1024**2, available_bytes_fn=lambda: 64 * GIB
            ).render(clips)

    def test_final_clip_missing_stops_before_first_batch(self) -> None:
        src = self._sparse("a.mp4", 1_000_000)
        cli = CountingCLI()
        planner = RenderPlanner(
            self.ws, cli, free_bytes_fn=lambda _: 8 * GIB, available_bytes_fn=lambda: 64 * GIB
        )
        clips = [{"path": str(src)} for _ in range(40)]
        clips[-1]["path"] = str(self.vids / "missing.mp4")
        with self.assertRaisesRegex(ValueError, "第 40 段.*文件不存在"):
            planner.render(clips)
        self.assertFalse(cli.calls)

    def test_first_budget_checks_parent_storage_without_creating_exports(self) -> None:
        src = self._sparse("a.mp4", 1_000_000)
        checked = []

        def free(folder):
            checked.append(folder)
            if not folder.is_dir():
                raise FileNotFoundError
            return 17 * GIB

        planner = RenderPlanner(self.ws, CountingCLI(), free_bytes_fn=free)
        budget = planner.estimate_budget({"clips": [{"path": str(src)}]})
        self.assertEqual(budget["disk_free_bytes"], 17 * GIB)
        self.assertEqual(checked[-1], self.ws.outputs_dir)
        self.assertFalse(self.ws.exports_dir.exists())

    def test_still_frame_is_not_a_movie_even_with_a_video_stream(self) -> None:
        src = self._sparse("still.png", 100)
        cli = MediaCLI()
        info = b'{"streams":[{"codec_type":"video","width":64,"height":64}],"format":{}}'
        planner = RenderPlanner(self.ws, cli)
        with mock.patch.object(cli, "exec_tool", return_value=info):
            clips = [{"path": str(src)}]
            budget = planner.estimate_budget({"clips": clips})
            self.assertEqual(budget["unreadable_clips"], [1])
            self.assertIn("时长", budget["unreadable_reasons"][0])
            with self.assertRaisesRegex(ValueError, "第 1 段.*时长"):
                planner.render(clips)

    def test_gate_reuses_probe_cache_during_render(self) -> None:
        src = self._sparse("a.mp4", 1_000_000)
        clips = [{"path": str(src), "start": 0, "end": 2} for _ in range(6)]
        cli = CountingCLI()
        planner = RenderPlanner(
            self.ws, cli, free_bytes_fn=lambda _: 8 * GIB, available_bytes_fn=lambda: 64 * GIB
        )
        planner.render(clips)
        # 闸门 6 段共用同一路径只 probe 一次，build_render_plan 命中缓存；再加成片 1 次
        self.assertEqual(len(cli.probes), 2)
        self.assertEqual(len(cli.calls), 1)


class BudgetRouteTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        self.vids = self.tela / "outputs" / "videos"
        self.vids.mkdir(parents=True)
        (self.here / "托管工作手册.md").write_text("手册", encoding="utf8")
        self.src = self.vids / "a.mp4"
        self.src.write_bytes(b"x" * 1_000_000)

        probe = SystemProbe(
            self.here,
            check_output_fn=lambda *a, **kw: b"",
            disk_usage_fn=lambda _: SimpleNamespace(free=40 * GIB),
            port_open_fn=lambda p: False,
            which_fn=lambda name: None,
        )
        self.cli = CountingCLI()
        ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=self.cli)
        planner = RenderPlanner(
            ws, self.cli, free_bytes_fn=probe.free_bytes, available_bytes_fn=lambda: 64 * GIB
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

    def _headers(self) -> dict[str, str]:
        return {"Origin": self.origin, "Content-Type": "application/json"}

    def _clips(self, count: int = 2) -> list[dict[str, object]]:
        return [{"path": str(self.src), "start": 0, "end": 2} for _ in range(count)]

    async def test_budget_route_returns_estimate(self) -> None:
        resp = await self.client.post(
            "/prod/budget", json={"clips": self._clips()}, headers=self._headers()
        )
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertEqual(body["model_version"], BUDGET_MODEL_VERSION)
        self.assertEqual(body["clips"], 2)
        self.assertEqual(body["duration"], 4.0)
        self.assertEqual(body["batches"], 1)
        self.assertFalse(body["batched"])
        self.assertFalse(body["degraded"])
        self.assertGreater(body["final_bytes"], 0)
        self.assertEqual(body["intermediate_bytes"], 0)
        self.assertGreater(body["seconds"], 0)
        self.assertEqual(body["disk_free_bytes"], 40 * GIB)
        self.assertEqual(body["required_bytes"], GIB_BYTES)
        self.assertEqual(body["unreadable_clips"], [])
        self.assertEqual(len(self.cli.probes), 1)
        self.assertEqual(self.cli.calls, [])
        self.assertIn(body["content_class"], ("simple", "ai", "complex"))
        # clips 里的源片实测数据（1 MB / 5 s / 1080p）被用上
        self.assertAlmostEqual(body["content_bpp"], 0.03215, places=4)

    async def test_budget_route_marks_batched_and_honours_overrides(self) -> None:
        resp = await self.client.post(
            "/prod/budget",
            json={"clips": self._clips(40), "crf": 28, "preset": "medium", "size": [1280, 720]},
            headers=self._headers(),
        )
        body = await resp.json()
        self.assertEqual(resp.status, 200)
        self.assertTrue(body["batched"])
        self.assertEqual(body["batches"], 3)
        self.assertGreater(body["intermediate_bytes"], 0)
        base = await (
            await self.client.post(
                "/prod/budget", json={"clips": self._clips(40)}, headers=self._headers()
            )
        ).json()
        self.assertLess(body["final_bytes"], base["final_bytes"])
        self.assertGreater(body["seconds"], base["seconds"])

    async def test_budget_route_rejects_bad_requests(self) -> None:
        cases = (
            ({"clips": []}, "一次合成"),
            ({}, "一次合成"),
            ({"clips": [{"path": ""}]}, "缺少视频路径"),
            ({"clips": self._clips(1), "preset": "placebo"}, "未知 preset"),
            ({"clips": self._clips(1), "size": [0, 0]}, "分辨率无效"),
            ({"clips": self._clips(1), "crf": 99}, "CRF 无效"),
        )
        for payload, needle in cases:
            resp = await self.client.post("/prod/budget", json=payload, headers=self._headers())
            self.assertEqual(resp.status, 400, payload)
            self.assertIn(needle, (await resp.json())["detail"])

    async def test_budget_route_degrades_when_probe_fails(self) -> None:
        missing = self.vids / "gone.mp4"
        resp = await self.client.post(
            "/prod/budget",
            json={"clips": [{"path": str(missing), "start": 0, "end": 2}]},
            headers=self._headers(),
        )
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertTrue(body["degraded"])
        self.assertEqual(body["unreadable_clips"], [1])
        self.assertEqual(body["clips"], 1)
        self.assertEqual(body["content_bpp"], None)
        self.assertGreater(body["final_bytes"], 0)

    async def test_missing_long_clip_reports_file_error_before_assumed_duration(self) -> None:
        clips = [
            {"path": str(self.src)},
            {"path": str(self.vids / "missing.mp4"), "start": 9},
            {"path": str(self.root / "other.mp4")},
        ]
        resp = await self.client.post("/prod/budget", json={"clips": clips}, headers=self._headers())
        body = await resp.json()
        self.assertEqual(resp.status, 200, body)
        self.assertTrue(body["degraded"])
        self.assertEqual(body["unreadable_clips"], [2, 3])
        self.assertIn("文件不存在", body["unreadable_reasons"][0])
        self.assertIn("生成目录", body["unreadable_reasons"][1])
        self.assertEqual(len(self.cli.probes), 1)
        self.assertFalse(self.cli.calls)

    async def test_capabilities_contract_unchanged(self) -> None:
        resp = await self.client.get("/prod/capabilities")
        self.assertEqual(resp.status, 200)
        self.assertEqual(await resp.json(), {"story_refs": True, "busy": False})
        # 只读预算不占创作闸门
        gate = self.host.studio.ai_gate
        await gate.acquire()
        try:
            ok = await self.client.post(
                "/prod/budget", json={"clips": self._clips()}, headers=self._headers()
            )
            self.assertEqual(ok.status, 200)
        finally:
            gate.release()


if __name__ == "__main__":
    unittest.main()
