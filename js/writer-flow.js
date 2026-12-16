// Pure state machine for the two-step prompt writer (expand → structure → apply).
// Kept DOM-free so the chained flow can be unit tested.

export const WRITER_STEPS = Object.freeze(["expand", "structure"]);

export function initialWriterFlow({ step = "expand", draft = "", applied = "" } = {}) {
  return { step, draft, applied, phase: applied ? "applied" : "idle", notice: "" };
}

export function writerBusy(state) {
  return state.phase === "expanding" || state.phase === "structuring";
}

export function writerDirty(state) {
  return state.draft.trim() !== state.applied.trim();
}

export function writerCanChain(state) {
  return state.step === "expand" && state.phase === "expanded";
}

export function writerCanApply(state) {
  return Boolean(state.draft.trim()) && !writerBusy(state);
}

export function writerEvent(state, event = {}) {
  switch (event.type) {
    case "tab":
      return WRITER_STEPS.includes(event.step) ? { ...state, step: event.step } : state;
    case "edit":
      return {
        ...state,
        draft: String(event.draft ?? ""),
        phase: state.phase === "applied" || state.phase === "structured" ? "expanded" : state.phase,
      };
    case "expand-start":
      return { ...state, phase: "expanding", notice: "" };
    case "expand-done":
      return { ...state, draft: String(event.draft ?? ""), phase: "expanded", notice: event.notice || "" };
    case "expand-fail":
      return { ...state, phase: "idle", notice: String(event.notice || "扩写失败") };
    case "structure-start":
      return { ...state, phase: "structuring", notice: "" };
    case "structure-done":
      return { ...state, draft: String(event.draft ?? ""), phase: "structured", notice: event.notice || "" };
    case "structure-fail":
      return { ...state, phase: "expanded", notice: String(event.notice || "结构化失败") };
    case "chain":
      return writerCanChain(state) ? { ...state, step: "structure" } : state;
    case "apply":
      return writerCanApply(state) ? { ...state, applied: state.draft.trim(), phase: "applied" } : state;
    case "reset":
      return initialWriterFlow({ step: event.step || state.step, draft: event.draft || "" });
    default:
      return state;
  }
}
