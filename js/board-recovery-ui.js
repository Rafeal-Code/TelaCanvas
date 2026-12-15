// Canvas storage recovery UI (Agent D, M1-001).
// Contract: mountRecoveryUI({ container, state, callbacks }) -> { update, destroy, el }.
// The host owns the container (#tela-recovery) and drives it with state snapshots.
// This module only renders inside that container, injects its own scoped <style>
// once, reads no storage and performs no network I/O.

const STYLE_ID = "tela-recovery-style";
const HOST_CLASS = "tela-recovery-host";

const TITLE_FALLBACK = "画布暂时无法读取";
const MESSAGE_DEFAULT =
  "检测到本地画布数据异常。原始数据已保留，你可以先导出备份，或在临时画布中继续工作。";
const MESSAGE_READ_FAILED =
  "暂时无法访问本地存储，画布数据尚未读取。请先检查浏览器的站点数据权限；你仍可以在临时画布中继续工作。";
const READ_FAILED_NOTE = "暂时无法访问本地存储，未能取得原始字符串。";
const REASON_READ_FAILED =
  "本地存储暂时不可访问，未能取得原始字符串，因此无法导出。";
const REASON_NO_RAW = "未能取得原始字符串，因此无法导出备份。";
const REASON_BLOCKED = "当前不可导出原始数据。";
const TEMP_BANNER_TEXT = "临时画布 · 未写入原存档";
const WARN_TEMP = "重新读取会丢失临时画布中未导出的修改。";
const WARN_BLOCKED = "重新读取会丢失尚未写入存档的改动。";
const NOTICE_EXPORT =
  "已请求导出原始数据。文件是否写入磁盘，请在浏览器下载列表中确认。";
const NOTICE_FAILED = "操作未完成，请重试。";
const NOTICE_RELOADING = "正在重新读取…";
const HINT_COLLAPSE = "按 Esc 收起面板";

