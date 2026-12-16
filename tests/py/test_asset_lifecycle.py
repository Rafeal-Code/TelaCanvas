"""临时素材生命周期（P1）：侧车配对、分类、状态机、清单与启动对账。"""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from aiohttp.test_utils import TestClient, TestServer

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import backend.asset_lifecycle as asset_lifecycle
from backend.asset_lifecycle import (
    AssetCopyError,
    AssetLifecycle,
    IllegalTransition,
    ResourceNotFoundError,
    asset_id,
    can_transition,
    classify,
    provenance_id,
    scene_spec_path,
    sidecar_path,
)
from backend.media_cli import MediaCLI
from backend.media_workspace import MediaWorkspace, PathSecurityError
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


class LifecycleDeliveryTests(unittest.TestCase):
    """P2/P3：保留入库、租约、关闭清理与删除事务。"""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.canvas = self.root / "TelaCanvas"
        self.canvas.mkdir()
        self.tela = self.root / "Tela"
        self.outputs = self.tela / "outputs"
        self.outputs.mkdir(parents=True)
        self.lib = self.root / "素材库"
        self.lib.mkdir()
        self.target = self.lib / "角色"
        self.target.mkdir()
        self.ws = MediaWorkspace(self.canvas, self.root, tela_dir=self.tela, cli=MediaCLI())
        self.ws.add_root(self.lib)
        self.lifecycle = AssetLifecycle(
            self.canvas, self.ws, scan_roots=[self.outputs]
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _image(self, name: str = "still.png", payload: bytes = b"image-bytes") -> Path:
        media = write_media(self.outputs / name, payload)
        write_meta(media, IMAGE_META)
        return media

    # ---------- 保留入库 ----------

    def test_keep_copies_media_and_sidecar_then_marks_kept(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        kept = self.lifecycle.keep(record["id"], str(self.target))

        dest = self.target / "still.png"
        meta_dest = self.target / "still.meta.json"
        self.assertEqual(kept["state"], "kept")
        self.assertTrue(dest.is_file())
        self.assertTrue(meta_dest.is_file())
        self.assertEqual(dest.read_bytes(), media.read_bytes())
        self.assertEqual(meta_dest.read_bytes(), sidecar_path(media).read_bytes())
        self.assertEqual(kept["keep"]["mediaPath"], str(dest))
        self.assertEqual(kept["keep"]["metaPath"], str(meta_dest))
        self.assertEqual(kept["keep"]["targetDir"], str(self.target))
        self.assertEqual(kept["keep"]["rootKey"], str(self.lib.resolve()))
        self.assertEqual(kept["keep"]["refsPolicy"], "read-only")
        self.assertEqual(kept["keep"]["digest"], asset_lifecycle.sha256_file(media))
        self.assertEqual(kept["media"]["digest"], kept["keep"]["digest"])
        # 临时原件保留到关闭清理。
        self.assertTrue(media.is_file())
        self.assertEqual(kept["leases"], [])

        reopened = AssetLifecycle(self.canvas, self.ws, scan_roots=[self.outputs])
        stored = reopened.get(record["id"])
        self.assertEqual(stored["state"], "kept")
        self.assertEqual(stored["keep"]["mediaPath"], str(dest))

    def test_keep_without_sidecar_copies_only_media(self) -> None:
        media = write_media(self.outputs / "bare.mp4", b"video-bytes")
        record = self.lifecycle.register(media)
        kept = self.lifecycle.keep(record["id"], str(self.target))
        self.assertEqual(kept["state"], "kept")
        self.assertIsNone(kept["keep"]["metaPath"])
        self.assertEqual(list(self.target.iterdir()), [self.target / "bare.mp4"])

    def test_keep_conflict_uses_digest_suffix_and_keeps_existing(self) -> None:
        media = self._image()
        existing = self.target / "still.png"
        existing.write_bytes(b"older")
        existing_meta = self.target / "still.meta.json"
        existing_meta.write_text("{}", encoding="utf8")
        digest = asset_lifecycle.sha256_file(media)

        record = self.lifecycle.register(media)
        kept = self.lifecycle.keep(record["id"], str(self.target))
        dest = self.target / f"still_{digest[:8]}.png"
        self.assertEqual(kept["keep"]["mediaPath"], str(dest))
        self.assertEqual(kept["keep"]["metaPath"], str(self.target / f"still_{digest[:8]}.meta.json"))
        self.assertEqual(existing.read_bytes(), b"older")
        self.assertEqual(existing_meta.read_text(encoding="utf8"), "{}")

    def test_keep_copy_failure_keeps_pending_and_reports_reason(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        with mock.patch.object(
            asset_lifecycle, "atomic_copy_file", side_effect=OSError("磁盘已满")
        ):
            with self.assertRaises(AssetCopyError) as caught:
                self.lifecycle.keep(record["id"], str(self.target))
        self.assertIn("磁盘已满", str(caught.exception))
        stored = self.lifecycle.get(record["id"])
        self.assertEqual(stored["state"], "keep_pending")
        self.assertIn("磁盘已满", stored["lastError"])
        self.assertEqual(stored["leases"], [])
        self.assertEqual(list(self.target.iterdir()), [])
        self.assertTrue(media.is_file())

    def test_keep_digest_mismatch_removes_copy_and_keeps_pending(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        real_digest = asset_lifecycle.sha256_file

        def flaky(path):
            value = real_digest(path)
            return "bad-digest" if Path(path).parent == self.target else value

        with mock.patch.object(asset_lifecycle, "sha256_file", side_effect=flaky):
            with self.assertRaises(AssetCopyError) as caught:
                self.lifecycle.keep(record["id"], str(self.target))
        self.assertIn("摘要校验失败", str(caught.exception))
        stored = self.lifecycle.get(record["id"])
        self.assertEqual(stored["state"], "keep_pending")
        self.assertEqual(list(self.target.iterdir()), [])
        self.assertTrue(media.is_file())

    def test_keep_rejects_targets_outside_registered_roots(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        outside = self.root / "别处"
        outside.mkdir()
        with self.assertRaises(PathSecurityError):
            self.lifecycle.keep(record["id"], str(outside))
        with self.assertRaises(ValueError):
            self.lifecycle.keep(record["id"], str(self.target / "不存在"))
        with self.assertRaises(ValueError):
            self.lifecycle.keep(record["id"], "")
        self.assertEqual(self.lifecycle.get(record["id"])["state"], "temp")
        self.assertFalse(any(outside.iterdir()))

    def test_keep_rejects_kept_terminal_state(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        self.lifecycle.keep(record["id"], str(self.target))
        with self.assertRaises(IllegalTransition):
            self.lifecycle.keep(record["id"], str(self.target))

    # ---------- 租约 ----------

    def test_lease_protects_from_state_change_and_cleanup(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        [leased] = self.lifecycle.lease(
            [record["id"]], board_id="board-1", node_id="node-9"
        )
        self.assertEqual(leased["state"], "protected")
        self.assertEqual(leased["leases"], [{"boardId": "board-1", "nodeId": "node-9"}])

        with self.assertRaises(IllegalTransition):
            self.lifecycle.transition(record["id"], "keep_pending")

        report = self.lifecycle.sweep()
        self.assertEqual(report["deleted"], [])
        self.assertEqual([row["id"] for row in report["skipped"]], [record["id"]])
        self.assertTrue(media.is_file())

        [released] = self.lifecycle.lease([record["id"]], board_id="board-1", release=True)
        self.assertEqual(released["state"], "temp")
        self.assertEqual(released["leases"], [])

        report = self.lifecycle.sweep()
        self.assertEqual([row["id"] for row in report["deleted"]], [record["id"]])
        self.assertFalse(media.is_file())
        self.assertFalse(sidecar_path(media).exists())
        self.assertIsNone(self.lifecycle.get(record["id"]))

    def test_lease_stays_protected_until_last_lease_released(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        self.lifecycle.lease([record["id"]], board_id="board-1")
        self.lifecycle.lease([record["id"]], board_id="board-2")
        [one] = self.lifecycle.lease([record["id"]], board_id="board-1", release=True)
        self.assertEqual(one["state"], "protected")
        self.assertEqual(len(one["leases"]), 1)
        [two] = self.lifecycle.lease([record["id"]], board_id="board-2", release=True)
        self.assertEqual(two["state"], "temp")

    def test_lease_rejects_kept_missing_and_bad_input(self) -> None:
        media = self._image()
        record = self.lifecycle.register(media)
        self.lifecycle.keep(record["id"], str(self.target))
        with self.assertRaises(IllegalTransition):
            self.lifecycle.lease([record["id"]], board_id="board-1")
        with self.assertRaises(ResourceNotFoundError):
            self.lifecycle.lease(["tmp_nope"], board_id="board-1")
        with self.assertRaises(ValueError):
            self.lifecycle.lease([record["id"]], board_id="")

    # ---------- 关闭清理 ----------

    def test_sweep_deletes_only_temp_and_keeps_sidecars_paired(self) -> None:
        temp_media = self._image("temp.png")
        kept_media = self._image("kept.png")
        pending_media = self._image("pending.png")
        protected_media = self._image("protected.png")
        temp_id = self.lifecycle.register(temp_media)["id"]
        kept_id = self.lifecycle.register(kept_media)["id"]
        pending_id = self.lifecycle.register(pending_media)["id"]
        protected_id = self.lifecycle.register(protected_media)["id"]
        self.lifecycle.keep(kept_id, str(self.target))
        self.lifecycle.transition(pending_id, "keep_pending")
        self.lifecycle.lease([protected_id], board_id="board-1")

        report = self.lifecycle.sweep()
        self.assertEqual([row["id"] for row in report["deleted"]], [temp_id])
        self.assertFalse(temp_media.exists())
        self.assertFalse(sidecar_path(temp_media).exists())
        self.assertIsNone(self.lifecycle.get(temp_id))

        for media, record_id, state in (
            (kept_media, kept_id, "kept"),
            (pending_media, pending_id, "keep_pending"),
            (protected_media, protected_id, "protected"),
        ):
            self.assertTrue(media.is_file(), media.name)
            self.assertTrue(sidecar_path(media).is_file(), media.name)
            self.assertEqual(self.lifecycle.get(record_id)["state"], state)

    def test_sweep_purges_recycle_bin_payload_and_index(self) -> None:
        media = write_media(self.outputs / "images" / "trash-me.png")
        self.lifecycle.register(media)
        archived = self.ws.archive_or_restore(
            {"items": [{"path": str(media), "taskId": "t1", "source": "studio"}]}
        )
        [row] = archived["moved"]
        trash_meta = self.ws.trash_dir / f"{row['id']}.json"
        self.assertTrue(trash_meta.is_file())

        report = self.lifecycle.sweep()
        self.assertEqual(report["trash"]["purged"], 1)
        self.assertEqual(report["trash"]["errors"], [])
        self.assertFalse(trash_meta.exists())
        self.assertEqual(
            [meta.name for meta in self.ws.trash_dir.glob("*.json")], [".purged.json"]
        )
        purged = json.loads((self.ws.trash_dir / ".purged.json").read_text(encoding="utf8"))
        self.assertIn(str(media), purged)

    def test_delete_failure_is_recorded_then_retried_on_startup(self) -> None:
        media = self._image("locked.png")
        record = self.lifecycle.register(media)
        with mock.patch.object(
            asset_lifecycle.AssetLifecycle,
            "_move_path",
            side_effect=OSError("文件被占用"),
        ):
            report = self.lifecycle.sweep()
        self.assertEqual([row["id"] for row in report["failed"]], [record["id"]])
        failed = self.lifecycle.get(record["id"])
        self.assertEqual(failed["state"], "delete_failed")
        self.assertIn("文件被占用", failed["lastError"])
        self.assertTrue(media.is_file())
        self.assertTrue(sidecar_path(media).is_file())

        # 下次启动对账重试，成功后移除记录与隔离目录。
        report = self.lifecycle.reconcile()
        self.assertEqual(report["interrupted"], 1)
        self.assertIsNone(self.lifecycle.get(record["id"]))
        self.assertFalse(media.exists())
        self.assertFalse(sidecar_path(media).exists())
        self.assertFalse((self.canvas / ".asset-trash" / record["id"]).exists())

    def test_reconcile_recovers_interrupted_deletion(self) -> None:
        media = write_media(self.outputs / "gone.png")
        write_meta(media, IMAGE_META)
        record = self.lifecycle.register(media)
        quarantine = self.canvas / ".asset-trash" / record["id"]
        quarantine.mkdir(parents=True)
        (quarantine / "media.png").write_bytes(b"image-bytes")
        (quarantine / "meta.json").write_text("{}", encoding="utf8")
        media.unlink()
        sidecar_path(media).unlink()
        manifest = json.loads(self.lifecycle.manifest_path.read_text(encoding="utf8"))
        manifest["records"][0]["state"] = "deleting"
        self.lifecycle.manifest_path.write_text(json.dumps(manifest), encoding="utf8")

        report = self.lifecycle.reconcile()
        self.assertEqual(report["interrupted"], 1)
        self.assertEqual(report["removed"][0]["reason"], "deletion")
        self.assertIsNone(self.lifecycle.get(record["id"]))
        self.assertFalse(quarantine.exists())

    def test_reconcile_purges_orphan_quarantine_dirs(self) -> None:
        orphan = self.canvas / ".asset-trash" / "tmp_orphan"
        orphan.mkdir(parents=True)
        (orphan / "media.png").write_bytes(b"leftover")
        report = self.lifecycle.reconcile()
        self.assertEqual(report["orphans"], 1)
        self.assertFalse(orphan.exists())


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
        self.host = self._host()
        self.client = TestClient(TestServer(self.host.create_main_app()))
        await self.client.start_server()
        return self.host

    async def test_keep_endpoint_copies_media_and_sidecar(self) -> None:
        lib = self.root / "素材库" / "角色"
        lib.mkdir(parents=True)
        self.ws.add_root(self.root / "素材库")
        media = write_media(self.outputs / "still.png")
        write_meta(media, IMAGE_META)
        await self._start()
        listed = (await (await self.client.get("/prod/temp")).json())["items"][0]

        origin = str(self.client.make_url("/").origin())
        response = await self.client.post(
            "/prod/temp/keep",
            json={"assetId": listed["id"], "targetDir": str(lib)},
            headers={"Origin": origin},
        )
        self.assertEqual(response.status, 200)
        payload = await response.json()
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["state"], "kept")
        self.assertEqual(payload["item"]["state"], "kept")
        self.assertEqual(payload["item"]["keep"]["mediaPath"], str(lib / "still.png"))
        self.assertEqual(payload["item"]["keep"]["metaPath"], str(lib / "still.meta.json"))
        self.assertTrue((lib / "still.png").is_file())
        self.assertTrue((lib / "still.meta.json").is_file())

        rows = (await (await self.client.get("/prod/temp?state=kept")).json())["items"]
        self.assertEqual([row["id"] for row in rows], [listed["id"]])

    async def test_keep_endpoint_reports_copy_failure_without_swallowing(self) -> None:
        lib = self.root / "素材库"
        lib.mkdir()
        self.ws.add_root(lib)
        media = write_media(self.outputs / "still.png")
        write_meta(media, IMAGE_META)
        await self._start()
        listed = (await (await self.client.get("/prod/temp")).json())["items"][0]
        origin = str(self.client.make_url("/").origin())

        with mock.patch.object(
            asset_lifecycle, "atomic_copy_file", side_effect=OSError("磁盘已满")
        ):
            response = await self.client.post(
                "/prod/temp/keep",
                json={"assetId": listed["id"], "targetDir": str(lib)},
                headers={"Origin": origin},
            )
        self.assertEqual(response.status, 500)
        payload = await response.json()
        self.assertEqual(payload["state"], "keep_pending")
        self.assertIn("磁盘已满", payload["detail"])
        self.assertEqual(payload["item"]["state"], "keep_pending")
        self.assertIn("磁盘已满", payload["item"]["lastError"])
        self.assertTrue(media.is_file())

    async def test_keep_endpoint_rejects_directory_outside_library(self) -> None:
        media = write_media(self.outputs / "still.png")
        await self._start()
        listed = (await (await self.client.get("/prod/temp")).json())["items"][0]
        origin = str(self.client.make_url("/").origin())
        outside = self.root / "别处"
        outside.mkdir()
        response = await self.client.post(
            "/prod/temp/keep",
            json={"assetId": listed["id"], "targetDir": str(outside)},
            headers={"Origin": origin},
        )
        self.assertEqual(response.status, 403)
        self.assertEqual(self.host.assets.get(listed["id"])["state"], "temp")
        self.assertTrue(media.is_file())

    async def test_lease_endpoint_protects_then_releases(self) -> None:
        media = write_media(self.outputs / "still.png")
        await self._start()
        listed = (await (await self.client.get("/prod/temp")).json())["items"][0]
        origin = str(self.client.make_url("/").origin())

        leased = await self.client.post(
            "/prod/temp/lease",
            json={"assetId": listed["id"], "boardId": "board-1", "nodeId": "node-1"},
            headers={"Origin": origin},
        )
        self.assertEqual(leased.status, 200)
        item = (await leased.json())["items"][0]
        self.assertEqual(item["state"], "protected")
        self.assertEqual(item["leases"], [{"boardId": "board-1", "nodeId": "node-1"}])

        blocked = await self.client.post(
            "/prod/temp/lease",
            json={"assetIds": ["tmp_missing"], "boardId": "board-1"},
            headers={"Origin": origin},
        )
        self.assertEqual(blocked.status, 404)

        released = await self.client.post(
            "/prod/temp/lease",
            json={"assetId": listed["id"], "boardId": "board-1", "release": True},
            headers={"Origin": origin},
        )
        self.assertEqual((await released.json())["items"][0]["state"], "temp")
        self.assertTrue(media.is_file())

    async def test_shutdown_cleanup_deletes_temp_only(self) -> None:
        lib = self.root / "素材库"
        lib.mkdir()
        self.ws.add_root(lib)
        temp_media = write_media(self.outputs / "temp.png")
        write_meta(temp_media, IMAGE_META)
        kept_media = write_media(self.outputs / "kept.png", b"kept-bytes")
        write_meta(kept_media, IMAGE_META)
        await self._start()
        rows = {row["path"]: row for row in (await (await self.client.get("/prod/temp")).json())["items"]}
        origin = str(self.client.make_url("/").origin())
        kept_response = await self.client.post(
            "/prod/temp/keep",
            json={"assetId": rows[str(kept_media)]["id"], "targetDir": str(lib)},
            headers={"Origin": origin},
        )
        self.assertEqual(kept_response.status, 200)

        await self.client.close()
        self.client = None
        self.assertFalse(temp_media.exists())
        self.assertFalse(sidecar_path(temp_media).exists())
        self.assertTrue(kept_media.is_file())
        self.assertTrue(sidecar_path(kept_media).is_file())
        manifest = json.loads(
            (self.here / ".asset-lifecycle.json").read_text(encoding="utf8")
        )
        self.assertEqual(
            [(row["id"], row["state"]) for row in manifest["records"]],
            [(rows[str(kept_media)]["id"], "kept")],
        )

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
