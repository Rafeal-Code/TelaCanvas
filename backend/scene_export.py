"""3D Blender scene validation and export isolated from video timeline planning."""

from __future__ import annotations

import math
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from backend.media_cli import MediaCLI
    from backend.media_workspace import MediaWorkspace


def validate_scene_boxes(boxes: object) -> list[list[float]]:
    if not isinstance(boxes, list) or not 1 <= len(boxes) <= 50:
        raise ValueError("场景坐标无效")
    validated: list[list[float]] = []
    for box in boxes:
        if (
            not isinstance(box, (list, tuple))
            or len(box) != 6
            or not all(
                isinstance(v, (int, float))
                and not isinstance(v, bool)
                and math.isfinite(v)
                and abs(v) <= 100
                for v in box
            )
            or min(box[3:]) <= 0
        ):
            raise ValueError("场景坐标无效")
        validated.append([float(v) for v in box])
    return validated


class SceneExporter:
    """Validates scene box coordinates and delegates Blender build to MediaCLI."""

    def __init__(self, workspace: MediaWorkspace, cli: MediaCLI) -> None:
        self.workspace = workspace
        self.cli = cli

    def export_scene(self, boxes: object) -> dict[str, str]:
        valid = validate_scene_boxes(boxes)
        blend_file = self.cli.build_blender_scene(valid, self.workspace.scenes_dir)
        return {"file": str(blend_file)}
