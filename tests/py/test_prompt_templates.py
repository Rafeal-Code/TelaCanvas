import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.prompt_template_store import PromptTemplateStore, normalize_prompt_templates


def image_template(template_id: str = "custom.one", **overrides):
    template = {
        "id": template_id,
        "name": "  我的模板  ",
        "category": "",
        "target": "image",
        "description": " 测试说明 ",
        "text": " A quiet watercolor landscape. ",
        "builtin": False,
    }
    template.update(overrides)
    return template


class PromptTemplateStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.here = Path(self._tmp.name)
        self.store = PromptTemplateStore(self.here)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_missing_file_uses_builtin_defaults_and_save_roundtrips(self) -> None:
        self.assertIsNone(self.store.load())
        raw = [
            image_template(extra="dropped"),
            {
                "id": "video.reference.six-sections",
                "name": "六段结构",
                "category": "视频结构",
                "target": "video",
                "description": "动态生成",
                "builder": "sixPart",
                "builtin": True,
            },
        ]
        saved = self.store.save(raw)
        self.assertEqual(saved[0]["name"], "我的模板")
        self.assertEqual(saved[0]["category"], "自定义")
        self.assertEqual(saved[0]["description"], "测试说明")
        self.assertEqual(saved[0]["text"], "A quiet watercolor landscape.")
        self.assertNotIn("extra", saved[0])
        self.assertFalse(saved[0]["builtin"])
        self.assertEqual(saved[1]["targetMode"], "video_multiref")
        self.assertEqual(saved[1]["builder"], "sixPart")
        self.assertTrue(saved[1]["builtin"])
        self.assertEqual(saved[1]["text"], "")
        self.assertEqual(self.store.load(), saved)

        data = json.loads(self.store.path.read_text(encoding="utf8"))
        self.assertEqual(data["version"], 1)
        self.assertEqual(data["templates"], saved)

    def test_empty_library_is_distinct_from_missing_file(self) -> None:
        self.assertEqual(self.store.save([]), [])
        self.assertEqual(self.store.load(), [])

    def test_validation_rejects_bad_shapes_duplicates_and_unsafe_ids(self) -> None:
        self.assertIsInstance(normalize_prompt_templates([]), list)
        for bad in (
            None,
            {},
            [image_template(id="")],
            [image_template(id="../escape")],
            [image_template(), image_template()],
            [image_template(name="")],
            [image_template(target="pdf")],
            [image_template(text="")],
            [image_template(text="x" * 20001)],
            [image_template(name="x" * 81)],
            [image_template(builder="unknown")],
            [image_template(builder="sixPart", target="image")],
            [object()],
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    normalize_prompt_templates(bad)

        too_many = [image_template(f"custom.{i}") for i in range(201)]
        with self.assertRaises(ValueError):
            normalize_prompt_templates(too_many)

    def test_corrupt_file_is_not_silently_overwritten(self) -> None:
        self.store.path.write_text("{not json", encoding="utf8")
        with self.assertRaises(ValueError):
            self.store.load()
        self.assertEqual(self.store.path.read_text(encoding="utf8"), "{not json")

        self.store.path.write_text(
            json.dumps({"templates": [{"id": "bad id"}]}), encoding="utf8"
        )
        with self.assertRaises(ValueError):
            self.store.load()

    def test_custom_template_can_target_video_without_limiting_mode(self) -> None:
        saved = self.store.save([image_template(target="video", targetMode="unknown")])
        self.assertEqual(saved[0]["target"], "video")
        self.assertNotIn("targetMode", saved[0])
        self.assertNotIn("builder", saved[0])


if __name__ == "__main__":
    unittest.main()
