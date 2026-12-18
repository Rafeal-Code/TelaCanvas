import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from aiohttp.test_utils import TestClient, TestServer

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.media_cli import AudioInfo, MediaCLI, VideoInfo
from backend.media_workspace import MediaWorkspace, ResourceNotFoundError
from backend.media_production import MediaProduction, _ass_timecode, _srt_timecode
from backend.server import CanvasHost


class FakeProbeRunner:
    """Return one canned ffprobe JSON payload; records the command."""

    def __init__(self, payload: dict) -> None:
        self.payload = payload
        self.calls: list[list[str]] = []

    def __call__(self, args, timeout: float = 60.0) -> subprocess.CompletedProcess[bytes]:
        self.calls.append([str(a) for a in args])
        return subprocess.CompletedProcess(
            [str(a) for a in args], 0, json.dumps(self.payload).encode(), b""
        )


class ProbeAudioTests(unittest.TestCase):
    def test_probe_audio_reads_audio_only_files(self) -> None:
        runner = FakeProbeRunner(
            {
                "format": {"duration": "2.340000"},
                "streams": [
                    {
                        "codec_type": "audio",
                        "codec_name": "pcm_s16le",
                        "sample_rate": "48000",
                        "channels": 1,
                    }
                ],
            }
        )
        cli = MediaCLI(runner=runner, which_fn=lambda name: None)
        info = cli.probe_audio("line.wav")
        self.assertIsInstance(info, AudioInfo)
        self.assertAlmostEqual(info.duration, 2.34)
        self.assertEqual(info.sample_rate, 48000)
        self.assertEqual(info.channels, 1)
        self.assertEqual(info.codec, "pcm_s16le")
        self.assertEqual(runner.calls[0][0], "ffprobe")
        self.assertEqual(runner.calls[0][-1], "line.wav")
        self.assertIn("json", runner.calls[0])

    def test_probe_audio_rejects_files_without_audio_stream(self) -> None:
        runner = FakeProbeRunner(
            {
                "format": {"duration": "5.000000"},
                "streams": [{"codec_type": "video", "width": 640, "height": 360}],
            }
        )
        cli = MediaCLI(runner=runner, which_fn=lambda name: None)
        with self.assertRaisesRegex(ValueError, "未检测到音频流"):
            cli.probe_audio("clip.mp4")

    def test_probe_video_positional_contract_unchanged(self) -> None:
        self.assertEqual(
            VideoInfo(4.0, True, 640, 360),
            VideoInfo(
                duration=4.0,
                has_audio=True,
                width=640,
                height=360,
                fps=0.0,
                pix_fmt="",
                sample_rate=0,
                channels=0,
            ),
        )
        runner = FakeProbeRunner(
            {
                "format": {"duration": "4.0"},
                "streams": [{"codec_type": "video", "width": 640, "height": 360}],
            }
        )
        cli = MediaCLI(runner=runner, which_fn=lambda name: None)
        info = cli.probe_video("clip.mp4")
        self.assertEqual((info.width, info.height, info.has_audio), (640, 360, False))


class AudioWorkspacePathsTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        (self.tela / "outputs" / "videos").mkdir(parents=True)
        self.ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=MediaCLI())

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_dirs_live_under_outputs_and_are_created_on_demand(self) -> None:
        self.assertEqual(self.ws.audio_dir, (self.tela / "outputs" / "audio").resolve())
        self.assertEqual(
            self.ws.subtitles_dir, (self.tela / "outputs" / "subtitles").resolve()
        )
        self.assertFalse(self.ws.audio_dir.exists())
        self.assertFalse(self.ws.subtitles_dir.exists())

        dest = self.ws.audio_dest("abcdef1234567890", "wav")
        dest.parent.mkdir(parents=True)
        dest.write_bytes(b"wav")
        self.assertEqual(dest.name, "line_abcdef123456.wav")
        self.assertTrue(self.ws.audio_dir.is_dir())

        sub = self.ws.subtitle_dest("0123456789ab", "srt")
        sub.parent.mkdir(parents=True)
        sub.write_text("1\n", encoding="utf8")
        self.assertEqual(sub.name, "sub_0123456789ab.srt")
        self.assertTrue(self.ws.subtitles_dir.is_dir())

    def test_audio_dest_is_deterministic_and_rejects_bad_names(self) -> None:
        first = self.ws.audio_dest("abcdef1234567890", "mp3")
        self.assertEqual(first, self.ws.audio_dest("abcdef1234567890", "mp3"))
        self.assertNotEqual(first, self.ws.audio_dest("abcdef1234567890", "wav"))
        self.assertEqual(self.ws.audio_dest("abcdef1234567890", "wav", "my.wav").name, "my.wav")
        for ext in ("txt", "mp4", ""):
            with self.assertRaises(ValueError):
                self.ws.audio_dest("abcdef1234567890", ext)
        for bad in ("../evil.wav", "..\\evil.wav", "/etc/evil.wav", "evil.txt"):
            with self.assertRaises(ValueError):
                self.ws.audio_dest("abcdef1234567890", "wav", bad)
        # 空白名字回落到内容哈希名，与 frame_dest 一致。
        self.assertRegex(
            self.ws.audio_dest("abcdef1234567890", "wav", "").name,
            r"^line_[0-9a-f]{12}\.wav$",
        )

    def test_resolve_audio_and_subtitle_stay_contained(self) -> None:
        audio = self.ws.audio_dest("abcdef1234567890", "wav")
        audio.parent.mkdir(parents=True)
        audio.write_bytes(b"wav")
        self.assertEqual(self.ws.resolve_audio_file(audio.name), audio.resolve())
        for bad in ("../evil.wav", "..\\evil.wav", "/etc/evil.wav", "evil.mp4", ""):
            with self.assertRaises(ValueError):
                self.ws.resolve_audio_file(bad)
        with self.assertRaises(ResourceNotFoundError):
            self.ws.resolve_audio_file("line_000000000000.wav")

        sub = self.ws.subtitle_dest("abcdef1234567890", "ass")
        sub.parent.mkdir(parents=True)
        sub.write_text("[Script Info]\n", encoding="utf8")
        self.assertEqual(self.ws.resolve_subtitle_file(sub.name), sub.resolve())
        for bad in ("../evil.srt", "..\\evil.srt", "/etc/evil.srt", "evil.txt"):
            with self.assertRaises(ValueError):
                self.ws.resolve_subtitle_file(bad)
        with self.assertRaises(ResourceNotFoundError):
            self.ws.resolve_subtitle_file("sub_000000000000.srt")

    def test_audio_source_must_be_inside_allowed_roots(self) -> None:
        inside = self.tela / "outputs" / "uploads" / "line.wav"
        inside.parent.mkdir(parents=True)
        inside.write_bytes(b"RIFF")
        self.assertEqual(self.ws.resolve_audio_source(str(inside)), inside.resolve())

        outside = self.root / "outside.wav"
        outside.write_bytes(b"RIFF")
        with self.assertRaises(ValueError):
            self.ws.resolve_audio_source(str(outside))
        with self.assertRaises(ValueError):
            self.ws.resolve_audio_source(str(self.tela / "outputs" / "uploads" / "note.txt"))

    def test_audio_source_allows_library_roots(self) -> None:
        lib = self.root / "Assets"
        lib.mkdir()
        clip = lib / "voice.flac"
        clip.write_bytes(b"fLaC")
        self.ws.add_root(lib)
        self.assertEqual(self.ws.resolve_audio_source(str(clip)), clip.resolve())


class SubtitleTimecodeTests(unittest.TestCase):
    def test_srt_timecodes_carry_correctly(self) -> None:
        self.assertEqual(_srt_timecode(0), "00:00:00,000")
        self.assertEqual(_srt_timecode(0.5), "00:00:00,500")
        self.assertEqual(_srt_timecode(59.999), "00:00:59,999")
        self.assertEqual(_srt_timecode(59.9999), "00:01:00,000")
        self.assertEqual(_srt_timecode(3599.9996), "01:00:00,000")
        self.assertEqual(_srt_timecode(3661.25), "01:01:01,250")

    def test_ass_timecodes_use_centiseconds(self) -> None:
        self.assertEqual(_ass_timecode(0), "0:00:00.00")
        self.assertEqual(_ass_timecode(2.34), "0:00:02.34")
        self.assertEqual(_ass_timecode(59.999), "0:01:00.00")


class AudioFakeCLI(MediaCLI):
    def __init__(self) -> None:
        super().__init__(which_fn=lambda name: None)
        self.ffmpeg_calls: list[list[str]] = []

    def probe_audio(self, path):
        return AudioInfo(duration=2.5, sample_rate=48000, channels=2, codec="pcm_s16le")

    def probe_video(self, path):
        return VideoInfo(6.0, True, 1280, 720, 24.0, "yuv420p", 48000, 2)

    def run_ffmpeg(self, args, timeout=3600.0):
        cmd = [str(a) for a in args]
        self.ffmpeg_calls.append(cmd)
        Path(cmd[-1]).write_bytes(b"mp4")
        return b""


