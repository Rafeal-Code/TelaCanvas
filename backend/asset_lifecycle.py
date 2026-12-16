"""临时素材生命周期：侧车配对、分类、清单与启动对账（P1 只登记与只读清单）。

设计约束（见《分镜与素材结构设计》3.8）：

- 侧车命名是 ``<媒体去扩展名>.meta.json``，等价于 ``Path(media).with_suffix(".meta.json")``；
  不做 ``<stem>.json`` 回退，也不搜索同目录其他 JSON。
- 建模产物（``scene_<hex>.blend``）的配套文件是同 stem 的 ``scene_<hex>.json`` 场景规格。
- 清单 ``<canvas>/.asset-lifecycle.json`` 是临时产物的单一事实源，原子写入。
- ``seed = -1`` 表示随机，任何身份/去重都不能依赖 seed。
- 本轮只登记与展示：保留（kept）、租约（protected）、删除（delete_failed）留给 P2/P3。
"""

from __future__ import annotations

import copy
import hashlib
import json
import os
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable

from backend.atomic_io import atomic_write_json

MANIFEST_NAME = ".asset-lifecycle.json"
MANIFEST_VERSION = 1

KIND_IMAGE = "image"
KIND_VIDEO = "video"
KIND_MODEL = "model"

IMAGE_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".webp"})
VIDEO_SUFFIXES = frozenset({".mp4", ".webm", ".mov", ".mkv"})
MODEL_SUFFIXES = frozenset({".blend"})

# 资产页允许出现的状态；`kept` 是终态，`deleting/deleted` 属于 P3 关闭清理，本轮不引入。
STATES = frozenset({"temp", "keep_pending", "kept", "protected", "delete_failed", "missing"})
TERMINAL_STATES = frozenset({"kept"})

# 状态机：`missing` 表示媒体或已登记侧车在运行期间消失，可从任何非终态进入。
ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    "temp": frozenset({"keep_pending", "protected", "missing"}),
    "keep_pending": frozenset({"kept", "temp", "missing"}),
    "protected": frozenset({"temp", "keep_pending", "missing"}),
    "kept": frozenset(),
    "delete_failed": frozenset({"temp", "missing"}),
    "missing": frozenset({"temp"}),
}

# 扫描时跳过的子目录：uploads 是输入暂存，其余是成片/抽帧/音频/字幕，各有独立策略。
SCAN_SKIP_DIRS = frozenset({"uploads", "edits", "frames", "audio", "subtitles", ".asset-trash"})

STUDIO_META_NAMING = "studio-meta"
SCENE_SPEC_NAMING = "scene-spec"


class IllegalTransition(ValueError):
    """非法的资产状态迁移（含终态/未知状态）。"""


# ---------- 侧车与分类 ----------


def sidecar_path(media: Path | str) -> Path:
    """``img.png`` → ``img.meta.json``；必须用 with_suffix，不能字符串拼接。"""
    return Path(media).with_suffix(".meta.json")


def scene_spec_path(media: Path | str) -> Path:
    """``scene_ab12.blend`` → ``scene_ab12.json`` 场景规格。"""
    return Path(media).with_suffix(".json")


def classify(media: Path | str) -> str | None:
    """按扩展名判定 建模/图像/视频；无法判断的产物不登记。"""
    suffix = Path(media).suffix.lower()
    if suffix in IMAGE_SUFFIXES:
        return KIND_IMAGE
    if suffix in VIDEO_SUFFIXES:
        return KIND_VIDEO
    if suffix in MODEL_SUFFIXES:
        return KIND_MODEL
    return None


def sidecar_for(media: Path | str, kind: str) -> Path:
    return scene_spec_path(media) if kind == KIND_MODEL else sidecar_path(media)


def read_sidecar(path: Path) -> tuple[Any | None, bool]:
    """读取侧车；返回 (数据, 是否损坏)。损坏不抛错——媒体仍要登记，避免孤儿文件。"""
    try:
        text = Path(path).read_text(encoding="utf-8-sig")
    except OSError:
        return None, True
    try:
        return json.loads(text), False
    except (ValueError, UnicodeDecodeError):
        return None, True


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and number not in (float("inf"), float("-inf")) else None


def _integer(value: Any) -> int | None:
    number = _number(value)
    return None if number is None else int(number)


