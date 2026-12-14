"""Private Blender script invoked by MediaCLI to export blockout scenes."""

import json
import sys
from pathlib import Path

import bpy

path = Path(sys.argv[-1])
bpy.ops.wm.read_factory_settings(use_empty=True)
for box in json.loads(path.read_text(encoding="utf8")):
    bpy.ops.mesh.primitive_cube_add(size=1, location=box[:3])
    bpy.context.object.dimensions = box[3:]
bpy.ops.wm.save_as_mainfile(filepath=str(path.with_suffix(".blend")))
