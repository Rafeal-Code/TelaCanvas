// Parameter grouping for the node inspector. Kept free of DOM access so the
// mapping can be covered by node:test and reused by the canvas.

export const GROUP_NAMES = ["基础", "模型", "生成", "媒体", "音频", "性能", "输出", "其他"];

// Return the index into GROUP_NAMES for a parameter key. Order matters: the
// first matching bucket wins, so specific prefixes are handled before the
// broad "output" fallback.
export function groupOf(key) {
  const k = String(key);
  if (k === "size") return 0;
  if (k.startsWith("latent_upscaler")) return 2;
  if (/^(aspect|mp|megapixels|seconds|frames|video_submode|first_frame_mode)$/.test(k)) return 0;
  if (/lora|checkpoint|encoder|adapter|image_vae|upscaler|controlnet/.test(k)) return 1;
  if (/sampl|steps|seed|cfg|shift|denoise|noise|knots|prompt_neg/.test(k)) return 2;
  if (/audio/.test(k)) return 4;
  if (/ref|frame|mask|canvas|shot|role|guide|media/.test(k)) return 3;
  if (/gpu|quant|spark|cache|cuda|vram|attention|window/.test(k)) return 5;
  if (/out|upscal|crf|pix_fmt|batch|resolution|temporal|color|target_mp/.test(k)) return 6;
  return 7;
}

// Build non-empty groups from [key, definition] pairs. Every input pair is
// placed in exactly one group, so tabbing never drops a required parameter.
export function buildGroups(data) {
  return GROUP_NAMES.map((label, index) => ({
    label,
    index,
    items: data.filter(([key]) => groupOf(key) === index),
  })).filter((group) => group.items.length);
}
