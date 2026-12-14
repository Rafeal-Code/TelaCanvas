// Same-origin HTTP client gateway for the single-process CanvasHost (:17888)
// and dedicated native iframe origin (:17891).

export const STUDIO_ORIGIN = "http://127.0.0.1:17860";
export const MIE_ORIGIN = "http://127.0.0.1:17870";
export const NATIVE_ORIGIN = "http://127.0.0.1:17891";

export async function api(url, data, method, fetchImpl = fetch, signal = undefined) {
  const isForm = typeof FormData !== "undefined" && data instanceof FormData;
  const init = {
    method: method || (data !== undefined ? "POST" : "GET"),
    headers: data !== undefined && !isForm ? { "Content-Type": "application/json" } : {},
  };
  if (signal) init.signal = signal;
  if (data !== undefined) {
    init.body = isForm ? data : JSON.stringify(data);
  }
  const resp = await fetchImpl(url, init);
  let body = await resp.text();
  try {
    body = JSON.parse(body);
  } catch {}
  if (!resp.ok || (body?.ok === false && !url.endsWith("health"))) {
    throw Error(
      typeof body === "string"
        ? body
        : typeof body?.detail === "string"
          ? body.detail
          : JSON.stringify(body?.detail || body?.error || body),
    );
  }
  return body;
}

export const prod = (path, data, method, signal) => api("/prod/" + path, data, method, fetch, signal);
export const vaultApi = (path, data, method) => api("/vault/" + path, data, method);
export const callTool = (path, data = {}) => api("/tools/" + path, data, "POST");
export const libApi = (path, data, method) => api("/lib/" + path, data, method);

export function isLocalUrl(base) {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname);
  } catch {
    return false;
  }
}