def _resolve_count(refs: list[Any]) -> int:
    resolved = 0
    for item in refs:
        try:
            if item and Path(str(item)).is_file():
                resolved += 1
        except OSError:
            continue
    return resolved


def summarize_meta(
    raw: Any, *, path: Path | str, naming: str, invalid: bool = False
) -> dict[str, Any]:
    """把侧车压成清单里的字段摘要；损坏时只保留命名证据与 metaInvalid。"""
    summary: dict[str, Any] = {
        "path": str(path),
        "naming": naming,
        "verified": not invalid,
        "metaInvalid": bool(invalid),
    }
    if invalid:
        return summary
    # 建模规格是一组坐标，不是参数快照。
    if naming == SCENE_SPEC_NAMING:
        summary["boxes"] = len(raw) if isinstance(raw, list) else 0
        return summary
    data = raw if isinstance(raw, dict) else {}
    params = data.get("params") if isinstance(data.get("params"), dict) else {}
    sidecar_kind = _text(data.get("kind")).lower()
    if sidecar_kind:
        summary["sidecarKind"] = sidecar_kind
    summary["createdAt"] = _text(data.get("created_at"))
    summary["checkpoint"] = _text(data.get("checkpoint"))
    summary["lora"] = _text(data.get("lora"))
    if "used_h3_image_dit" in data:
        summary["usedH3ImageDit"] = bool(data.get("used_h3_image_dit"))
    summary["size"] = _text(data.get("size"))
    summary["baseSize"] = _text(data.get("base_size"))
    summary["aspect"] = _text(data.get("aspect") or params.get("aspect"))
    summary["megapixels"] = _text(data.get("megapixels") or params.get("mp"))
    seconds = _number(data.get("seconds"))
    if seconds is not None:
        summary["seconds"] = seconds
    frames = _integer(data.get("frames"))
    if frames is not None:
        summary["frames"] = frames
    # seed = -1 是“随机”，只用于复现参数，绝不当身份。
    summary["seed"] = _integer(data.get("seed")) if data.get("seed") is not None else -1
    summary["videoSubmode"] = _text(params.get("video_submode"))
    summary["imageSubmode"] = _text(params.get("image_submode"))
    summary["audioMode"] = _text(params.get("audio_mode"))
    summary["upscaler"] = _text(data.get("upscaler") or params.get("upscaler"))
    prompt = _text(data.get("prompt"))
    if prompt:
        # 中文 prompt 按 UTF-8 原样哈希，不转义、不翻译。
        summary["promptHash"] = hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:16]
    refs = params.get("ref_images")
    if not isinstance(refs, list):
        refs = params.get("ref_items")
    refs = [str(item) for item in refs if item] if isinstance(refs, list) else []
    summary["refTotal"] = len(refs)
    summary["refResolved"] = _resolve_count(refs)
    return summary


# ---------- 身份 ----------


def _normalized_path(path: Path | str) -> str:
    return os.path.normcase(str(Path(path))).replace("\\", "/")


def asset_id(media: Path | str, size: int) -> str:
    """``tmp_<digest8>``：只由路径与大小决定，seed/created_at/prompt 都不参与。"""
    material = f"{_normalized_path(media)}|{int(size)}".encode("utf-8")
    return "tmp_" + hashlib.sha1(material).hexdigest()[:8]


def provenance_id(digest: str, created_at: str, prompt: str) -> str:
    """只用于追溯“是不是同一产物”，不能替代 assetKey；同样不含 seed。"""
    material = f"{digest}|{created_at}|{prompt}".encode("utf-8")
    return hashlib.sha1(material).hexdigest()


def _created_at(meta: dict[str, Any] | None, media: Path) -> tuple[int, str]:
    raw = _text((meta or {}).get("createdAt")).strip()
    if raw:
        try:
            moment = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            moment = None
        if moment is not None:
            return int(moment.timestamp() * 1000), raw
    try:
        mtime = media.stat().st_mtime
    except OSError:
        mtime = time.time()
    return int(mtime * 1000), datetime.fromtimestamp(mtime).isoformat(timespec="seconds")


def _valid_keep(keep: Any) -> bool:
    """kept 只允许“媒体与侧车复制并校验成功”后进入，必须带库内路径与 digest。"""
    if not isinstance(keep, dict):
        return False
    return all(bool(keep.get(key)) for key in ("mediaPath", "digest", "targetDir"))


