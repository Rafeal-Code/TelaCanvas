// Local reference provenance only. These helpers never fetch or resolve URLs.
const IMAGE_PATH = /\.(png|jpe?g|webp|bmp)$/i;
const MAX_SOURCE_URL = 2000;

export function isImageReferencePath(path) {
  return typeof path === "string" && IMAGE_PATH.test(path);
}

export function normalizeSourceUrl(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return { ok: true, url: "", host: "" };
  if (value.length > MAX_SOURCE_URL) return { ok: false, error: "来源网址过长" };
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, error: "请输入以 http:// 或 https:// 开头的有效网址" };
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
    return { ok: false, error: "来源网址只支持 http:// 或 https://" };
  }
  return {
    ok: true,
    url: parsed.href,
    host: parsed.hostname.replace(/^www\./i, ""),
  };
}
