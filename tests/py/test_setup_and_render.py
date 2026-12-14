import io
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
from render_planner import RenderPlanner, build_render_plan, validate_scene_boxes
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


if __name__ == "__main__":
    unittest.main()