class MediaProductionTests(unittest.TestCase):
    def test_open_folder_only_reveals_existing_tela_result_parent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, patch("os.startfile", create=True) as launch:
            root = Path(tmp)
            ws = MediaWorkspace(root / "Canvas", root, tela_dir=root / "Tela")
            ws.exports_dir.mkdir(parents=True)
            video = ws.exports_dir / "film.mp4"
            video.touch()
            production = MediaProduction(ws, AudioFakeCLI())
            production.open_folder({"path": str(video)})
            launch.assert_called_once_with(str(ws.exports_dir))
            for path in (root / "other.mp4", ws.exports_dir / "missing.mp4"):
                with self.assertRaises(ValueError):
                    production.open_folder({"path": str(path)})
            self.assertEqual(launch.call_count, 1)

    def test_failed_mix_cleans_partial_file_and_allows_retry_without_http(self) -> None:
        class FailingCLI(AudioFakeCLI):
            def run_ffmpeg(self, args, timeout=3600.0):
                super().run_ffmpeg(args, timeout)
                raise ValueError("测试混音中断")

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ws = MediaWorkspace(root / "Canvas", root, tela_dir=root / "Tela")
            ws.exports_dir.mkdir(parents=True)
            video = ws.exports_dir / "input.mp4"
            video.write_bytes(b"mp4")
            payload = {"video": str(video)}
            with self.assertRaisesRegex(ValueError, "测试混音中断"):
                MediaProduction(ws, FailingCLI()).mix(payload)
            self.assertEqual(list(ws.exports_dir.iterdir()), [video])
            result = MediaProduction(ws, AudioFakeCLI()).mix(payload)
            self.assertTrue(Path(result["path"]).is_file())
            self.assertEqual(video.read_bytes(), b"mp4")


class AudioRoutesTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        os.environ["TELA_TEST_FAST"] = "1"
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        self.uploads = self.tela / "outputs" / "uploads"
        self.uploads.mkdir(parents=True)
        (self.tela / "outputs" / "edits").mkdir(parents=True)
        self.cli = AudioFakeCLI()
        self.ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=self.cli)
        self.host = CanvasHost(
            self.here,
            self.root,
            cli=self.cli,
            workspace=self.ws,
            expected_host=None,
            native_host=None,
        )
        self.client = TestClient(TestServer(self.host.create_main_app()))
        await self.client.start_server()
        self.origin = f"http://127.0.0.1:{self.client.port}"

    async def asyncTearDown(self) -> None:
        await self.client.close()
        self._tmp.cleanup()

    def _headers(self) -> dict[str, str]:
        return {"Origin": self.origin, "Content-Type": "application/json"}

    def _wav(self, name: str, data: bytes = b"RIFFdemo") -> Path:
        path = self.uploads / name
        path.write_bytes(data)
        return path

    def _subtitle_file(self, name: str = "zh.srt") -> Path:
        folder = self.tela / "outputs" / "subtitles"
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / name
        path.write_text("1\n00:00:00,000 --> 00:00:01,000\n你好\n", encoding="utf8")
        return path

    async def test_tts_external_copies_by_content_hash_and_is_idempotent(self) -> None:
        one = self._wav("one.wav", b"RIFF-one")
        two = self._wav("two.wav", b"RIFF-two")
        payload = {
            "engine": "external",
            "lines": [
                {"id": "v1", "text": "列车进站了。", "path": str(one)},
                {"id": "v2", "path": str(two)},
            ],
        }
        first = await self.client.post("/prod/tts", json=payload, headers=self._headers())
        self.assertEqual(first.status, 200)
        body = await first.json()
        self.assertFalse(body["online"])
        self.assertEqual(len(body["items"]), 2)
        self.assertAlmostEqual(body["total"], 5.0)
        item = body["items"][0]
        self.assertEqual(item["id"], "v1")
        self.assertRegex(Path(item["path"]).name, r"^line_[0-9a-f]{12}\.wav$")
        self.assertEqual(item["url"], "/prod/audio/" + Path(item["path"]).name)
        self.assertEqual(item["duration"], 2.5)
        self.assertEqual((item["sample_rate"], item["channels"]), (48000, 2))
        self.assertEqual(Path(item["path"]).read_bytes(), b"RIFF-one")

        second = await self.client.post("/prod/tts", json=payload, headers=self._headers())
        self.assertEqual(second.status, 200)
        self.assertEqual(
            [i["path"] for i in (await second.json())["items"]],
            [i["path"] for i in body["items"]],
        )
        self.assertEqual(len(list(self.ws.audio_dir.glob("line_*.wav"))), 2)

        got = await self.client.get(item["url"])
        self.assertEqual(got.status, 200)
        self.assertEqual(got.content_type, "audio/wav")
        self.assertEqual(await got.read(), b"RIFF-one")

    async def test_tts_rejects_missing_path_text_only_and_other_engines(self) -> None:
        r_missing = await self.client.post(
            "/prod/tts",
            json={"lines": [{"text": "只有文本"}]},
            headers=self._headers(),
        )
        self.assertEqual(r_missing.status, 400)
        self.assertIn("缺少音频路径", (await r_missing.json())["detail"])

        for engine in ("edge", "piper"):
            r_engine = await self.client.post(
                "/prod/tts",
                json={"engine": engine, "lines": [{"path": str(self._wav("x.wav"))}]},
                headers=self._headers(),
            )
            self.assertEqual(r_engine.status, 400)
            self.assertIn("待人类决策", (await r_engine.json())["detail"])

        outside = self.root / "outside.wav"
        outside.write_bytes(b"RIFF")
        r_out = await self.client.post(
            "/prod/tts",
            json={"lines": [{"path": str(outside)}]},
            headers=self._headers(),
        )
        self.assertEqual(r_out.status, 400)

        note = self.uploads / "note.txt"
        note.write_text("hi", encoding="utf8")
        r_ext = await self.client.post(
            "/prod/tts", json={"lines": [{"path": str(note)}]}, headers=self._headers()
        )
        self.assertEqual(r_ext.status, 400)

        r_empty = await self.client.post(
            "/prod/tts", json={"lines": []}, headers=self._headers()
        )
        self.assertEqual(r_empty.status, 400)

    async def test_audio_route_rejects_bad_names_and_missing_files(self) -> None:
        bad = await self.client.get("/prod/audio/" + "../evil.wav")
        self.assertEqual(bad.status, 400)
        missing = await self.client.get("/prod/audio/line_000000000000.wav")
        self.assertEqual(missing.status, 404)

    async def test_subtitle_route_writes_srt_with_carry_and_reads_it_back(self) -> None:
        payload = {
            "format": "srt",
            "cues": [
                {"start": 0.5, "end": 59.9999, "text": "第一句旁白：列车进站。"},
                {"start": 60.0, "end": 62.5, "text": "第二句。"},
            ],
        }
        r = await self.client.post("/prod/subtitle", json=payload, headers=self._headers())
        self.assertEqual(r.status, 200)
        body = await r.json()
        path = Path(body["path"])
        self.assertEqual(path.parent, self.ws.subtitles_dir)
        self.assertRegex(path.name, r"^sub_[0-9a-f]{12}\.srt$")
        self.assertEqual(body["url"], "/prod/subtitle/" + path.name)
        text = path.read_text(encoding="utf8")
        self.assertIn("1\n00:00:00,500 --> 00:01:00,000\n第一句旁白：列车进站。", text)
        self.assertIn("2\n00:01:00,000 --> 00:01:02,500\n第二句。", text)
        self.assertTrue(text.endswith("\n"))

        got = await self.client.get(body["url"])
        self.assertEqual(got.status, 200)
        self.assertEqual(got.content_type, "text/plain")
        self.assertEqual(got.charset, "utf-8")
        self.assertIn("第一句旁白", await got.text())

        again = await self.client.post("/prod/subtitle", json=payload, headers=self._headers())
        self.assertEqual((await again.json())["path"], body["path"])

    async def test_subtitle_route_writes_ass_header(self) -> None:
        r = await self.client.post(
            "/prod/subtitle",
            json={
                "format": "ass",
                "cues": [{"start": 1.0, "end": 2.34, "text": "第一行\n第二行"}],
            },
            headers=self._headers(),
        )
        self.assertEqual(r.status, 200)
        body = await r.json()
        self.assertRegex(Path(body["path"]).name, r"^sub_[0-9a-f]{12}\.ass$")
        text = Path(body["path"]).read_text(encoding="utf8")
        self.assertIn("[Script Info]", text)
        self.assertIn("PlayResX: 1920", text)
        self.assertIn("PlayResY: 1080", text)
        self.assertIn("Dialogue: 0,0:00:01.00,0:00:02.34,Default,,0,0,0,,第一行\\N第二行", text)

        got = await self.client.get(body["url"])
        self.assertEqual(got.status, 200)
        self.assertEqual(got.content_type, "text/x-ssa")
        self.assertEqual(got.charset, "utf-8")

    async def test_subtitle_route_validation_and_bad_names(self) -> None:
        cases = [
            {"cues": [{"start": 1.0, "end": 1.0, "text": "零长"}]},
            {"cues": [{"start": -1.0, "end": 1.0, "text": "负值"}]},
            {"cues": [{"start": 0.0, "end": 1.0, "text": "   "}]},
            {"cues": []},
            {"format": "vtt", "cues": [{"start": 0.0, "end": 1.0, "text": "x"}]},
        ]
        for payload in cases:
            r = await self.client.post(
                "/prod/subtitle", json=payload, headers=self._headers()
            )
            self.assertEqual(r.status, 400, payload)

        bad = await self.client.get("/prod/subtitle/" + "../evil.srt")
        self.assertEqual(bad.status, 400)
        missing = await self.client.get("/prod/subtitle/sub_000000000000.srt")
        self.assertEqual(missing.status, 404)

    async def test_mix_requires_video_and_rejects_burn(self) -> None:
        r_missing = await self.client.post("/prod/mix", json={}, headers=self._headers())
        self.assertEqual(r_missing.status, 400)
        self.assertIn("缺少成片路径", (await r_missing.json())["detail"])

        video = self.tela / "outputs" / "edits" / "cut_demo.mp4"
        video.write_bytes(b"mp4")
        r_burn = await self.client.post(
            "/prod/mix",
            json={"video": str(video), "burn": True},
            headers=self._headers(),
        )
        self.assertEqual(r_burn.status, 400)
        self.assertIn("硬字幕", (await r_burn.json())["detail"])

        not_mp4 = self.tela / "outputs" / "images" / "still.png"
        not_mp4.parent.mkdir(parents=True)
        not_mp4.write_bytes(b"png")
        r_png = await self.client.post(
            "/prod/mix", json={"video": str(not_mp4)}, headers=self._headers()
        )
        self.assertEqual(r_png.status, 400)

        outside = self.root / "outside.mp4"
        outside.write_bytes(b"mp4")
        r_out = await self.client.post(
            "/prod/mix", json={"video": str(outside)}, headers=self._headers()
        )
        self.assertEqual(r_out.status, 400)

    async def test_mix_builds_soft_subtitle_cues_ducking_and_loudnorm(self) -> None:
        video = self.tela / "outputs" / "edits" / "cut_demo.mp4"
        video.write_bytes(b"mp4")
        narr1 = self._wav("n1.wav", b"RIFF-n1")
        narr2 = self._wav("n2.wav", b"RIFF-n2")
        bgm = self._wav("bgm.mp3", b"ID3-bgm")
        subtitle = self._subtitle_file()
        payload = {
            "video": str(video),
            "narration": {
                "cues": [
                    {"path": str(narr1), "start": 0.5},
                    {"path": str(narr2), "start": 3.0},
                ],
                "gain": 0.8,
            },
            "bgm": {"path": str(bgm), "gain": 0.25, "loop": True},
            "subtitle": str(subtitle),
            "ducking": {"threshold": 0.02, "ratio": 10, "attack": 20, "release": 400},
            "loudnorm": {"I": -16, "TP": -1.5, "LRA": 11},
        }
        r = await self.client.post("/prod/mix", json=payload, headers=self._headers())
        self.assertEqual(r.status, 200)
        body = await r.json()
        dest = Path(body["path"])
        self.assertEqual(dest.parent, (self.tela / "outputs" / "edits").resolve())
        self.assertRegex(dest.name, r"^mix_[0-9a-f]{12}\.mp4$")
        self.assertEqual(body["url"], "/prod/movie/剪辑成片/" + dest.name)
        self.assertTrue(dest.is_file())

        cmd = self.cli.ffmpeg_calls[-1]
        filter_complex = cmd[cmd.index("-filter_complex") + 1]
        self.assertIn("adelay=500|500", filter_complex)
        self.assertIn("adelay=3000|3000", filter_complex)
        self.assertIn("volume=0.8", filter_complex)
        self.assertIn("amix=inputs=2:duration=longest:normalize=0", filter_complex)
        self.assertIn("volume=0.25", filter_complex)
        self.assertIn("atrim=0:6.000", filter_complex)
        self.assertEqual(filter_complex.count("asplit=2[narr][control]"), 1)
        self.assertIn(
            "[bgm][control]sidechaincompress=threshold=0.02:ratio=10:attack=20:release=400",
            filter_complex,
        )
        self.assertIn(
            "[duck][narr]amix=inputs=2:duration=first:normalize=0,"
            "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]",
            filter_complex,
        )
        self.assertIn("-stream_loop", cmd)
        self.assertEqual(cmd[cmd.index("-stream_loop") + 1], "-1")
        self.assertEqual(cmd[cmd.index("-c:s") + 1], "mov_text")
        self.assertEqual(cmd[cmd.index("-c:v") + 1], "copy")
        # 软字幕：不烧录，只映射字幕流
        self.assertNotIn("subtitles=", filter_complex)

        again = await self.client.post("/prod/mix", json=payload, headers=self._headers())
        self.assertEqual((await again.json())["path"], body["path"])
        self.assertEqual(len(self.cli.ffmpeg_calls), 1)

    async def test_mix_defaults_to_no_ducking_no_loudnorm_and_whole_narration(self) -> None:
        video = self.tela / "outputs" / "edits" / "cut_demo.mp4"
        video.write_bytes(b"mp4")
        narration = self._wav("whole.wav", b"RIFF-whole")
        r = await self.client.post(
            "/prod/mix",
            json={
                "video": str(video),
                "narration": {"path": str(narration), "gain": 1.0},
            },
            headers=self._headers(),
        )
        self.assertEqual(r.status, 200)
        cmd = self.cli.ffmpeg_calls[-1]
        filter_complex = cmd[cmd.index("-filter_complex") + 1]
        self.assertIn("[narr]anull[a]", filter_complex)
        self.assertNotIn("sidechaincompress", filter_complex)
        self.assertNotIn("asplit", filter_complex)
        self.assertNotIn("loudnorm", filter_complex)
        self.assertNotIn("-c:s", cmd)

    async def test_mix_rejects_audio_outside_allowed_and_foreign_subtitle(self) -> None:
        video = self.tela / "outputs" / "edits" / "cut_demo.mp4"
        video.write_bytes(b"mp4")
        outside = self.root / "voice.wav"
        outside.write_bytes(b"RIFF")
        r_audio = await self.client.post(
            "/prod/mix",
            json={"video": str(video), "narration": {"path": str(outside)}},
            headers=self._headers(),
        )
        self.assertEqual(r_audio.status, 400)

        foreign = self.root / "zh.srt"
        foreign.write_text("1\n", encoding="utf8")
        r_sub = await self.client.post(
            "/prod/mix",
            json={"video": str(video), "subtitle": str(foreign)},
            headers=self._headers(),
        )
        self.assertEqual(r_sub.status, 400)

    async def test_mix_uses_its_own_gate(self) -> None:
        self.assertIsNot(self.host.mix_gate, self.host.studio.ai_gate)
        self.assertFalse(self.host.mix_gate.locked())

    async def test_probe_missing_duration_or_dimensions_raises_value_error_400(self) -> None:
        bad_audio_cli = MediaCLI(
            runner=FakeProbeRunner({"streams": [{"codec_type": "audio"}], "format": {}}),
            which_fn=lambda _: "ffprobe",
        )
        with self.assertRaises(ValueError):
            bad_audio_cli.probe_audio(self.uploads / "missing_dur.wav")

        bad_video_cli = MediaCLI(
            runner=FakeProbeRunner({"streams": [{"codec_type": "video"}], "format": {"duration": "2.0"}}),
            which_fn=lambda _: "ffprobe",
        )
        with self.assertRaises(ValueError):
            bad_video_cli.probe_video(self.uploads / "missing_dims.mp4")

        # Directly invoking /prod/tts on malformed audio turns ValueError into 400 (never 500 KeyError)
        wav = self.uploads / "no_dur.wav"
        wav.write_bytes(b"RIFF")
        orig_probe = self.cli.probe_audio
        self.cli.probe_audio = bad_audio_cli.probe_audio
        try:
            r = await self.client.post(
                "/prod/tts",
                json={"engine": "external", "lines": [{"id": "l1", "path": str(wav)}]},
                headers=self._headers(),
            )
            self.assertEqual(r.status, 400)
        finally:
            self.cli.probe_audio = orig_probe


if __name__ == "__main__":
    unittest.main()
