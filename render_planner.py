"""Pure timeline render planning (ffmpeg filter_complex) and 3D scene validation."""

from __future__ import annotations

import hashlib
import json
import math
import shutil
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Callable, Sequence

from media_cli import MediaCLI, VideoInfo
from media_workspace import MediaWorkspace

MIN_FREE_BYTES = 1024**3
FRAME_RATE = 24
AUDIO_RATE = 48000
MAX_SEGMENTS_PER_PASS = 32
MAX_TOTAL_CLIPS = 10_000
BATCH_SEGMENTS = 16
MIN_BATCH_SEGMENTS = 4
BATCH_BYTES_PER_SEGMENT = 200 * 1024**2
INTERMEDIATE_CRF = "16"
BYTES_PER_SECOND_ESTIMATE = 1_000_000
ASSUMED_SECONDS_PER_CLIP = 8.0
SEGMENT_DIR = ".segments"
ENCODE_ARGS = [
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-threads",
    "4",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
]
SIGNATURE_LABELS = ("宽", "高", "帧率", "像素格式", "采样率", "声道")


@dataclass(frozen=True)
class RenderPlan:
    args: list[str]
    filter_complex: str
    width: int
    height: int
    duration: float = 0.0


def snap_duration(seconds: float, fps: int = FRAME_RATE) -> float:
    """把时长吸附到整数帧；至少一帧。"""
    frames = max(1, int(round(float(seconds) * fps)))
    return round(frames / fps, 6)


