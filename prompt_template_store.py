"""Local persistence and validation for user-editable prompt templates.

Built-in defaults remain in js/prompt-templates.js. A missing file means "use
those defaults"; once the user saves, the browser sends the full ordered list.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
from pathlib import Path
from typing import Any

MAX_TEMPLATES = 200
MAX_ID_LENGTH = 80
MAX_NAME_LENGTH = 80
MAX_CATEGORY_LENGTH = 40
MAX_DESCRIPTION_LENGTH = 300
MAX_TEXT_LENGTH = 20000
MAX_FILE_BYTES = 6 * 1024 * 1024
TEMPLATE_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")
TARGETS = frozenset({"image", "video"})


def _clean_text(value: object, field: str, limit: int, *, required: bool = False) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValueError(f"{field}必须是文本")
    text = value.strip()
    if required and not text:
        raise ValueError(f"{field}不能为空")
    if len(text) > limit:
        raise ValueError(f"{field}不能超过 {limit} 个字符")
    return text


def normalize_prompt_templates(raw: object) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        raise ValueError("模板库必须是列表")
    if len(raw) > MAX_TEMPLATES:
        raise ValueError(f"模板数量不能超过 {MAX_TEMPLATES} 个")
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, item in enumerate(raw, 1):
        if not isinstance(item, dict):
            raise ValueError(f"第 {index} 个模板格式无效")
        template_id = _clean_text(item.get("id"), "模板 ID", MAX_ID_LENGTH, required=True)
        if not TEMPLATE_ID_PATTERN.fullmatch(template_id):
            raise ValueError(f"第 {index} 个模板 ID 含非法字符")
        if template_id in seen:
            raise ValueError(f"模板 ID 重复：{template_id}")
        seen.add(template_id)

        name = _clean_text(item.get("name"), "模板名称", MAX_NAME_LENGTH, required=True)
        category = _clean_text(item.get("category"), "模板分类", MAX_CATEGORY_LENGTH) or "自定义"
        target = _clean_text(item.get("target"), "适用范围", 20, required=True).lower()
        if target not in TARGETS:
            raise ValueError(f"模板「{name}」的适用范围无效")
        description = _clean_text(item.get("description"), "模板说明", MAX_DESCRIPTION_LENGTH)

        builder = _clean_text(item.get("builder"), "模板生成器", 40)
        if builder not in ("", "sixPart"):
            raise ValueError(f"模板「{name}」使用了未知生成器")
        text = _clean_text(item.get("text"), "模板正文", MAX_TEXT_LENGTH)
        if builder == "sixPart":
            if target != "video":
                raise ValueError("六段结构模板只适用于视频")
            target_mode = "video_multiref"
        else:
            if not text:
                raise ValueError(f"模板「{name}」的正文不能为空")
            target_mode = (
                "video_multiref"
                if target == "video" and item.get("targetMode") == "video_multiref"
                else ""
            )

        template: dict[str, Any] = {
            "id": template_id,
            "name": name,
            "category": category,
            "target": target,
            "description": description,
            "text": text,
        }
        if target_mode:
            template["targetMode"] = target_mode
        if builder:
            template["builder"] = builder
        template["builtin"] = item.get("builtin") is True
        result.append(template)
    return result


class PromptTemplateStore:
    """Single owner of prompt-templates.json with atomic whole-library saves."""

    def __init__(self, here: Path) -> None:
        self.path = Path(here).resolve() / "prompt-templates.json"
        self._lock = threading.RLock()

    def load(self) -> list[dict[str, Any]] | None:
        with self._lock:
            if not self.path.exists():
                return None
            try:
                raw_bytes = self.path.read_bytes()
                if len(raw_bytes) > MAX_FILE_BYTES:
                    raise ValueError("提示词模板库文件过大")
                data = json.loads(raw_bytes.decode("utf-8-sig"))
            except (OSError, UnicodeError, ValueError) as exc:
                raise ValueError(f"提示词模板库读取失败：{exc}") from exc
            entries = data.get("templates") if isinstance(data, dict) else data
            if not isinstance(entries, list):
                raise ValueError("提示词模板库格式无效")
            try:
                return normalize_prompt_templates(entries)
            except ValueError as exc:
                raise ValueError(f"提示词模板库内容无效：{exc}") from exc

    def save(self, raw_templates: object) -> list[dict[str, Any]]:
        templates = normalize_prompt_templates(raw_templates)
        payload = json.dumps(
            {"version": 1, "templates": templates}, ensure_ascii=False, indent=2
        )
        encoded = payload.encode("utf8")
        if len(encoded) > MAX_FILE_BYTES:
            raise ValueError("提示词模板库过大，无法保存")
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="wb",
                dir=self.path.parent,
                prefix=".prompt-templates-",
                suffix=".tmp",
                delete=False,
            ) as tf:
                tmp_path = Path(tf.name)
                tf.write(encoded)
            try:
                os.replace(tmp_path, self.path)
            finally:
                tmp_path.unlink(missing_ok=True)
        return templates
