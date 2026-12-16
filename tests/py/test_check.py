"""Round-8 成片缺陷自检单测：四个解析器、黑场抑制、接缝对账、/prod/check 契约。"""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from aiohttp.test_utils import TestClient, TestServer

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.defect_inspector import (
    CHECK_NAMES,
    CHECK_VERSION,
    DefectInspector,
    parse_blackdetect,
    parse_ebur128,
    parse_freezedetect,
    parse_silencedetect,
)
from backend.media_cli import MediaCLI, VideoInfo
from backend.media_workspace import MediaWorkspace
from backend.render_planner import RenderPlanner
from backend.server import CanvasHost
from backend.system_probe import GIB, SystemProbe

BLACK_STDERR = (
    "[blackdetect @ 0x55f0] black_start:3.041667 black_end:3.541667 black_duration:0.5\n"
)
FREEZE_STDERR = (
    "[freezedetect @ 0x55f0] lavfi.freezedetect.freeze_start: 3.041667\n"
    "[freezedetect @ 0x55f0] lavfi.freezedetect.freeze_duration: 0.5\n"
    "[freezedetect @ 0x55f0] lavfi.freezedetect.freeze_end: 3.541667\n"
    "[freezedetect @ 0x55f0] lavfi.freezedetect.freeze_start: 6.541667\n"
    "[freezedetect @ 0x55f0] lavfi.freezedetect.freeze_duration: 1.5\n"
    "[freezedetect @ 0x55f0] lavfi.freezedetect.freeze_end: 8.041667\n"
)
SILENCE_STDERR = (
    "[silencedetect @ 0x55f0] silence_start: 3.029333\n"
    "[silencedetect @ 0x55f0] silence_end: 3.521000 | silence_duration: 0.491667\n"
)
EBUR128_STDERR = (
    "[Parsed_ebur128_0 @ 0x55f0] t: 10.999979  TARGET:-23 LUFS    M: -21.8 S: -21.8"
    "     I: -21.0 LUFS       LRA:   9.9 LU  FTPK: -18.0 dBFS  TPK: -16.3 dBFS\n"
    "[Parsed_ebur128_0 @ 0x55f0] Summary:\n\n"
    "  Integrated loudness:\n"
    "    I:         -21.9 LUFS\n"
    "    Threshold: -31.9 LUFS\n\n"
    "  Loudness range:\n"
    "    LRA:         3.0 LU\n"
    "    Threshold: -42.6 LUFS\n"
    "    LRA low:   -24.8 LUFS\n"
    "    LRA high:  -21.8 LUFS\n\n"
    "  True peak:\n"
    "    Peak:      -16.3 dBFS\n"
)


