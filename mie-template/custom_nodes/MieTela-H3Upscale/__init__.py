"""MiniMax H3 3D latent upscaler for ComfyUI 0.43 (compat shim).

ComfyUI v0.43.0 ships `LatentUpscaleModelLoader`, but it only knows the Hunyuan
Video 1.5 SR checkpoints. The MiniMax H3 3D-conv latent upscaler (the model the
Mie-Tela two-stage workflow expects in `models/latent_upscale_models`) was added
upstream later, together with `comfy/ldm/minimax/latent_upscaler.py`.

This package backports exactly that piece and nothing else:

* `latent_upscaler.py`  - verbatim upstream implementation (Comfy-Org/ComfyUI,
  `comfy/ldm/minimax/latent_upscaler.py`, as of 2026-12-06).
* this module           - one node, `MieTelaH3LatentUpscale`, that loads the
  checkpoint from `models/latent_upscale_models` and upscales an H3 video latent
  in place while passing the audio latent through unchanged.

Credit: MiniMax / Comfy-Org upstream implementation (GPL-3.0, same as ComfyUI).
"""

from comfy_api.latest import ComfyExtension, io

from .upscale_node import H3LatentUpscaleWithModel


class H3UpscaleExtension(ComfyExtension):
    async def get_node_list(self):
        return [H3LatentUpscaleWithModel]


async def comfy_entrypoint():
    return H3UpscaleExtension()
