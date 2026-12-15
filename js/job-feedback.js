// Keep backend status separate from display copy. A cancelled job is terminal,
// but a connection outage or an unconfirmed receipt must keep its tracking ID.
const states = {
  checking: ["loader", "检查中"],
  pending: ["clock-3", "提交待确认"],
  submitted: ["send", "已提交"],
  queued: ["clock-3", "排队中"],
  running: ["activity", "生成中"],
  completed: ["circle-check", "已完成"],
  failed: ["circle-alert", "生成失败"],
  cancelled: ["ban", "已取消"],
  lost: ["file-question-mark", "任务记录不存在"],
  unknown: ["circle-help", "状态未知"],
  recovering: ["refresh-cw", "正在重连"],
  review: ["eye", "等待审核"],
  note: ["info", ""],
};

export function jobFeedback(node) {
  const message = String(node.msg || "");
  const display = (state, detail = message) => {
    const [icon, title] = states[state];
    if (detail === title) detail = "";
    if (title && detail.startsWith(title + " · ")) detail = detail.slice(title.length + 3);
    if (node.gate && !["completed", "review", "cancelled", "lost", "failed"].includes(state)) {
      detail = [detail, "完成后人工审核"].filter(Boolean).join(" · ");
    }
    return { state, icon, title, detail };
  };
  if (node.busy) return display("checking", message === "正在检查…" ? "" : message);
  if (node.submissionId) return display("pending", message.replace(/^提交结果待确认 · /, ""));
  if (node.job) {
    if (node.syncFail) return display("recovering");
    if (node.syncUnknown) return display("unknown");
    if (!message || message === "已提交") return display("submitted");
    // Mie and some Studio versions include the percentage in their phase text.
    const phase = Number.isFinite(node.pct)
      ? message.replace(/^\d+(?:\.\d+)?%\s*(?:·\s*)?/, "")
      : message;
    return display(node.queued ? "queued" : "running", phase);
  }
  if (node.review && message.startsWith("等待审核")) return display("review");
  if (node.jobLost && message.startsWith("任务在服务端已不存在")) {
    return display("lost", message.replace(/^任务在服务端已不存在 · /, ""));
  }
  if (node.cancelled && message.startsWith("已取消")) return display("cancelled");
  // Old saves collapsed a confirmed cancellation into this exact failure message.
  if (node.failed === "已取消" && message === "失败 · 已取消") return display("cancelled", "");
  if (node.failed && (!message || message === node.failed || message.startsWith("失败 · "))) {
    return display("failed", message.replace(/^失败 · /, "") || String(node.failed));
  }
  if (node.completed && message.startsWith("已完成")) return display("completed");
  return message || node.gate ? display("note") : null;
}
