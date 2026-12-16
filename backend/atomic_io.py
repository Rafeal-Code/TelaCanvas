"""Shared atomic file writes and SHA-256 file hashing."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Callable


def sha256_file(path: Path) -> str:
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def atomic_write_bytes(path: Path, data: bytes, *, fsync: bool = False) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".tmp", delete=False) as tmp:
        tmp_path = Path(tmp.name)
        try:
            tmp.write(data)
            tmp.flush()
            if fsync:
                os.fsync(tmp.fileno())
            tmp.close()
            os.replace(tmp_path, target)
        finally:
            tmp.close()
            tmp_path.unlink(missing_ok=True)


def atomic_write_text(
    path: Path,
    text: str,
    *,
    encoding: str = "utf-8",
    fsync: bool = False,
) -> None:
    atomic_write_bytes(path, text.encode(encoding), fsync=fsync)


def atomic_write_json(
    path: Path,
    payload: object,
    *,
    indent: int | None = 2,
    fsync: bool = False,
) -> None:
    body = json.dumps(payload, ensure_ascii=False, indent=indent)
    atomic_write_text(path, body, encoding="utf-8", fsync=fsync)


def atomic_copy_file(src: Path, dest: Path) -> None:
    target = Path(dest)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix="." + target.name + ".", suffix=".tmp", delete=False) as tmp:
        tmp_path = Path(tmp.name)
    try:
        shutil.copyfile(src, tmp_path)
        os.replace(tmp_path, target)
    finally:
        tmp_path.unlink(missing_ok=True)


def atomic_write_via(dest: Path, producer: Callable[[Path], None]) -> None:
    """Write into a unique sibling temp dir, invoke producer, and atomically replace dest."""
    target = Path(dest)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        dir=target.parent, prefix="." + target.name + ".", ignore_cleanup_errors=True
    ) as tmp_dir:
        tmp = Path(tmp_dir) / ("." + target.name)
        producer(tmp)
        os.replace(tmp, target)
