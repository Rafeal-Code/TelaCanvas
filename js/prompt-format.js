// Writer format decisions shared by the AI writer, prompt templates and tests.

export function promptModeForTarget(target, imageCount = 0) {
  if (!target) return "video_standard";
  if (target.k === "image") return "image";
  if (target.k === "swap") return "swap";
  if (target.p?.video_submode === "fl2va") return "video_fl2va";
  return imageCount > 0 ? "video_multiref" : "video_standard";
}

export function promptScopeForTarget(target) {
  if (!target) return "";
  return target.k === "image" ? "image" : "video";
}
