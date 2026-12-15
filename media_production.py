"""Synchronous media production operations. CanvasHost owns HTTP and scheduling."""

from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
from pathlib import Path
from typing import Any
from urllib.parse import quote

from media_cli import CHECK_NAMES, MediaCLI
from media_workspace import MediaWorkspace

MIX_DUCKING_DEFAULTS = {"threshold": 0.02, "ratio": 10.0, "attack": 20.0, "release": 400.0}
MIX_LOUDNORM_DEFAULTS = {"I": -16.0, "TP": -1.5, "LRA": 11.0}


def _srt_timecode(seconds: float) -> str:
    total_ms = int(round(float(seconds) * 1000))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def _ass_timecode(seconds: float) -> str:
    total_cs = int(round(float(seconds) * 100))
    hours, rem = divmod(total_cs, 360_000)
    minutes, rem = divmod(rem, 6000)
    secs, centis = divmod(rem, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{centis:02d}"


def _render_srt(cues: list[dict[str, Any]]) -> str:
    blocks = [
        f"{index}\n{_srt_timecode(cue['start'])} --> {_srt_timecode(cue['end'])}\n{cue['text']}\n"
        for index, cue in enumerate(cues, 1)
    ]
    return "\n".join(blocks) + "\n"


def _render_ass(cues: list[dict[str, Any]], width: int = 1920, height: int = 1080) -> str:
    head = (
        "[Script Info]\n"
        "; Tela Canvas subtitle\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {width}\n"
        f"PlayResY: {height}\n"
        "WrapStyle: 0\n"
        "ScaledBorderAndShadow: yes\n"
        "\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        "Style: Default,Arial,54,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,"
        "0,0,0,0,100,100,0,0,1,2,1,2,60,60,60,1\n"
        "\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = [
        "Dialogue: 0,{},{},Default,,0,0,0,,{}".format(
            _ass_timecode(cue["start"]),
            _ass_timecode(cue["end"]),
            str(cue["text"]).replace("\n", r"\N"),
        )
        for cue in cues
    ]
    return head + "\n".join(lines) + "\n"


class MediaProduction:
    """Prepare voice tracks, subtitles, mixes and frame exports in one workspace."""

    def __init__(self, workspace: MediaWorkspace, cli: MediaCLI) -> None:
        self.workspace = workspace
        self.cli = cli

    def frame(self, payload: dict[str, Any]) -> dict[str, str]:
        src = self.workspace.resolve_generated_source(str(payload.get("path") or ""), exists=True)
        raw_at = payload.get("at")
        try:
            at = 0.98 if raw_at is None else float(raw_at)
        except (TypeError, ValueError):
            raise ValueError("抽帧位置无效")
        dst = self.workspace.frame_dest(src, at, payload.get("name"))
        if not dst.is_file():
            self.cli.export_frame(src, at, dst)
        return {"path": str(dst), "url": "/prod/frame/" + quote(dst.name, safe="")}

    def check(self, payload: dict[str, Any]) -> dict[str, Any]:
        src = self.workspace.resolve_generated_source(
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
        return self.cli.scan_defects(src, checks=checks, expect=expect, fps=fps)

    def import_voice(self, payload: dict[str, Any]) -> dict[str, Any]:
        engine = str(payload.get("engine") or "external").strip().lower()
        if engine != "external":
            raise ValueError("TTS 引擎待人类决策，本轮仅支持 external")
        lines = payload.get("lines")
        if not isinstance(lines, list) or not lines:
            raise ValueError("配音表为空")
        items: list[dict[str, Any]] = []
        total = 0.0
        for index, line in enumerate(lines, 1):
            if not isinstance(line, dict) or not str(line.get("path") or "").strip():
                raise ValueError(f"第 {index} 句缺少音频路径")
            src = self.workspace.resolve_audio_source(str(line["path"]))
            with src.open("rb") as handle:
                digest = hashlib.file_digest(handle, "sha1").hexdigest()
            dest = self.workspace.audio_dest(digest, src.suffix.lower().lstrip("."))
            if not dest.is_file() or dest.stat().st_size != src.stat().st_size:
                dest.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest.with_name("." + dest.name + ".tmp")
                try:
                    shutil.copyfile(src, tmp)
                    os.replace(tmp, dest)
                finally:
                    tmp.unlink(missing_ok=True)
            info = self.cli.probe_audio(dest)
            items.append(
                {
                    "id": str(line.get("id") or f"v{index}"),
                    "path": str(dest),
                    "url": "/prod/audio/" + quote(dest.name, safe=""),
                    "duration": round(float(info.duration), 3),
                    "sample_rate": int(info.sample_rate),
                    "channels": int(info.channels),
                }
            )
            total += float(info.duration)
        return {"items": items, "total": round(total, 3), "online": False}

    def subtitle(self, payload: dict[str, Any]) -> dict[str, str]:
        fmt = str(payload.get("format") or "srt").strip().lower()
        if fmt not in ("srt", "ass"):
            raise ValueError("格式仅支持 srt/ass")
        cues = payload.get("cues")
        if not isinstance(cues, list) or not cues:
            raise ValueError("字幕为空")
        parsed: list[dict[str, Any]] = []
        for index, cue in enumerate(cues, 1):
            if not isinstance(cue, dict):
                raise ValueError(f"第 {index} 条字幕无效")
            try:
                start = float(cue.get("start"))
                end = float(cue.get("end"))
            except (TypeError, ValueError):
                raise ValueError(f"第 {index} 条字幕时间无效")
            if not (math.isfinite(start) and math.isfinite(end)) or start < 0 or end <= start:
                raise ValueError(f"第 {index} 条字幕时间无效")
            text = (
                str(cue.get("text") or "")
                .replace("\r\n", "\n")
                .replace("\r", "\n")
                .strip()
            )
            if not text:
                raise ValueError(f"第 {index} 条字幕为空")
            parsed.append({"start": start, "end": end, "text": text})
        body = _render_srt(parsed) if fmt == "srt" else _render_ass(parsed)
        digest = hashlib.sha1(body.encode("utf8")).hexdigest()
        dest = self.workspace.subtitle_dest(digest, fmt, payload.get("name"))
        if not dest.is_file():
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name("." + dest.name + ".tmp")
            try:
                tmp.write_text(body, encoding="utf-8", newline="\n")
                os.replace(tmp, dest)
            finally:
                tmp.unlink(missing_ok=True)
        return {"path": str(dest), "url": "/prod/subtitle/" + quote(dest.name, safe="")}

    def mix(self, payload: dict[str, Any]) -> dict[str, str]:
        if payload.get("burn"):
            raise ValueError("硬字幕待 Windows 实机验证，本轮未启用")
        raw_video = str(payload.get("video") or "").strip()
        if not raw_video:
            raise ValueError("缺少成片路径")
        video = self.workspace.resolve_generated_source(raw_video, exists=True)
        if video.suffix.lower() != ".mp4":
            raise ValueError("本轮仅支持 mp4 成片")
        duration = float(self.cli.probe_video(video).duration)
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError("成片时长无效")
        narration = self._mix_narration(payload.get("narration"))
        bgm = self._mix_bgm(payload.get("bgm"))
        subtitle = self._mix_subtitle(payload.get("subtitle"))
        ducking = self._mix_ducking(payload.get("ducking"))
        loudnorm = self._mix_loudnorm(payload.get("loudnorm"))
        signature = {
            "video": self._file_signature(video),
            "narration": (
                {
                    "gain": narration["gain"],
                    "cues": [
                        {"start": cue["start"], "file": self._file_signature(cue["path"])}
                        for cue in narration["cues"]
                    ],
                }
                if narration and narration.get("cues")
                else (
                    {"gain": narration["gain"], "file": self._file_signature(narration["path"])}
                    if narration
                    else None
                )
            ),
            "bgm": (
                {
                    "gain": bgm["gain"],
                    "loop": bgm["loop"],
                    "file": self._file_signature(bgm["path"]),
                }
                if bgm
                else None
            ),
            "subtitle": self._file_signature(subtitle) if subtitle else None,
            "ducking": ducking,
            "loudnorm": loudnorm,
        }
        digest = hashlib.sha1(
            json.dumps(signature, ensure_ascii=False, sort_keys=True).encode("utf8")
        ).hexdigest()[:12]
        dest = self.workspace.exports_dir / f"mix_{digest}.mp4"
        if not dest.is_file():
            args = self._mix_command(
                video, duration, narration, bgm, subtitle, ducking, loudnorm
            )
            self.workspace.exports_dir.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name("." + dest.name)
            try:
                self.cli.run_ffmpeg(args + [str(tmp)], timeout=3600.0)
                self.cli.probe_video(tmp)
                tmp.rename(dest)
            finally:
                tmp.unlink(missing_ok=True)
        return {
            "path": str(dest),
            "url": "/prod/movie/剪辑成片/" + quote(dest.name, safe=""),
        }

    @staticmethod
    def _file_signature(path: Path) -> list[Any]:
        stat = path.stat()
        return [str(path), stat.st_size, stat.st_mtime_ns]

    @staticmethod
    def _number(value: float) -> str:
        text = f"{float(value):.6f}".rstrip("0").rstrip(".")
        return text or "0"

    @staticmethod
    def _pad_to(length: str) -> str:
        """有界补静音：无界 apad 在 amix + loudnorm 之后可能空转不结束。

        ffmpeg 7.1.5 实测：`apad,atrim=0:D` 偶发 100% CPU 空转且不响应 SIGTERM，
        `apad=whole_dur=D` 补到成片时长即 EOF，输出长度仍由 atrim 归一。
        """
        return f"apad=whole_dur={length},"

    @staticmethod
    def _mix_gain(raw: object, default: float) -> float:
        if raw is None:
            return default
        if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
            raise ValueError("音量参数无效")
        try:
            value = float(raw)
        except (TypeError, ValueError):
            raise ValueError("音量参数无效")
        if not math.isfinite(value) or value < 0:
            raise ValueError("音量参数无效")
        return value

    def _mix_narration(self, raw: object) -> dict[str, Any] | None:
        if raw is None or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("旁白参数无效")
        gain = self._mix_gain(raw.get("gain"), 1.0)
        cues = raw.get("cues")
        if cues is not None:
            if not isinstance(cues, list) or not cues:
                raise ValueError("旁白时间线为空")
            parsed: list[dict[str, Any]] = []
            for index, cue in enumerate(cues, 1):
                if not isinstance(cue, dict) or not str(cue.get("path") or "").strip():
                    raise ValueError(f"第 {index} 句缺少音频路径")
                try:
                    start = float(cue.get("start"))
                except (TypeError, ValueError):
                    raise ValueError(f"第 {index} 句起点无效")
                if not math.isfinite(start) or start < 0:
                    raise ValueError(f"第 {index} 句起点无效")
                parsed.append(
                    {
                        "path": self.workspace.resolve_audio_source(str(cue["path"])),
                        "start": start,
                    }
                )
            return {"cues": parsed, "gain": gain}
        path = str(raw.get("path") or "").strip()
        if not path:
            raise ValueError("缺少旁白音频路径")
        return {"path": self.workspace.resolve_audio_source(path), "gain": gain}

    def _mix_bgm(self, raw: object) -> dict[str, Any] | None:
        if raw is None or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("BGM 参数无效")
        path = str(raw.get("path") or "").strip()
        if not path:
            raise ValueError("缺少 BGM 音频路径")
        return {
            "path": self.workspace.resolve_audio_source(path),
            "gain": self._mix_gain(raw.get("gain"), 1.0),
            "loop": bool(raw.get("loop")),
        }

    def _mix_subtitle(self, raw: object) -> Path | None:
        text = str(raw or "").strip()
        if not text:
            return None
        candidate = Path(text)
        if candidate.is_absolute():
            if candidate.parent.resolve() != self.workspace.subtitles_dir.resolve():
                raise ValueError("字幕不在允许目录")
            return self.workspace.resolve_subtitle_file(candidate.name)
        return self.workspace.resolve_subtitle_file(text)

    @staticmethod
    def _mix_ducking(raw: object) -> dict[str, float] | None:
        if raw is None or raw is False or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("ducking 参数无效")
        params = dict(MIX_DUCKING_DEFAULTS)
        for key in params:
            value = raw.get(key)
            if value is None:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float, str)):
                raise ValueError("ducking 参数无效")
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ValueError("ducking 参数无效")
            if not math.isfinite(number) or number < 0:
                raise ValueError("ducking 参数无效")
            params[key] = number
        if params["threshold"] <= 0 or params["ratio"] <= 0:
            raise ValueError("ducking 参数无效")
        return params

    @staticmethod
    def _mix_loudnorm(raw: object) -> dict[str, float] | None:
        if raw is None or raw is False or raw == "":
            return None
        if not isinstance(raw, dict):
            raise ValueError("响度参数无效")
        params = dict(MIX_LOUDNORM_DEFAULTS)
        for key in params:
            value = raw.get(key)
            if value is None:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float, str)):
                raise ValueError("响度参数无效")
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ValueError("响度参数无效")
            if not math.isfinite(number):
                raise ValueError("响度参数无效")
            params[key] = number
        return params

    def _mix_command(
        self,
        video: Path,
        duration: float,
        narration: dict[str, Any] | None,
        bgm: dict[str, Any] | None,
        subtitle: Path | None,
        ducking: dict[str, float] | None,
        loudnorm: dict[str, float] | None,
    ) -> list[str]:
        args: list[str] = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(video)]
        graphs: list[str] = []
        index = 1
        length = f"{duration:.3f}"
        if narration:
            gain = self._number(narration["gain"])
            # FFmpeg consumes each filter output once. Ducking needs a second
            # copy of the voice track for its control signal.
            voice = ",asplit=2[narr][control]" if bgm and ducking else "[narr]"
            if narration.get("cues"):
                labels: list[str] = []
                for pos, cue in enumerate(narration["cues"]):
                    args += ["-i", str(cue["path"])]
                    delay = int(round(cue["start"] * 1000))
                    graphs.append(
                        f"[{index}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                        f"volume={gain},adelay={delay}|{delay}[cue{pos}]"
                    )
                    labels.append(f"[cue{pos}]")
                    index += 1
                graphs.append(
                    "".join(labels)
                    + f"amix=inputs={len(labels)}:duration=longest:normalize=0,"
                    f"{self._pad_to(length)}atrim=0:{length},asetpts=PTS-STARTPTS{voice}"
                )
            else:
                args += ["-i", str(narration["path"])]
                graphs.append(
                    f"[{index}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                    f"volume={gain},{self._pad_to(length)}atrim=0:{length},"
                    f"asetpts=PTS-STARTPTS{voice}"
                )
                index += 1
        if bgm:
            if bgm["loop"]:
                args += ["-stream_loop", "-1"]
            args += ["-i", str(bgm["path"])]
            graphs.append(
                f"[{index}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                f"volume={self._number(bgm['gain'])},{self._pad_to(length)}atrim=0:{length},"
                f"asetpts=PTS-STARTPTS[bgm]"
            )
            index += 1

        tail = ""
        if loudnorm:
            tail = (
                f",loudnorm=I={self._number(loudnorm['I'])}:"
                f"TP={self._number(loudnorm['TP'])}:LRA={self._number(loudnorm['LRA'])},"
                "aresample=48000"
            )
        audio_label = None
        if narration and bgm:
            if ducking:
                graphs.append(
                    "[bgm][control]sidechaincompress="
                    f"threshold={self._number(ducking['threshold'])}:"
                    f"ratio={self._number(ducking['ratio'])}:"
                    f"attack={self._number(ducking['attack'])}:"
                    f"release={self._number(ducking['release'])}[duck]"
                )
                graphs.append(
                    f"[duck][narr]amix=inputs=2:duration=first:normalize=0{tail}[a]"
                )
            else:
                graphs.append(
                    f"[bgm][narr]amix=inputs=2:duration=first:normalize=0{tail}[a]"
                )
            audio_label = "[a]"
        elif narration or bgm:
            source = "[narr]" if narration else "[bgm]"
            if loudnorm:
                graphs.append(
                    f"{source}loudnorm=I={self._number(loudnorm['I'])}:"
                    f"TP={self._number(loudnorm['TP'])}:"
                    f"LRA={self._number(loudnorm['LRA'])},aresample=48000[a]"
                )
            else:
                graphs.append(f"{source}anull[a]")
            audio_label = "[a]"

        sub_index = None
        if subtitle:
            args += ["-i", str(subtitle)]
            sub_index = index

        args += ["-map", "0:v"]
        if audio_label:
            args += ["-filter_complex", ";".join(graphs), "-map", audio_label, "-c:a", "aac"]
        else:
            args += ["-map", "0:a?", "-c:a", "copy"]
        if subtitle and sub_index is not None:
            args += ["-map", f"{sub_index}:s", "-c:s", "mov_text"]
        args += ["-c:v", "copy", "-movflags", "+faststart"]
        return args