const STYLE = `
.${HOST_CLASS} {
  position: fixed;
  inset: 0;
  z-index: 30;
  pointer-events: none;
}
.${HOST_CLASS}[hidden],
.${HOST_CLASS} [hidden] {
  display: none !important;
}
.${HOST_CLASS} .tr-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.${HOST_CLASS} .tr-panel {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: min(560px, calc(100vw - 32px));
  max-height: min(86vh, 680px);
  overflow: auto;
  box-sizing: border-box;
  padding: 24px 26px;
  border: 1px solid var(--edge);
  border-radius: 16px;
  background: var(--sheet);
  color: var(--ink);
  box-shadow: 0 14px 46px color-mix(in srgb, #000 16%, transparent);
  pointer-events: auto;
  line-height: 1.6;
  text-align: start;
}
.${HOST_CLASS} .tr-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.${HOST_CLASS} h2 {
  margin: 0;
  font-size: 1.06em;
  font-weight: 600;
  letter-spacing: 0.01em;
}
.${HOST_CLASS} .tr-code {
  margin-left: auto;
  color: var(--mut);
  font-size: 0.72em;
  font-weight: 400;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
}
.${HOST_CLASS} .tr-message,
.${HOST_CLASS} .tr-note,
.${HOST_CLASS} .tr-reason {
  margin: 12px 0 0;
  color: var(--mut);
  font-size: 0.92em;
  line-height: 1.7;
}
.${HOST_CLASS} .tr-note {
  margin-top: 8px;
  font-size: 0.82em;
}
.${HOST_CLASS} .tr-reason {
  margin-top: 12px;
  padding: 8px 10px;
  border-left: 2px solid var(--edge);
  font-size: 0.82em;
  line-height: 1.6;
}
.${HOST_CLASS} .tr-attempts {
  margin: 10px 0 0;
  color: var(--mut);
  font-size: 0.82em;
}
.${HOST_CLASS} .tr-detail {
  margin: 12px 0 0;
  color: var(--mut);
  font-size: 0.8em;
  line-height: 1.6;
}
.${HOST_CLASS} .tr-detail summary {
  cursor: pointer;
  color: var(--mut);
}
.${HOST_CLASS} .tr-detailText {
  margin: 6px 0 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.${HOST_CLASS} .tr-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 20px;
}
.${HOST_CLASS} .tr-action {
  min-height: 40px;
  padding: 9px 14px;
  font-size: 0.92em;
  white-space: nowrap;
}
.${HOST_CLASS} .tr-action.dark:disabled {
  border-color: var(--edge);
  opacity: 0.45;
  cursor: not-allowed;
}
.${HOST_CLASS} button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.${HOST_CLASS} .tr-link {
  padding: 9px 10px;
  color: var(--mut);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.${HOST_CLASS} .tr-link:hover {
  color: var(--ink);
}
.${HOST_CLASS} .tr-notice {
  min-height: 1.2em;
  margin: 10px 0 0;
  color: var(--key);
  font-size: 0.8em;
  line-height: 1.5;
}
.${HOST_CLASS} .tr-hint {
  margin: 12px 0 0;
  color: var(--mut);
  font-size: 0.76em;
}
.${HOST_CLASS} .tr-warn {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--edge);
  font-size: 0.82em;
  line-height: 1.6;
}
.${HOST_CLASS} .tr-warnText {
  margin: 0;
  color: var(--mut);
}
.${HOST_CLASS} .tr-warnActions {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.${HOST_CLASS} .tr-warnActions button {
  min-height: 32px;
  padding: 5px 10px;
  border: 1px solid var(--edge);
  border-radius: 8px;
  font-size: 0.95em;
  white-space: nowrap;
}
.${HOST_CLASS} .tr-warnActions button:last-child {
  color: var(--mut);
}
.${HOST_CLASS} .tr-stack {
  position: absolute;
  top: 78px;
  left: 22px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: max-content;
  max-width: min(340px, calc(100vw - 44px));
  pointer-events: none;
}
.${HOST_CLASS} .tr-banner,
.${HOST_CLASS} .tr-chip {
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--sheet);
  color: var(--ink);
  box-shadow: 0 3px 14px color-mix(in srgb, #000 6%, transparent);
  pointer-events: auto;
}
.${HOST_CLASS} .tr-banner {
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.5;
}
.${HOST_CLASS} .tr-bannerRow {
  display: flex;
  align-items: center;
  gap: 8px;
}
.${HOST_CLASS} .tr-bannerReload {
  margin-left: auto;
  min-height: 26px;
  padding: 3px 7px;
  border-radius: 7px;
  color: var(--key);
  font-size: 12px;
  white-space: nowrap;
}
.${HOST_CLASS} .tr-bannerNotice {
  margin: 0;
  color: var(--mut);
  font-size: 12px;
  line-height: 1.5;
}
.${HOST_CLASS} .tr-bannerAttempts {
  margin: 4px 0 0;
  color: var(--mut);
  font-size: 12px;
  line-height: 1.5;
}
.${HOST_CLASS} .tr-banner .tr-warn {
  margin-top: 6px;
  padding-top: 8px;
  font-size: 12px;
}
.${HOST_CLASS} .tr-banner .tr-warnActions button {
  font-size: 12px;
}
.${HOST_CLASS} .tr-chip {
  width: max-content;
  max-width: 100%;
  padding: 2px;
  border-radius: 10px;
}
.${HOST_CLASS} .tr-chipButton {
  min-height: 30px;
  padding: 5px 9px;
  border-radius: 8px;
  color: var(--ink);
  font-size: 12px;
  white-space: nowrap;
}
.${HOST_CLASS} button:focus-visible,
.${HOST_CLASS} summary:focus-visible,
.${HOST_CLASS} .tr-panel:focus-visible,
.${HOST_CLASS} .tr-banner:focus-visible {
  outline: 2px solid var(--key);
  outline-offset: 2px;
}
@media (max-width: 760px) {
  .${HOST_CLASS} .tr-panel {
    width: calc(100vw - 24px);
    padding: 20px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .${HOST_CLASS} *,
  .${HOST_CLASS} *::before,
  .${HOST_CLASS} *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}
`;

const DEFAULT_STATE = {
  status: "EMPTY",
  protected: false,
  saveState: "saved",
  title: "",
  message: "",
  detail: "",
  rawBytes: 0,
  attempts: 0,
  tempBoards: 0,
  canRetryRead: false,
  canExportRaw: false,
  canStartTempCanvas: false,
};

let active = null;

/**
 * Mount the recovery UI inside an app-owned container.
 * state fields and callbacks are defined by m1-001/CONTRACT.md §3.2/§3.3.
 * @param {{ container?: HTMLElement, state?: any, callbacks?: any }} [options]
 */
