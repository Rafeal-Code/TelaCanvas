import io
import json
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from media_cli import MediaCLI, VideoInfo
from media_workspace import MediaWorkspace
from render_planner import (
    RenderPlanner,
    build_render_plan,
    plan_render_batches,
    snap_duration,
    validate_scene_boxes,
)
from setup_manager import PkgFetcher, SetupManager, safe_unpack_zip
from system_probe import GIB, SystemProbe


class SystemProbeSetupRenderTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_system_probe_mocks_nvidia_smi_disk_and_cpu_temp(self) -> None:
        def fake_check_output(cmd, **kwargs):
            if "utilization.gpu" in cmd[1]:
                return b"42, 68, 4096, 16384, 150.4\n"
            return b"RTX 4090, 24576, 20480, 580.12, 8.9\n"

        probe = SystemProbe(
            self.here,
            check_output_fn=fake_check_output,
            which_fn=lambda tool: f"C:/bin/{tool}.exe" if tool != "blender" else None,
            disk_usage_fn=lambda _: SimpleNamespace(free=50 * GIB),
            port_open_fn=lambda p: p in (17860, 17888),
            time_fn=lambda: 1000.0,
        )
        self.assertEqual(
            probe.gpu_metrics(),
            {"gpu": 42, "temp": 68, "used": 4096, "total": 16384, "power": 150},
        )
        inv = probe.gpu_inventory()
        self.assertEqual(len(inv), 1)
        self.assertEqual(inv[0]["name"], "RTX 4090")
        self.assertEqual(inv[0]["total"], 24.0)

        # Missing nested dir walks up to existing ancestor.
        self.assertEqual(probe.available_gb(self.root / "nonexistent" / "deep"), 50.0)

        # Fresh cpu.txt read; out-of-range ignored.
        cpu_txt = self.here / "cpu.txt"
        cpu_txt.write_text("73", encoding="utf8")
        probe_now = SystemProbe(self.here, time_fn=lambda: cpu_txt.stat().st_mtime + 2)
        self.assertEqual(probe_now.read_cpu_temp(), 73)
        probe_stale = SystemProbe(self.here, time_fn=lambda: cpu_txt.stat().st_mtime + 20)
        self.assertIsNone(probe_stale.read_cpu_temp())

    def test_safe_unpack_zip_blocks_zip_slip_and_ads(self) -> None:
        bad_zip = self.here / "evil.zip"
        with zipfile.ZipFile(bad_zip, "w") as zf:
            zf.writestr("../escape.txt", "boom")
        with self.assertRaises(ValueError):
            safe_unpack_zip(bad_zip, self.here / "out1")

        ads_zip = self.here / "ads.zip"
        with zipfile.ZipFile(ads_zip, "w") as zf:
            zf.writestr("file.txt:stream", "boom")
        with self.assertRaises(ValueError):
            safe_unpack_zip(ads_zip, self.here / "out2")

        good_zip = self.here / "good.zip"
        with zipfile.ZipFile(good_zip, "w") as zf:
            zf.writestr("pkg/hello.txt", "ok")
        dest = self.here / "out3"
        dest.mkdir()
        safe_unpack_zip(good_zip, dest)
        self.assertEqual((dest / "pkg" / "hello.txt").read_text(encoding="utf8"), "ok")

    def test_setup_manager_model_download_preflight_and_backend_status(self) -> None:
        probe = SystemProbe(
            self.here,
            disk_usage_fn=lambda _: SimpleNamespace(free=10 * GIB),
            port_open_fn=lambda _: True,
            which_fn=lambda _: None,
        )
        mgr = SetupManager(self.here, self.root, probe=probe)
        self.assertEqual(mgr.backend_status("studio"), "new")

        # Resume marker detected
        (self.root / "Tela").mkdir()
        (self.root / "Tela" / ".canvas-installing").write_text("studio", encoding="utf8")
        self.assertEqual(mgr.backend_status("studio"), "resume")
        (self.root / "Tela" / ".canvas-installing").unlink()

        # Non-empty folder without required files -> occupied (protected!)
        (self.root / "Tela" / "user_file.txt").write_text("keep", encoding="utf8")
        self.assertEqual(mgr.backend_status("studio"), "occupied")

        # Model download preflight validation
        base_status = {
            "config": {"models_dir": str(self.root)},
            "task": {"running": False},
            "models": {
                "catalog": [
                    {"id": "m1", "installed": True, "size_gb": 2},
                    {"id": "m2", "installed": False, "size_gb": 5},
                    {"id": "m3", "installed": False, "size_gb": 12},
                ]
            },
        }
        # Already installed -> skipped
        self.assertTrue(mgr.plan_model_download(base_status, ["m1"], "auto")["skipped"])
        # Valid deduped download
        plan = mgr.plan_model_download(base_status, ["m2", "m2", "m1"], "hf_mirror")
        self.assertEqual(plan, {"skipped": False, "ids": ["m2"], "source": "hf_mirror"})
        # Exceeds disk free (10 GB < 12 + 1)
        with self.assertRaisesRegex(ValueError, "空间不足"):
            mgr.plan_model_download(base_status, ["m3"], "auto")
        # Invalid source
        with self.assertRaisesRegex(ValueError, "未知模型源"):
            mgr.plan_model_download(base_status, ["m2"], "evil")
        # Unknown model ID
        with self.assertRaisesRegex(ValueError, "重新检测"):
            mgr.plan_model_download(base_status, ["ghost"], "auto")
        # Busy task
        busy_status = {**base_status, "task": {"running": True}}
        with self.assertRaisesRegex(ValueError, "正在执行"):
            mgr.plan_model_download(busy_status, ["m2"], "auto")
        # Missing models_dir
        no_dir_status = {**base_status, "config": {}}
        with self.assertRaisesRegex(ValueError, "先选择模型目录"):
            mgr.plan_model_download(no_dir_status, ["m2"], "auto")

    def test_setup_manager_resumable_install_state_machine_offline(self) -> None:
        # Prepare a fake resumable studio directory with .canvas-installing
        tela = self.root / "Tela"
        tela.mkdir()
        (tela / ".canvas-installing").write_text("studio", encoding="utf8")
        steps_ran: list[list[str]] = []
        booted: list[str] = []

        probe = SystemProbe(
            self.here,
            disk_usage_fn=lambda _: SimpleNamespace(free=30 * GIB),
            port_open_fn=lambda p: p == 17860,
            which_fn=lambda _: None,
        )
        fake_sup = SimpleNamespace(boot_backend=lambda kind: booted.append(kind))
        mgr = SetupManager(
            self.here,
            self.root,
            probe=probe,
            supervisor=fake_sup,
            step_runner=lambda args, cwd: steps_ran.append([str(a) for a in args]),
            cuda_probe_fn=lambda py, folder: "cublas64_12.dll",
            sleep_fn=lambda _: None,
            platform_check_fn=lambda: True,
        )
        final = mgr.install("studio", "mirror", None)
        self.assertTrue(final["success"])
        self.assertFalse(final["running"])
        self.assertTrue((tela / ".canvas-installed").is_file())
        self.assertFalse((tela / ".canvas-installing").exists())
        self.assertEqual(booted, ["studio"])
        # Verified venv + studio deps + nvidia-cublas-cu12 step executed!
        self.assertTrue(any("nvidia-cublas-cu12" in step for step in steps_ran))

    def test_pkg_fetcher_verifies_sha256(self) -> None:
        class FakeResp(io.BytesIO):
            headers = {"Content-Length": "4"}
            def __enter__(self): return self
            def __exit__(self, *a): pass

        fetcher = PkgFetcher(self.here / ".packages", urlopen_fn=lambda req, timeout=60: FakeResp(b"bad!"))
        with self.assertRaisesRegex(ValueError, "校验失败"):
            fetcher.fetch("engine", "direct")

    def test_render_planner_builds_filter_complex_and_handles_audio_and_failures(self) -> None:
        tela = self.root / "Tela"
        vids = tela / "outputs" / "videos"
        vids.mkdir(parents=True)
        c1 = vids / "a.mp4"
        c2 = vids / "b.mp4"
        c1.write_bytes(b"1")
        c2.write_bytes(b"2")

        infos = {
            c1.resolve(): VideoInfo(duration=5.0, has_audio=True, width=1281, height=721),
            c2.resolve(): VideoInfo(duration=3.0, has_audio=False, width=640, height=360),
        }
        plan = build_render_plan(
            [
                {"path": str(c1), "start": 0.5, "end": 4.0},
                {"path": str(c2), "start": 0, "end": None},
            ],
            resolve_source=lambda p: Path(p).resolve(),
            probe_video=lambda p: infos[p],
        )
        # Odd dimensions rounded down to even
        self.assertEqual((plan.width, plan.height), (1280, 720))
        self.assertIn("anullsrc=cl=stereo:r=48000", plan.args)
        self.assertIn("concat=n=2:v=1:a=1[v][a]", plan.filter_complex)

        # Clip count boundaries & invalid trim rejected
        with self.assertRaises(ValueError):
            build_render_plan([], resolve_source=Path, probe_video=lambda p: infos[p])
        with self.assertRaises(ValueError):
            build_render_plan(
                [{"path": str(c1), "start": 4.0, "end": 3.0}],
                resolve_source=lambda p: Path(p).resolve(),
                probe_video=lambda p: infos[p],
            )
        with self.assertRaises(ValueError):
            build_render_plan(
                [{"path": str(c1), "start": 0, "end": 9.0}],
                resolve_source=lambda p: Path(p).resolve(),
                probe_video=lambda p: infos[p],
            )

        # Execute render with fake CLI: success + atomic rename, and temp cleanup on failure
        class FakeCLI(MediaCLI):
            def __init__(self, fail=False):
                super().__init__(which_fn=lambda name: "C:/blender.exe" if name == "blender" else None)
                self.fail = fail
                self.last_cmd = None
            def probe_video(self, path):
                return infos.get(Path(path).resolve(), VideoInfo(4.0, True, 1280, 720))
            def run_ffmpeg(self, args, timeout=3600.0):
                self.last_cmd = args
                out_file = Path(args[-1])
                out_file.write_bytes(b"rendered")
                if self.fail:
                    raise ValueError("ffmpeg failed")
                return b""
            def exec_tool(self, args, timeout=60.0):
                self.last_cmd = args
                if self.fail:
                    raise ValueError("blender failed")
                Path(args[-1]).with_suffix(".blend").write_bytes(b"blend")
                return b""

        ws = MediaWorkspace(self.here, self.root, tela_dir=tela)
        ok_cli = FakeCLI(fail=False)
        planner = RenderPlanner(ws, ok_cli, free_bytes_fn=lambda _: 5 * GIB)
        res = planner.render([{"path": str(c1), "start": 0, "end": 2.0}])
        self.assertTrue(Path(res["path"]).is_file())
        self.assertTrue(res["url"].startswith("/prod/movie/剪辑成片/"))

        # Disk < 1GB rejected
        low_planner = RenderPlanner(ws, ok_cli, free_bytes_fn=lambda _: 100)
        with self.assertRaisesRegex(ValueError, "磁盘不足"):
            low_planner.render([{"path": str(c1)}])

        # Temp file cleaned on failure
        fail_planner = RenderPlanner(ws, FakeCLI(fail=True), free_bytes_fn=lambda _: 5 * GIB)
        with self.assertRaises(ValueError):
            fail_planner.render([{"path": str(c1)}])
        hidden_temps = list(ws.exports_dir.glob(".cut_*.mp4"))
        self.assertEqual(hidden_temps, [])

        # Scene validation & Blender private asset invocation
        self.assertEqual(len(validate_scene_boxes([[0, 0, 0, 1, 2, 3]])), 1)
        with self.assertRaises(ValueError):
            validate_scene_boxes([[0, 0, 0, -1, 2, 3]])
        with self.assertRaises(ValueError):
            validate_scene_boxes([[float("nan"), 0, 0, 1, 2, 3]])
        scene_res = planner.export_scene([[0, 0, 0, 2, 2, 2]])
        self.assertTrue(scene_res["file"].endswith(".blend"))
        self.assertTrue(str(ok_cli.last_cmd[-3]).endswith(str(Path("assets") / "scene_build.py")))

        # M-4: end=0 must NOT be treated as end-of-clip, bool rejected, str rejected
        with self.assertRaises(ValueError):
            build_render_plan(
                [{"path": str(c1), "start": 0, "end": 0}],
                resolve_source=lambda p: Path(p).resolve(),
                probe_video=lambda p: infos[p],
            )
        with self.assertRaises(ValueError):
            build_render_plan(
                [{"path": str(c1), "start": True, "end": 2.0}],
                resolve_source=lambda p: Path(p).resolve(),
                probe_video=lambda p: infos[p],
            )
        with self.assertRaises(ValueError):
            build_render_plan("not-a-list", resolve_source=Path, probe_video=lambda p: infos[p])
        with self.assertRaises(ValueError):
            planner.render("not-a-list")

        # Low #15: Blender failure & missing .blend output clean up temp .json
        fail_blender_cli = FakeCLI(fail=True)
        with self.assertRaises(ValueError):
            fail_blender_cli.build_blender_scene([[0, 0, 0, 1, 1, 1]], ws.scenes_dir)
        no_out_cli = MediaCLI(
            runner=lambda args, timeout=60.0: SimpleNamespace(returncode=0, stdout=b"", stderr=b""),
            which_fn=lambda name: "C:/blender.exe" if name == "blender" else None,
        )
        before_jsons = set(ws.scenes_dir.glob("scene_*.json"))
        with self.assertRaisesRegex(ValueError, "未生成场景文件"):
            no_out_cli.build_blender_scene([[0, 0, 0, 1, 1, 1]], ws.scenes_dir)
        self.assertEqual(set(ws.scenes_dir.glob("scene_*.json")), before_jsons)

        # M-7: FileNotFoundError for ffmpeg/ffprobe -> clear ValueError
        missing_cli = MediaCLI(
            runner=lambda args, timeout=60.0: (_ for _ in ()).throw(FileNotFoundError("ffprobe"))
        )
        with self.assertRaisesRegex(ValueError, "FFmpeg/FFprobe"):
            missing_cli.probe_has_stream(c1)
        with self.assertRaisesRegex(ValueError, "FFmpeg/FFprobe"):
            missing_cli.exec_tool(["ffmpeg", "-version"])

    def test_setup_manager_clean_env_and_studio_cu134_consistency(self) -> None:
        # M-4: _run_step & _probe_cuda_missing_dlls strip VIRTUAL_ENV/PYTHONHOME/PYTHONPATH
        mgr = SetupManager(self.here, self.root)
        captured_envs: list[dict[str, str]] = []

        def fake_run(args, **kwargs):
            captured_envs.append(kwargs["env"])
            return SimpleNamespace(returncode=0)

        def fake_check_output(args, **kwargs):
            captured_envs.append(kwargs["env"])
            return ""

        with (
            mock.patch.dict(
                os.environ,
                {"VIRTUAL_ENV": "C:/leak", "PYTHONHOME": "C:/leak", "PYTHONPATH": "C:/leak"},
            ),
            mock.patch("setup_manager.subprocess.run", side_effect=fake_run),
            mock.patch("setup_manager.subprocess.check_output", side_effect=fake_check_output),
        ):
            mgr._run_step(["echo", "ok"], self.root)
            mgr._probe_cuda_missing_dlls(Path("python.exe"), self.root)

        self.assertEqual(len(captured_envs), 2)
        for env in captured_envs:
            self.assertNotIn("VIRTUAL_ENV", env)
            self.assertNotIn("PYTHONHOME", env)
            self.assertNotIn("PYTHONPATH", env)

        # M-4: backend_status("studio") and install("studio") agree on Tela vs tela-cu134
        cu = self.root / "tela-cu134"
        (cu / "studio").mkdir(parents=True)
        (cu / "bin").mkdir(parents=True)
        (cu / "studio" / "app.py").write_text("#", encoding="utf8")
        (cu / "bin" / "tela.exe").write_bytes(b"exe")
        self.assertEqual(mgr.backend_status("studio"), "present")
        res = mgr.install("studio", "mirror", None)
        self.assertFalse(res["success"])
        self.assertIn("不会覆盖", str(res["message"]))

        # If Tela/.canvas-installing exists alongside tela-cu134, both status and install target Tela!
        tela = self.root / "Tela"
        tela.mkdir()
        (tela / ".canvas-installing").write_text("studio", encoding="utf8")
        self.assertEqual(mgr.backend_status("studio"), "resume")
        self.assertEqual(mgr._backend_folder("studio"), tela)