class ParserTests(unittest.TestCase):
    def test_blackdetect_multi_segment_and_zero_start(self) -> None:
        raw = (
            "[blackdetect @ 0x1] black_start:0 black_end:0.5 black_duration:0.5\n"
            "[blackdetect @ 0x1] black_start:3.041667 black_end:3.541667"
            " black_duration:0.5\n"
        )
        spans = parse_blackdetect(raw)
        self.assertEqual(len(spans), 2)
        self.assertEqual(spans[0], {"start": 0.0, "end": 0.5, "duration": 0.5})
        self.assertEqual(spans[1]["start"], 3.042)
        self.assertEqual(spans[1]["end"], 3.542)

    def test_blackdetect_drops_unterminated_and_ignores_noise(self) -> None:
        self.assertEqual(parse_blackdetect("[blackdetect @ 0x1] black_start:2.0"), [])
        self.assertEqual(parse_blackdetect("no detector output"), [])
        self.assertEqual(parse_blackdetect(b""), [])

    def test_freezedetect_orders_end_inferred(self) -> None:
        spans = parse_freezedetect(FREEZE_STDERR)
        self.assertEqual(len(spans), 2)
        self.assertEqual(spans[0], {"start": 3.042, "end": 3.542, "duration": 0.5})
        self.assertEqual(spans[1], {"start": 6.542, "end": 8.042, "duration": 1.5})
        # 只有 start + duration（EOF 未打 end）时由 duration 推 end
        partial = (
            "[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 9.0\n"
            "[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 1.25\n"
        )
        self.assertEqual(
            parse_freezedetect(partial),
            [{"start": 9.0, "end": 10.25, "duration": 1.25}],
        )
        # 混排：duration 先于 start 时归到上一段
        mixed = (
            "lavfi.freezedetect.freeze_start: 1.0\n"
            "lavfi.freezedetect.freeze_end: 2.0\n"
            "lavfi.freezedetect.freeze_duration: 1.0\n"
        )
        self.assertEqual(
            parse_freezedetect(mixed), [{"start": 1.0, "end": 2.0, "duration": 1.0}]
        )

    def test_silencedetect_zero_start_and_open_tail(self) -> None:
        raw = (
            "[silencedetect @ 0x1] silence_start: 0\n"
            "[silencedetect @ 0x1] silence_end: 0.5 | silence_duration: 0.5\n"
            "[silencedetect @ 0x1] silence_start: 9.2\n"
        )
        spans = parse_silencedetect(raw)
        self.assertEqual(len(spans), 2)
        self.assertEqual(spans[0]["start"], 0.0)
        self.assertEqual(spans[0]["end"], 0.5)
        self.assertFalse(spans[0]["open"])
        self.assertIsNone(spans[1]["end"])
        self.assertIsNone(spans[1]["duration"])
        self.assertTrue(spans[1]["open"])

    def test_ebur128_summary_only(self) -> None:
        stats = parse_ebur128(EBUR128_STDERR)
        self.assertEqual(stats["i"], -21.9)
        self.assertEqual(stats["lra"], 3.0)
        self.assertEqual(stats["true_peak"], -16.3)

    def test_ebur128_missing_fields_and_inf(self) -> None:
        self.assertEqual(
            parse_ebur128("  Integrated loudness:\n    I:  -inf LUFS\n"),
            {"i": None, "lra": None, "true_peak": None},
        )
        self.assertEqual(parse_ebur128(""), {"i": None, "lra": None, "true_peak": None})


class ScriptedCLI(MediaCLI):
    """脚本化 CLI：四大检测走 exec_capture，帧数/哈希/探针直接给数。"""

    def __init__(
        self,
        *,
        duration: float = 11.0,
        has_audio: bool = True,
        video_duration: float | None = None,
        audio_duration: float | None = None,
    ) -> None:
        super().__init__(which_fn=lambda name: None)
        self.duration = duration
        self.has_audio = has_audio
        self.video_duration = duration if video_duration is None else video_duration
        self.audio_duration = duration if audio_duration is None else audio_duration
        self.black_text = BLACK_STDERR
        self.freeze_text = FREEZE_STDERR
        self.silence_text = SILENCE_STDERR
        self.loudness_text = EBUR128_STDERR
        self.frames_count = 264
        self.hash_result: dict[str, object] = {
            "sampled": 22,
            "step": 0.5,
            "min_hash": 1,
            "min_mad": 0.4,
            "duplicate_pairs": 1,
            "frozen": True,
        }
        self.timeouts: set[str] = set()
        self.calls: list[str] = []
        self.probe_error: Exception | None = None

    def probe_video(self, path):
        if self.probe_error is not None:
            raise self.probe_error
        return VideoInfo(
            self.duration,
            self.has_audio,
            640,
            360,
            24.0,
            "yuv420p",
            48000,
            2,
            video_duration=self.video_duration,
            audio_duration=self.audio_duration,
        )

    def exec_capture(self, args, timeout=60.0):
        text = " ".join(str(a) for a in args)
        self.calls.append(text)
        if "scale=320:-2" in text:
            if "hash" in self.timeouts:
                raise subprocess.TimeoutExpired(cmd=text, timeout=timeout)
            from PIL import Image
            out_dir = Path(str(args[-1])).parent
            for idx in range(1, 3):
                Image.new("RGB", (32, 32), (10, 10, 10)).save(out_dir / f"f_{idx:04d}.png")
            return 0, b"", b""
        table = {
            "blackdetect": ("black", self.black_text),
            "freezedetect": ("freeze", self.freeze_text),
            "silencedetect": ("silence", self.silence_text),
            "ebur128": ("loudness", self.loudness_text),
        }
        for needle, (name, payload) in table.items():
            if needle in text:
                if name in self.timeouts:
                    raise subprocess.TimeoutExpired(cmd=text, timeout=timeout)
                return 0, b"", payload.encode()
        raise AssertionError(f"未预期的命令：{text}")

    def count_frames(self, path, timeout=600.0):
        if "frames" in self.timeouts:
            raise subprocess.TimeoutExpired(cmd="ffprobe", timeout=timeout)
        return self.frames_count


