"""`MieTelaH3LatentUpscale`: one-node wrapper around the MiniMax H3 3D latent upscaler.

ComfyUI 0.43 exposes `latent_upscale_models` and `LatentUpscaleModelLoader`, but
only for the Hunyuan Video 1.5 SR checkpoints. Mie-Tela's two-stage workflow needs
`minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors`, so this node loads that
checkpoint itself and returns the upscaled H3 latent with the audio latent kept
byte-for-byte identical.

Wiring (see the workbench workflows):
    MieTela-refine latent -> MieTelaH3LatentUpscale -> Tela FL2VA Sampler (input latent)
"""

import logging

import folder_paths
import torch

import comfy.model_management as model_management
import comfy.model_patcher
import comfy.ops
import comfy.utils
from comfy.nested_tensor import NestedTensor
from comfy_api.latest import io

from .latent_upscaler import MiniMaxH3LatentUpscaler


LOGGER = logging.getLogger(__name__)

# model filename -> CoreModelPatcher. Kept alive so ComfyUI's model manager can
# offload/reload it instead of re-reading 659 MB from disk on every refine pass.
_PATCHERS = {}


def _upscaler_dtype():
    return model_management.vae_dtype(allowed_dtypes=[torch.float16, torch.bfloat16, torch.float32])


def _build_patcher(model_name):
    cached = _PATCHERS.get(model_name)
    if cached is not None:
        return cached

    model_path = folder_paths.get_full_path_or_raise("latent_upscale_models", model_name)
    state = comfy.utils.load_torch_file(model_path, safe_load=True)
    if "in_blocks.0.emb_layers.1.weight" not in state:
        raise ValueError(
            f"{model_name} is not a MiniMax H3 3D latent upscaler checkpoint "
            "(missing in_blocks.0.emb_layers.1.weight)."
        )

    model = MiniMaxH3LatentUpscaler(
        in_channels=state["conv_in.weight"].shape[1],
        channels=state["conv_in.weight"].shape[0],
        in_blocks=len({key.split(".")[1] for key in state if key.startswith("in_blocks.") and ".in_layers." in key}),
        out_blocks=len({key.split(".")[1] for key in state if key.startswith("out_blocks.") and ".in_layers." in key}),
        temporal_kernel=state["in_blocks.1.dwconv.weight"].shape[2],
        dtype=_upscaler_dtype(),
        operations=comfy.ops.disable_weight_init,
    )
    model.load_state_dict(state)
    model.eval()
    del state

    patcher = comfy.model_patcher.CoreModelPatcher(
        model,
        load_device=model_management.get_torch_device(),
        offload_device=model_management.unet_offload_device(),
    )
    _PATCHERS[model_name] = patcher
    LOGGER.info("[MieTela upsample] loaded %s (%s, %d blocks in / %d out)",
                model_name, _upscaler_dtype(), len(model.in_blocks), len(model.out_blocks))
    return patcher


class H3LatentUpscaleWithModel(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="MieTelaH3LatentUpscale",
            display_name="MiniMax H3 Latent Upscale (3D conv)",
            category="Mie/Tela",
            description=(
                "Upscale the video latent of a MiniMax H3 AV latent with the H3 3D-conv latent upscaler. "
                "Width/height are pixels, rounded down to the 16 px latent grid; the audio latent passes through."
            ),
            inputs=[
                io.Latent.Input("samples"),
                io.Combo.Input("model_name", options=folder_paths.get_filename_list("latent_upscale_models")),
                io.Int.Input("width", default=1280, min=32, max=8192, step=16),
                io.Int.Input("height", default=704, min=32, max=8192, step=16),
            ],
            outputs=[io.Latent.Output(display_name="latent")],
        )

    @classmethod
    def execute(cls, samples, model_name, width, height) -> io.NodeOutput:
        latents = samples["samples"]
        video = latents.tensors[0] if latents.is_nested else latents
        if video.ndim != 5 or video.shape[1] != 24:
            raise ValueError("Connect a MiniMax H3 video latent ([1, 24, T, H, W]).")

        size = (int(video.shape[2]), max(2, height // 16), max(2, width // 16))
        if tuple(size) == tuple(video.shape[2:]):
            LOGGER.info("[MieTela upsample] latent already %sx%s; passing through", width, height)
            return io.NodeOutput(samples)

        patcher = _build_patcher(model_name)
        model_management.load_models_gpu(
            [patcher], memory_required=patcher.model.memory_required(video.shape, size)
        )
        with torch.no_grad():
            upscaled = patcher.model(
                video.to(device=patcher.load_device, dtype=patcher.model_dtype()), size
            )
        upscaled = upscaled.to(device=model_management.intermediate_device(), dtype=video.dtype)

        out = samples.copy()
        if latents.is_nested:
            out["samples"] = NestedTensor((upscaled, latents.tensors[1]))
        else:
            out["samples"] = upscaled
        out.pop("noise_mask", None)
        LOGGER.info("[MieTela upsample] %s -> %s", tuple(video.shape), tuple(upscaled.shape))
        return io.NodeOutput(out)
