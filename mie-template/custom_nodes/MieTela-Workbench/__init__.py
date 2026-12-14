"""Two small nodes used by the Mie-Tela two-stage workbench.

`MieTelaSaveAVLatent` writes the full H3 audio+video latent to a safetensors file
so a picked preview can be refined later, in a different ComfyUI run.
`MieTelaLoadAVLatent` reads it back as a nested ComfyUI latent (video + audio).

The stock `SaveLatent`/`LoadLatent` pair only handles a plain video tensor and
drops the H3 audio latent, which is what keeps the soundtrack on the second pass.
"""

import logging
from pathlib import Path

import torch
import safetensors.torch

import comfy.nested_tensor
from comfy_api.latest import io


LOGGER = logging.getLogger(__name__)


def _split(latents):
    if latents.is_nested:
        return latents.tensors
    if isinstance(latents, (tuple, list)):
        return tuple(latents)
    return (latents, None)


class SaveAVLatent(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="MieTelaSaveAVLatent",
            display_name="Save H3 AV Latent (Mie-Tela)",
            category="Mie/Tela",
            description=(
                "Save the video latent and (optionally) an audio VAE latent to one safetensors file. "
                "Stage 1 of the workbench writes the video latent from Tela plus the VAE-encoded stage-1 "
                "soundtrack, so the second pass keeps the exact same audio."
            ),
            inputs=[
                io.Latent.Input("samples"),
                io.String.Input("path", default="output/latent.safetensors"),
                io.Latent.Input("audio_latent", optional=True,
                                tooltip="Audio VAE latent of the stage-1 soundtrack (VAE Encode Audio)."),
            ],
            outputs=[io.String.Output(display_name="path")],
            is_output_node=True,
        )

    @classmethod
    def execute(cls, samples, path, audio_latent=None) -> io.NodeOutput:
        video, audio = _split(samples["samples"])
        if audio_latent is not None:
            encoded, encoded_audio = _split(audio_latent["samples"])
            audio = encoded_audio if encoded_audio is not None else encoded
        target = Path(path).expanduser().resolve()
        target.parent.mkdir(parents=True, exist_ok=True)
        payload = {"video": video.detach().to("cpu", dtype=torch.float32).contiguous()}
        if audio is not None and audio.numel():
            payload["audio"] = audio.detach().to("cpu", dtype=torch.float32).contiguous()
        safetensors.torch.save_file(payload, str(target))
        LOGGER.info("[MieTela] saved AV latent %s (video %s%s)", target, tuple(video.shape),
                    f", audio {tuple(payload['audio'].shape)}" if "audio" in payload else "")
        return io.NodeOutput(str(target))


class LoadAVLatent(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="MieTelaLoadAVLatent",
            display_name="Load H3 AV Latent (Mie-Tela)",
            category="Mie/Tela",
            description="Load a video+audio latent saved by Save H3 AV Latent.",
            inputs=[io.String.Input("path", default="output/latent.safetensors")],
            outputs=[io.Latent.Output()],
        )

    @classmethod
    def execute(cls, path) -> io.NodeOutput:
        source = Path(path).expanduser().resolve()
        if not source.is_file():
            raise FileNotFoundError(f"H3 AV latent not found: {source}")
        data = safetensors.torch.load_file(str(source))
        video = data["video"]
        audio = data.get("audio")
        LOGGER.info("[MieTela] loaded AV latent %s (video %s%s)", source, tuple(video.shape),
                    f", audio {tuple(audio.shape)}" if audio is not None else "")
        if audio is not None and audio.numel():
            return io.NodeOutput({"samples": comfy.nested_tensor.NestedTensor((video, audio))})
        return io.NodeOutput({"samples": video})




class SaveAudioWav(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="MieTelaSaveAudio",
            display_name="Save Audio WAV (Mie-Tela)",
            category="Mie/Tela",
            description="Write the stage-1 soundtrack to a 16-bit WAV so the second pass can mux the original audio.",
            inputs=[
                io.Audio.Input("audio"),
                io.String.Input("path", default="output/preview.wav"),
            ],
            outputs=[io.String.Output(display_name="path")],
            is_output_node=True,
        )

    @classmethod
    def execute(cls, audio, path) -> io.NodeOutput:
        import wave

        target = Path(path).expanduser().resolve()
        target.parent.mkdir(parents=True, exist_ok=True)
        waveform = audio["waveform"]
        if waveform.ndim != 3 or waveform.shape[0] != 1:
            raise ValueError("Expected one audio clip shaped [1, channels, samples].")
        samples = waveform[0].detach().to("cpu", dtype=torch.float32).transpose(0, 1).clamp(-1, 1)
        pcm = (samples.numpy() * 32767.0).round().astype("<i2").tobytes()
        with wave.open(str(target), "wb") as handle:
            handle.setnchannels(samples.shape[1])
            handle.setsampwidth(2)
            handle.setframerate(int(audio["sample_rate"]))
            handle.writeframes(pcm)
        LOGGER.info("[MieTela] saved audio %s (%.2fs)", target, samples.shape[0] / max(1, int(audio["sample_rate"])))
        return io.NodeOutput(str(target))


class LoadAudioFile(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="MieTelaLoadAudio",
            display_name="Load Audio (Mie-Tela)",
            category="Mie/Tela",
            description="Read a wav/flac/mp3 file from an absolute path and return it as an AUDIO value.",
            inputs=[io.String.Input("path", default="output/preview.wav")],
            outputs=[io.Audio.Output()],
        )

    @classmethod
    def execute(cls, path) -> io.NodeOutput:
        import av
        import numpy as np

        source = Path(path).expanduser().resolve()
        if not source.is_file():
            raise FileNotFoundError(f"Audio file not found: {source}")
        with av.open(str(source)) as container:
            stream = container.streams.audio[0]
            chunks = [frame.to_ndarray() for frame in container.decode(stream)]
            rate = int(stream.rate)
        if not chunks:
            raise ValueError(f"No audio decoded from {source}")
        data = np.concatenate(chunks, axis=1).astype("float32")
        waveform = torch.from_numpy(data).unsqueeze(0)
        LOGGER.info("[MieTela] loaded audio %s (%.2fs)", source, data.shape[1] / max(1, rate))
        return io.NodeOutput({"waveform": waveform, "sample_rate": rate})


async def comfy_entrypoint():
    from comfy_api.latest import ComfyExtension

    class WorkbenchExtension(ComfyExtension):
        async def get_node_list(self):
            return [SaveAVLatent, LoadAVLatent, SaveAudioWav, LoadAudioFile]

    return WorkbenchExtension()
