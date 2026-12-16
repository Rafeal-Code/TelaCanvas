"""Read-only cut defect inspection: black/freeze/silence/loudness/sync/frames/dHash + seam reconciliation."""

from __future__ import annotations

import math
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Sequence

from PIL import Image

if TYPE_CHECKING:
    from backend.media_cli import MediaCLI
    from backend.media_workspace import MediaWorkspace

CHECK_VERSION = "check-v1"
CHECK_NAMES = ("black", "freeze", "silence", "loudness", "sync", "frames", "hash")
BLACK_FILTER = "blackdetect=d=0.1:pic_th=0.98:pix_th=0.10"
FREEZE_FILTER = "freezedetect=n=0.001:d=0.5"
SILENCE_FILTER = "silencedetect=n=-50dB:d=1.0"
EBUR128_FILTER = "ebur128=peak=true"
BLACK_SUPPRESS_RATIO = 0.8
SEAM_WINDOW = 0.3
SYNC_LIMIT_MS = 40.0
FRAME_TOLERANCE_SECONDS = 1.0
HASH_SIZE = 16
HASH_INPUT_WIDTH = 320
HASH_FPS = 2.0
CHECK_TIMEOUTS = {
    "black": 300.0,
    "freeze": 300.0,
    "silence": 180.0,
    "loudness": 300.0,
    "frames": 600.0,
    "hash": 300.0,
}


def _as_text(raw: str | bytes | None) -> str:
    if isinstance(raw, (bytes, bytearray)):
        return bytes(raw).decode("utf-8", "replace")
    return str(raw or "")


def _tail(raw: str | bytes | None, limit: int = 300) -> str:
    return _as_text(raw)[-limit:].strip()


def _num(raw: str, default: float = 0.0) -> float:
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return default
    return value if math.isfinite(value) else default


def parse_blackdetect(raw: str | bytes | None) -> list[dict[str, float]]:
    """Parse blackdetect stderr into [{start, end, duration}] (drops unterminated)."""
    segments: list[dict[str, float]] = []
    start: float | None = None
    for key, value in re.findall(
        r"black_(start|end|duration):\s*(-?\d+(?:\.\d+)?)", _as_text(raw)
    ):
        if key == "start":
            start = _num(value)
        elif key == "end" and start is not None:
            end = _num(value)
            segments.append(
                {
                    "start": round(start, 3),
                    "end": round(end, 3),
                    "duration": round(max(0.0, end - start), 3),
                }
            )
            start = None
    return segments


def parse_freezedetect(raw: str | bytes | None) -> list[dict[str, float]]:
    """Parse freezedetect stderr (freeze_start/duration/end in any order)."""
    segments: list[dict[str, float]] = []
    current: dict[str, float | None] | None = None

    def flush() -> None:
        nonlocal current
        if current is None or current.get("start") is None:
            current = None
            return
        start = float(current["start"])
        end = current.get("end")
        duration = current.get("duration")
        if end is None and duration is not None:
            end = start + float(duration)
        if duration is None and end is not None:
            duration = float(end) - start
        segments.append(
            {
                "start": round(start, 3),
                "end": round(float(end), 3) if end is not None else round(start, 3),
                "duration": round(max(0.0, float(duration or 0.0)), 3),
            }
        )
        current = None

    for key, value in re.findall(
        r"freeze_(start|duration|end):\s*(-?\d+(?:\.\d+)?)", _as_text(raw)
    ):
        if key == "start":
            flush()
            current = {"start": _num(value), "duration": None, "end": None}
        elif current is not None:
            current[key] = _num(value)
    flush()
    return segments


