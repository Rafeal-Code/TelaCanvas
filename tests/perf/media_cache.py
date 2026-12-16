"""Run with Python 3.11+, FFmpeg and ffprobe. Uses generated media in a temporary directory."""
import asyncio
import json
from pathlib import Path
from statistics import median
import sys
import tempfile
from time import perf_counter

from aiohttp.test_utils import TestClient, TestServer
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.media_cli import MediaCLI
from backend.media_workspace import MediaWorkspace
from backend.render_planner import RenderPlanner
from backend.server import CanvasHost


class CountingCLI(MediaCLI):
    def __init__(self):
        super().__init__()
        self.encoded = []

    def run_ffmpeg(self, args, timeout=3600.0):
        self.encoded.append(Path(args[-1]).name)
        return super().run_ffmpeg(args, timeout=timeout)


def segments(ws, src):
    cli = CountingCLI()
    render = RenderPlanner(ws, cli)
    other = src.with_name("other.mp4")
    for output, color in [(src, "red"), (other, "blue")]:
        cli.exec_tool(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                       f"color=c={color}:s=96x64:r=24:d=0.5", str(output)])
    clips = [{"path": str(src if 14 <= i < 27 else other)} for i in range(40)]
    session = render._session_dir(clips, 16)

    def run():
        cli.encoded.clear()
        start = perf_counter()
        paths = render._render_batches(clips, session, size=(96, 64), batch_size=16,
                                       probe=render._probe_cache())
        ms = (perf_counter() - start) * 1000
        assert len(paths) == 3 and all(p.is_file() for p in paths)
        return paths[1], round(ms, 2)

    def rgb(video):
        data = cli.exec_tool(["ffmpeg", "-v", "error", "-i", str(video), "-frames:v", "1",
                              "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"])
        assert len(data) == 96 * 64 * 3
        return list(data[:3])

    middle, cold_ms = run()
    before = rgb(middle)
    hits = []
    warm_encoded = []
    for _ in range(7):
        hits.append(run()[1])
        warm_encoded.extend(cli.encoded)
    frame = ws.frame_dest(src, 0.5)
    src.write_bytes(other.read_bytes())
    middle, refresh_ms = run()
    return dict(cold_ms=cold_ms, warm_median_ms=median(hits), warm_encoded=warm_encoded,
                refresh_ms=refresh_ms, refresh_encoded=list(cli.encoded),
                middle_rgb_before=before, middle_rgb_after=rgb(middle),
                frame_invalidated=frame != ws.frame_dest(src, 0.5))


def frame_key_ms(ws, path):
    # No decoding. Isolate the added file read from FFmpeg and startup cost.
    path.write_bytes(bytes(32 * 1024 * 1024))
    samples = []
    for _ in range(7):
        start = perf_counter()
        ws.frame_dest(path, 0.5)
        samples.append((perf_counter() - start) * 1000)
    return round(median(samples), 3)


async def thumbs(ws, folder):
    image = folder / "thumb.bmp"
    Image.new("RGB", (1920, 1080), "red").save(image)
    ws.add_root(folder)
    host = CanvasHost(here=ws.here, workspace=ws, expected_host=None)
    async with TestClient(TestServer(host.create_main_app())) as client:
        response = await client.get("/lib/search", params={"root": str(folder)})
        items = (await response.json())["items"]
        url = next(i["url"] for i in items if i["name"] == image.name) + "?thumb=1"
        first = await client.get(url)
        original = await first.read()
        assert first.status == 200 and original
        headers = {"If-None-Match": first.headers.get("ETag", '"absent"')}
        times = []
        unchanged = body_bytes = 0
        for _ in range(20):
            start = perf_counter()
            response = await client.get(url, headers=headers)
            body_bytes += len(await response.read())
            times.append((perf_counter() - start) * 1000)
            assert response.status in (200, 304)
            unchanged += response.status == 304
        Image.new("RGB", (1920, 1080), "blue").save(image)
        response = await client.get(url, headers=headers)
        assert response.status == 200 and await response.read() != original
        return dict(conditional_304=unchanged, body_bytes=body_bytes,
                    median_ms=round(median(times), 2), changed_status=response.status)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        ws = MediaWorkspace(root / "Canvas", root, tela_dir=root / "Tela")
        ws.here.mkdir()
        videos = ws.outputs_dir / "videos"
        videos.mkdir(parents=True)
        print(json.dumps({
            "segments": segments(ws, videos / "clip.mp4"),
            "thumbnails": asyncio.run(thumbs(ws, videos)),
            "frame_key_32MiB_median_ms": frame_key_ms(ws, root / "sample.bin"),
        }, indent=2))
