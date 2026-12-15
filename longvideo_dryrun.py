"""3 分钟长片 dry-run：剧本 → 8 镜 shot list → mock 生成任务 → 音频/字幕 → 渲染导出。

设计约束：
- 不调真实模型：生成阶段用 ffmpeg lavfi 合成占位镜头，任务记录标记 `mock: true`。
- 不改 `/prod/*` 契约：渲染复用 `RenderPlanner.render`（= `/prod/render`），
  字幕复用 `MediaProduction.subtitle`（= `/prod/subtitle`），成片复用
  `MediaProduction.mix`（= `/prod/mix`），音色占位走 `import_voice`（= `/prod/tts`）。
- 所有产物落在调用方给的 workspace（CLI 用临时目录），不写仓库。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
import tempfile
import time
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from typing import Any, Mapping, Sequence

from llm_deepseek import DeepSeekClient, DeepSeekConfig, DeepSeekError, redact
from media_cli import MediaCLI
from media_production import MediaProduction
from media_workspace import MediaWorkspace
from render_planner import FRAME_RATE, RenderPlanner, snap_duration

SHOT_COUNT = 8
LONG_FORM_SECONDS = 180.0
DEFAULT_SIZE = (640, 360)
DEFAULT_IDEA = "一名记忆修复师在雨夜找回被删掉的三分钟。"
MOCK_MODEL = "mock-shot-v1"
DRYRUN_DIRNAME = "dryrun"
NARRATION_LEAD = 0.4
NARRATION_GAIN = 0.35
SIZE_MIN = 16
SIZE_MAX = 3840
MANIFEST_VERSION = 1

BEATS = (
    "建置",
    "激励事件",
    "第一次升级",
    "中段转折",
    "对抗",
    "最低谷",
    "高潮",
    "收束",
)
PALETTE = (
    "0x1F2A44",
    "0x3B2A4A",
    "0x4A2A33",
    "0x2A4438",
    "0x44562A",
    "0x5A3B22",
    "0x2C3E50",
    "0x1A1A1A",
)

DIRECTOR_SYSTEM = (
    "你是 Tela Canvas 的分镜导演，只输出可直接拍摄的短片剧本正文，"
    "按镜头分段，不要解释、不要 Markdown 代码块。"
)

MOCK_SCRIPT = "\n".join(
    (
        "镜头 1：建置。雨夜里，修复师推开工作室的门，屏幕上只有一条被删掉的时间线。",
        "镜头 2：激励事件。他在回收区找到一枚三分钟前的快照，时间戳还在跳。",
        "镜头 3：第一次升级。把快照接回画布后，画面里的自己回头看了他一眼。",
        "镜头 4：中段转折。系统提示这段记忆属于别人，删除会留下指纹。",
        "镜头 5：对抗。他一边导出，一边发现所有素材的接缝都指向同一个镜头。",
        "镜头 6：最低谷。渲染中断，画布空掉，只剩一条静音轨在继续走。",
        "镜头 7：高潮。他把三分钟重新拼回去，雨声第一次和画面同步。",
        "镜头 8：收束。天亮，时间线归零，屏幕上留着一行未命名的导出记录。",
    )
)

# 与 js/director.js 的 parseShots 对齐：镜头编号前缀在进提示词/字幕前去掉。
SHOT_PREFIX = re.compile(
    r"^\s*(?:镜头|分镜|shot)\s*#?\s*\d+\s*(?:[:：、.．\-—｜|]\s*)?", re.IGNORECASE
)


@dataclass(frozen=True)
class Shot:
    index: int
    id: str
    start: float
    duration: float
    beat: str
    prompt: str
    narration: str
    color: str

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def _script_lines(script: str) -> list[str]:
    lines = [line.strip() for line in str(script or "").splitlines()]
    return [line for line in lines if line]


def _excerpt(lines: Sequence[str], index: int, count: int) -> str:
    if not lines:
        return ""
    start = index * len(lines) // count
    end = max(start + 1, (index + 1) * len(lines) // count)
    body = " ".join(SHOT_PREFIX.sub("", line).strip() for line in lines[start:end])
    return body.strip()


def plan_shots(
    script: str,
    *,
    shots: int = SHOT_COUNT,
    seconds: float = LONG_FORM_SECONDS,
) -> list[Shot]:
    """把剧本切成固定镜数的 shot list；时长按整帧吸附并首尾对齐总片长。"""
    if not isinstance(shots, int) or isinstance(shots, bool) or shots < 1:
        raise ValueError("镜头数必须为正整数")
    if not isinstance(seconds, (int, float)) or isinstance(seconds, bool):
        raise ValueError("片长必须为正数")
    if not math.isfinite(float(seconds)) or float(seconds) <= 0:
        raise ValueError("片长必须为正数")
    lines = _script_lines(script)
    per_shot = snap_duration(float(seconds) / shots)
    total = 0.0
    planned: list[Shot] = []
    for index in range(shots):
        beat = BEATS[index] if shots == len(BEATS) else f"第 {index + 1} 段"
        excerpt = _excerpt(lines, index, shots)
        text = excerpt or beat
        planned.append(
            Shot(
                index=index + 1,
                id=f"shot-{index + 1:02d}",
                start=round(total, 6),
                duration=per_shot,
                beat=beat,
                prompt=text if text.startswith(beat) else f"{beat}｜{text}",
                narration=text if len(text) <= 60 else text[:59] + "…",
                color=PALETTE[index % len(PALETTE)],
            )
        )
        total += per_shot
    return planned


def draft_script(client: DeepSeekClient, idea: str) -> dict[str, str]:
    """剧本起草走 LLM 适配器；默认 mock，不触网。"""
    messages = [
        {"role": "system", "content": DIRECTOR_SYSTEM},
        {
            "role": "user",
            "content": (
                f"创意：{idea}\n"
                f"请写成 {int(LONG_FORM_SECONDS)} 秒短片的剧本，正好 {SHOT_COUNT} 个镜头，"
                "每镜一行，行首写「镜头 N」。"
            ),
        },
    ]
    reply = client.chat(messages)
    script = str(reply.get("content") or "").strip()
    if script.startswith("```"):
        script = script.strip("`").strip()
        if script.startswith(("json", "markdown", "md", "text")):
            script = script.split("\n", 1)[-1]
    if not script:
        raise ValueError("剧本为空")
    return {"script": script, "mode": str(reply.get("mode") or client.mode), "model": str(reply.get("model") or "")}


def _mock_reply(_messages: Sequence[Mapping[str, str]]) -> str:
    return MOCK_SCRIPT


def _sha256(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def _task(kind: str, **fields: Any) -> dict[str, Any]:
    return {"kind": kind, "status": "succeeded", "attempts": 1, **fields}


def _write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name("." + path.name + ".tmp")
    try:
        tmp.write_text(
            json.dumps(data, ensure_ascii=False, indent=2, sort_keys=False), encoding="utf8"
        )
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def _validate_size(size: Sequence[int]) -> tuple[int, int]:
    if not isinstance(size, (list, tuple)) or len(size) != 2:
        raise ValueError("分辨率无效")
    width, height = int(size[0]), int(size[1])
    for value in (width, height):
        if not SIZE_MIN <= value <= SIZE_MAX or value % 2:
            raise ValueError("分辨率需为 16–3840 之间的偶数")
    return width, height


def _generate_shot(
    workspace: MediaWorkspace,
    cli: MediaCLI,
    shot: Shot,
    size: tuple[int, int],
    tasks: list[dict[str, Any]],
) -> dict[str, Any]:
    """mock 生成任务：用 lavfi 纯色片占位，绝不请求真实模型。"""
    folder = workspace.outputs_dir / "videos" / DRYRUN_DIRNAME
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / f"{shot.id}.mp4"
    started = time.monotonic()
    reused = dest.is_file() and dest.stat().st_size > 0
    if not reused:
        tmp = dest.with_name("." + dest.name)
        try:
            cli.run_ffmpeg(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-nostdin",
                    "-n",
                    "-f",
                    "lavfi",
                    "-i",
                    f"color=c={shot.color}:s={size[0]}x{size[1]}:r={FRAME_RATE}",
                    "-t",
                    f"{shot.duration:.3f}",
                    "-an",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-pix_fmt",
                    "yuv420p",
                    str(tmp),
                ],
                timeout=600.0,
            )
            tmp.replace(dest)
        finally:
            tmp.unlink(missing_ok=True)
    info = cli.probe_video(dest)
    tasks.append(
        _task(
            "generate",
            id=f"task-gen-{shot.index:02d}",
            shot_id=shot.id,
            model=MOCK_MODEL,
            mock=True,
            seed=1000 + shot.index,
            reused=reused,
            duration=round(float(info.duration), 3),
            width=int(info.width),
            height=int(info.height),
            bytes=dest.stat().st_size,
            sha256=_sha256(dest)[:16],
            path=str(dest),
            elapsed_ms=int((time.monotonic() - started) * 1000),
        )
    )
    return {"path": str(dest), "duration": round(float(info.duration), 3)}


def _generate_narration(
    workspace: MediaWorkspace,
    cli: MediaCLI,
    shots: Sequence[Shot],
) -> dict[str, Any]:
    """本地合成占位人声（正弦音），走 /prod/tts 同一条 import_voice 链路。"""
    raw_dir = workspace.audio_dir / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    lines: list[dict[str, str]] = []
    for shot in shots:
        dest = raw_dir / f"{shot.id}.wav"
        if not dest.is_file():
            tmp = dest.with_name("." + dest.name)
            try:
                cli.run_ffmpeg(
                    [
                        "ffmpeg",
                        "-v",
                        "error",
                        "-nostdin",
                        "-n",
                        "-f",
                        "lavfi",
                        "-i",
                        f"sine=frequency={220 + shot.index * 30}:duration=1.200:"
                        "sample_rate=48000",
                        "-ac",
                        "2",
                        "-c:a",
                        "pcm_s16le",
                        str(tmp),
                    ],
                    timeout=120.0,
                )
                tmp.replace(dest)
            finally:
                tmp.unlink(missing_ok=True)
        lines.append({"id": shot.id, "path": str(dest)})
    return {"engine": "external", "lines": lines}


def run_dry_run(
    *,
    out_dir: Path,
    workspace: MediaWorkspace,
    cli: MediaCLI,
    script: str | None = None,
    idea: str = DEFAULT_IDEA,
    shots: int = SHOT_COUNT,
    seconds: float = LONG_FORM_SECONDS,
    size: tuple[int, int] = DEFAULT_SIZE,
    llm: DeepSeekClient | None = None,
    production: MediaProduction | None = None,
    planner: RenderPlanner | None = None,
) -> dict[str, Any]:
    """执行一条完整 dry-run，返回并落盘报告（dryrun.json / shots.json / tasks.json）。"""
    started = time.monotonic()
    out_dir = Path(out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    target = _validate_size(size)
    production = production or MediaProduction(workspace, cli)
    planner = planner or RenderPlanner(workspace, cli)
    client = llm or DeepSeekClient(mock_reply=_mock_reply)

    provided = bool(script and str(script).strip())
    story = (
        {"script": str(script), "mode": client.mode, "model": ""}
        if provided
        else draft_script(client, idea)
    )
    planned = plan_shots(story["script"], shots=shots, seconds=seconds)

    tasks: list[dict[str, Any]] = []
    clips = [
        _generate_shot(workspace, cli, shot, target, tasks) for shot in planned
    ]

    render_started = time.monotonic()
    cut = planner.render([{"path": clip["path"]} for clip in clips])
    cut_info = cli.probe_video(cut["path"])
    tasks.append(
        _task(
            "render",
            id="task-render",
            status="succeeded",
            clips=len(clips),
            duration=round(float(cut_info.duration), 3),
            path=cut["path"],
            url=cut["url"],
            elapsed_ms=int((time.monotonic() - render_started) * 1000),
        )
    )

    voice = production.import_voice(_generate_narration(workspace, cli, planned))
    cues = [
        {"path": item["path"], "start": round(shot.start + NARRATION_LEAD, 3)}
        for shot, item in zip(planned, voice["items"])
    ]
    subtitle = production.subtitle(
        {
            "format": "srt",
            "cues": [
                {
                    "start": shot.start,
                    "end": shot.start + shot.duration,
                    "text": f"{shot.index}. {shot.narration}",
                }
                for shot in planned
            ],
        }
    )
    tasks.append(
        _task(
            "subtitle",
            id="task-subtitle",
            status="succeeded",
            cues=len(planned),
            path=subtitle["path"],
            url=subtitle["url"],
        )
    )

    mix_started = time.monotonic()
    final = production.mix(
        {
            "video": cut["path"],
            "narration": {"cues": cues, "gain": NARRATION_GAIN},
            "subtitle": Path(subtitle["path"]).name,
            "loudnorm": {"I": -16.0, "TP": -1.5, "LRA": 11.0},
        }
    )
    final_info = cli.probe_video(final["path"])
    tasks.append(
        _task(
            "mix",
            id="task-mix",
            status="succeeded",
            narration=len(cues),
            subtitle=Path(subtitle["path"]).name,
            duration=round(float(final_info.duration), 3),
            has_audio=bool(final_info.has_audio),
            path=final["path"],
            url=final["url"],
            elapsed_ms=int((time.monotonic() - mix_started) * 1000),
        )
    )

    expected = round(sum(shot.duration for shot in planned), 3)
    actual = round(float(final_info.duration), 3)
    report: dict[str, Any] = {
        "version": MANIFEST_VERSION,
        "dry_run": True,
        "modes": {"llm": story["mode"], "generation": "mock"},
        "llm": client.describe(),
        "request": {
            "idea": "" if provided else idea,
            "shots": len(planned),
            "seconds": float(seconds),
            "size": list(target),
            "script_source": "provided" if provided else "llm",
        },
        "story": {"script": story["script"], "model": story["model"]},
        "shots": [shot.as_dict() for shot in planned],
        "tasks": tasks,
        "artifacts": {
            "clips": [clip["path"] for clip in clips],
            "cut": cut["path"],
            "cut_url": cut["url"],
            "subtitle": subtitle["path"],
            "subtitle_url": subtitle["url"],
            "narration": [item["path"] for item in voice["items"]],
            "final": final["path"],
            "final_url": final["url"],
        },
        "duration": {
            "expected": expected,
            "rendered": actual,
            "final": actual,
            "tolerance": round(len(planned) / FRAME_RATE, 3),
            "ok": abs(actual - expected) <= len(planned) / FRAME_RATE + 0.05,
        },
        "elapsed_ms": int((time.monotonic() - started) * 1000),
    }
    _write_json(out_dir / "dryrun.json", report)
    _write_json(out_dir / "shots.json", [shot.as_dict() for shot in planned])
    _write_json(out_dir / "tasks.json", tasks)
    return report


def _parse_size(raw: str) -> tuple[int, int]:
    text = str(raw or "").lower().replace("*", "x")
    width, _, height = text.partition("x")
    try:
        return _validate_size((int(width), int(height)))
    except (TypeError, ValueError):
        raise argparse.ArgumentTypeError("分辨率格式应为 宽x高，例如 640x360")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="longvideo_dryrun",
        description="3 分钟长片 dry-run：mock 生成 + 本地合成音频/字幕 + 真实 ffmpeg 渲染",
    )
    parser.add_argument("--out", default="", help="输出目录（默认系统临时目录）")
    parser.add_argument("--seconds", type=float, default=LONG_FORM_SECONDS, help="成片时长")
    parser.add_argument("--shots", type=int, default=SHOT_COUNT, help="镜头数")
    parser.add_argument("--size", type=_parse_size, default=DEFAULT_SIZE, help="分辨率，例如 640x360")
    parser.add_argument("--idea", default=DEFAULT_IDEA, help="剧本创意")
    parser.add_argument("--script-file", default="", help="直接用给定剧本文件，跳过 LLM")
    parser.add_argument(
        "--live",
        action="store_true",
        help="允许真实 DeepSeek 请求（需 DEEPSEEK_API_KEY，默认关闭）",
    )
    parser.add_argument(
        "--max-tokens",
        type=int,
        default=None,
        help="覆盖单次 LLM 请求 max_tokens 上限（1–8192）",
    )
    return parser


def main(argv: Sequence[str] | None = None, *, cli: MediaCLI | None = None) -> int:
    args = _parser().parse_args(list(argv) if argv is not None else None)
    out_dir = (
        Path(args.out).expanduser().resolve()
        if args.out
        else Path(tempfile.mkdtemp(prefix="tela-dryrun-"))
    )
    here = out_dir / "host"
    here.mkdir(parents=True, exist_ok=True)
    cli = cli or MediaCLI()
    workspace = MediaWorkspace(here, out_dir, tela_dir=out_dir / "Tela", cli=cli)
    try:
        config = DeepSeekConfig.from_env()
        if args.max_tokens is not None:
            config = replace(config, max_tokens=args.max_tokens)
        client = DeepSeekClient(
            config, live=bool(args.live), mock_reply=_mock_reply
        )
    except DeepSeekError as error:
        print(f"配置错误：{error}", file=sys.stderr)
        return 2
    script = ""
    if args.script_file:
        try:
            script = Path(args.script_file).expanduser().read_text(encoding="utf-8-sig")
        except OSError as error:
            print(f"读取剧本失败：{error}", file=sys.stderr)
            return 2
    try:
        report = run_dry_run(
            out_dir=out_dir,
            workspace=workspace,
            cli=cli,
            script=script or None,
            idea=args.idea,
            shots=args.shots,
            seconds=args.seconds,
            size=args.size,
            llm=client,
        )
    except (DeepSeekError, ValueError, OSError) as error:
        print("dry-run 失败：" + redact(error, client.config.api_key), file=sys.stderr)
        return 1
    duration = report["duration"]
    print(f"dry-run 完成：{report['request']['shots']} 镜 / {duration['final']:.2f}s")
    print(f"LLM 模式：{report['modes']['llm']}；生成模式：{report['modes']['generation']}")
    print(f"输出目录：{out_dir}")
    for label, path in (
        ("成片", report["artifacts"]["final"]),
        ("剪辑", report["artifacts"]["cut"]),
        ("字幕", report["artifacts"]["subtitle"]),
        ("报告", out_dir / "dryrun.json"),
    ):
        print(f"  {label}：{path}")
    print(f"时长核对：{duration['expected']}s → {duration['rendered']}s（ok={duration['ok']}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
