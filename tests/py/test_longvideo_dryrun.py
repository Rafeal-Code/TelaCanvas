import contextlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.llm_deepseek import DeepSeekClient, DeepSeekConfig
from scripts.longvideo_dryrun import (
    LONG_FORM_SECONDS,
    MOCK_MODEL,
    SHOT_COUNT,
    main,
    plan_shots,
    run_dry_run,
)
from backend.media_cli import AudioInfo, MediaCLI, VideoInfo
from backend.media_production import MediaProduction
from backend.media_workspace import MediaWorkspace
from backend.render_planner import RenderPlanner

GIB = 1024**3
SCRIPT = "\n".join(f"镜头 {i} ｜ 第 {i} 个动作描述。" for i in range(1, 9))


class DryRunFakeCLI(MediaCLI):
    """只记录编排、按参数落占位字节，不调用 ffmpeg/ffprobe。"""

    def __init__(self) -> None:
        super().__init__(which_fn=lambda name: None)
        self.calls: list[list[str]] = []
        self._durations: dict[str, float] = {}

    @staticmethod
    def _key(path) -> str:
        # 渲染/混音先写 ".name" 临时文件再 rename，用去掉点号的文件名做键。
        return Path(path).name.lstrip(".")

    @staticmethod
    def _duration_of(cmd: list[str]) -> float:
        if "-filter_complex" in cmd:
            graph = cmd[cmd.index("-filter_complex") + 1]
            pairs = re.findall(r"atrim=(?:duration=([\d.]+)|[\d.]+:([\d.]+))", graph)
            spans = [float(a or b) for a, b in pairs]
            if spans:
                return round(sum(spans), 3)
        if "-t" in cmd:
            try:
                return float(cmd[cmd.index("-t") + 1])
            except (IndexError, ValueError):
                pass
        return 22.5

    def run_ffmpeg(self, args, timeout=3600.0):
        cmd = [str(a) for a in args]
        self.calls.append(cmd)
        self._durations[self._key(cmd[-1])] = self._duration_of(cmd)
        Path(cmd[-1]).write_bytes(b"fake-media")
        return b""

    def probe_video(self, path):
        duration = self._durations.get(self._key(path), 22.5)
        return VideoInfo(
            duration=duration,
            has_audio=True,
            width=640,
            height=360,
            fps=24.0,
            pix_fmt="yuv420p",
            sample_rate=48000,
            channels=2,
        )

    def probe_audio(self, path):
        return AudioInfo(duration=1.2, sample_rate=48000, channels=2, codec="pcm_s16le")

    def concat_filters(self) -> list[str]:
        found = []
        for cmd in self.calls:
            if "-filter_complex" in cmd:
                graph = cmd[cmd.index("-filter_complex") + 1]
                if "concat=n=" in graph:
                    found.append(graph)
        return found


class LongFormDryRunTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "host"
        self.here.mkdir()
        self.out = self.root / "out"
        self.out.mkdir()
        self.cli = DryRunFakeCLI()
        self.ws = MediaWorkspace(self.here, self.root, tela_dir=self.root / "Tela", cli=self.cli)
        self.production = MediaProduction(self.ws, self.cli)
        self.planner = RenderPlanner(
            self.ws, self.cli, free_bytes_fn=lambda _: 8 * GIB, available_bytes_fn=lambda: 64 * GIB
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _run(self, **kwargs):
        return run_dry_run(
            out_dir=self.out,
            workspace=self.ws,
            cli=self.cli,
            production=self.production,
            planner=self.planner,
            **kwargs,
        )

    def test_plan_shots_covers_three_minutes(self) -> None:
        shots = plan_shots(SCRIPT)
        self.assertEqual(len(shots), SHOT_COUNT)
        self.assertAlmostEqual(sum(shot.duration for shot in shots), LONG_FORM_SECONDS, places=5)
        self.assertAlmostEqual(shots[0].duration, 22.5, places=5)
        self.assertEqual([shot.index for shot in shots], list(range(1, 9)))
        self.assertEqual(shots[1].start, 22.5)
        self.assertEqual(shots[7].prompt.split("｜", 1)[1], "第 8 个动作描述。")

    def test_plan_shots_rejects_bad_arguments(self) -> None:
        with self.assertRaises(ValueError):
            plan_shots(SCRIPT, shots=0)
        with self.assertRaises(ValueError):
            plan_shots(SCRIPT, seconds=-1)

    def test_dry_run_builds_shots_tasks_and_exports(self) -> None:
        report = self._run(script=SCRIPT)
        self.assertEqual(report["version"], 1)
        self.assertTrue(report["dry_run"])
        self.assertEqual(report["modes"], {"llm": "mock", "generation": "mock"})
        self.assertEqual(len(report["shots"]), 8)

        generators = [t for t in report["tasks"] if t["kind"] == "generate"]
        self.assertEqual(len(generators), 8)
        for task in generators:
            self.assertEqual(task["status"], "succeeded")
            self.assertEqual(task["model"], MOCK_MODEL)
            self.assertTrue(task["mock"])
            self.assertTrue(Path(task["path"]).is_file())
        kinds = [t["kind"] for t in report["tasks"]]
        self.assertEqual(kinds.count("render"), 1)
        self.assertEqual(kinds.count("subtitle"), 1)
        self.assertEqual(kinds.count("mix"), 1)

        self.assertEqual(len(self.cli.concat_filters()), 1)
        self.assertIn("concat=n=8:v=1:a=1[v][a]", self.cli.concat_filters()[0])

        mix_calls = [cmd for cmd in self.cli.calls if "loudnorm" in " ".join(cmd)]
        self.assertEqual(len(mix_calls), 1)
        mix_graph = mix_calls[0][mix_calls[0].index("-filter_complex") + 1]
        self.assertIn("apad=whole_dur=180.000", mix_graph)
        self.assertIn("atrim=0:180.000", mix_graph)
        self.assertIn("-map", mix_calls[0])
        self.assertIn("mov_text", mix_calls[0])

        artifacts = report["artifacts"]
        for key in ("cut", "final", "subtitle"):
            self.assertTrue(Path(artifacts[key]).is_file(), key)
        self.assertTrue(artifacts["final_url"].startswith("/prod/movie/剪辑成片/"))
        self.assertEqual(len(artifacts["clips"]), 8)
        self.assertEqual(len(artifacts["narration"]), 8)

        subtitle = Path(artifacts["subtitle"]).read_text(encoding="utf8")
        self.assertIn("00:00:00,000 --> 00:00:22,500", subtitle)
        self.assertIn("8. 第 8 个动作描述。", subtitle)

        self.assertEqual(report["duration"]["expected"], 180.0)
        self.assertTrue(report["duration"]["ok"])

        for name in ("dryrun.json", "shots.json", "tasks.json"):
            self.assertTrue((self.out / name).is_file(), name)
        saved = json.loads((self.out / "dryrun.json").read_text(encoding="utf8"))
        self.assertEqual(saved["artifacts"]["final"], artifacts["final"])

    def test_mock_pipeline_never_reads_api_key(self) -> None:
        key = "sk-should-never-be-written-0001"
        report = self._run(
            script=SCRIPT,
            llm=DeepSeekClient(DeepSeekConfig(api_key=key)),
        )
        self.assertEqual(report["llm"]["mode"], "mock")
        self.assertTrue(report["llm"]["key_present"])
        dumped = "".join(
            (self.out / name).read_text(encoding="utf8")
            for name in ("dryrun.json", "shots.json", "tasks.json")
        )
        self.assertNotIn(key, dumped)
        self.assertNotIn(key, json.dumps(report, ensure_ascii=False))

    def test_dry_run_reuses_existing_clips(self) -> None:
        first = self._run(script=SCRIPT)
        calls_after_first = len(self.cli.calls)
        second = self._run(script=SCRIPT)
        self.assertLess(len(self.cli.calls), calls_after_first * 2)
        self.assertTrue(all(task["reused"] for task in second["tasks"] if task["kind"] == "generate"))
        for task in first["tasks"]:
            if task["kind"] == "generate":
                self.assertFalse(task["reused"])

    def test_invalid_size_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self._run(script=SCRIPT, size=(641, 360))

    def test_main_requires_key_for_live(self) -> None:
        stderr = io.StringIO()
        with mock.patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}, clear=False):
            with contextlib.redirect_stderr(stderr):
                code = main(
                    ["--live", "--out", str(self.out / "live"), "--shots", "2", "--seconds", "4"]
                )
        self.assertEqual(code, 2)
        self.assertIn("DEEPSEEK_API_KEY", stderr.getvalue())
        self.assertFalse((self.out / "live" / "Tela" / "outputs" / "edits").exists())

    def test_main_mock_mode_succeeds(self) -> None:
        stdout = io.StringIO()
        cli = DryRunFakeCLI()
        with mock.patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}, clear=False):
            with contextlib.redirect_stdout(stdout):
                code = main(
                    [
                        "--out",
                        str(self.out / "mock-run"),
                        "--shots",
                        "2",
                        "--seconds",
                        "4",
                        "--size",
                        "160x90",
                    ],
                    cli=cli,
                )
        self.assertEqual(code, 0, stdout.getvalue())
        self.assertIn("LLM 模式：mock", stdout.getvalue())
        # 注入 FakeCLI 后该用例不依赖本机 ffmpeg，也不产生真实编码。
        self.assertGreaterEqual(len(cli.calls), 4)
        self.assertTrue((self.out / "mock-run" / "dryrun.json").is_file())

    def test_atomic_write_via_ignores_stale_dotfile_and_preserves_suffix(self) -> None:
        from backend.atomic_io import atomic_write_via

        dest = self.out / "shot-01.mp4"
        dest.with_name("." + dest.name).write_bytes(b"stale")
        seen_suffix = []

        def produce(tmp: Path) -> None:
            seen_suffix.append(tmp.suffix)
            self.assertFalse(tmp.exists())
            tmp.write_bytes(b"fresh")

        atomic_write_via(dest, produce)
        self.assertEqual(seen_suffix, [".mp4"])
        self.assertEqual(dest.read_bytes(), b"fresh")


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "需要本机 ffmpeg/ffprobe")
class LongFormDryRunFfmpegTests(unittest.TestCase):
    """小样真跑：真实 ffmpeg 合成、渲染、混音与字幕封装。"""

    def test_real_ffmpeg_smoke(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw)
            here = root / "host"
            here.mkdir()
            cli = MediaCLI()
            ws = MediaWorkspace(here, root, tela_dir=root / "Tela", cli=cli)
            report = run_dry_run(
                out_dir=root / "out",
                workspace=ws,
                cli=cli,
                script="镜头 1 ｜ 开始。\n镜头 2 ｜ 结束。",
                shots=2,
                seconds=2.0,
                size=(64, 36),
                production=MediaProduction(ws, cli),
                planner=RenderPlanner(ws, cli, free_bytes_fn=lambda _: 8 * GIB),
            )
            final = Path(report["artifacts"]["final"])
            self.assertTrue(final.is_file())
            info = cli.probe_video(final)
            self.assertAlmostEqual(info.duration, 2.0, delta=0.2)
            self.assertTrue(info.has_audio)
            self.assertTrue(report["duration"]["ok"])
            self.assertIn("1. 开始。", Path(report["artifacts"]["subtitle"]).read_text("utf8"))


if __name__ == "__main__":
    unittest.main()