def plan_render_batches(clips: Sequence[dict], *, batch_size: int) -> list[list[dict]]:
    """按目标批大小均分切批，避免出现只有 1 段的尾巴。"""
    total = len(clips)
    if total <= 0 or batch_size <= 0:
        return []
    count = max(1, (total + batch_size // 2) // batch_size)
    base, extra = divmod(total, count)
    batches: list[list[dict]] = []
    offset = 0
    for i in range(count):
        size = base + (1 if i < extra else 0)
        batches.append(list(clips[offset : offset + size]))
        offset += size
    return batches


def validate_scene_boxes(boxes: object) -> list[list[float]]:
    if not isinstance(boxes, list) or not 1 <= len(boxes) <= 50:
        raise ValueError("场景坐标无效")
    validated: list[list[float]] = []
    for b in boxes:
        if (
            not isinstance(b, (list, tuple))
            or len(b) != 6
            or not all(
                isinstance(v, (int, float))
                and not isinstance(v, bool)
                and math.isfinite(v)
                and abs(v) <= 100
                for v in b
            )
            or min(b[3:]) <= 0
        ):
            raise ValueError("场景坐标无效")
        validated.append([float(v) for v in b])
    return validated


def _parse_trim_time(raw: object, default: float, label: str) -> float:
    if raw is None or raw == "":
        return default
    if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
        raise ValueError(f"{label}无效")
    try:
        return float(raw)
    except (TypeError, ValueError):
        raise ValueError(f"{label}无效")


def build_render_plan(
    clips: Sequence[dict[str, object]],
    *,
    resolve_source: Callable[[str], Path],
    probe_video: Callable[[Path], VideoInfo],
    size: tuple[int, int] | None = None,
) -> RenderPlan:
    """Validate 1..32 clips and build deterministic ffmpeg arguments + filter_complex."""
    if not isinstance(clips, (list, tuple)) or not 1 <= len(clips) <= MAX_SEGMENTS_PER_PASS:
        raise ValueError(f"一次合成 1–{MAX_SEGMENTS_PER_PASS} 段")
    args: list[str] = ["ffmpeg", "-v", "error", "-nostdin", "-n"]
    graphs: list[str] = []
    streams = ""
    index = 0
    width = 0
    height = 0
    total = 0.0

    for i, clip in enumerate(clips):
        if not isinstance(clip, dict) or not clip.get("path"):
            raise ValueError(f"第 {i + 1} 段缺少视频路径")
        src = resolve_source(str(clip["path"]))
        info = probe_video(src)
        if i == 0:
            if size is None:
                width = info.width // 2 * 2
                height = info.height // 2 * 2
            else:
                width, height = int(size[0]), int(size[1])
            if width <= 0 or height <= 0:
                raise ValueError("视频分辨率无效")
        start = _parse_trim_time(clip.get("start"), 0.0, f"第 {i + 1} 段入点")
        end = _parse_trim_time(clip.get("end"), info.duration, f"第 {i + 1} 段出点")
        if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end <= info.duration + 0.04):
            raise ValueError(f"第 {i + 1} 段入出点无效，原长 {info.duration:.2f} 秒")
        duration = snap_duration(end - start)
        if start + duration > info.duration + 0.04:
            raise ValueError(f"第 {i + 1} 段入出点太短或超出片长")
        total += duration
        args += ["-ss", str(start), "-t", str(duration), "-i", str(src)]
        graphs.append(
            f"[{index}:v]scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,"
            f"format=yuv420p,setpts=PTS-STARTPTS[v{i}]"
        )
        if not info.has_audio:
            args += [
                "-f",
                "lavfi",
                "-t",
                str(duration),
                "-i",
                "anullsrc=cl=stereo:r=48000",
            ]
            index += 1
        graphs.append(
            f"[{index}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
            f"apad,atrim=duration={duration},asetpts=PTS-STARTPTS[a{i}]"
        )
        streams += f"[v{i}][a{i}]"
        index += 1

    graphs.append(streams + f"concat=n={len(clips)}:v=1:a=1[v][a]")
    return RenderPlan(
        args=args,
        filter_complex=";".join(graphs),
        width=width,
        height=height,
        duration=round(total, 6),
    )


class RenderPlanner:
    """Coordinates timeline rendering and Blender scene export via injected MediaWorkspace & MediaCLI."""

    def __init__(
        self,
        workspace: MediaWorkspace,
        cli: MediaCLI,
        *,
        free_bytes_fn: Callable[[Path], int] | None = None,
    ) -> None:
        self.workspace = workspace
        self.cli = cli
        self._free_bytes = free_bytes_fn

    def _get_free_bytes(self, folder: Path) -> int:
        if self._free_bytes is not None:
            return int(self._free_bytes(folder))
        return shutil.disk_usage(folder).free

    def render(self, clips: Sequence[dict[str, object]]) -> dict[str, str]:
        clips = self._validate_clips(clips)
        exports = self.workspace.exports_dir
        exports.mkdir(parents=True, exist_ok=True)
        self._ensure_disk(clips)

        dest = exports / ("cut_" + uuid.uuid4().hex[:12] + ".mp4")
        if len(clips) <= MAX_SEGMENTS_PER_PASS:
            self._render_single(clips, dest)
        else:
            batch_size = self._batch_size()
            size = self._target_size(clips)
            session = self._session_dir(clips, batch_size)
            segments = self._render_batches(clips, session, size=size, batch_size=batch_size)
            self._assemble(segments, dest)
            shutil.rmtree(session, ignore_errors=True)
        return {
            "path": str(dest),
            "url": "/prod/movie/剪辑成片/" + dest.name,
        }

    # -- validation / planning ------------------------------------------------

    def _validate_clips(self, clips: object) -> list[dict[str, object]]:
        if not isinstance(clips, (list, tuple)) or not clips:
            raise ValueError(f"一次合成 1–{MAX_TOTAL_CLIPS} 段")
        if len(clips) > MAX_TOTAL_CLIPS:
            raise ValueError(f"一次合成最多 {MAX_TOTAL_CLIPS} 段")
        for i, clip in enumerate(clips):
            if not isinstance(clip, dict) or not clip.get("path"):
                raise ValueError(f"第 {i + 1} 段缺少视频路径")
        return list(clips)

    def _ensure_disk(self, clips: Sequence[dict[str, object]]) -> None:
        needed = max(
            MIN_FREE_BYTES,
            int(
                len(clips)
                * ASSUMED_SECONDS_PER_CLIP
                * BYTES_PER_SECOND_ESTIMATE
                * 2.5
            ),
        )
        if self._get_free_bytes(self.workspace.exports_dir) < needed:
            raise ValueError(f"磁盘不足，需要约 {needed / 1024**3:.1f} GB")

    def _target_size(self, clips: Sequence[dict[str, object]]) -> tuple[int, int]:
        plan = build_render_plan(
            clips[:1],
            resolve_source=self._resolve_source,
            probe_video=self.cli.probe_video,
        )
        return plan.width, plan.height

    def _resolve_source(self, raw: str) -> Path:
        return self.workspace.resolve_generated_source(raw, exists=True)

    def _batch_size(self) -> int:
        size = BATCH_SEGMENTS
        try:
            import psutil

            available = int(psutil.virtual_memory().available)
        except Exception:
            return size
        while (
            size > MIN_BATCH_SEGMENTS
            and available < size * BATCH_BYTES_PER_SEGMENT + MIN_FREE_BYTES
        ):
            size //= 2
        return size

    # -- single pass (today's behaviour, ≤32 clips) ----------------------------

    def _render_single(self, clips: Sequence[dict[str, object]], dest: Path) -> None:
        plan = build_render_plan(
            clips,
            resolve_source=self._resolve_source,
            probe_video=self.cli.probe_video,
        )
        tmp = dest.with_name("." + dest.name)
        try:
            self.cli.run_ffmpeg(
                plan.args
                + [
                    "-filter_complex",
                    plan.filter_complex,
                    "-map",
                    "[v]",
                    "-map",
                    "[a]",
                    *ENCODE_ARGS,
                    str(tmp),
                ],
                timeout=3600.0,
            )
            self.cli.probe_video(tmp)
            tmp.rename(dest)
        finally:
            tmp.unlink(missing_ok=True)

    # -- batched path (>32 clips) ---------------------------------------------

    def _session_dir(self, clips: Sequence[dict[str, object]], batch_size: int) -> Path:
        payload = json.dumps(
            {
                "clips": [self._clip_spec(c) for c in clips],
                "params": {
                    "fps": FRAME_RATE,
                    "crf": INTERMEDIATE_CRF,
                    "preset": "veryfast",
                    "audio": f"aac/{AUDIO_RATE}/2",
                    "batch_size": batch_size,
                },
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        key = hashlib.sha1(payload.encode("utf8")).hexdigest()[:12]
        session = self.workspace.exports_dir / SEGMENT_DIR / key
        session.mkdir(parents=True, exist_ok=True)
        return session

    @staticmethod
    def _clip_spec(clip: dict[str, object]) -> dict[str, object]:
        return {
            "path": str(clip.get("path")),
            "start": clip.get("start"),
            "end": clip.get("end"),
        }

    @staticmethod
    def _probe_signature(info: VideoInfo) -> tuple[int, int, float, str, int, int]:
        return (
            int(info.width),
            int(info.height),
            round(float(info.fps), 3),
            str(info.pix_fmt),
            int(info.sample_rate),
            int(info.channels),
        )

    @staticmethod
    def _manifest_params(size: tuple[int, int], batch_size: int) -> dict[str, object]:
        return {
            "fps": FRAME_RATE,
            "width": size[0],
            "height": size[1],
            "crf": INTERMEDIATE_CRF,
            "preset": "veryfast",
            "audio": f"aac/{AUDIO_RATE}/2",
            "batch_size": batch_size,
        }

    @staticmethod
    def _load_manifest(path: Path, key: str) -> dict[str, object]:
        try:
            data = json.loads(path.read_text(encoding="utf8"))
        except (OSError, ValueError):
            return {}
        if isinstance(data, dict) and data.get("version") == 1 and data.get("key") == key:
            return data
        return {}

    @staticmethod
    def _save_manifest(path: Path, manifest: dict[str, object]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf8")
        tmp.replace(path)

    def _render_batches(
        self,
        clips: Sequence[dict[str, object]],
        session: Path,
        *,
        size: tuple[int, int],
        batch_size: int,
    ) -> list[Path]:
        key = session.name
        params = self._manifest_params(size, batch_size)
        expected = (size[0], size[1], float(FRAME_RATE), "yuv420p", AUDIO_RATE, 2)
        batches = plan_render_batches(clips, batch_size=batch_size)
        manifest_path = session / "manifest.json"
        previous = self._load_manifest(manifest_path, key)
        old = {
            entry.get("index"): entry
            for entry in (previous.get("batches") or [])
            if isinstance(entry, dict)
        }
        entries: list[dict[str, object]] = []
        offset = 0
        for i, batch in enumerate(batches):
            done = old.get(i) or {}
            entries.append(
                {
                    "index": i,
                    "clips": [[offset, offset + len(batch)]],
                    "file": f"seg_{i:02d}.mp4",
                    "signature": done.get("signature"),
                    "duration": done.get("duration"),
                    "done": bool(done.get("done")),
                }
            )
            offset += len(batch)
        manifest: dict[str, object] = {
            "version": 1,
            "key": key,
            "created_at": previous.get("created_at") or datetime.now().astimezone().isoformat(timespec="seconds"),
            "params": params,
            "clips": [self._clip_spec(c) for c in clips],
            "batches": entries,
        }

        segments: list[Path] = []
        for i, batch in enumerate(batches):
            name = entries[i]["file"]
            target = session / str(name)
            if entries[i]["done"] and target.is_file():
                try:
                    if self._probe_signature(self.cli.probe_video(target)) == expected:
                        segments.append(target)
                        continue
                except (OSError, ValueError):
                    pass
            plan = build_render_plan(
                batch,
                resolve_source=self._resolve_source,
                probe_video=self.cli.probe_video,
                size=size,
            )
            tmp = session / ("." + str(name))
            try:
                self.cli.run_ffmpeg(
                    plan.args
                    + [
                        "-filter_complex",
                        plan.filter_complex,
                        "-map",
                        "[v]",
                        "-map",
                        "[a]",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "veryfast",
                        "-crf",
                        INTERMEDIATE_CRF,
                        "-threads",
                        "4",
                        "-c:a",
                        "aac",
                        "-movflags",
                        "+faststart",
                        str(tmp),
                    ],
                    timeout=3600.0,
                )
                info = self.cli.probe_video(tmp)
                signature = self._probe_signature(info)
                if signature != expected:
                    diff = "、".join(
                        f"{label} {got}≠{want}"
                        for label, got, want in zip(SIGNATURE_LABELS, signature, expected)
                        if got != want
                    )
                    raise ValueError(f"第 {i + 1} 批参数不一致（{diff}）")
                tmp.replace(target)
            finally:
                tmp.unlink(missing_ok=True)
            entries[i].update(
                {
                    "signature": list(signature),
                    "duration": round(float(info.duration), 6),
                    "done": True,
                }
            )
            self._save_manifest(manifest_path, manifest)
            segments.append(target)
        return segments

    def _assemble(self, segments: Sequence[Path], dest: Path) -> None:
        listing = segments[0].parent / "list.txt"
        lines = ["ffconcat version 1.0"]
        lines += [f"file '{self._ffconcat_path(p)}'" for p in segments]
        listing.write_text("\n".join(lines) + "\n", encoding="utf8")
        tmp = dest.with_name("." + dest.name)
        try:
            self.cli.run_ffmpeg(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-nostdin",
                    "-n",
                    "-f",
                    "concat",
                    "-safe",
                    "0",
                    "-i",
                    str(listing),
                    "-map",
                    "0:v",
                    "-map",
                    "0:a",
                    *ENCODE_ARGS,
                    str(tmp),
                ],
                timeout=3600.0,
            )
            self.cli.probe_video(tmp)
            tmp.rename(dest)
        finally:
            tmp.unlink(missing_ok=True)

    @staticmethod
    def _ffconcat_path(path: Path) -> str:
        return str(path.resolve()).replace("'", "'\\''")

    def export_scene(self, boxes: object) -> dict[str, str]:
        valid = validate_scene_boxes(boxes)
        blend_file = self.cli.build_blender_scene(valid, self.workspace.scenes_dir)
        return {"file": str(blend_file)}