class BatchRenderFakeCLI(MediaCLI):
    """FakeCLI 夹具：只记录编排，不真正调用 ffmpeg。"""

    def __init__(self, *, fail_on_call: int | None = None, probe_override=None) -> None:
        super().__init__(which_fn=lambda name: None)
        self.calls: list[list[str]] = []
        self.fail_on_call = fail_on_call
        self.probe_override = probe_override
        self.concat_text = ""

    def probe_video(self, path):
        p = Path(path)
        if self.probe_override is not None:
            info = self.probe_override(p)
            if info is not None:
                return info
        if p.name.startswith("seg_") or p.name.startswith(".seg_"):
            return VideoInfo(4.0, True, 1280, 720, 24.0, "yuv420p", 48000, 2)
        return VideoInfo(5.0, True, 1281, 721)

    def run_ffmpeg(self, args, timeout=3600.0):
        cmd = [str(a) for a in args]
        self.calls.append(cmd)
        if "concat" in cmd:
            self.concat_text = Path(cmd[cmd.index("-i") + 1]).read_text(encoding="utf8")
        Path(args[-1]).write_bytes(b"mp4")
        if self.fail_on_call is not None and len(self.calls) == self.fail_on_call:
            raise ValueError("ffmpeg failed")
        return b""


        # ffprobe failure rejected
        # (handled in test_setup_manager_clean_env_and_studio_cu134_consistency / below)

    def test_cuda_probe_uses_utf8_replace_and_pythonutf8(self) -> None:
        mgr = SetupManager(self.here, self.root)
        captured: dict[str, object] = {}

        def fake_check_output(cmd, **kwargs):
            captured["cmd"] = cmd
            captured["kwargs"] = kwargs
            return ""

        with mock.patch("setup_manager.subprocess.check_output", side_effect=fake_check_output):
            out = mgr._probe_cuda_missing_dlls(self.here / "python.exe", self.here)

        self.assertEqual(out, "")
        kwargs = captured["kwargs"]
        assert isinstance(kwargs, dict)
        self.assertEqual(kwargs.get("encoding"), "utf-8")
        self.assertEqual(kwargs.get("errors"), "replace")
        self.assertEqual(kwargs["env"]["PYTHONUTF8"], "1")


class SegmentRenderTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        self.vids = self.tela / "outputs" / "videos"
        self.vids.mkdir(parents=True)
        self.src = self.vids / "a.mp4"
        self.src.write_bytes(b"1")
        self.ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela)
        mem = mock.patch(
            "psutil.virtual_memory",
            return_value=SimpleNamespace(available=64 * GIB),
        )
        mem.start()
        self.addCleanup(mem.stop)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _clips(self, count: int, *, start: float = 0.0, end: float = 2.0) -> list[dict]:
        return [{"path": str(self.src), "start": start, "end": end} for _ in range(count)]

    def _planner(self, cli, free: int = 8 * GIB) -> RenderPlanner:
        return RenderPlanner(self.ws, cli, free_bytes_fn=lambda _: free)

    def _sessions(self) -> list[Path]:
        folder = self.ws.exports_dir / ".segments"
        if not folder.is_dir():
            return []
        return sorted(p for p in folder.iterdir() if p.is_dir())

    def test_snap_duration_aligns_to_whole_frames(self) -> None:
        self.assertAlmostEqual(snap_duration(0.83), 0.833333, places=5)
        self.assertAlmostEqual(snap_duration(3.5), 3.5, places=5)
        self.assertAlmostEqual(snap_duration(0.01), 1 / 24, places=5)
        self.assertAlmostEqual(snap_duration(0.0), 1 / 24, places=5)
        self.assertEqual(round(snap_duration(3.5) * 24), 84)

    def test_plan_render_batches_even_split_40(self) -> None:
        clips = list(range(40))
        batches = plan_render_batches(clips, batch_size=16)
        self.assertEqual([len(b) for b in batches], [14, 13, 13])
        self.assertEqual([c for b in batches for c in b], clips)

    def test_plan_render_batches_even_split_33(self) -> None:
        clips = list(range(33))
        batches = plan_render_batches(clips, batch_size=16)
        self.assertEqual([len(b) for b in batches], [17, 16])
        self.assertEqual([c for b in batches for c in b], clips)
        self.assertEqual([len(b) for b in plan_render_batches([0], batch_size=16)], [1])
        self.assertEqual(
            [len(b) for b in plan_render_batches(list(range(48)), batch_size=16)],
            [16, 16, 16],
        )

    def test_render_32_clips_keeps_single_pass(self) -> None:
        cli = BatchRenderFakeCLI()
        clips = self._clips(32)
        res = self._planner(cli).render(clips)
        self.assertEqual(len(cli.calls), 1)
        cmd = cli.calls[0]
        self.assertEqual(cmd[0], "ffmpeg")
        self.assertIn("concat=n=32:v=1:a=1[v][a]", cmd[cmd.index("-filter_complex") + 1])
        self.assertEqual(
            cmd[-11:-1],
            ["-c:v", "libx264", "-preset", "veryfast", "-threads", "4", "-c:a", "aac", "-movflags", "+faststart"],
        )
        self.assertNotIn("-f", cmd)
        self.assertNotIn("-crf", cmd)
        self.assertTrue(Path(res["path"]).is_file())
        self.assertTrue(res["url"].startswith("/prod/movie/剪辑成片/"))
        self.assertFalse((self.ws.exports_dir / ".segments").exists())
        plan = build_render_plan(
            clips, resolve_source=lambda p: Path(p).resolve(), probe_video=cli.probe_video
        )
        self.assertAlmostEqual(plan.duration, 64.0, places=5)

    def test_render_40_clips_renders_three_batches_then_assembles(self) -> None:
        cli = BatchRenderFakeCLI()
        res = self._planner(cli).render(self._clips(40))
        self.assertEqual(len(cli.calls), 4)
        names = [Path(cmd[-1]).name for cmd in cli.calls]
        self.assertEqual(names[:3], [".seg_00.mp4", ".seg_01.mp4", ".seg_02.mp4"])
        self.assertTrue(names[3].startswith(".cut_"))
        filters = [cmd[cmd.index("-filter_complex") + 1] for cmd in cli.calls[:3]]
        self.assertEqual(
            [f[f.index("concat=n=") : f.index(":v=1")] for f in filters],
            ["concat=n=14", "concat=n=13", "concat=n=13"],
        )
        for cmd in cli.calls[:3]:
            self.assertEqual(cmd[cmd.index("-crf") + 1], "16")
        assemble = cli.calls[3]
        self.assertEqual(assemble[assemble.index("-f") + 1], "concat")
        self.assertEqual(assemble[assemble.index("-safe") + 1], "0")
        self.assertNotIn("-crf", assemble)
        self.assertTrue(cli.concat_text.startswith("ffconcat version 1.0"))
        self.assertEqual(cli.concat_text.count("file '"), 3)
        self.assertIn("seg_00.mp4", cli.concat_text)
        self.assertIn("seg_02.mp4", cli.concat_text)
        dest = Path(res["path"])
        self.assertTrue(dest.is_file())
        self.assertIn(dest.name, res["url"])
        self.assertEqual(list(self.ws.exports_dir.glob(".cut_*.mp4")), [])
        self.assertEqual(self._sessions(), [])

    def test_render_batch_failure_keeps_finished_batches(self) -> None:
        cli = BatchRenderFakeCLI(fail_on_call=2)
        with self.assertRaises(ValueError):
            self._planner(cli).render(self._clips(40))
        self.assertEqual(len(cli.calls), 2)
        sessions = self._sessions()
        self.assertEqual(len(sessions), 1)
        session = sessions[0]
        self.assertTrue((session / "seg_00.mp4").is_file())
        self.assertFalse((session / "seg_01.mp4").exists())
        self.assertEqual(list(session.glob(".*seg_*.mp4")), [])
        manifest = json.loads((session / "manifest.json").read_text(encoding="utf8"))
        self.assertEqual(len(manifest["batches"]), 3)
        self.assertTrue(manifest["batches"][0]["done"])
        self.assertFalse(manifest["batches"][1]["done"])
        self.assertEqual(manifest["batches"][0]["clips"], [[0, 14]])
        self.assertEqual(manifest["batches"][0]["file"], "seg_00.mp4")

    def test_render_resume_skips_finished_batches(self) -> None:
        fail_cli = BatchRenderFakeCLI(fail_on_call=2)
        with self.assertRaises(ValueError):
            self._planner(fail_cli).render(self._clips(40))
        retry = BatchRenderFakeCLI()
        res = self._planner(retry).render(self._clips(40))
        self.assertEqual(len(retry.calls), 3)  # 续跑第 2/3 批 + 1 次汇编
        names = [Path(cmd[-1]).name for cmd in retry.calls]
        self.assertEqual(names[:2], [".seg_01.mp4", ".seg_02.mp4"])
        self.assertTrue(names[2].startswith(".cut_"))
        self.assertFalse(any(name == ".seg_00.mp4" for name in names))
        self.assertTrue(Path(res["path"]).is_file())
        self.assertEqual(self._sessions(), [])

    def test_resume_rebuilds_only_batches_using_replaced_media(self) -> None:
        # Even an in-place replacement with identical size and mtime must invalidate.
        clips = self._clips(40)
        other = self.vids / "other.mp4"
        other.write_bytes(b"2")
        clips[14]["path"] = str(other)
        with self.assertRaisesRegex(ValueError, "ffmpeg failed"):
            self._planner(BatchRenderFakeCLI(fail_on_call=4)).render(clips)
        stat = other.stat()
        other.write_bytes(b"3")
        os.utime(other, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        retry = BatchRenderFakeCLI()
        self._planner(retry).render(clips)
        self.assertEqual([Path(cmd[-1]).name for cmd in retry.calls[:-1]], [".seg_01.mp4"])
        self.assertIn("concat", retry.calls[-1])

    def test_resume_rejects_unversioned_cache_and_missing_source(self) -> None:
        clips = self._clips(40)
        with self.assertRaisesRegex(ValueError, "ffmpeg failed"):
            self._planner(BatchRenderFakeCLI(fail_on_call=4)).render(clips)
        manifest_path = self._sessions()[0] / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf8"))
        manifest["version"] = 1
        manifest_path.write_text(json.dumps(manifest), encoding="utf8")
        retry = BatchRenderFakeCLI()
        self._planner(retry).render(clips)
        self.assertEqual(len(retry.calls), 4)

        other = self.vids / "deleted.mp4"
        other.write_bytes(b"2")
        clips[-1]["path"] = str(other)
        with self.assertRaisesRegex(ValueError, "ffmpeg failed"):
            self._planner(BatchRenderFakeCLI(fail_on_call=4)).render(clips)
        other.unlink()
        with self.assertRaisesRegex(ValueError, "文件不存在"):
            self._planner(BatchRenderFakeCLI()).render(clips)

    def test_source_change_during_encode_does_not_poison_resume(self) -> None:
        def replace_during_encode(path: Path):
            if path.name == ".seg_00.mp4":
                self.src.write_bytes(b"changed")

        cli = BatchRenderFakeCLI(probe_override=replace_during_encode)
        with self.assertRaisesRegex(ValueError, "渲染期间素材已变化"):
            self._planner(cli).render(self._clips(40))
        self.assertFalse((self._sessions()[0] / "seg_00.mp4").exists())
        retry = BatchRenderFakeCLI()
        with mock.patch("render_planner.media_digest", return_value="1" * 64) as digest:
            self._planner(retry).render(self._clips(40))
            digest.assert_called_once_with(self.src)
        self.assertEqual(len(retry.calls), 4)

    def test_render_rejects_batch_with_mismatched_params(self) -> None:
        def override(path: Path):
            if "seg_01" in path.name:
                return VideoInfo(4.0, True, 1280, 720, 25.0, "yuv420p", 48000, 2)
            return None

        cli = BatchRenderFakeCLI(probe_override=override)
        with self.assertRaisesRegex(ValueError, "参数不一致"):
            self._planner(cli).render(self._clips(40))
        sessions = self._sessions()
        self.assertEqual(len(sessions), 1)
        self.assertTrue((sessions[0] / "seg_00.mp4").is_file())
        self.assertFalse((sessions[0] / "seg_01.mp4").exists())
        self.assertFalse((sessions[0] / ".seg_01.mp4").exists())

    def test_render_disk_gate_scales_with_clip_count(self) -> None:
        # 字节化闸门：120 段 × 5 s / 720p 的中间片+终片约 0.13 GB，不应误拦 1.5 GB 空闲盘
        cli = BatchRenderFakeCLI()
        res = self._planner(cli, free=int(1.5 * GIB)).render(self._clips(120, end=5.0))
        self.assertTrue(Path(res["path"]).is_file())
        self.assertTrue(cli.calls)

        # 同样 120 段但每段 60 s / 1080p：中间片 2.5 GB + 终片 0.85 GB，1.5 GB 空闲盘必须拒绝
        long_cli = BatchRenderFakeCLI(
            probe_override=lambda p: (
                None
                if p.name.startswith("seg_")
                else VideoInfo(60.0, True, 1920, 1080, 24.0, "yuv420p", 48000, 2)
            )
        )
        planner = self._planner(long_cli, free=int(1.5 * GIB))
        with self.assertRaisesRegex(ValueError, r"磁盘不足，需要约 \d+\.\d GB"):
            planner.render(self._clips(120, end=60.0))
        self.assertEqual(long_cli.calls, [])

    def test_render_rejects_invalid_clip_arguments(self) -> None:
        planner = self._planner(BatchRenderFakeCLI())
        with self.assertRaises(ValueError):
            planner.render("not-a-list")
        with self.assertRaises(ValueError):
            planner.render([])
        with self.assertRaises(ValueError):
            planner.render([{"path": ""}])
        with self.assertRaisesRegex(ValueError, "最多 10000 段"):
            planner.render(self._clips(10001))
        with self.assertRaisesRegex(ValueError, "超出片长"):
            build_render_plan(
                [{"path": str(self.src), "start": 5.02, "end": 5.03}],
                resolve_source=lambda p: Path(p).resolve(),
                probe_video=BatchRenderFakeCLI().probe_video,
            )


if __name__ == "__main__":
    unittest.main()
