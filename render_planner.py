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
from typing import Callable, Iterable, Sequence

from media_cli import MediaCLI, VideoInfo
from media_workspace import MediaWorkspace, media_digest

MIN_FREE_BYTES = 1024**3
FRAME_RATE = 24
AUDIO_RATE = 48000
MAX_SEGMENTS_PER_PASS = 32
MAX_TOTAL_CLIPS = 10_000
BATCH_SEGMENTS = 16
MIN_BATCH_SEGMENTS = 4
BATCH_BYTES_PER_SEGMENT = 200 * 1024**2
INTERMEDIATE_CRF = "16"
ASSUMED_SECONDS_PER_CLIP = 8.0
SEGMENT_DIR = ".segments"
MANIFEST_VERSION = 2
# -- cost budget model (round-7; constants measured on ffmpeg 7.1.5 / 5 vCPU) ----
BUDGET_MODEL_VERSION = 1
BPP_TABLE = {16: 0.057, 18: 0.042, 23: 0.019, 28: 0.010}
BPP_RESOLUTION_FACTOR = ((600_000, 1.28), (3_000_000, 1.0), (math.inf, 0.87))
TIME_PER_SECOND = {
    (1920, 1080): 0.196,
    (1280, 720): 0.130,
    (854, 480): 0.092,
    (3840, 2160): 0.719,
}
PRESET_FACTOR = {"ultrafast": 0.58, "veryfast": 1.0, "medium": 1.89, "slow": 2.42}
PRESET_SIZE_FACTOR = {"ultrafast": 3.4, "veryfast": 1.0, "medium": 1.08, "slow": 1.04}
PROBE_SECONDS_PER_CLIP = 0.17  # 本机 ffprobe 实测 171 ms/段
PLAN_SECONDS_BASE = 0.3  # 每次渲染的 filter_complex/清单装配固定开销
INTERMEDIATE_CRF_TIME_FACTOR = 1.1  # 中间片 crf16 相对终片 crf23 的编码耗时比
ASSEMBLE_REENCODE_PER_SECOND = 0.16
ASSEMBLE_COPY_PER_SECOND = 0.004
CONTENT_CLASS_FACTOR = {"simple": 0.7, "ai": 1.0, "complex": 6.0}
CONTENT_BPP_SPLIT = (0.008, 0.15)
DISK_HEADROOM = 1.1
DEFAULT_TARGET_SIZE = (1920, 1080)
MIN_CRF = 0
MAX_CRF = 51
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


# -- cost budget (pure, no disk / ffmpeg access) ------------------------------


def _num(raw: object, label: str) -> float:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise ValueError(f"{label}无效")
    value = float(raw)
    if not math.isfinite(value):
        raise ValueError(f"{label}无效")
    return value


def _budget_size(size: object, clips: Sequence[dict]) -> tuple[int, int]:
    if size is None:
        first = next(
            (
                c
                for c in clips
                if isinstance(c.get("width"), int)
                and isinstance(c.get("height"), int)
                and not isinstance(c.get("width"), bool)
                and c["width"] > 0
                and c["height"] > 0
            ),
            None,
        )
        if first is None:
            raise ValueError("缺少目标分辨率")
        return int(first["width"]), int(first["height"])
    if not isinstance(size, (list, tuple)) or len(size) != 2:
        raise ValueError("分辨率无效")
    width, height = size
    for value in (width, height):
        if isinstance(value, bool) or not isinstance(value, int) or not 16 <= value <= 16384:
            raise ValueError("分辨率无效")
    return int(width), int(height)


def _budget_crf(crf: object) -> int:
    if isinstance(crf, bool) or not isinstance(crf, (int, float, str)):
        raise ValueError("CRF 无效")
    try:
        value = float(crf)
    except (TypeError, ValueError):
        raise ValueError("CRF 无效")
    if not math.isfinite(value) or not MIN_CRF <= value <= MAX_CRF:
        raise ValueError("CRF 无效")
    return int(round(value))


def _budget_preset(preset: object) -> str:
    key = str(preset or "veryfast").strip().lower()
    if key not in PRESET_FACTOR:
        raise ValueError(f"未知 preset：{preset}")
    return key


