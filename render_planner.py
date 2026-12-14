"""Pure timeline render planning (ffmpeg filter_complex) and 3D scene validation."""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

from media_cli import MediaCLI, VideoInfo
from media_workspace import MediaWorkspace

MIN_FREE_BYTES = 1024**3


@dataclass(frozen=True)
class RenderPlan:
    args: list[str]
    filter_complex: str
    width: int
    height: int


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
) -> RenderPlan:
    """Validate 1..32 clips and build deterministic ffmpeg arguments + filter_complex."""
    if not isinstance(clips, (list, tuple)) or not 1 <= len(clips) <= 32:
        raise ValueError("一次合成 1–32 段")
    args: list[str] = ["ffmpeg", "-v", "error", "-nostdin", "-n"]
    graphs: list[str] = []
    streams = ""
    index = 0
    width = 0
    height = 0

    for i, clip in enumerate(clips):
        if not isinstance(clip, dict) or not clip.get("path"):
            raise ValueError(f"第 {i + 1} 段缺少视频路径")
        src = resolve_source(str(clip["path"]))
        info = probe_video(src)
        if i == 0:
            width = info.width // 2 * 2
            height = info.height // 2 * 2
            if width <= 0 or height <= 0:
                raise ValueError("视频分辨率无效")
        start = _parse_trim_time(clip.get("start"), 0.0, f"第 {i + 1} 段入点")
        end = _parse_trim_time(clip.get("end"), info.duration, f"第 {i + 1} 段出点")
        if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end <= info.duration + 0.04):
            raise ValueError(f"第 {i + 1} 段入出点无效，原长 {info.duration:.2f} 秒")
        duration = end - start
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
        import shutil

        return shutil.disk_usage(folder).free

    def render(self, clips: Sequence[dict[str, object]]) -> dict[str, str]:
        if not isinstance(clips, (list, tuple)) or not 1 <= len(clips) <= 32:
            raise ValueError("一次合成 1–32 段")
        exports = self.workspace.exports_dir
        exports.mkdir(parents=True, exist_ok=True)
        if self._get_free_bytes(exports) < MIN_FREE_BYTES:
            raise ValueError("磁盘不足 1 GB")

        plan = build_render_plan(
            clips,
            resolve_source=lambda raw: self.workspace.resolve_generated_source(raw, exists=True),
            probe_video=self.cli.probe_video,
        )
        dest = exports / ("cut_" + uuid.uuid4().hex[:12] + ".mp4")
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
                    str(tmp),
                ],
                timeout=3600.0,
            )
            self.cli.probe_video(tmp)
            tmp.rename(dest)
        finally:
            tmp.unlink(missing_ok=True)
        return {
            "path": str(dest),
            "url": "/prod/movie/剪辑成片/" + dest.name,
        }

    def export_scene(self, boxes: object) -> dict[str, str]:
        valid = validate_scene_boxes(boxes)
        blend_file = self.cli.build_blender_scene(valid, self.workspace.scenes_dir)
        return {"file": str(blend_file)}
