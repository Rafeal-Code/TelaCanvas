from pathlib import Path
import json
import os
import shutil
import tempfile
import hashlib
import subprocess
import library

root = Path(__file__).resolve().parent.parent
outputs = root / "Tela" / "outputs"


def stage(raw):
    src = Path(raw).resolve()
    libs = (
        json.loads(library.config.read_text("utf8")) if library.config.exists() else []
    )
    allowed = [Path(x).resolve() for x in libs] + [
        outputs,
        root / "SeedVR2" / "output",
        root / "MieTela" / "projects",
    ]
    if (
        not src.is_file()
        or not any(src.is_relative_to(r) for r in allowed)
        or src.suffix[1:].lower() not in library.types
    ):
        raise ValueError("素材不存在或不在已接入的目录中：" + src.name)
    if (
        str(src).isascii()
        and src.parent.parent == outputs
        and src.parent.name in ("images", "videos", "swaps", "upscales", "uploads")
    ):
        dest = src
    else:
        with src.open("rb") as f:
            digest = hashlib.file_digest(f, "sha256").hexdigest()
        dest = outputs / "uploads" / ("canvas_" + digest[:32] + src.suffix.lower())
        if not dest.exists() or dest.stat().st_size != src.stat().st_size:
            with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as temp:
                tmp = Path(temp.name)
            try:
                shutil.copyfile(src, tmp)
                os.replace(tmp, dest)
            finally:
                tmp.unlink(missing_ok=True)
    res = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "csv=p=0",
            str(dest),
        ],
        capture_output=True,
        timeout=40,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    if res.returncode or not res.stdout.strip():
        raise ValueError("无法解码参考素材，请检查文件：" + src.name)
    return str(dest)
