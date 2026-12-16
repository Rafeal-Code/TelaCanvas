"""临时素材生命周期（P1）：侧车配对、分类、状态机、清单与启动对账。"""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from aiohttp.test_utils import TestClient, TestServer

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.asset_lifecycle import (
    AssetLifecycle,
    IllegalTransition,
    asset_id,
    can_transition,
    classify,
    provenance_id,
    scene_spec_path,
    sidecar_path,
)
from backend.media_cli import MediaCLI
from backend.media_workspace import MediaWorkspace
from backend.server import CanvasHost
from backend.system_probe import GIB, SystemProbe

IMAGE_META = {
    "kind": "image",
    "created_at": "2026-12-08T14:11:53",
    "checkpoint": "minimax-h3-image-int4.safetensors",
    "lora": "none",
    "used_h3_image_dit": True,
    "size": "2560x1440",
    "aspect": "16:9",
    "megapixels": "4mp",
    "seed": -1,
    "prompt": "灰底三视图，冷光，写实，林默",
    "params": {"image_submode": "standard", "ref_images": ["E:\\small model\\Tela\\a.png"]},
}

VIDEO_META = {
    "kind": "video",
    "created_at": "2026-12-13T21:48:20",
    "checkpoint": "minimax-h3-ref2va-int4.safetensors",
    "size": "928x544",
    "base_size": "928x544",
    "seconds": 5.0,
    "frames": 124,
    "seed": -1,
    "prompt": "浅蓝色渐变头发少女在地铁站台回头",
    "params": {
        "video_submode": "multiref",
        "ref_items": [],
        "aspect": "16:9",
        "audio_mode": "generate",
        "upscaler": "off",
    },
}


def write_media(path: Path, payload: bytes = b"media") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(payload)
    return path


def write_meta(media: Path, data, *, style: str = "sidecar") -> Path:
    target = sidecar_path(media) if style == "sidecar" else scene_spec_path(media)
    target.write_text(
        data if isinstance(data, str) else json.dumps(data, ensure_ascii=False),
        encoding="utf8",
    )
    return target


class AssetLifecycleTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.canvas = self.root / "TelaCanvas"
        self.canvas.mkdir()
        self.outputs = self.root / "Tela" / "outputs"
        self.outputs.mkdir(parents=True)
        self.scenes = self.canvas / "场景"
        self.scenes.mkdir()
        self.lifecycle = AssetLifecycle(
            self.canvas, scan_roots=[self.outputs, self.scenes]
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    # ---------- 配对与分类 ----------

    def test_sidecar_pairing_is_stem_replacement_not_concatenation(self) -> None:
        media = write_media(self.outputs / "img_1208_140906_2560x1440.png")
        sidecar = write_meta(media, IMAGE_META)
        self.assertEqual(sidecar, media.with_suffix(".meta.json"))

        record = self.lifecycle.register(media)
        self.assertIsNotNone(record)
        meta = record["meta"]
        self.assertEqual(meta["path"], str(sidecar))
        self.assertEqual(meta["naming"], "studio-meta")
        self.assertTrue(meta["verified"])
        self.assertFalse(meta["metaInvalid"])
        self.assertEqual(meta["sidecarKind"], "image")
        self.assertEqual(meta["size"], "2560x1440")
        self.assertEqual(meta["aspect"], "16:9")
        self.assertEqual(meta["megapixels"], "4mp")
        self.assertEqual(meta["seed"], -1)
        self.assertEqual(meta["refTotal"], 1)
        self.assertEqual(meta["refResolved"], 0)

        # `xxx.png.meta.json` 不是合法侧车命名，绝不能配对。
        other = write_media(self.outputs / "weird.png")
        (self.outputs / "weird.png.meta.json").write_text(
            json.dumps(IMAGE_META), encoding="utf8"
        )
        item = {row["id"]: row for row in self.lifecycle.snapshot()}[
            asset_id(other, other.stat().st_size)
        ]
        self.assertFalse(item["hasMeta"])
        self.assertIsNone(item["meta"])

    def test_classification_covers_three_categories_and_skips_unknown(self) -> None:
        for name in ("a.png", "b.jpg", "c.jpeg", "d.webp"):
            self.assertEqual(classify(name), "image")
        for name in ("e.mp4", "f.webm", "g.mov", "h.mkv"):
            self.assertEqual(classify(name), "video")
        self.assertEqual(classify("scene_3f9a.blend"), "model")
        for name in ("x.wav", "x.json", "x.meta.json", "x.txt"):
            self.assertIsNone(classify(name))

        write_media(self.outputs / "still.png")
        write_media(self.outputs / "clip.mp4")
        write_media(self.outputs / "scene_3f9a.blend")
        write_media(self.outputs / "notes.txt")
        write_media(self.outputs / "img.meta.json")
        kinds = sorted(item["kind"] for item in self.lifecycle.snapshot())
        self.assertEqual(kinds, ["image", "model", "video"])

    def test_blender_scene_spec_pairs_with_same_stem_json(self) -> None:
        blend = write_media(self.outputs / "scene_3f9a.blend")
        write_meta(blend, [[0, 0, 0, 1, 1, 1]], style="spec")
        record = self.lifecycle.register(blend)
        self.assertEqual(record["kind"], "model")
        self.assertEqual(record["meta"]["naming"], "scene-spec")
        self.assertEqual(record["meta"]["boxes"], 1)
        # 建模不套用 .meta.json 规则。
        self.assertFalse(sidecar_path(blend).exists())
        self.assertTrue(scene_spec_path(blend).exists())

    def test_scan_skips_upload_staging_and_hidden_dirs(self) -> None:
        write_media(self.outputs / "uploads" / "ref.png")
        write_media(self.outputs / ".cache" / "tmp.png")
        write_media(self.outputs / "images" / "ok.png")
        ids = {item["path"] for item in self.lifecycle.snapshot()}
        self.assertEqual(ids, {str(self.outputs / "images" / "ok.png")})

    # ---------- 身份 ----------

    def test_seed_negative_never_participates_in_identity(self) -> None:
        media = write_media(self.outputs / "img.png")
        write_meta(media, {**IMAGE_META, "seed": -1})
        first = self.lifecycle.register(media)
        first_id = first["id"]
        self.assertEqual(first_id, asset_id(media, media.stat().st_size))

        # 侧车里 seed 从 -1 换成 42，产物身份不变，也不会多出一条记录。
        write_meta(media, {**IMAGE_META, "seed": 42})
        second = self.lifecycle.register(media)
        self.assertEqual(second["id"], first_id)
        self.assertEqual(second["meta"]["seed"], 42)
        self.assertEqual(len(self.lifecycle.snapshot()), 1)

        # 两条身份输入里都没有 seed：-1 只是“随机”的展示值。
        self.assertNotIn("seed", first_id)
        self.assertEqual(
            asset_id(media, media.stat().st_size),
            asset_id(media, media.stat().st_size),
        )
        self.assertNotEqual(
            provenance_id("d1", "2026-12-08T14:11:53", "a"),
            provenance_id("d1", "2026-12-08T14:11:53", "b"),
        )

    def test_register_rejects_files_outside_scan_roots(self) -> None:
        outside = write_media(self.root / "elsewhere" / "img.png")
        self.assertIsNone(self.lifecycle.register(outside))
        self.assertEqual(self.lifecycle.snapshot(), [])

    def test_register_skips_symlinked_media(self) -> None:
        target = write_media(self.root / "elsewhere" / "img.png")
        link = self.outputs / "link.png"
        try:
            os.symlink(target, link)
        except (OSError, NotImplementedError):
            self.skipTest("当前环境不支持符号链接")
        self.assertIsNone(self.lifecycle.register(link))
        self.assertEqual(self.lifecycle.snapshot(), [])

    # ---------- 状态机 ----------

    def test_state_machine_allows_documented_moves_and_requires_verified_copy(self) -> None:
        media = write_media(self.outputs / "img.png")
        record = self.lifecycle.register(media)
        record_id = record["id"]
        self.assertEqual(record["state"], "temp")

        self.assertTrue(can_transition("temp", "keep_pending"))
        self.assertFalse(can_transition("temp", "kept"))
        self.assertFalse(can_transition("kept", "temp"))

        self.lifecycle.transition(record_id, "keep_pending")
        with self.assertRaises(IllegalTransition):
            self.lifecycle.transition(record_id, "kept")
        with self.assertRaises(IllegalTransition):
            self.lifecycle.transition(record_id, "delete_failed")

        keep = {"targetDir": str(self.root / "库"), "mediaPath": "lib/img.png", "digest": "sha"}
        self.lifecycle.transition(record_id, "kept", keep=keep)
        self.assertEqual(self.lifecycle.snapshot()[0]["state"], "kept")

        # kept 是终态：任何后续迁移都必须被拒绝，且不会写盘。
        for target in ("temp", "keep_pending", "protected", "missing", "delete_failed"):
            with self.assertRaises(IllegalTransition):
                self.lifecycle.transition(record_id, target)
        self.assertEqual(self.lifecycle.snapshot()[0]["state"], "kept")

    def test_state_machine_rejects_unknown_states_and_missing_records(self) -> None:
        media = write_media(self.outputs / "img.png")
        record_id = self.lifecycle.register(media)["id"]
        with self.assertRaises(IllegalTransition):
            self.lifecycle.transition(record_id, "deleted")
        with self.assertRaises(IllegalTransition):
            self.lifecycle.transition(record_id, "archived")
        with self.assertRaises(KeyError):
            self.lifecycle.transition("tmp_missing", "temp")
        self.assertEqual(self.lifecycle.snapshot()[0]["state"], "temp")

    def test_missing_can_recover_back_to_temp(self) -> None:
        media = write_media(self.outputs / "img.png")
        record_id = self.lifecycle.register(media)["id"]
        self.lifecycle.transition(record_id, "missing")
        self.lifecycle.transition(record_id, "temp")
        self.assertEqual(self.lifecycle.snapshot()[0]["state"], "temp")

    # ---------- 坏数据 ----------

    def test_bad_sidecar_keeps_media_and_flags_meta_invalid(self) -> None:
        media = write_media(self.outputs / "img.png")
        write_meta(media, "{ this is not json")
        record = self.lifecycle.register(media)
        self.assertIsNotNone(record)
        self.assertEqual(record["state"], "temp")
        self.assertTrue(record["meta"]["metaInvalid"])
        self.assertFalse(record["meta"]["verified"])
        self.assertEqual(record["meta"]["naming"], "studio-meta")
        item = self.lifecycle.snapshot()[0]
        self.assertTrue(item["hasMeta"])
        self.assertEqual(item["metaPath"], str(sidecar_path(media)))

    def test_corrupt_manifest_is_backed_up_and_rebuilt_without_raising(self) -> None:
        write_media(self.outputs / "img.png")
        self.lifecycle.manifest_path.write_text("{ broken", encoding="utf8")
        report = self.lifecycle.reconcile()
        self.assertEqual(len(report["removed"]), 0)
        self.assertEqual(report["registered"], 1)
        backups = list(self.canvas.glob(".asset-lifecycle.json.broken-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(encoding="utf8"), "{ broken")
        payload = json.loads(self.lifecycle.manifest_path.read_text(encoding="utf8"))
        self.assertEqual(payload["version"], 1)
        self.assertEqual(len(payload["records"]), 1)

    def test_manifest_drops_structurally_invalid_records(self) -> None:
        write_media(self.outputs / "img.png")
        self.lifecycle.manifest_path.write_text(
            json.dumps(
                {
                    "version": 1,
                    "records": [
                        "not-a-record",
                        {"id": "tmp_x"},
                        {"id": "tmp_y", "kind": "image", "media": {"path": ""}},
                    ],
                }
            ),
            encoding="utf8",
        )
        report = self.lifecycle.reconcile()
        self.assertEqual(report["total"], 1)
        self.assertEqual(len(self.lifecycle.snapshot()), 1)

    # ---------- 启动对账 ----------

    def test_reconcile_drops_records_for_missing_files(self) -> None:
        gone = write_media(self.outputs / "gone.png")
        kept = write_media(self.outputs / "kept.mp4")
        write_meta(kept, VIDEO_META)
        gone_id = self.lifecycle.register(gone)["id"]
        kept_id = self.lifecycle.register(kept)["id"]
        self.assertEqual(len(self.lifecycle.snapshot()), 2)

        gone.unlink()
        report = self.lifecycle.reconcile()
        self.assertEqual([row["id"] for row in report["removed"]], [gone_id])
        rows = {item["id"] for item in self.lifecycle.snapshot()}
        self.assertEqual(rows, {kept_id})
        manifest = json.loads(self.lifecycle.manifest_path.read_text(encoding="utf8"))
        self.assertEqual([row["id"] for row in manifest["records"]], [kept_id])

        # 侧车丢失：记录保留、meta 降级为 null；侧车回来后自动补回。
        sidecar_path(kept).unlink()
        self.lifecycle.reconcile()
        item = self.lifecycle.snapshot()[0]
        self.assertFalse(item["hasMeta"])
        self.assertIsNone(item["meta"])
        write_meta(kept, VIDEO_META)
        self.lifecycle.reconcile()
        item = self.lifecycle.snapshot()[0]
        self.assertTrue(item["hasMeta"])
        self.assertEqual(item["duration"], 5.0)

    def test_manifest_reload_keeps_state_and_metadata(self) -> None:
        media = write_media(self.outputs / "still.png")
        write_meta(media, IMAGE_META)
        record = self.lifecycle.register(media)
        self.lifecycle.transition(record["id"], "keep_pending")

        reopened = AssetLifecycle(self.canvas, scan_roots=[self.outputs])
        rows = reopened.snapshot()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], record["id"])
        self.assertEqual(rows[0]["state"], "keep_pending")
        self.assertEqual(rows[0]["meta"]["size"], "2560x1440")

    # ---------- 清单契约 ----------

    def test_snapshot_exposes_asset_page_contract_fields(self) -> None:
        image = write_media(self.outputs / "still.png", b"i" * 12)
        write_meta(image, IMAGE_META)
        video = write_media(self.outputs / "clip.mp4", b"v" * 7)
        write_meta(video, VIDEO_META)
        rows = {item["kind"]: item for item in self.lifecycle.snapshot()}

        image_row = rows["image"]
        self.assertEqual(image_row["path"], str(image))
        self.assertEqual(image_row["name"], "still.png")
        self.assertEqual(image_row["size"], 12)
        self.assertEqual(image_row["dimensions"], "2560x1440")
        self.assertIsNone(image_row["duration"])
        self.assertEqual(image_row["state"], "temp")
        self.assertTrue(image_row["hasMeta"])
        self.assertGreater(image_row["createdAt"], 0)
        self.assertEqual(image_row["createdAtIso"], "2026-12-08T14:11:53")
        self.assertEqual(image_row["job"]["engine"], "studio")

        video_row = rows["video"]
        self.assertEqual(video_row["size"], 7)
        self.assertEqual(video_row["dimensions"], "928x544")
        self.assertEqual(video_row["duration"], 5.0)
        self.assertEqual(video_row["meta"]["frames"], 124)
        self.assertEqual(video_row["meta"]["audioMode"], "generate")

    def test_snapshot_filters_by_kind_and_state(self) -> None:
        write_media(self.outputs / "a.png")
        write_media(self.outputs / "b.mp4")
        self.assertEqual(len(self.lifecycle.snapshot(kind="video")), 1)
        self.assertEqual(len(self.lifecycle.snapshot(state="kept")), 0)


class TempEndpointTests(unittest.IsolatedAsyncioTestCase):
    """`/prod/temp` 只读 list 与启动对账的宿主级验证。"""

    async def asyncSetUp(self) -> None:
        os.environ["TELA_TEST_FAST"] = "1"
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        self.outputs = self.tela / "outputs"
        self.outputs.mkdir(parents=True)
        (self.here / "托管工作手册.md").write_text("手册", encoding="utf8")

        self.probe = SystemProbe(
            self.here,
            check_output_fn=lambda *a, **kw: b"",
            disk_usage_fn=lambda _: SimpleNamespace(free=40 * GIB),
            port_open_fn=lambda p: False,
            which_fn=lambda name: None,
        )
        self.ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=MediaCLI())
        self.client = None

    async def asyncTearDown(self) -> None:
        if self.client is not None:
            await self.client.close()
        self._tmp.cleanup()

    def _host(self) -> CanvasHost:
        return CanvasHost(
            self.here,
            self.root,
            probe=self.probe,
            cli=MediaCLI(),
            workspace=self.ws,
            expected_host=None,
            native_host=None,
        )

    async def _start(self) -> CanvasHost:
        host = self._host()
        self.client = TestClient(TestServer(host.create_main_app()))
        await self.client.start_server()
        return host

    async def test_get_temp_lists_registered_products(self) -> None:
        image = write_media(self.outputs / "still.png")
        write_meta(image, IMAGE_META)

        await self._start()
        response = await self.client.get("/prod/temp")
        self.assertEqual(response.status, 200)
        payload = await response.json()
        self.assertEqual(payload["counts"], {"model": 0, "image": 1, "video": 0})
        item = payload["items"][0]
        for key in ("id", "kind", "path", "size", "dimensions", "state", "hasMeta", "createdAt"):
            self.assertIn(key, item)
        self.assertEqual(item["path"], str(image))
        self.assertTrue(item["hasMeta"])
        self.assertEqual(item["meta"]["size"], "2560x1440")
        self.assertEqual(item["state"], "temp")

        filtered = await self.client.get("/prod/temp?kind=video")
        self.assertEqual((await filtered.json())["items"], [])

    async def test_keep_and_lease_report_not_enabled(self) -> None:
        await self._start()
        origin = str(self.client.make_url("/").origin())
        for path in ("/prod/temp", "/prod/temp/keep", "/prod/temp/lease"):
            response = await self.client.post(
                path, json={"assetId": "tmp_x"}, headers={"Origin": origin}
            )
            self.assertEqual(response.status, 501, path)
            payload = await response.json()
            self.assertFalse(payload["enabled"])
            self.assertIn("尚未启用", payload["detail"])

    async def test_startup_reconcile_drops_missing_and_registers_new(self) -> None:
        missing = self.outputs / "gone.png"
        manifest = {
            "version": 1,
            "records": [
                {
                    "id": "tmp_dead",
                    "kind": "image",
                    "media": {"path": str(missing), "ext": ".png", "size": 3, "digest": None},
                    "meta": None,
                    "job": {"engine": "studio", "state": "done"},
                    "createdAt": 1,
                    "createdAtIso": "",
                    "state": "temp",
                    "keep": None,
                    "leases": [],
                    "attempts": 0,
                }
            ],
        }
        (self.here / ".asset-lifecycle.json").write_text(
            json.dumps(manifest), encoding="utf8"
        )
        fresh = write_media(self.outputs / "fresh.png").resolve()
        await self._start()

        payload = json.loads((self.here / ".asset-lifecycle.json").read_text(encoding="utf8"))
        ids = [row["id"] for row in payload["records"]]
        self.assertNotIn("tmp_dead", ids)
        self.assertEqual(ids, [asset_id(fresh, fresh.stat().st_size)])

        response = await self.client.get("/prod/temp")
        items = (await response.json())["items"]
        self.assertEqual([item["path"] for item in items], [str(fresh)])

    async def test_startup_survives_corrupt_manifest(self) -> None:
        (self.here / ".asset-lifecycle.json").write_text("{ not json", encoding="utf8")
        write_media(self.outputs / "still.png")
        await self._start()
        response = await self.client.get("/prod/temp")
        self.assertEqual(response.status, 200)
        self.assertEqual(len((await response.json())["items"]), 1)
        self.assertEqual(
            len(list(self.here.glob(".asset-lifecycle.json.broken-*"))), 1
        )


if __name__ == "__main__":
    unittest.main()
