"""Exercise the Windows double-click entry without downloading or starting services."""

import codecs
import os
from pathlib import Path
import shutil
import site
import sys
import subprocess
import tempfile
import unittest
import venv

ROOT = Path(__file__).resolve().parents[2]
ENTRY = "启动画布.cmd"


class ScriptEncodingTests(unittest.TestCase):
    def test_cmd_is_codepage_independent_and_powershell_5_detects_utf8(self):
        self.assertTrue((ROOT / ENTRY).read_bytes().isascii())
        self.assertTrue((ROOT / "bootstrap.ps1").read_bytes().startswith(codecs.BOM_UTF8))


if os.name == "nt":
    class WindowsBootstrapTests(unittest.TestCase):
        def setUp(self):
            tmp = tempfile.TemporaryDirectory(prefix="画布 路径 ! ")
            self.addCleanup(tmp.cleanup)
            self.root = Path(tmp.name)
            self.env_dir = self.root / ".venv"
            self.log = self.root / "bootstrap.log"
            for name in (ENTRY, "bootstrap.ps1", "requirements.txt", "requirements-win.lock"):
                shutil.copyfile(ROOT / name, self.root / name)
            (self.root / "launch.py").write_text(
                'import sys, pathlib, aiohttp, psutil, PIL, tkinter\n'
                'assert pathlib.Path(".venv").samefile(sys.prefix)\n'
                'print("ISOLATED_LAUNCH")\n',
                encoding="utf-8",
            )
            system = Path(os.environ["SystemRoot"]) / "System32"
            self.shell = system / "WindowsPowerShell/v1.0/powershell.exe"
            self.env = dict(os.environ, PATH=str(system), UV_OFFLINE="1",
                            PSModulePath=str(self.root / "empty-modules"),
                            PYTHONHOME=str(self.root / "foreign-python"))

        def launch(self, expected):
            result = subprocess.run(
                [os.environ["COMSPEC"], "/d", "/c", ENTRY], cwd=self.root, env=self.env,
                input=b"3\r\nx\r\n", capture_output=True, timeout=30,
            )
            output = result.stdout + result.stderr
            self.assertTrue(output.strip())
            self.assertEqual(result.returncode, expected, output)
            self.assertEqual(b"ISOLATED_LAUNCH" in output, expected == 0, output)
            if expected:
                self.assertTrue(self.log.exists(), output)
                self.assertIn(b"bootstrap.log", output)
                return self.log.read_text(encoding="utf-8-sig")

        def test_incomplete_package_stops_before_downloading(self):
            (self.root / "requirements-win.lock").rename(self.root / "unavailable")
            self.assertIn("找不到 requirements-win.lock", self.launch(1))
            self.assertFalse(self.env_dir.exists())
            self.assertFalse((self.root / ".packages").exists())

        def test_missing_python_can_cancel_without_network_or_partial_environment(self):
            self.assertIn("已取消安装", self.launch(1))
            self.assertFalse(self.env_dir.exists())
            self.assertFalse((self.root / ".packages").exists())

        def test_partial_venv_is_preserved_and_old_utf16_log_is_extended(self):
            self.env_dir.mkdir()
            marker = self.env_dir / "original"
            marker.write_bytes(b"keep")
            self.log.write_text("原记录\n", encoding="utf-16")
            result = subprocess.run(
                [os.environ["COMSPEC"], "/d", "/c", ENTRY], cwd=self.root, env=self.env,
                input=b"3\r\n", capture_output=True, timeout=30,
            )
            self.assertEqual(result.returncode, 1, result)
            self.assertIn(b"bootstrap.log", result.stdout)
            log = self.log.read_text(encoding="utf-16")
            self.assertTrue(log.startswith("原记录\n"))
            self.assertIn("缺少 python.exe 或 pyvenv.cfg", log)
            self.assertIn("改成未使用的名称", log)
            self.assertEqual(marker.read_bytes(), b"keep")
            self.assertFalse((self.root / ".packages").exists())

        def test_moved_interpreter_is_diagnosed_without_modifying_config(self):
            venv.EnvBuilder(with_pip=False).create(self.env_dir)
            config = self.env_dir / "pyvenv.cfg"
            original = "home = " + str(self.root / "已移动") + "\n"
            config.write_text(original, encoding="utf-8")
            log = self.launch(1)
            self.assertIn("安装目录可能已移动或损坏", log)
            self.assertIn("原环境已保留", log)
            self.assertEqual(config.read_text(encoding="utf-8"), original)
            self.assertFalse((self.root / ".packages").exists())

        def test_missing_dependencies_then_real_python_in_chinese_directory(self):
            venv.EnvBuilder(with_pip=False).create(self.env_dir)
            log = self.launch(1)
            self.assertIn("画布依赖缺失", log)
            self.assertIn("ModuleNotFoundError", log)
            self.assertNotIn("Python 缺少 Tk", log)
            packages = self.env_dir / "Lib/site-packages"
            (packages / "test.pth").write_text("\n".join(site.getsitepackages()), encoding="utf-8")
            self.launch(0)
            self.assertFalse((self.root / ".packages").exists())

        def test_dependency_hash_failure_explained_before_retry(self):
            source = (self.root / "bootstrap.ps1").read_text(encoding="utf-8-sig")
            functions = source[:source.index("function Assert-CanvasEnvironment")]
            probe = self.root / "probe.ps1"
            probe.write_text(functions + """
Invoke-SetupStep $env:TEST_PYTHON @("-I", "-c", "print('WARN Skipping file for pillow: old'); print('Hash mismatch for wheel'); exit(1)") "fallback"
""", encoding="utf-8-sig")
            result = subprocess.run(
                [str(self.shell), "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
                 'try { & .\\probe.ps1 } catch { Add-Content -LiteralPath bootstrap.log -Value $_.Exception.Message -Encoding UTF8; exit 1 }'],
                cwd=self.root, env=dict(self.env, TEST_PYTHON=sys.executable), capture_output=True, timeout=30,
            )
            self.assertEqual(result.returncode, 1, result)
            log = self.log.read_text(encoding="utf-8-sig")
            self.assertIn("Hash mismatch for wheel", log)
            self.assertIn("校验清单不一致", log)
            self.assertNotIn("WARN Skipping file", log)

        def test_corrupt_archive_never_runs_or_publishes(self):
            cache = self.root / ".packages"
            cache.mkdir()
            (cache / "uv-0.10.4.zip").write_bytes(b"corrupt")
            self.env["PSModulePath"] = str(self.shell.parent / "Modules")
            result = subprocess.run(
                [str(self.shell), "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
                 'function Invoke-WebRequest { Write-Host "OFFLINE_STUB" }; '
                 '& .\\bootstrap.ps1 -Source direct; exit $LASTEXITCODE'],
                cwd=self.root, env=self.env, capture_output=True, timeout=30,
            )
            self.assertEqual(result.returncode, 1, result)
            self.assertIn(b"OFFLINE_STUB", result.stdout)
            self.assertIn("安装包校验失败", self.log.read_text(encoding="utf-8-sig"))
            self.assertFalse(self.env_dir.exists())
            self.assertFalse((cache / "uv.exe").exists())