def _bpp_for_crf(crf: int) -> float:
    """CRF → bpp：以 crf23 为锚点按「CRF +6 体积减半」外推。

    BPP_TABLE 记录 round-6 实测锚点（crf16/18 比指数律高约 20%，属内容相关偏差）；
    模型用单一指数律保证「每 +6 停体积减半」，中间片 crf16 也走同一曲线。
    """
    return BPP_TABLE[23] * 2 ** ((23 - crf) / 6.0)


def _bpp_resolution_factor(size: tuple[int, int]) -> float:
    pixels = size[0] * size[1]
    for limit, factor in BPP_RESOLUTION_FACTOR:
        if pixels <= limit:
            return factor
    return BPP_RESOLUTION_FACTOR[-1][1]


def _time_per_second(size: tuple[int, int]) -> float:
    if size in TIME_PER_SECOND:
        return TIME_PER_SECOND[size]
    pixels = size[0] * size[1]
    anchor = min(TIME_PER_SECOND, key=lambda s: abs(s[0] * s[1] - pixels))
    return TIME_PER_SECOND[anchor] * (pixels / (anchor[0] * anchor[1])) ** 0.6


def _content_class(content_bpp: float | None) -> str:
    if content_bpp is None:
        return "ai"
    simple, complex_from = CONTENT_BPP_SPLIT
    if content_bpp < simple:
        return "simple"
    if content_bpp > complex_from:
        return "complex"
    return "ai"


def _clip_span(clip: dict, index: int) -> float:
    """返回吸附到整帧后的片段时长；end 缺省取源片时长或 ASSUMED_SECONDS_PER_CLIP。"""
    label = f"第 {index + 1} 段"
    source: float | None = None
    if clip.get("duration") is not None:
        source = _num(clip.get("duration"), f"{label}时长")
        if source <= 0:
            raise ValueError(f"{label}时长无效")
    start = _parse_trim_time(clip.get("start"), 0.0, f"{label}入点")
    end = _parse_trim_time(
        clip.get("end"), source if source is not None else ASSUMED_SECONDS_PER_CLIP, f"{label}出点"
    )
    if not (math.isfinite(start) and math.isfinite(end) and 0 <= start < end):
        raise ValueError(f"{label}入出点无效")
    if source is not None and end > source + 0.04:
        raise ValueError(f"{label}入出点超出片长")
    duration = snap_duration(end - start)
    if source is not None and start + duration > source + 0.04:
        raise ValueError(f"{label}入出点太短或超出片长")
    return duration


def measure_content_bpp(clips: Sequence[dict]) -> float | None:
    """用 clips 上已实测的 bytes/duration/width/height/fps 反推源片 bpp；不足则 None。"""
    bits = 0.0
    pixels = 0.0
    for clip in clips:
        try:
            raw_bytes = _num(clip.get("bytes"), "源片字节")
            length = _num(clip.get("duration"), "源片时长")
            width = _num(clip.get("width"), "源片宽度")
            height = _num(clip.get("height"), "源片高度")
        except ValueError:
            continue
        fps = clip.get("fps")
        fps_value = float(fps) if isinstance(fps, (int, float)) and not isinstance(fps, bool) else 0.0
        if raw_bytes <= 0 or length <= 0 or width <= 0 or height <= 0:
            continue
        bits += raw_bytes * 8
        pixels += length * width * height * (fps_value if fps_value > 0 else FRAME_RATE)
    return bits / pixels if pixels > 0 else None


def source_bytes_of(clips: Sequence[dict], spans: Sequence[float]) -> int:
    """源片占用字节：按文件去重，取 min(整片字节, 码率 × 实际取用时长)。"""
    unique: dict[tuple, dict[str, float]] = {}
    for index, (clip, span) in enumerate(zip(clips, spans)):
        try:
            raw_bytes = _num(clip.get("bytes"), "源片字节")
            length = _num(clip.get("duration"), "源片时长")
        except ValueError:
            continue
        if raw_bytes <= 0 or length <= 0:
            continue
        key = ("path", str(clip.get("path"))) if clip.get("path") else ("index", index)
        entry = unique.setdefault(key, {"bytes": raw_bytes, "duration": length, "trim": 0.0})
        entry["trim"] += span
    return int(
        round(sum(min(e["bytes"], e["bytes"] / e["duration"] * e["trim"]) for e in unique.values()))
    )