def parse_silencedetect(raw: str | bytes | None) -> list[dict[str, object]]:
    """Parse silencedetect stderr; unterminated tail keeps end/duration as None (open=True)."""
    segments: list[dict[str, object]] = []
    start: float | None = None
    for key, value in re.findall(
        r"silence_(start|end|duration):\s*(-?\d+(?:\.\d+)?)", _as_text(raw)
    ):
        if key == "start":
            if start is not None:
                segments.append(
                    {"start": round(start, 3), "end": None, "duration": None, "open": True}
                )
            start = _num(value)
        elif key == "end" and start is not None:
            end = _num(value)
            segments.append(
                {
                    "start": round(start, 3),
                    "end": round(end, 3),
                    "duration": round(max(0.0, end - start), 3),
                    "open": False,
                }
            )
            start = None
    if start is not None:
        segments.append(
            {"start": round(start, 3), "end": None, "duration": None, "open": True}
        )
    return segments


def parse_ebur128(raw: str | bytes | None) -> dict[str, float | None]:
    """Parse ebur128 summary (I / LRA / True peak::Peak) ignoring per-frame lines."""
    text = _as_text(raw)
    summary = text.partition("Summary:")[2] or text

    def grab(pattern: str, scope: str) -> float | None:
        found = re.findall(pattern, scope)
        if not found:
            return None
        raw_value = found[-1]
        if "inf" in raw_value.lower():
            return None
        value = _num(raw_value, float("nan"))
        return round(value, 1) if math.isfinite(value) else None

    return {
        "i": grab(r"\bI:\s*(-?inf|-?\d+(?:\.\d+)?)", summary),
        "lra": grab(r"\bLRA:\s*(-?inf|-?\d+(?:\.\d+)?)", summary),
        "true_peak": grab(r"True peak:\s*\n\s*Peak:\s*(-?inf|-?\d+(?:\.\d+)?)", summary),
    }


def _overlap_ratio(span: dict[str, float], covers: Sequence[dict[str, float]]) -> float:
    start = float(span.get("start") or 0.0)
    end = float(span.get("end") or 0.0)
    length = end - start
    if length <= 0:
        return 0.0
    covered = 0.0
    for block in covers:
        lo = max(start, float(block.get("start") or 0.0))
        hi = min(end, float(block.get("end") or 0.0))
        if hi > lo:
            covered += hi - lo
    return min(1.0, covered / length)


def _dhash_bits(pixels: Sequence[int], width: int = HASH_SIZE + 1) -> int:
    bits = 0
    for row in range(HASH_SIZE):
        base = row * width
        for col in range(HASH_SIZE):
            bits = (bits << 1) | (1 if pixels[base + col] > pixels[base + col + 1] else 0)
    return bits