export function mountRecoveryUI({ container, state: initialState, callbacks } = {}) {
  if (!container || container.nodeType !== 1) {
    throw new TypeError("mountRecoveryUI 需要有效的 container 元素");
  }
  if (active) active.destroy();
  const doc = document;
  ensureStyle();
  container.classList.add(HOST_CLASS);

  const controller = new AbortController();
  const { signal } = controller;
  const state = { ...DEFAULT_STATE, ...(initialState || {}) };
  const cb = callbacks || {};
  let collapsed = false;
  let warningScope = null;
  let notice = "";
  let noticeError = false;
  let busy = false;
  let destroyed = false;

  const el = (tag, attrs = {}, children = []) => {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === "text") node.textContent = value;
      else if (key === "hidden") node.hidden = Boolean(value);
      else node.setAttribute(key, value);
    }
    for (const child of children) node.append(child);
    return node;
  };

  const button = (text, extra = "") => {
    const node = el("button", {
      type: "button",
      text,
      class: `tr-action ${extra}`.trim(),
    });
    return node;
  };

  // ---- Panel ----
  const titleEl = el("h2", { id: "tela-recovery-title" });
  const codeEl = el("span", { class: "tr-code", hidden: true });
  const messageEl = el("p", {
    class: "tr-message",
    id: "tela-recovery-message",
  });
  const readFailedNote = el("p", { class: "tr-note", hidden: true });
  const detailText = el("p", { class: "tr-detailText" });
  const detailEl = el("details", { class: "tr-detail", hidden: true }, [
    el("summary", { text: "技术细节" }),
    detailText,
  ]);
  const attemptsEl = el("p", { class: "tr-attempts", hidden: true });
  const exportBtn = button("导出原始数据", "dark");
  exportBtn.dataset.recoveryAction = "export";
  const tempBtn = button("打开临时画布");
  tempBtn.dataset.recoveryAction = "temp";
  const retryBtn = button("重新读取", "tr-link");
  retryBtn.dataset.recoveryAction = "retry-panel";
  const reasonEl = el("p", {
    class: "tr-reason",
    id: "tela-recovery-reason",
    hidden: true,
  });
  const noticeEl = el("p", {
    class: "tr-notice",
    role: "status",
    "aria-live": "polite",
  });
  const panelWarn = makeWarning("panel");
  const hintEl = el("p", { class: "tr-hint", text: HINT_COLLAPSE });
  const panel = el(
    "div",
    {
      class: "tr-panel",
      role: "alertdialog",
      "aria-live": "polite",
      "aria-labelledby": "tela-recovery-title",
      "aria-describedby": "tela-recovery-message",
      tabindex: "-1",
    },
    [
      el("div", { class: "tr-head" }, [titleEl, codeEl]),
      messageEl,
      readFailedNote,
      detailEl,
      attemptsEl,
      el("div", { class: "tr-actions" }, [exportBtn, tempBtn, retryBtn]),
      reasonEl,
      panelWarn.node,
      noticeEl,
      hintEl,
    ],
  );

  // ---- Persistent temp-canvas strip ----
  const bannerReload = button("重新读取", "tr-bannerReload");
  bannerReload.dataset.recoveryAction = "retry-banner";
  const bannerTextEl = el("span", {
    class: "tr-bannerText",
    text: TEMP_BANNER_TEXT,
  });
  const bannerAttempts = el("p", {
    class: "tr-bannerAttempts",
    hidden: true,
  });
  const bannerNotice = el("p", {
    class: "tr-bannerNotice",
    role: "status",
    "aria-live": "polite",
  });
  const bannerWarn = makeWarning("banner");
  const banner = el(
    "div",
    {
      class: "tr-banner",
      role: "group",
      "aria-label": "临时画布状态",
      tabindex: "-1",
      hidden: true,
    },
    [
      el("div", { class: "tr-bannerRow" }, [bannerTextEl, bannerReload]),
      bannerAttempts,
      bannerWarn.node,
      bannerNotice,
    ],
  );

  // ---- Collapsed reopen chip ----
  const chipButton = button("画布暂时无法读取 · 恢复选项", "tr-chipButton");
  chipButton.dataset.recoveryAction = "reopen";
  const chip = el("div", { class: "tr-chip", hidden: true }, [chipButton]);

  const stack = el("div", { class: "tr-stack" }, [banner, chip]);
  const layer = el("div", { class: "tr-layer" }, [panel, stack]);
  container.replaceChildren(layer);
  container.hidden = true;

  function makeWarning(scope) {
    const cancel = button("取消", "tr-warnButton");
    cancel.dataset.recoveryAction = `retry-cancel:${scope}`;
    const confirm = button("仍要重新读取", "tr-warnButton");
    confirm.dataset.recoveryAction = `retry-confirm:${scope}`;
    const text = el("p", { class: "tr-warnText", text: WARN_TEMP });
    const node = el("div", { class: "tr-warn", role: "alert", hidden: true }, [
      text,
      el("div", { class: "tr-warnActions" }, [confirm, cancel]),
    ]);
    return { node, text, confirm, cancel };
  }

  const warningFor = { panel: panelWarn, banner: bannerWarn };

  function ensureStyle() {
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLE;
    doc.head.append(style);
  }

  const normalizeStatus = (status) => {
    const raw = typeof status === "string" ? status.trim().toUpperCase() : "";
    return /^[A-Z][A-Z0-9_]{1,40}$/.test(raw) ? raw : "";
  };

  const hasRaw = () => Number(state.rawBytes) > 0;
  const exportReady = () => Boolean(state.canExportRaw) && hasRaw();
  const isTemp = () => state.saveState === "temp";
  const hasTempNotice = () => isTemp() || (state.protected && Number(state.tempBoards) > 0);
  const hasUnsaved = () => Number(state.attempts) > 0 || isTemp();
  const showPanel = () => Boolean(state.protected) && !collapsed;
  const showChip = () => Boolean(state.protected) && collapsed;
  const showBanner = () => hasTempNotice();

  function setNotice(text, isError = false) {
    notice = text;
    noticeError = isError;
  }

  function sanitizeDetail(detail) {
    const text = String(detail ?? "").trim();
    if (!text) return "";
    const first = text.split(/\r?\n/)[0].trim();
    if (!first) return "";
    if (/^[{\[]/.test(first)) return "原始数据内容已省略。";
    return first.length > 180 ? `${first.slice(0, 180)}…` : first;
  }

  function warningText() {
    return isTemp() ? WARN_TEMP : WARN_BLOCKED;
  }

  function focusPanel() {
    if (container.hidden || panel.hidden) return;
    const target = !exportBtn.disabled
      ? exportBtn
      : !tempBtn.disabled
        ? tempBtn
        : !retryBtn.disabled
          ? retryBtn
          : panel;
    target.focus({ preventScroll: true });
  }

  function render() {
    if (destroyed) return;
    const status = normalizeStatus(state.status);
    const readFailed = status === "READ_FAILED";
    const title = String(state.title || "").trim() || TITLE_FALLBACK;
    const message =
      String(state.message || "").trim() ||
      (readFailed ? MESSAGE_READ_FAILED : MESSAGE_DEFAULT);
    const available = hasRaw();
    const canExport = exportReady();
    const attempts = Math.max(0, Number(state.attempts) || 0);
    const tempBoards = Math.max(0, Number(state.tempBoards) || 0);

    container.hidden = !(state.protected || showBanner());

    panel.hidden = !showPanel();
    chip.hidden = !showChip();
    banner.hidden = !showBanner();

    titleEl.textContent = title;
    codeEl.textContent = status ? `错误代码 ${status}` : "";    codeEl.hidden = !status;
    messageEl.textContent = message;
    readFailedNote.hidden = !(readFailed && !message.includes("本地存储"));
    readFailedNote.textContent = READ_FAILED_NOTE;
    const detail = sanitizeDetail(state.detail);
    detailEl.hidden = !detail;
    detailText.textContent = detail;
    attemptsEl.hidden = attempts === 0;
    attemptsEl.textContent = `有 ${attempts} 次改动尚未写入存档。`;

    exportBtn.disabled = !canExport;
    tempBtn.disabled = !state.canStartTempCanvas;
    retryBtn.disabled = !state.canRetryRead;
    bannerReload.disabled = !state.canRetryRead;

    reasonEl.hidden = canExport;
    reasonEl.textContent = readFailed
      ? REASON_READ_FAILED
      : available
        ? REASON_BLOCKED
        : REASON_NO_RAW;
    if (canExport) exportBtn.removeAttribute("aria-describedby");
    else exportBtn.setAttribute("aria-describedby", "tela-recovery-reason");

    noticeEl.textContent = notice;
    noticeEl.classList.toggle("bad", noticeError);
    bannerNotice.textContent = notice;
    bannerNotice.classList.toggle("bad", noticeError);
    panel.setAttribute("aria-busy", String(busy));
    banner.setAttribute("aria-busy", String(busy));

    bannerAttempts.hidden = attempts === 0;
    bannerAttempts.textContent = `有 ${attempts} 次改动尚未写入存档。`;
    bannerTextEl.textContent = TEMP_BANNER_TEXT;
    banner.setAttribute(
      "aria-label",
      tempBoards > 1 ? `临时画布状态，共 ${tempBoards} 个临时画布` : "临时画布状态",
    );

    for (const [scope, warning] of Object.entries(warningFor)) {
      const visible = warningScope === scope && hasUnsaved();
      warning.node.hidden = !visible;
      warning.text.textContent = warningText();
    }
  }

  function focusWarning(scope) {
    warningFor[scope].cancel.focus({ preventScroll: true });
  }

  function collapse() {
    if (!state.protected || collapsed) return;
    collapsed = true;
    warningScope = null;
    render();
    chipButton.focus({ preventScroll: true });
  }

  function reopen() {
    if (!state.protected) return;
    collapsed = false;
    warningScope = null;
    render();
    focusPanel();
  }

  async function runAction(kind) {
    if (busy || destroyed) return;
    const handler =
      kind === "export"
        ? cb.onExportRaw
        : kind === "temp"
          ? cb.onStartTempCanvas
          : cb.onRetryRead;
    if (typeof handler !== "function") {
      setNotice(NOTICE_FAILED, true);
      render();
      return;
    }
    busy = true;
    warningScope = null;
    if (kind === "retry") setNotice(NOTICE_RELOADING);
    else setNotice("");
    render();
    try {
      const result = handler();
      if (result && typeof result.then === "function") await result;
      if (kind === "export") setNotice(NOTICE_EXPORT);
      if (kind === "retry") setNotice("");
    } catch {
      setNotice(NOTICE_FAILED, true);
    } finally {
      busy = false;
      render();
      if (kind === "retry" && state.protected) focusPanel();
    }
  }

  function requestRetry(scope) {
    if (busy || !state.canRetryRead) return;
    if (hasUnsaved()) {
      warningScope = scope;
      setNotice("");
      render();
      focusWarning(scope);
      return;
    }
    runAction("retry");
  }

  function act(action) {
    if (busy) return;
    if (action === "export") return runAction("export");
    if (action === "temp") return runAction("temp");
    if (action === "retry-panel") return requestRetry("panel");
    if (action === "retry-banner") return requestRetry("banner");
    if (action === "reopen") return reopen();
    if (action.startsWith("retry-confirm:")) {
      const scope = action.split(":")[1];
      if (warningScope !== scope) return;
      warningScope = null;
      return runAction("retry");
    }
    if (action.startsWith("retry-cancel:")) {
      const scope = action.split(":")[1];
      if (warningScope !== scope) return;
      warningScope = null;
      render();
      const target = scope === "panel" ? retryBtn : bannerReload;
      target.focus({ preventScroll: true });
    }
  }

  // Single delegated listener per surface; update() never adds listeners.
  for (const root of [panel, banner, chip]) {
    root.addEventListener(
      "click",
      (event) => {
        const action = event.target.closest("[data-recovery-action]")?.dataset
          .recoveryAction;
        if (action) act(action);
      },
      { signal },
    );
  }

  doc.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      if (warningScope) {
        event.preventDefault();
        const scope = warningScope;
        warningScope = null;
        render();
        const target = scope === "panel" ? retryBtn : bannerReload;
        target.focus({ preventScroll: true });
        return;
      }
      if (showPanel() && panel.contains(doc.activeElement)) {
        event.preventDefault();
        collapse();
      }
    },
    { signal },
  );

  window.addEventListener(
    "beforeunload",
    (event) => {
      if (!hasUnsaved()) return;
      event.preventDefault();
      event.returnValue = "";
    },
    { signal },
  );

  function update(nextState) {
    if (destroyed) return;
    const previous = state.tempBoards;
    if (nextState && typeof nextState === "object") Object.assign(state, nextState);
    notice = "";
    noticeError = false;
    if (!state.protected) collapsed = false;
    if (!hasUnsaved()) warningScope = null;
    if (warningScope === "panel" && (!state.protected || collapsed)) warningScope = null;
    if (warningScope === "banner" && !hasTempNotice()) warningScope = null;
    if (
      state.protected &&
      Number(state.tempBoards) > Number(previous) &&
      Number(previous) === 0
    ) {
      // First temp canvas created while protected: get the panel out of the way.
      collapsed = true;
      warningScope = null;
      render();
      banner.focus({ preventScroll: true });
      return;
    }
    const wasPanelVisible = !panel.hidden;
    render();
    if (showPanel() && !wasPanelVisible) focusPanel();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    controller.abort();
    if (active === api) active = null;
    container.replaceChildren();
    container.hidden = true;
    container.classList.remove(HOST_CLASS);
  }

  const api = { update, destroy, el: container };
  active = api;

  render();
  if (showPanel()) focusPanel();
  return api;
}