def estimate_cost(
    clips: Sequence[dict],
    *,
    size: tuple[int, int] | None = None,
    crf: int = 23,
    preset: str = "veryfast",
    content_bpp: float | None = None,
    batched: bool = False,
    assemble: str = "reencode",
) -> dict[str, float | int | str | bool | None]:
    """按实测常数估算终片/中间片字节与耗时；不访问磁盘、不调 ffmpeg。

    clips 可带 `path/start/end`，以及调用方实测的 `duration/bytes/width/height/fps`；
    缺少实测字段时按 ASSUMED_SECONDS_PER_CLIP 与 BPP_TABLE 的 ai 档兜底。
    """
    if not isinstance(clips, (list, tuple)) or not clips:
        raise ValueError(f"一次合成 1–{MAX_TOTAL_CLIPS} 段")
    if len(clips) > MAX_TOTAL_CLIPS:
        raise ValueError(f"一次合成最多 {MAX_TOTAL_CLIPS} 段")
    for i, clip in enumerate(clips):
        if not isinstance(clip, dict):
            raise ValueError(f"第 {i + 1} 段无效")
    target = _budget_size(size, clips)
    crf_value = _budget_crf(crf)
    preset_value = _budget_preset(preset)
    if assemble not in ("reencode", "copy"):
        raise ValueError(f"未知汇编方式：{assemble}")
    if content_bpp is not None:
        measured_bpp: float | None = _num(content_bpp, "内容码率")
        if measured_bpp <= 0:
            raise ValueError("内容码率无效")
    else:
        measured_bpp = measure_content_bpp(clips)

    spans = [_clip_span(clip, i) for i, clip in enumerate(clips)]
    duration = round(sum(spans), 6)
    content_class = _content_class(measured_bpp)
    content_factor = CONTENT_CLASS_FACTOR[content_class]
    res_factor = _bpp_resolution_factor(target)
    width, height = target
    pixels_per_second = width * height * FRAME_RATE

    final_bpp = (
        _bpp_for_crf(crf_value) * PRESET_SIZE_FACTOR[preset_value] * res_factor * content_factor
    )
    final_bytes = int(round(duration * pixels_per_second * final_bpp / 8.0))

    batches = len(plan_render_batches(list(clips), batch_size=BATCH_SEGMENTS)) if batched else 1
    effective_batched = bool(batched and batches > 1)
    intermediate_bytes = 0
    if effective_batched:
        inter_bpp = _bpp_for_crf(int(INTERMEDIATE_CRF)) * res_factor * content_factor
        intermediate_bytes = int(round(duration * pixels_per_second * inter_bpp / 8.0))

    encode_seconds = duration * _time_per_second(target) * PRESET_FACTOR[preset_value]
    assemble_seconds = 0.0
    if effective_batched:
        encode_seconds *= INTERMEDIATE_CRF_TIME_FACTOR
        per_second = (
            ASSEMBLE_REENCODE_PER_SECOND if assemble == "reencode" else ASSEMBLE_COPY_PER_SECOND
        )
        assemble_seconds = duration * per_second
    preflight_seconds = PLAN_SECONDS_BASE + len(clips) * PROBE_SECONDS_PER_CLIP

    return {
        "model_version": BUDGET_MODEL_VERSION,
        "clips": len(clips),
        "duration": duration,
        "batches": batches,
        "batched": effective_batched,
        "content_class": content_class,
        "content_bpp": round(measured_bpp, 5) if measured_bpp is not None else None,
        "source_bytes": source_bytes_of(clips, spans),
        "final_bytes": final_bytes,
        "intermediate_bytes": intermediate_bytes,
        "seconds": round(encode_seconds + assemble_seconds + preflight_seconds, 2),
    }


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
        probe = self._probe_cache()
        self._ensure_disk(clips, probe=probe)

        dest = exports / ("cut_" + uuid.uuid4().hex[:12] + ".mp4")
        if len(clips) <= MAX_SEGMENTS_PER_PASS:
            self._render_single(clips, dest, probe=probe)
        else:
            batch_size = self._batch_size()
            size = self._target_size(clips, probe=probe)
            session = self._session_dir(clips, batch_size)
            segments = self._render_batches(
                clips, session, size=size, batch_size=batch_size, probe=probe
            )
            self._assemble(segments, dest)
            shutil.rmtree(session, ignore_errors=True)
        return {
            "path": str(dest),
            "url": "/prod/movie/剪辑成片/" + dest.name,
        }

    # -- budget ---------------------------------------------------------------

    def estimate_budget(self, payload: object) -> dict[str, object]:
        """只读预算：按 clips 的实测字节/时长估算终片、中间片字节与耗时。"""
        if not isinstance(payload, dict):
            raise ValueError("请求体必须为 JSON 对象")
        clips = self._validate_clips(payload.get("clips"))
        preset = _budget_preset(payload.get("preset"))
        raw_crf = payload.get("crf")
        crf = _budget_crf(23 if raw_crf is None else raw_crf)
        size = payload.get("size")
        measured, degraded = self._measure_clips(clips, self._probe_cache())
        if size is None:
            first = measured[0] if measured else {}
            if first.get("width") and first.get("height"):
                size = (int(first["width"]) // 2 * 2, int(first["height"]) // 2 * 2)
            else:
                size = DEFAULT_TARGET_SIZE
                degraded = True
        budget = estimate_cost(
            measured,
            size=_budget_size(size, measured),
            crf=crf,
            preset=preset,
            batched=len(clips) > MAX_SEGMENTS_PER_PASS,
        )
        try:
            # A first export has no edits folder yet. Keep the budget read-only.
            folder = self.workspace.exports_dir
            while not folder.exists() and folder.parent != folder:
                folder = folder.parent
            disk_free = int(self._get_free_bytes(folder))
        except (OSError, ValueError):
            disk_free = None
        budget["unreadable_clips"] = [i for i, c in enumerate(measured, 1) if "error" in c]
        budget["unreadable_reasons"] = [c["error"] for c in measured if "error" in c]
        budget["required_bytes"] = max(MIN_FREE_BYTES, self._space_for_budget(budget))
        budget["disk_free_bytes"] = disk_free
        budget["degraded"] = degraded
        return budget

    def _measure_clips(
        self,
        clips: Sequence[dict[str, object]],
        probe: Callable[[Path], VideoInfo],
        *,
        strict: bool = False,
    ) -> tuple[list[dict[str, object]], bool]:
        """一次 probe + stat 拿到时长/字节/画幅；失败时保留 trim 并标记降级。"""
        measured: list[dict[str, object]] = []
        degraded = False
        for clip in clips:
            item: dict[str, object] = {
                "path": str(clip.get("path")),
                "start": clip.get("start"),
                "end": clip.get("end"),
            }
            try:
                src = self._resolve_source(str(item["path"]))
                info = probe(src)
                item.update(
                    {
                        "duration": float(info.duration),
                        "width": int(info.width),
                        "height": int(info.height),
                        "fps": float(info.fps) or float(FRAME_RATE),
                        "bytes": float(src.stat().st_size),
                    }
                )
            except (OSError, ValueError) as error:
                reason = str(error) if isinstance(error, ValueError) else "无法读取文件"
                if reason.startswith("处理失败"):
                    reason = "视频无法解码，请检查文件格式或重新生成"
                if strict:
                    raise ValueError(f"第 {len(measured) + 1} 段 · {reason}") from error
                item["error"] = reason
                # An unknown source end cannot be compared with the user's in-point.
                # Keep a complete trim, otherwise estimate one default-length segment.
                if item["end"] in (None, ""):
                    item["start"] = 0
                degraded = True
            measured.append(item)
        return measured, degraded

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

    def _ensure_disk(
        self,
        clips: Sequence[dict[str, object]],
        *,
        probe: Callable[[Path], VideoInfo] | None = None,
    ) -> None:
        needed = max(MIN_FREE_BYTES, self._required_disk_bytes(clips, probe=probe))
        if self._get_free_bytes(self.workspace.exports_dir) < needed:
            raise ValueError(f"磁盘不足，需要约 {needed / 1024**3:.1f} GB")

    def _required_disk_bytes(
        self,
        clips: Sequence[dict[str, object]],
        *,
        probe: Callable[[Path], VideoInfo] | None = None,
    ) -> int:
        """源片实测字节 + 中间片 + 终片 + 余量；比「段数 × 8 s × 1 MB/s」贴近实测。"""
        measured, _ = self._measure_clips(clips, probe or self.cli.probe_video, strict=True)
        first = measured[0] if measured else {}
        if first.get("width") and first.get("height"):
            size = (int(first["width"]) // 2 * 2, int(first["height"]) // 2 * 2)
        else:
            size = DEFAULT_TARGET_SIZE
        budget = estimate_cost(
            measured,
            size=size,
            batched=len(clips) > MAX_SEGMENTS_PER_PASS,
        )
        return self._space_for_budget(budget)

    @staticmethod
    def _space_for_budget(budget: dict) -> int:
        total = int(budget["source_bytes"]) + int(budget["final_bytes"]) + int(
            budget["intermediate_bytes"]
        )
        return int(round(total * DISK_HEADROOM))

    def _probe_cache(self) -> Callable[[Path], VideoInfo]:
        """单次 render 内按路径缓存 probe，闸门与 build_render_plan 不重复探测。"""
        cache: dict[Path, VideoInfo] = {}

        def probe(path: Path) -> VideoInfo:
            key = Path(path)
            info = cache.get(key)
            if info is None:
                info = self.cli.probe_video(key)
                cache[key] = info
            return info

        return probe

    def _target_size(
        self,
        clips: Sequence[dict[str, object]],
        *,
        probe: Callable[[Path], VideoInfo] | None = None,
    ) -> tuple[int, int]:
        plan = build_render_plan(
            clips[:1],
            resolve_source=self._resolve_source,
            probe_video=probe or self.cli.probe_video,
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

    def _render_single(
        self,
        clips: Sequence[dict[str, object]],
        dest: Path,
        *,
        probe: Callable[[Path], VideoInfo] | None = None,
    ) -> None:
        plan = build_render_plan(
            clips,
            resolve_source=self._resolve_source,
            probe_video=probe or self.cli.probe_video,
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
        if isinstance(data, dict) and data.get("version") == MANIFEST_VERSION and data.get("key") == key:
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
        probe: Callable[[Path], VideoInfo] | None = None,
    ) -> list[Path]:
        key = session.name
        params = self._manifest_params(size, batch_size)
        expected = (size[0], size[1], float(FRAME_RATE), "yuv420p", AUDIO_RATE, 2)
        batches = plan_render_batches(clips, batch_size=batch_size)
        manifest_path = session / "manifest.json"
        previous = self._load_manifest(manifest_path, key)
        # The session identifies the edit. Each batch additionally depends on
        # its own source bytes, so replacing one clip keeps unrelated work.
        if previous.get("params") != params:
            previous = {}
        previous_batches = previous.get("batches")
        old = {
            entry["index"]: entry
            for entry in (previous_batches if isinstance(previous_batches, list) else [])
            if isinstance(entry, dict) and isinstance(entry.get("index"), int)
        }
        sources = {
            raw: self._resolve_source(raw)
            for raw in dict.fromkeys(str(clip["path"]) for clip in clips)
        }

        def stamp(path: Path) -> tuple[int, int, int]:
            stat = path.stat()
            return stat.st_ino, stat.st_size, stat.st_mtime_ns

        # Hash each distinct source once. Stat checks below catch an edit
        # during a long encode before committing a segment under the old hash.
        stamps = {path: stamp(path) for path in sources.values()}
        versions = {path: media_digest(path) for path in stamps}

        def check_sources(paths: Iterable[Path]) -> None:
            for path in paths:
                if stamp(path) != stamps[path]:
                    raise ValueError(f"渲染期间素材已变化，请重新导出：{path.name}")

        entries: list[dict[str, object]] = []
        offset = 0
        for i, batch in enumerate(batches):
            hashes = (versions[sources[str(clip["path"])]] for clip in batch)
            source_hash = hashlib.sha256("".join(hashes).encode("ascii")).hexdigest()
            done = old.get(i) or {}
            if done.get("source_hash") != source_hash:
                done = {}
            entries.append(
                {
                    "index": i,
                    "clips": [[offset, offset + len(batch)]],
                    "file": f"seg_{i:02d}.mp4",
                    "source_hash": source_hash,
                    "signature": done.get("signature"),
                    "duration": done.get("duration"),
                    "done": done.get("done") is True,
                }
            )
            offset += len(batch)
        manifest: dict[str, object] = {
            "version": MANIFEST_VERSION,
            "key": key,
            "created_at": previous.get("created_at") or datetime.now().astimezone().isoformat(timespec="seconds"),
            "params": params,
            "clips": [self._clip_spec(c) for c in clips],
            "batches": entries,
        }

        # Clear stale claims before replacing files. A crash between replace()
        # and the next manifest save must not pair a new file with an old hash.
        if old and previous_batches != entries:
            self._save_manifest(manifest_path, manifest)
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
                probe_video=probe or self.cli.probe_video,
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
                check_sources({sources[str(clip["path"])] for clip in batch})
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
        check_sources(stamps)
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