class DefectInspector:
    """Deep inspection module owning defect rules, cut reconciliation, and dHash cross-check."""

    def __init__(self, cli: MediaCLI) -> None:
        self.cli = cli

    def validate_and_scan(
        self, workspace: MediaWorkspace, payload: dict[str, Any]
    ) -> dict[str, Any]:
        src = workspace.resolve_generated_source(
            str(payload.get("path") or ""), exists=True
        )
        raw_checks = payload.get("checks")
        if raw_checks is None:
            checks = list(CHECK_NAMES)
        else:
            if not isinstance(raw_checks, list) or not raw_checks:
                raise ValueError("检查项必须为非空数组")
            checks = []
            for item in raw_checks:
                name = str(item or "").strip().lower()
                if name not in CHECK_NAMES:
                    raise ValueError(f"未知检查项：{name}")
                if name not in checks:
                    checks.append(name)

        raw_expect = payload.get("expect")
        if raw_expect is None:
            expect: dict[str, Any] = {}
        elif isinstance(raw_expect, dict):
            expect = dict(raw_expect)
        else:
            raise ValueError("expect 必须为 JSON 对象")

        raw_cuts = expect.get("cuts")
        cuts: list[float] = []
        if raw_cuts is not None:
            if not isinstance(raw_cuts, list):
                raise ValueError("预期切点必须递增")
            previous: float | None = None
            for item in raw_cuts:
                try:
                    cut = float(item)
                except (TypeError, ValueError):
                    raise ValueError("预期切点必须递增")
                if not math.isfinite(cut) or cut < 0 or (previous is not None and cut <= previous):
                    raise ValueError("预期切点必须递增")
                previous = cut
                cuts.append(round(cut, 3))
        expect["cuts"] = cuts

        raw_fps = expect.get("fps", 24)
        try:
            fps = int(raw_fps)
        except (TypeError, ValueError):
            raise ValueError("帧率无效")
        if fps <= 0 or fps > 240:
            raise ValueError("帧率无效")
        expect["fps"] = fps

        return self.scan_defects(src, checks=checks, expect=expect, fps=fps)

    def hash_probe(self, path: Path | str, fps: float = HASH_FPS) -> dict[str, object]:
        """16x16 dHash + 16x16 grayscale MAD proxy metric; cleans temp frames in finally."""
        try:
            rate = float(fps)
        except (TypeError, ValueError):
            rate = HASH_FPS
        if not math.isfinite(rate) or rate <= 0:
            rate = HASH_FPS
        scratch = Path(tempfile.mkdtemp(prefix="tela-check-"))
        try:
            code, _, err = self.cli.exec_capture(
                [
                    "ffmpeg",
                    "-hide_banner",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-i",
                    str(path),
                    "-vf",
                    f"fps={rate:g},scale={HASH_INPUT_WIDTH}:-2",
                    "-y",
                    str(scratch / "f_%04d.png"),
                ],
                timeout=CHECK_TIMEOUTS["hash"],
            )
            if code:
                raise ValueError("处理失败 " + _tail(err))
            files = sorted(scratch.glob("f_*.png"))
            hashes: list[int] = []
            grays: list[bytes] = []
            for frame in files:
                with Image.open(frame) as img:
                    gray = img.convert("L")
                    hashes.append(
                        _dhash_bits(
                            gray.resize((HASH_SIZE + 1, HASH_SIZE), Image.BILINEAR).tobytes()
                        )
                    )
                    grays.append(gray.resize((HASH_SIZE, HASH_SIZE), Image.BILINEAR).tobytes())
            min_hash: int | None = None
            min_mad: float | None = None
            duplicates = 0
            cells = HASH_SIZE * HASH_SIZE
            for index in range(1, len(files)):
                distance = bin(hashes[index] ^ hashes[index - 1]).count("1")
                mad = sum(abs(a - b) for a, b in zip(grays[index], grays[index - 1])) / cells
                min_hash = distance if min_hash is None else min(min_hash, distance)
                min_mad = mad if min_mad is None else min(min_mad, mad)
                if distance <= 2 and mad <= 1.0:
                    duplicates += 1
            return {
                "sampled": len(files),
                "step": round(1.0 / rate, 3),
                "min_hash": min_hash,
                "min_mad": round(min_mad, 3) if min_mad is not None else None,
                "duplicate_pairs": duplicates,
                "frozen": duplicates > 0,
            }
        finally:
            shutil.rmtree(scratch, ignore_errors=True)

    def scan_defects(
        self,
        path: Path | str,
        *,
        checks: Sequence[str],
        expect: dict | None = None,
        fps: int = 24,
    ) -> dict[str, object]:
        """Run requested read-only checks independently; item failure/timeout yields ok=None."""
        started = time.monotonic()
        expect = dict(expect or {})
        try:
            rate = int(fps)
        except (TypeError, ValueError):
            rate = 24
        rate = rate if rate > 0 else 24
        ordered: list[str] = []
        for name in checks:
            if name in CHECK_NAMES and name not in ordered:
                ordered.append(name)
        cuts = [round(_num(str(value)), 3) for value in (expect.get("cuts") or [])]

        result: dict[str, object] = {
            "path": str(path),
            "version": CHECK_VERSION,
            "elapsed": 0.0,
            "probe": None,
            "frames": None,
            "defects": [],
            "checks": {},
            "expect": {"cuts_checked": len(cuts), "cuts_missing": [], "cuts_extra": []},
        }
        checks_out: dict[str, dict[str, object]] = result["checks"]  # type: ignore[assignment]
        defects: list[dict[str, object]] = result["defects"]  # type: ignore[assignment]

        try:
            info = self.cli.probe_video(path)
        except Exception as exc:  # noqa: BLE001
            checks_out["probe"] = {
                "ok": False,
                "detail": _tail(str(exc)) or "无法读取媒体信息",
            }
            result["elapsed"] = round(time.monotonic() - started, 3)
            return result

        total = float(info.duration)
        result["probe"] = {
            "duration": round(total, 3),
            "video_duration": round(float(info.video_duration), 3),
            "audio_duration": round(float(info.audio_duration), 3),
            "width": int(info.width),
            "height": int(info.height),
            "fps": round(float(info.fps), 3),
            "has_audio": bool(info.has_audio),
        }

        def stamp(mark: float) -> float:
            return round(time.monotonic() - mark, 3)

        black_spans: list[dict[str, float]] = []
        if "black" in ordered:
            mark = time.monotonic()
            try:
                black_spans = self._scan_filter(
                    path, BLACK_FILTER, parse_blackdetect, CHECK_TIMEOUTS["black"]
                )
            except subprocess.TimeoutExpired:
                checks_out["black"] = {"ok": None, "detail": "超时"}
            except Exception as exc:  # noqa: BLE001
                checks_out["black"] = {"ok": None, "detail": _tail(str(exc)) or "检测失败"}
            else:
                for span in black_spans:
                    defects.append(
                        {
                            "code": "black",
                            "start": span["start"],
                            "end": span["end"],
                            "severity": "error",
                            "detail": f"黑场 {span['duration']:.3f} s",
                        }
                    )
                checks_out["black"] = {
                    "ok": not black_spans,
                    "count": len(black_spans),
                    "elapsed": stamp(mark),
                }

        if "freeze" in ordered:
            mark = time.monotonic()
            try:
                freeze_spans = self._scan_filter(
                    path, FREEZE_FILTER, parse_freezedetect, CHECK_TIMEOUTS["freeze"]
                )
            except subprocess.TimeoutExpired:
                checks_out["freeze"] = {"ok": None, "detail": "超时"}
            except Exception as exc:  # noqa: BLE001
                checks_out["freeze"] = {"ok": None, "detail": _tail(str(exc)) or "检测失败"}
            else:
                kept: list[dict[str, float]] = []
                suppressed = 0
                for span in freeze_spans:
                    if _overlap_ratio(span, black_spans) >= BLACK_SUPPRESS_RATIO:
                        suppressed += 1
                        continue
                    kept.append(span)
                for span in kept:
                    defects.append(
                        {
                            "code": "freeze",
                            "start": span["start"],
                            "end": span["end"],
                            "severity": "error",
                            "detail": f"冻帧 {span['duration']:.3f} s",
                        }
                    )
                checks_out["freeze"] = {
                    "ok": not kept,
                    "count": len(kept),
                    "suppressed": suppressed,
                    "elapsed": stamp(mark),
                }

        silence_spans: list[dict[str, object]] = []
        silence_ready = False
        if "silence" in ordered:
            mark = time.monotonic()
            if not info.has_audio:
                checks_out["silence"] = {"ok": None, "count": 0, "detail": "无音频流"}
            else:
                try:
                    silence_spans = self._scan_filter(
                        path,
                        SILENCE_FILTER,
                        parse_silencedetect,
                        CHECK_TIMEOUTS["silence"],
                        audio=True,
                    )
                except subprocess.TimeoutExpired:
                    checks_out["silence"] = {"ok": None, "detail": "超时"}
                except Exception as exc:  # noqa: BLE001
                    checks_out["silence"] = {"ok": None, "detail": _tail(str(exc)) or "检测失败"}
                else:
                    silence_ready = True
                    for span in silence_spans:
                        begin = float(span["start"])  # type: ignore[arg-type]
                        finish = float(span["end"]) if span.get("end") is not None else total
                        span["end"] = finish
                        span["duration"] = round(max(0.0, finish - begin), 3)
                        at_seam = any(
                            abs(begin - cut) <= SEAM_WINDOW or abs(finish - cut) <= SEAM_WINDOW
                            for cut in cuts
                        )
                        defects.append(
                            {
                                "code": "silence",
                                "start": round(begin, 3),
                                "end": round(finish, 3),
                                "severity": "info",
                                "detail": ("接缝处静音 " if at_seam else "静音 ")
                                + f"{span['duration']:.3f} s",
                            }
                        )
                    checks_out["silence"] = {
                        "ok": True,
                        "count": len(silence_spans),
                        "elapsed": stamp(mark),
                    }

        if "loudness" in ordered:
            mark = time.monotonic()
            if not info.has_audio:
                checks_out["loudness"] = {"ok": None, "detail": "无音频流"}
            else:
                try:
                    code, _, err = self.cli.exec_capture(
                        [
                            "ffmpeg",
                            "-hide_banner",
                            "-nostdin",
                            "-i",
                            str(path),
                            "-filter_complex",
                            EBUR128_FILTER,
                            "-f",
                            "null",
                            "-",
                        ],
                        timeout=CHECK_TIMEOUTS["loudness"],
                    )
                    if code:
                        raise ValueError("处理失败 " + _tail(err))
                    loudness = parse_ebur128(err)
                except subprocess.TimeoutExpired:
                    checks_out["loudness"] = {"ok": None, "detail": "超时"}
                except Exception as exc:  # noqa: BLE001
                    checks_out["loudness"] = {"ok": None, "detail": _tail(str(exc)) or "检测失败"}
                else:
                    checks_out["loudness"] = {
                        "ok": None,
                        "i": loudness["i"],
                        "lra": loudness["lra"],
                        "true_peak": loudness["true_peak"],
                        "target": None,
                        "detail": "响度口径未决策，仅报告",
                        "elapsed": stamp(mark),
                    }

        if "sync" in ordered:
            video_seconds = float(info.video_duration)
            audio_seconds = float(info.audio_duration)
            if not info.has_audio or video_seconds <= 0 or audio_seconds <= 0:
                checks_out["sync"] = {
                    "ok": None,
                    "delta_ms": None,
                    "limit_ms": SYNC_LIMIT_MS,
                    "detail": "流时长不可用",
                }
            else:
                delta = round(abs(audio_seconds - video_seconds) * 1000.0, 1)
                synced = delta <= SYNC_LIMIT_MS
                checks_out["sync"] = {
                    "ok": synced,
                    "delta_ms": delta,
                    "limit_ms": SYNC_LIMIT_MS,
                }
                if not synced:
                    defects.append(
                        {
                            "code": "sync",
                            "start": 0.0,
                            "end": round(total, 3),
                            "severity": "error",
                            "detail": f"音画流时长差 {delta:.1f} ms",
                        }
                    )

        plan_total = total
        if expect.get("duration") is not None:
            declared_total = _num(str(expect.get("duration")), total)
            if declared_total > 0:
                plan_total = declared_total

        if "frames" in ordered:
            try:
                got = self.cli.count_frames(path, timeout=CHECK_TIMEOUTS["frames"])
            except subprocess.TimeoutExpired:
                checks_out["frames"] = {"ok": None, "detail": "超时"}
            except Exception as exc:  # noqa: BLE001
                checks_out["frames"] = {"ok": None, "detail": _tail(str(exc)) or "统计失败"}
            else:
                result["frames"] = got
                want, segment_frames = self._expect_frames(cuts, plan_total, rate)
                if want is None:
                    checks_out["frames"] = {
                        "ok": None,
                        "got": got,
                        "want": None,
                        "detail": "缺少预期切点，仅报告帧数",
                    }
                else:
                    diff = got - want
                    passed = abs(diff) < rate * FRAME_TOLERANCE_SECONDS
                    checks_out["frames"] = {"ok": passed, "got": got, "want": want}
                    if not passed:
                        mean = (
                            sum(segment_frames) / len(segment_frames)
                            if segment_frames
                            else float(rate)
                        )
                        count = max(1, int(round(abs(diff) / mean))) if mean else 1
                        word = "少" if diff < 0 else "多"
                        defects.append(
                            {
                                "code": "frames",
                                "start": 0.0,
                                "end": round(plan_total, 3),
                                "severity": "error",
                                "detail": f"{word} {count} 段（帧数差 {diff:+d}，预期 {want} 实得 {got}）",
                            }
                        )

        if "hash" in ordered:
            try:
                digest = self.hash_probe(path)
            except subprocess.TimeoutExpired:
                checks_out["hash"] = {"ok": None, "detail": "超时"}
            except Exception as exc:  # noqa: BLE001
                checks_out["hash"] = {"ok": None, "detail": _tail(str(exc)) or "检测失败"}
            else:
                checks_out["hash"] = {
                    "ok": None,
                    "sampled": digest.get("sampled"),
                    "min_mad": digest.get("min_mad"),
                    "min_hash": digest.get("min_hash"),
                    "duplicate_pairs": digest.get("duplicate_pairs"),
                    "detail": "代理指标，仅交叉校验",
                }
                freeze_out = checks_out.get("freeze") or {}
                if freeze_out.get("ok") is not None:
                    if bool(digest.get("frozen")) != bool(freeze_out.get("count")):
                        checks_out["hash"]["detail"] = "代理指标，与冻帧结论不一致，待复核"

        seam: dict[str, object] = result["expect"]  # type: ignore[assignment]
        if cuts and silence_ready:
            matched: set[int] = set()
            for cut in cuts:
                hit = None
                for index, span in enumerate(silence_spans):
                    begin = float(span["start"])  # type: ignore[arg-type]
                    finish = float(span["end"])  # type: ignore[arg-type]
                    if begin - SEAM_WINDOW <= cut <= finish + SEAM_WINDOW:
                        hit = index
                        break
                if hit is None:
                    seam["cuts_extra"].append(round(cut, 3))  # type: ignore[union-attr]
                else:
                    matched.add(hit)
            for index, span in enumerate(silence_spans):
                if index not in matched:
                    seam["cuts_missing"].append(round(float(span["start"]), 3))  # type: ignore[union-attr,arg-type]
            bounds = [0.0] + [cut for cut in cuts if 0 < cut < plan_total] + [plan_total]
            for lo, hi in zip(bounds, bounds[1:]):
                if hi - lo <= 0:
                    continue
                for span in silence_spans:
                    begin = float(span["start"])  # type: ignore[arg-type]
                    finish = float(span["end"])  # type: ignore[arg-type]
                    if begin <= lo + SEAM_WINDOW and finish >= hi - SEAM_WINDOW:
                        defects.append(
                            {
                                "code": "empty_segment",
                                "start": round(lo, 3),
                                "end": round(hi, 3),
                                "severity": "error",
                                "detail": f"整段静音 {hi - lo:.3f} s",
                            }
                        )
                        break

        result["elapsed"] = round(time.monotonic() - started, 3)
        return result

    def _scan_filter(
        self,
        path: Path | str,
        filter_expr: str,
        parser: Callable[[str | bytes | None], list[dict]],
        timeout: float,
        *,
        audio: bool = False,
    ) -> list[dict]:
        args = [
            "ffmpeg",
            "-hide_banner",
            "-nostdin",
            "-i",
            str(path),
            "-af" if audio else "-vf",
            filter_expr,
            "-f",
            "null",
            "-",
        ]
        code, _, err = self.cli.exec_capture(args, timeout=timeout)
        if code:
            raise ValueError("处理失败 " + _tail(err))
        return parser(err)

    @staticmethod
    def _expect_frames(
        cuts: Sequence[float], total: float, fps: int
    ) -> tuple[int | None, list[int]]:
        """Sum round(segment_duration * fps) across segments split by 0, cuts, and total."""
        if not cuts or total <= 0:
            return None, []
        bounds = [0.0] + [float(cut) for cut in cuts if 0 < cut < total] + [float(total)]
        frames = [
            max(1, int(round((hi - lo) * fps)))
            for lo, hi in zip(bounds, bounds[1:])
            if hi > lo
        ]
        if not frames:
            return None, []
        return sum(frames), frames