# ---------- 清单 ----------


class AssetLifecycle:
    """``.asset-lifecycle.json`` 的唯一读写者；所有公开方法都不因坏数据抛错。"""

    def __init__(
        self,
        here: Path | str,
        workspace: Any | None = None,
        *,
        scan_roots: Iterable[Path | str] | None = None,
        clock: Any = time.time,
    ) -> None:
        self.here = Path(here).resolve()
        self.workspace = workspace
        if scan_roots is None:
            roots: list[Path] = []
            outputs = getattr(workspace, "outputs_dir", None)
            if outputs is not None:
                roots.append(Path(outputs))
            scenes = getattr(workspace, "scenes_dir", None)
            if scenes is not None:
                roots.append(Path(scenes))
            scan_roots = roots
        self.scan_roots = [Path(item).resolve() for item in scan_roots]
        self.manifest_path = self.here / MANIFEST_NAME
        self.clock = clock
        self.last_report: dict[str, Any] = {}
        self._lock = threading.RLock()
        self._records: dict[str, dict[str, Any]] = {}
        self._loaded = False

    # ---------- 读写 ----------

    def _backup_corrupt(self) -> Path | None:
        """坏清单先备份再重建，启动不能因为一个 JSON 文件失败。"""
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        backup = self.manifest_path.with_name(f"{MANIFEST_NAME}.broken-{stamp}")
        try:
            os.replace(self.manifest_path, backup)
        except OSError:
            return None
        return backup

    def load(self, *, force: bool = False) -> None:
        with self._lock:
            if self._loaded and not force:
                return
            self._loaded = True
            self._records = {}
            if not self.manifest_path.is_file():
                return
            try:
                payload = json.loads(self.manifest_path.read_text(encoding="utf-8-sig"))
            except (OSError, ValueError, UnicodeDecodeError):
                self._backup_corrupt()
                return
            if not isinstance(payload, dict):
                self._backup_corrupt()
                return
            raw_records = payload.get("records")
            if not isinstance(raw_records, list):
                raw_records = []
            for item in raw_records:
                record = self._normalize_record(item)
                if record is not None:
                    self._records[record["id"]] = record

    def _normalize_record(self, item: Any) -> dict[str, Any] | None:
        """兼容旧清单：结构不合法的记录丢弃，不从坏字段里猜。"""
        if not isinstance(item, dict):
            return None
        record_id = _text(item.get("id")).strip()
        media = item.get("media") if isinstance(item.get("media"), dict) else {}
        media_path = _text(media.get("path") or item.get("path")).strip()
        if not record_id or not media_path:
            return None
        kind = _text(item.get("kind")).lower()
        kind = kind if kind in {KIND_IMAGE, KIND_VIDEO, KIND_MODEL} else classify(media_path)
        if kind is None:
            return None
        state = _text(item.get("state"))
        record = {
            "id": record_id,
            "kind": kind,
            "media": {
                "path": media_path,
                "ext": _text(media.get("ext") or Path(media_path).suffix.lower()),
                "size": _integer(media.get("size")) or 0,
                "digest": media.get("digest") if isinstance(media.get("digest"), str) else None,
            },
            "meta": item.get("meta") if isinstance(item.get("meta"), dict) else None,
            "job": item.get("job") if isinstance(item.get("job"), dict) else {"engine": "studio", "state": "done"},
            "createdAt": _integer(item.get("createdAt")) or 0,
            "createdAtIso": _text(item.get("createdAtIso")),
            "state": state if state in STATES else "temp",
            "keep": item.get("keep") if isinstance(item.get("keep"), dict) else None,
            "leases": item.get("leases") if isinstance(item.get("leases"), list) else [],
            "attempts": _integer(item.get("attempts")) or 0,
        }
        if isinstance(item.get("provenanceId"), str):
            record["provenanceId"] = item["provenanceId"]
        return record

    def _save(self) -> None:
        records = sorted(
            self._records.values(), key=lambda rec: (rec.get("createdAt") or 0, rec["id"]), reverse=True
        )
        atomic_write_json(
            self.manifest_path,
            {"version": MANIFEST_VERSION, "records": records},
        )

    def _ensure_loaded(self) -> None:
        if not self._loaded:
            self.load()

    # ---------- 登记 ----------

    def _inside_scan_roots(self, media: Path) -> bool:
        for root in self.scan_roots:
            try:
                if media.is_relative_to(root):
                    return True
            except OSError:
                continue
        return False

    def _build_record(self, media: Path, kind: str) -> dict[str, Any]:
        stat = media.stat()
        meta_path = sidecar_for(media, kind)
        meta: dict[str, Any] | None = None
        if meta_path.is_file() and not meta_path.is_symlink():
            raw, invalid = read_sidecar(meta_path)
            naming = SCENE_SPEC_NAMING if kind == KIND_MODEL else STUDIO_META_NAMING
            meta = summarize_meta(raw, path=meta_path, naming=naming, invalid=invalid)
        created_ms, created_iso = _created_at(meta, media)
        return {
            "id": asset_id(media, stat.st_size),
            "kind": kind,
            "media": {
                "path": str(media),
                "ext": media.suffix.lower(),
                "size": stat.st_size,
                "digest": None,
            },
            "meta": meta,
            "job": {"engine": "blender" if kind == KIND_MODEL else "studio", "state": "done"},
            "createdAt": created_ms,
            "createdAtIso": created_iso,
            "state": "temp",
            "keep": None,
            "leases": [],
            "attempts": 0,
        }

    def _register_locked(self, raw_path: Path | str) -> tuple[dict[str, Any] | None, bool]:
        media = Path(raw_path)
        if not media.is_absolute():
            return None, False
        try:
            resolved = media.resolve()
        except OSError:
            return None, False
        if not resolved.is_file() or resolved.is_symlink():
            return None, False
        if not self._inside_scan_roots(resolved):
            return None, False
        kind = classify(resolved)
        if kind is None:
            return None, False
        try:
            fresh = self._build_record(resolved, kind)
        except OSError:
            # 扫描与 stat 之间文件可能被移走/占用，跳过即可，不中断整轮清单。
            return None, False
        existing = self._records.get(fresh["id"])
        if existing is None:
            self._records[fresh["id"]] = fresh
            return fresh, True
        # 同一路径同一大小视为同一产物：只刷新体积/侧车/时间，保留用户状态。
        changed = False
        for key in ("meta", "createdAt", "createdAtIso"):
            if existing.get(key) != fresh.get(key):
                existing[key] = fresh[key]
                changed = True
        if existing.get("state") == "missing" and can_transition("missing", "temp"):
            existing["state"] = "temp"
            changed = True
        if existing["media"].get("size") != fresh["media"]["size"]:
            existing["media"]["size"] = fresh["media"]["size"]
            changed = True
        return existing, changed

    def register(self, path: Path | str) -> dict[str, Any] | None:
        """登记单个产物（不存在/不在产物目录/类型未知时返回 None）。"""
        with self._lock:
            self._ensure_loaded()
            record, changed = self._register_locked(path)
            if changed:
                self._save()
            return copy.deepcopy(record)

    def _walk_media(self) -> list[Path]:
        found: list[Path] = []
        for root in self.scan_roots:
            if not root.is_dir():
                continue
            for current, dirs, files in os.walk(root):
                # 跳过暂存/成片目录与隐藏目录；临时产物只在原地登记，不做路径映射。
                dirs[:] = sorted(d for d in dirs if d not in SCAN_SKIP_DIRS and not d.startswith("."))
                base = Path(current)
                for name in sorted(files):
                    media = base / name
                    if media.is_symlink() or classify(media) is None:
                        continue
                    found.append(media)
        return found

    def _scan_locked(self) -> list[dict[str, Any]]:
        known = set(self._records)
        for media in self._walk_media():
            self._register_locked(media)
        return [record for record_id, record in self._records.items() if record_id not in known]

    def scan(self) -> list[dict[str, Any]]:
        """扫描 Tela 产物目录，把尚未登记的新产物补进清单。"""
        with self._lock:
            self._ensure_loaded()
            registered = self._scan_locked()
            if registered:
                self._save()
            return copy.deepcopy(registered)

    # ---------- 状态机 ----------

    def transition(
        self,
        record_id: str,
        state: str,
        *,
        keep: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """推进状态；终态与非法迁移一律拒绝，且不写盘。"""
        with self._lock:
            self._ensure_loaded()
            record = self._records.get(str(record_id))
            if record is None:
                raise KeyError(str(record_id))
            current = record["state"]
            if state not in STATES:
                raise IllegalTransition(f"未知状态：{state}")
            if state == current:
                return copy.deepcopy(record)
            if not can_transition(current, state):
                raise IllegalTransition(f"不允许从 {current} 迁移到 {state}")
            if state == "kept":
                if not _valid_keep(keep):
                    raise IllegalTransition("kept 需要已验证的库内副本（mediaPath + digest + targetDir）")
                record["keep"] = dict(keep)
            record["state"] = state
            self._save()
            return copy.deepcopy(record)

    # ---------- 启动对账 ----------

    def _refresh_meta_locked(self, record: dict[str, Any]) -> bool:
        """媒体还在时，重新配对侧车：出现则补，消失则降级为 meta=null。"""
        media = Path(record["media"]["path"])
        kind = record["kind"]
        expected = sidecar_for(media, kind)
        naming = SCENE_SPEC_NAMING if kind == KIND_MODEL else STUDIO_META_NAMING
        changed = False
        if expected.is_file():
            raw, invalid = read_sidecar(expected)
            fresh = summarize_meta(raw, path=expected, naming=naming, invalid=invalid)
            if record.get("meta") != fresh:
                record["meta"] = fresh
                changed = True
        elif record.get("meta") is not None:
            record["meta"] = None
            changed = True
        return changed

    def reconcile(self) -> dict[str, Any]:
        """启动对账：丢掉不存在的登记项、修复侧车、补登记新产物。坏清单已被 load 兜底。"""
        with self._lock:
            self.load(force=True)
            removed: list[dict[str, str]] = []
            warnings: list[str] = []
            for record_id, record in list(self._records.items()):
                media = Path(record["media"]["path"])
                if not media.is_file():
                    removed.append({"id": record_id, "path": str(media)})
                    del self._records[record_id]
                    continue
                self._refresh_meta_locked(record)
                try:
                    record["media"]["size"] = media.stat().st_size
                except OSError:
                    warnings.append(f"读取文件失败：{media}")
            registered = self._scan_locked()
            self._save()
            report = {
                "removed": removed,
                "registered": len(registered),
                "warnings": warnings,
                "total": len(self._records),
                "at": int(self.clock() * 1000),
            }
            self.last_report = report
            return copy.deepcopy(report)

    # ---------- 只读清单（/prod/temp list） ----------

    def _public_record(self, record: dict[str, Any]) -> dict[str, Any]:
        meta = record.get("meta")
        meta = meta if isinstance(meta, dict) else None
        media = record["media"]
        dimensions = _text(meta.get("size") or meta.get("baseSize")).strip() if meta else ""
        return {
            "id": record["id"],
            "kind": record["kind"],
            "path": media["path"],
            "name": Path(media["path"]).name,
            "ext": media["ext"],
            "size": media["size"],
            "dimensions": dimensions or None,
            "duration": meta.get("seconds") if meta else None,
            "state": record["state"],
            "hasMeta": meta is not None,
            "metaPath": _text(meta.get("path")) if meta else None,
            "meta": meta,
            "job": record.get("job") or {"engine": "studio", "state": "done"},
            "createdAt": record.get("createdAt") or 0,
            "createdAtIso": record.get("createdAtIso") or "",
            "keep": record.get("keep"),
            "leases": record.get("leases") or [],
        }

    def snapshot(self, *, kind: str | None = None, state: str | None = None) -> list[dict[str, Any]]:
        """扫描 + 投影成资产页清单；扫描只为发现新产物，不删任何文件。"""
        with self._lock:
            self._ensure_loaded()
            registered = self._scan_locked()
            if registered:
                self._save()
            items = [self._public_record(rec) for rec in self._records.values()]
        items.sort(key=lambda item: (item.get("createdAt") or 0, item["id"]), reverse=True)
        if kind:
            items = [item for item in items if item["kind"] == kind]
        if state:
            items = [item for item in items if item["state"] == state]
        return items

    def counts(self) -> dict[str, int]:
        counts = {KIND_MODEL: 0, KIND_IMAGE: 0, KIND_VIDEO: 0}
        with self._lock:
            self._ensure_loaded()
            for record in self._records.values():
                counts[record["kind"]] = counts.get(record["kind"], 0) + 1
        return counts


def can_transition(from_state: str, to_state: str) -> bool:
    return to_state in ALLOWED_TRANSITIONS.get(from_state, frozenset())
