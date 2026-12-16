// Same-origin HTTP client gateway for the single-process CanvasHost (:17888)
// and dedicated native iframe origin (:17891).

export const STUDIO_ORIGIN = "http://127.0.0.1:17860";
export const MIE_ORIGIN = "http://127.0.0.1:17870";
export const NATIVE_ORIGIN = "http://127.0.0.1:17891";

export class ApiError extends Error {
  constructor(message, { status = 0, offline = false, json = false, detail = "" } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.offline = offline;
    this.json = json;
    this.detail = detail;
  }
}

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
  let resp;
  try {
    resp = await fetchImpl(url, init);
  } catch {
    throw new ApiError("无法连接画布服务，请确认 17888 仍在运行", {
      offline: true,
    });
  }
  const raw = await resp.text();
  let body;
  let parsed = false;
  try {
    body = JSON.parse(raw);
    parsed = true;
  } catch {
    body = raw;
  }
  if (!resp.ok || (body?.ok === false && !url.endsWith("health"))) {
    throw new ApiError(
      typeof body === "string"
        ? body
        : typeof body?.detail === "string"
          ? body.detail
          : JSON.stringify(body?.detail || body?.error || body),
      {
        status: resp.status,
        offline: resp.status >= 502 && resp.status <= 504,
        json: parsed,
        detail: typeof body?.detail === "string" ? body.detail : "",
      },
    );
  }
  return body;
}

export const prod = (path, data, method, signal) => api("/prod/" + path, data, method, fetch, signal);
export const vaultApi = (path, data, method) => api("/vault/" + path, data, method);
export const callTool = (path, data = {}) => api("/tools/" + path, data, "POST");
export const libApi = (path, data, method) => api("/lib/" + path, data, method);

export const DEEPSEEK_BASE = "https://api.deepseek.com";

export function modelIssue(config) {
  const base = typeof config?.base === "string" ? config.base.trim() : "";
  if (!base || typeof config?.model !== "string" || !config.model.trim()) return "尚未配置提示词模型";
  if (!URL.canParse(base) || !["http:", "https:"].includes(new URL(base).protocol)) return "模型地址无效";
  if (base.replace(/\/+$/, "") === DEEPSEEK_BASE && !config.hasKey) return "尚未填写 DeepSeek 密钥";
  return "";
}

export function isLocalUrl(base) {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname);
  } catch {
    return false;
  }
}

// Visibility only affects optional monitoring. Job tracking runs separately.
export function visiblePoll(task, delay, page = document) {
  let timer;
  let pending;
  function run() {
    clearTimeout(timer);
    if (pending) return pending;
    pending = task()
      .then((repeat) => {
        if (repeat !== false && !page.hidden) timer = setTimeout(run, delay);
      })
      .catch(() => {
        // A failed cycle must not kill the monitor: retry after the same delay.
        if (!page.hidden) timer = setTimeout(run, delay);
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }
  page.addEventListener("visibilitychange", () => {
    if (page.hidden) clearTimeout(timer);
    else run();
  });
  return run;
}
