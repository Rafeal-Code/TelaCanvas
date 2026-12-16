import io
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import launch
from backend.process_supervisor import ProcessSupervisor, clean_child_env
from backend.system_probe import SystemProbe


class ProcessSupervisorTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_clean_child_env_strips_venv_leak_vars(self) -> None:
        cleaned = clean_child_env(
            {
                "PATH": "C:/Windows",
                "PYTHONHOME": "C:/py",
                "VIRTUAL_ENV": "C:/venv",
                "PYTHONPATH": "C:/foo",
                "UV_INTERNAL__PYTHONHOME": "C:/uv",
                "TELA_NO_BROWSER": "1",
            }
        )
        self.assertEqual(cleaned, {"PATH": "C:/Windows", "TELA_NO_BROWSER": "1"})

    def test_start_skips_alive_port_and_live_marker_and_writes_marker(self) -> None:
        spawned: list[dict] = []

        def fake_popen(cmd, **kwargs):
            spawned.append({"cmd": cmd, "kwargs": kwargs})
            return SimpleNamespace(pid=4321)

        fake_proc = lambda pid: SimpleNamespace(create_time=lambda: 12345.67, is_running=lambda: True)

        # Alive port -> skipped
        sup_alive = ProcessSupervisor(
            self.here,
            self.root,
            probe=SystemProbe(self.here, port_open_fn=lambda p: p == 17888),
            popen_fn=fake_popen,
            process_lookup_fn=fake_proc,
        )
        self.assertFalse(sup_alive.boot_canvas_host())
        self.assertEqual(len(spawned), 0)

        # Offline port -> starts single server.py and writes 17888.starting
        sup = ProcessSupervisor(
            self.here,
            self.root,
            probe=SystemProbe(self.here, port_open_fn=lambda _: False),
            popen_fn=fake_popen,
            process_lookup_fn=fake_proc,
            python_exe="C:/venv/python.exe",
        )
        self.assertTrue(sup.boot_canvas_host())
        self.assertEqual(len(spawned), 1)
        self.assertEqual(spawned[0]["cmd"], ["C:/venv/python.exe", "server.py"])
        self.assertTrue((self.here / "17888.starting").is_file())

        # Second call sees active starting marker -> skips!
        self.assertFalse(sup.boot_canvas_host())
        self.assertEqual(len(spawned), 1)

    def test_boot_studio_falls_back_to_cu134_and_respects_installing_marker(self) -> None:
        spawned: list[dict] = []
        tela = self.root / "Tela"
        (tela / "studio" / ".venv" / "Scripts").mkdir(parents=True)
        (tela / "studio" / ".venv" / "Scripts" / "python.exe").write_bytes(b"py")
        (tela / ".canvas-installing").write_text("studio", encoding="utf8")

        cu = self.root / "tela-cu134"
        (cu / "studio").mkdir(parents=True)
        (cu / "run_tela.py").write_text("#", encoding="utf8")
        (cu / "studio" / "app.py").write_text("#", encoding="utf8")
        (cu / ".canvas-installing").write_text("studio", encoding="utf8")

        sup = ProcessSupervisor(
            self.here,
            self.root,
            probe=SystemProbe(self.here, port_open_fn=lambda _: False),
            popen_fn=lambda cmd, **kw: (spawned.append({"cmd": cmd, "cwd": kw["cwd"]}) or SimpleNamespace(pid=99)),
            which_fn=lambda name: "C:/Windows/py.exe" if name == "py" else None,
            process_lookup_fn=lambda pid: SimpleNamespace(create_time=lambda: 1.0, is_running=lambda: False),
        )
        # Both Tela and tela-cu134 marked .canvas-installing -> MUST NOT boot either!
        self.assertFalse(sup.boot_studio())
        self.assertEqual(len(spawned), 0)

        # Removing cu134 marker allows fallback while Tela remains protected by .canvas-installing
        (cu / ".canvas-installing").unlink()
        self.assertTrue(sup.boot_studio())
        self.assertEqual(spawned[0]["cmd"], ["C:/Windows/py.exe", "-3", "run_tela.py"])
        self.assertEqual(spawned[0]["cwd"], cu.resolve())

    def test_boot_ai_writer_requires_script_to_exist(self) -> None:
        spawned: list[list[str]] = []
        tela = self.root / "Tela"
        tela.mkdir()
        sup = ProcessSupervisor(
            self.here,
            self.root,
            popen_fn=lambda cmd, **kw: spawned.append(cmd) or SimpleNamespace(pid=7),
        )
        with self.assertRaisesRegex(ValueError, "start-ai-writer.ps1"):
            sup.boot_ai_writer(tela)
        self.assertEqual(spawned, [])

        script = tela / "scripts" / "start-ai-writer.ps1"
        script.parent.mkdir(parents=True)
        script.write_text("# ok", encoding="utf8")
        sup.boot_ai_writer(tela)
        self.assertEqual(len(spawned), 1)

    def test_launch_reports_error_and_does_not_open_browser_when_port_timeout(self) -> None:
        fake_sup = SimpleNamespace(
            boot_backend=lambda target: None,
            boot_canvas_host=lambda: True,
            wait_for_port=lambda port, attempts=50, interval=0.2: False,
        )
        stderr_buf = io.StringIO()
        with (
            mock.patch.object(launch, "ProcessSupervisor", return_value=fake_sup),
            mock.patch.object(launch.webbrowser, "open") as mock_open,
            redirect_stderr(stderr_buf),
        ):
            with self.assertRaises(SystemExit) as ctx:
                launch.main([])
        self.assertEqual(ctx.exception.code, 1)
        mock_open.assert_not_called()
        err_out = stderr_buf.getvalue()
        self.assertIn("17888.log", err_out)
        self.assertIn("17891", err_out)


if __name__ == "__main__":
    unittest.main()
