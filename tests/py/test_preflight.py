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
