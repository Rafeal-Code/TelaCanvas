"""Exercise the isolated production routes with real FFmpeg, ffprobe and generated inputs."""
import asyncio
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from backend.media_cli import MediaCLI
from backend.media_workspace import MediaWorkspace
from backend.server import CanvasHost


async def run():
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        here = root / "Canvas"
        here.mkdir()
        cli = MediaCLI()
        ws = MediaWorkspace(here, root, tela_dir=root / "Tela", cli=cli)
        videos = ws.outputs_dir / "videos"
        videos.mkdir(parents=True)
        uploads = ws.outputs_dir / "uploads"
        uploads.mkdir(exist_ok=True)
        video = videos / "input.mp4"
        cli.exec_tool([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i",
            "color=blue:s=96x64:r=24:d=2", str(video),
        ])
        still = videos / "still.png"
        cli.exec_tool([
            "ffmpeg", "-v", "error", "-i", str(video), "-frames:v", "1", str(still),
        ])
        voice = uploads / "voice.wav"
        music = uploads / "music.wav"
        for frequency, path in [(440, voice), (880, music)]:
            cli.exec_tool([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                f"sine=f={frequency}:d=0.5", str(path),
            ])
        host = CanvasHost(here, root, cli=cli, workspace=ws, expected_host=None)
        async with TestClient(TestServer(host.create_main_app())) as client:
            async def post(method, data):
                headers = {"Origin": str(client.make_url("/")).rstrip("/")}
                response = await client.post("/prod/" + method, json=data, headers=headers)
                body = await response.json()
                assert response.status == 200, (method, body)
                return body

            clips = [{"path": str(video), "start": s, "end": s + 0.5} for s in (0, 1)]
            budget = await post("budget", {"clips": clips})
            assert not budget["unreadable_clips"] and budget["duration"] == 1, budget
            assert budget["required_bytes"] > 0 and budget["disk_free_bytes"] > 0, budget
            invalid = [
                {"path": str(still)},
                {"path": str(videos / "missing.mp4"), "start": 9},
                {"path": str(root / "outside.mp4")},
            ]
            trouble = await post("budget", {"clips": invalid})
            assert trouble["unreadable_clips"] == [1, 2, 3], trouble
            assert all(expected in reason for expected, reason in zip(
                ["时长", "文件不存在", "生成目录"], trouble["unreadable_reasons"], strict=True
            )), trouble
            assert not ws.exports_dir.exists(), "budget should be read-only"
            print("PASS first export storage and bad inputs", trouble["unreadable_reasons"])
            failure = await client.post("/prod/render", json={"clips": [invalid[0]]},
                                        headers={"Origin": str(client.make_url("/")).rstrip("/")})
            message = (await failure.json())["detail"]
            assert failure.status == 400 and "第 1 段" in message and "时长" in message, message
            print("PASS rejected still frame before encoding", message)
            movie = await post("render", {"clips": clips})
            count = await post("check", {"path": movie["path"], "checks": ["frames"]})
            assert count["frames"] == 24, count
            print("PASS export", budget["duration"], "second estimated,", count["frames"], "frames")
            line = await post("tts", {"lines": [{"path": str(voice)}]})
            subs = await post("subtitle", {"cues": [{"start": 0, "end": 1, "text": "演示字幕"}]})
            frame = await post("frame", {"path": str(video), "at": 0.5})
            assert Path(frame["path"]).read_bytes().startswith(b"\x89PNG")
            path = line["items"][0]["path"]
            for narration in ({"cues": [{"path": path, "start": 0.1}]}, {"path": path}):
                mix = await post("mix", {
                    "video": str(video),
                    "narration": narration,
                    "bgm": {"path": str(music), "loop": True},
                    "subtitle": subs["path"],
                    "ducking": {},
                    "loudnorm": {},
                })
                streams = json.loads(cli.exec_tool([
                    "ffprobe", "-v", "error", "-show_streams", "-of", "json", mix["path"],
                ]))["streams"]
                assert [s["codec_type"] for s in streams] == ["video", "audio", "subtitle"]
                assert streams[1]["codec_name"] == "aac" and streams[2]["codec_name"] == "mov_text"
                check = await post("check", {"path": mix["path"], "checks": ["frames"]})
                assert check["frames"] == 48, check
                mode = "timed cues" if "cues" in narration else "single voice track"
                print("PASS", mode, [s["codec_name"] for s in streams], check["frames"], "frames")


if __name__ == "__main__":
    if not __debug__:
        sys.exit("媒体检查需要启用断言，请去掉 -O 和 PYTHONOPTIMIZE。")
    asyncio.run(run())
