import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from scripts import preflight


class PreflightTests(TestCase):
    def test_empty_or_unlocked_requirements_are_not_evidence(self):
        for value in ("# comment", "aiohttp>=3", "pillow==13.0.0", "a==1 --hash=sha256:123"):
            with self.assertRaises(ValueError):
                preflight.inventory(value)

    def test_version_and_license_must_exist(self):
        lock = "test==1 \\\n    --hash=sha256:" + "a" * 64
        with patch.object(preflight.metadata, "distribution") as distribution:
            dist = distribution.return_value
            dist.requires = []
            dist.version = "2"
            with self.assertRaisesRegex(ValueError, "实际 2"):
                preflight.inventory(lock)
            dist.version = "1"
            dist.files = []
            with self.assertRaisesRegex(ValueError, "许可文件"):
                preflight.inventory(lock)
            dist.files = [Path("LICENSE")]
            dist.locate_file.return_value = Path(__file__)
            self.assertEqual(preflight.inventory(lock)[0]["package"], "test")

            with self.assertRaisesRegex(ValueError, "缺少依赖 aiohttp"):
                preflight.inventory(lock, "aiohttp>=3.11")
            with self.assertRaisesRegex(ValueError, "重复"):
                preflight.inventory(lock + "\n" + lock.replace("test", "TEST"))
            dist.requires = ["sub_dep>=2"]
            with self.assertRaisesRegex(ValueError, "缺少依赖 sub-dep"):
                preflight.inventory(lock)

    def test_reject_identical_runtime_despite_different_git_revision(self):
        with patch.object(preflight.portable, "sources", return_value={"app": b"old"}):
            with self.assertRaisesRegex(ValueError, "运行文件"):
                preflight.compare_versions("previous", {"app": b"old"})
            preflight.compare_versions("previous", {"app": b"new"})

    def test_optimized_environment_cannot_disable_assertions(self):
        with TemporaryDirectory() as tmp, patch.dict(os.environ, PYTHONOPTIMIZE="1"):
            with self.assertRaises(RuntimeError):
                preflight.check([sys.executable, "-c", "assert 23 == 24; print('PASS')"], Path(tmp) / "test.log")

    def test_inherited_node_filters_cannot_hide_failure(self):
        flag = "--test-name-pattern=other"
        with TemporaryDirectory() as tmp, patch.dict(os.environ, NODE_OPTIONS=flag, npm_config_node_options=flag):
            fixture = Path(tmp) / "fail.test.mjs"
            fixture.write_text("import test from 'node:test'; test('required', () => { throw Error('must run'); });")
            log = Path(tmp) / "test.log"
            with self.assertRaises(RuntimeError):
                preflight.check(["node", "--test", str(fixture)], log)
            self.assertIn(b"must run", log.read_bytes())

    def test_no_silent_pass_and_no_overwrite(self):
        with TemporaryDirectory() as tmp:
            for i, code in enumerate(("pass", "print('error'); raise SystemExit(1)")):
                log = Path(tmp) / f"{i}.log"
                with self.assertRaises(RuntimeError):
                    preflight.check([sys.executable, "-c", code], log)
                with self.assertRaises(FileExistsError):
                    preflight.check([sys.executable, "-c", "print(1)"], log)

    def test_dirty_tree_blocks_before_assembly(self):
        with patch.object(preflight.portable, "git", return_value=b" M js/app.js"):
            with self.assertRaisesRegex(ValueError, "未提交"):
                preflight.clean_revision()