class ScanDefectTests(unittest.TestCase):
    def scan(self, cli: ScriptedCLI, **kwargs) -> dict[str, object]:
        options = {"checks": CHECK_NAMES, "expect": {"cuts": [3.042, 6.5, 8.0], "duration": 11.0}}
        options.update(kwargs)
        return DefectInspector(cli).scan_defects(Path("/Tela/outputs/edits/cut_abc.mp4"), **options)

    def test_black_and_freeze_with_suppression(self) -> None:
        body = self.scan(ScriptedCLI())
        self.assertEqual(body["version"], CHECK_VERSION)
        self.assertEqual(body["checks"]["black"]["count"], 1)
        self.assertFalse(body["checks"]["black"]["ok"])
        # 纯黑段同时被 freezedetect 命中 → 抑制后只剩设计中的 6.54–8.04
        self.assertEqual(body["checks"]["freeze"]["count"], 1)
        self.assertEqual(body["checks"]["freeze"]["suppressed"], 1)
        codes = [item["code"] for item in body["defects"]]
        self.assertEqual(codes.count("freeze"), 1, codes)
        freeze = next(item for item in body["defects"] if item["code"] == "freeze")
        self.assertEqual(freeze["start"], 6.542)
        self.assertEqual(freeze["end"], 8.042)
        self.assertIn("1.500", freeze["detail"])

    def test_frames_short_by_one_segment(self) -> None:
        cli = ScriptedCLI()
        cli.frames_count = 240
        body = self.scan(cli)
        self.assertEqual(body["frames"], 240)
        self.assertEqual(body["checks"]["frames"], {"ok": False, "got": 240, "want": 264})
        defect = next(item for item in body["defects"] if item["code"] == "frames")
        self.assertIn("少 1 段", defect["detail"])
        self.assertEqual(defect["severity"], "error")

    def test_frames_without_expect_reports_only(self) -> None:
        cli = ScriptedCLI()
        body = DefectInspector(cli).scan_defects(Path("/Tela/outputs/edits/a.mp4"), checks=("frames",))
        self.assertEqual(body["frames"], 264)
        self.assertIsNone(body["checks"]["frames"]["ok"])
        self.assertIsNone(body["checks"]["frames"]["want"])
        self.assertEqual(body["defects"], [])

    def test_seam_reconciliation_missing_and_extra(self) -> None:
        body = self.scan(ScriptedCLI())
        seam = body["expect"]
        self.assertEqual(seam["cuts_checked"], 3)
        # 3.042 命中 3.029 的静音窗；6.5 / 8.0 附近没有静音窗 → 只进 cuts_extra
        self.assertEqual(seam["cuts_missing"], [])
        self.assertEqual(seam["cuts_extra"], [6.5, 8.0])
        silence = next(item for item in body["defects"] if item["code"] == "silence")
        self.assertEqual(silence["severity"], "info")
        self.assertIn("接缝处静音", silence["detail"])

    def test_seam_cuts_missing_when_silence_without_expectation(self) -> None:
        cli = ScriptedCLI()
        cli.silence_text = SILENCE_STDERR + (
            "[silencedetect @ 0x1] silence_start: 9.400000\n"
            "[silencedetect @ 0x1] silence_end: 10.600000 | silence_duration: 1.2\n"
        )
        body = self.scan(cli, expect={"cuts": [3.042], "duration": 11.0})
        self.assertEqual(body["expect"]["cuts_missing"], [9.4])
        self.assertEqual(body["expect"]["cuts_extra"], [])

    def test_empty_segment_flagged(self) -> None:
        cli = ScriptedCLI()
        cli.silence_text = (
            "[silencedetect @ 0x1] silence_start: 0\n"
            "[silencedetect @ 0x1] silence_end: 3.400000 | silence_duration: 3.4\n"
        )
        body = self.scan(cli, expect={"cuts": [3.0], "duration": 8.0})
        empty = next(item for item in body["defects"] if item["code"] == "empty_segment")
        self.assertEqual(empty["severity"], "error")
        self.assertEqual((empty["start"], empty["end"]), (0.0, 3.0))

    def test_loudness_reported_but_not_gating(self) -> None:
        body = self.scan(ScriptedCLI())
        loudness = body["checks"]["loudness"]
        self.assertIsNone(loudness["ok"])
        self.assertEqual(loudness["i"], -21.9)
        self.assertEqual(loudness["lra"], 3.0)
        self.assertEqual(loudness["true_peak"], -16.3)
        self.assertIsNone(loudness["target"])
        self.assertNotIn("loudness", [item["code"] for item in body["defects"]])

    def test_sync_threshold(self) -> None:
        ok = self.scan(ScriptedCLI(audio_duration=11.034))
        self.assertTrue(ok["checks"]["sync"]["ok"])
        self.assertEqual(ok["checks"]["sync"]["delta_ms"], 34.0)
        self.assertNotIn("sync", [item["code"] for item in ok["defects"]])
        bad = self.scan(ScriptedCLI(audio_duration=11.12))
        self.assertFalse(bad["checks"]["sync"]["ok"])
        self.assertEqual(bad["checks"]["sync"]["delta_ms"], 120.0)
        self.assertIn("sync", [item["code"] for item in bad["defects"]])

    def test_audio_less_clip_marks_audio_checks_null(self) -> None:
        body = self.scan(ScriptedCLI(has_audio=False, video_duration=11.0, audio_duration=0.0))
        self.assertIsNone(body["checks"]["silence"]["ok"])
        self.assertIsNone(body["checks"]["loudness"]["ok"])
        self.assertIsNone(body["checks"]["sync"]["ok"])
        self.assertEqual(body["checks"]["sync"]["detail"], "流时长不可用")

    def test_single_item_timeout_keeps_other_checks(self) -> None:
        cli = ScriptedCLI()
        cli.timeouts.add("freeze")
        body = self.scan(cli)
        self.assertEqual(body["checks"]["freeze"], {"ok": None, "detail": "超时"})
        self.assertTrue(body["checks"]["black"]["ok"] is False)  # 黑场照常报
        self.assertTrue(body["checks"]["frames"]["ok"])
        self.assertNotIn("freeze", [item["code"] for item in body["defects"]])

    def test_probe_failure_returns_structured_body(self) -> None:
        cli = ScriptedCLI()
        cli.probe_error = ValueError("处理失败 invalid data")
        body = self.scan(cli)
        self.assertIsNone(body["probe"])
        self.assertFalse(body["checks"]["probe"]["ok"])
        self.assertIn("invalid data", body["checks"]["probe"]["detail"])
        self.assertEqual(body["defects"], [])
        self.assertIn("elapsed", body)

    def test_hash_cross_check_disagreement(self) -> None:
        cli = ScriptedCLI()
        cli.freeze_text = ""
        body = self.scan(cli, checks=("freeze", "hash"))
        self.assertIsNone(body["checks"]["hash"]["ok"])
        self.assertEqual(body["checks"]["hash"]["sampled"], 2)
        self.assertIn("待复核", body["checks"]["hash"]["detail"])
        self.assertEqual([item["code"] for item in body["defects"]], [])

    def test_hash_probe_cleans_temp_dir(self) -> None:
        created: list[Path] = []
        real_mkdtemp = tempfile.mkdtemp

        def fake_mkdtemp(*args, **kwargs):
            path = Path(real_mkdtemp(*args, **kwargs))
            created.append(path)
            return str(path)

        cli = MediaCLI(which_fn=lambda name: None)
        with mock.patch("backend.defect_inspector.tempfile.mkdtemp", side_effect=fake_mkdtemp), mock.patch.object(
            MediaCLI,
            "exec_capture",
            return_value=(1, b"", b"boom"),
        ):
            with self.assertRaisesRegex(ValueError, "处理失败"):
                DefectInspector(cli).hash_probe("/Tela/outputs/edits/a.mp4")
        self.assertEqual(len(created), 1)
        self.assertFalse(created[0].exists())


class CheckRouteTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        self.vids = self.tela / "outputs" / "videos"
        self.edits = self.tela / "outputs" / "edits"
        self.vids.mkdir(parents=True)
        self.edits.mkdir(parents=True)
        (self.here / "托管工作手册.md").write_text("手册", encoding="utf8")
        self.src = self.edits / "cut_abc123.mp4"
        self.src.write_bytes(b"mp4")

        probe = SystemProbe(
            self.here,
            check_output_fn=lambda *a, **kw: b"",
            disk_usage_fn=lambda _: SimpleNamespace(free=40 * GIB),
            port_open_fn=lambda p: False,
            which_fn=lambda name: None,
        )
        self.cli = ScriptedCLI()
        ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=self.cli)
        planner = RenderPlanner(ws, self.cli, free_bytes_fn=probe.free_bytes)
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

    def _payload(self, **overrides) -> dict[str, object]:
        payload: dict[str, object] = {
            "path": str(self.src),
            "expect": {"cuts": [3.042, 6.5, 8.0], "fps": 24, "duration": 11.0},
        }
        payload.update(overrides)
        return payload

    async def test_check_route_returns_v1_contract(self) -> None:
        resp = await self.client.post("/prod/check", json=self._payload(), headers=self._headers())
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertEqual(
            set(body), {"path", "version", "elapsed", "probe", "frames", "defects", "checks", "expect"}
        )
        self.assertEqual(body["version"], CHECK_VERSION)
        self.assertEqual(body["path"], str(self.src))
        self.assertEqual(body["probe"]["width"], 640)
        self.assertTrue(body["probe"]["has_audio"])
        self.assertEqual(body["frames"], 264)
        self.assertEqual(set(body["checks"]), set(CHECK_NAMES))
        self.assertEqual(body["expect"]["cuts_checked"], 3)
        self.assertGreaterEqual(body["elapsed"], 0.0)

    async def test_check_route_rejects_bad_requests(self) -> None:
        cases = (
            ({"path": "/etc/passwd"}, "只支持生成目录内的成品"),
            ({"path": str(self.vids / "gone.mp4")}, "文件不存在"),
            ({"path": str(self.src), "checks": ["bogus"]}, "未知检查项：bogus"),
            ({"path": str(self.src), "checks": []}, "检查项必须为非空数组"),
            (
                {"path": str(self.src), "expect": {"cuts": [4.0, 2.0]}},
                "预期切点必须递增",
            ),
            (
                {"path": str(self.src), "expect": {"cuts": [3.0, 3.0]}},
                "预期切点必须递增",
            ),
            ({"path": str(self.src), "expect": [1, 2]}, "expect 必须为 JSON 对象"),
        )
        for payload, needle in cases:
            resp = await self.client.post("/prod/check", json=payload, headers=self._headers())
            self.assertEqual(resp.status, 400, payload)
            self.assertIn(needle, (await resp.json())["detail"])

    async def test_check_route_item_timeout_is_200(self) -> None:
        self.cli.timeouts.add("frames")
        resp = await self.client.post("/prod/check", json=self._payload(), headers=self._headers())
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertEqual(body["checks"]["frames"], {"ok": None, "detail": "超时"})
        self.assertFalse(body["checks"]["black"]["ok"])

    async def test_check_route_probe_failure_is_200(self) -> None:
        self.cli.probe_error = ValueError("处理失败 无法解码")
        resp = await self.client.post("/prod/check", json=self._payload(), headers=self._headers())
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertFalse(body["checks"]["probe"]["ok"])
        self.assertIsNone(body["probe"])

    async def test_check_route_not_blocked_by_ai_gate(self) -> None:
        gate = self.host.work_gate.ai
        await gate.acquire()
        try:
            resp = await self.client.post(
                "/prod/check", json=self._payload(), headers=self._headers()
            )
            self.assertEqual(resp.status, 200)
            self.assertEqual((await resp.json())["version"], CHECK_VERSION)
        finally:
            gate.release()

    async def test_capabilities_and_render_contract_unchanged(self) -> None:
        resp = await self.client.get("/prod/capabilities")
        self.assertEqual(await resp.json(), {"story_refs": True, "busy": False})
        missing = await self.client.post(
            "/prod/render", json={}, headers=self._headers()
        )
        self.assertEqual(missing.status, 400)


if __name__ == "__main__":
    unittest.main()
