from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from types import SimpleNamespace

import psutil

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from process_supervisor import ProcessSupervisor


def fake_process(pid):
    if pid == 13:
        raise psutil.NoSuchProcess(pid)
    if pid == 14:
        return SimpleNamespace(create_time=lambda: 14.0, is_running=lambda: True, status=lambda: psutil.STATUS_ZOMBIE)
    if pid == 15:
        raise psutil.AccessDenied(pid)
    return SimpleNamespace(create_time=lambda: float(pid), is_running=lambda: True)


def supervisor(root, popen):
    return ProcessSupervisor(
        root, probe=SimpleNamespace(port_open=lambda _: False),
        popen_fn=popen, process_lookup_fn=fake_process,
    )


class StartClaimTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_one_start_across_supervisors_and_separate_launchers_until_marker_is_live(self):
        entered, release = Event(), Event()
        calls = []

        def fake_popen(cmd, **_):
            calls.append(cmd)
            if len(calls) == 1:
                entered.set()
                self.assertTrue(release.wait(20))
            return SimpleNamespace(pid=101)

        first = supervisor(self.root, fake_popen)
        second = supervisor(self.root, fake_popen)
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(first.start, 17888, ["first"], self.root)
            try:
                self.assertTrue(entered.wait(5))
                self.assertFalse(second.start(17888, ["second"], self.root))
                self.assertFalse(second.process_exited(17888))
                # A second interpreter simulates a second double-click. Its Popen is fake too.
                peer = subprocess.run(
                    [sys.executable, str(Path(__file__).resolve()), "--peer", str(self.root)],
                    capture_output=True, text=True, timeout=12, cwd=self.root,
                )
                self.assertEqual(peer.returncode, 0, peer.stderr)
                self.assertEqual(peer.stdout.strip(), "False")
                self.assertTrue(second.start(17860, ["other"], self.root))
            finally:
                release.set()
            self.assertTrue(pending.result(timeout=5))
        self.assertFalse(second.start(17888, ["later"], self.root))
        self.assertEqual(calls, [["first"], ["other"]])
        self.assertEqual((self.root / "17888.starting").read_text(encoding="utf8"), "101 101.0")

    def test_live_handle_or_unverifiable_owner_prevents_a_duplicate(self):
        marker = self.root / "17888.starting"
        child = SimpleNamespace(pid=101, poll=lambda: None)
        owner = supervisor(self.root, lambda *a, **kw: child)
        self.assertTrue(owner.start(17888, ["first"], self.root))
        marker.write_bytes(b"")
        self.assertFalse(owner.start(17888, ["again"], self.root))
        marker.write_bytes(b"15 15.0")
        self.assertFalse(supervisor(self.root, self.fail).start(17888, ["duplicate"], self.root))
        self.assertEqual(marker.read_bytes(), b"15 15.0")

    def test_stale_marker_or_failed_start_does_not_block_retry(self):
        marker = self.root / "17888.starting"
        for old in [b"", b"broken", b"\xff", b"13 13.0", b"14 14.0", b"101 0.5"]:
            with self.subTest(old=old):
                marker.write_bytes(old)
                def fail(*args, **kwargs):
                    raise FileNotFoundError("mock missing executable")

                with self.assertRaises(FileNotFoundError):
                    supervisor(self.root, fail).start(17888, ["failed"], self.root)
                retry = supervisor(self.root, lambda *a, **kw: SimpleNamespace(pid=101))
                self.assertTrue(retry.start(17888, ["retry"], self.root))
                self.assertFalse(retry.start(17888, ["duplicate"], self.root))
                self.assertEqual(marker.read_bytes(), b"101 101.0")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--peer"]:
        folder = Path(sys.argv[2])
        sup = supervisor(folder, lambda *a, **kw: SimpleNamespace(pid=202))
        print(sup.start(17888, ["peer"], folder))
    else:
        unittest.main()
