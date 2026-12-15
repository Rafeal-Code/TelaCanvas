// The only generation path shared by Studio, Mie and SeedVR2. Preflight and
// staging may fail freely; persist the recovery token at the actual POST boundary.
export const pendingMessage = "提交结果待确认 · 请先核对队列，避免重复生成";

export function startSubmission(node, payload, persist, send, token = crypto.randomUUID()) {
  if (node.job || node.submissionId) throw Error("请先核对上次任务");
  const previous = { ...node };
  Object.assign(node, {
    submissionId: token, last: structuredClone(payload), started: Date.now(),
    completed: false, msg: pendingMessage,
  });
  delete node.cancelled;
  delete node.queued;
  delete node.failed;
  delete node.jobLost;
  delete node.audit;
  delete node.pct;
  let saved = false;
  try {
    saved = persist();
  } finally {
    if (!saved) {
      for (const key of Object.keys(node)) if (!(key in previous)) delete node[key];
      Object.assign(node, previous);
    }
  }
  if (!saved) throw Error("未能保存任务标记，未提交 · 请先保存画布");
  return send(token);
}

export function acceptSubmission(node, job, current = null) {
  if (typeof job?.id !== "string" || !/^[\w-]{1,256}$/.test(job.id)) {
    throw Error(pendingMessage);
  }
  delete node.syncUnknown;
  delete node.syncFail;
  delete node.submissionId;
  node.job = job.id;
  node.current = current;
  node.review = false;
  node.msg = "已提交";
}

export async function recoverSubmission(node, api) {
  const token = node.submissionId;
  if (!token || node.busy || node.job) return;
  node.msg = pendingMessage;
  if (typeof token !== "string" || !/^[0-9a-f-]{36}$/.test(token)) return;
  let receipt;
  try {
    receipt = await api("/jobs/receipts/" + token);
  } catch {
    if (node.submissionId === token) node.msg = "无法核对提交 · 画布服务恢复后会继续查询";
    return;
  }
  if (node.submissionId !== token || node.job) return; // User stopped tracking while querying.
  if (receipt?.state === "accepted") {
    acceptSubmission(node, receipt.job, ["mie", "hd"].includes(node.k) ? receipt.job : null);
  } else if (receipt?.state === "rejected") {
    delete node.submissionId;
    node.failed = node.msg = "提交未通过 · 请核对生成参数和服务设置";
  }
}
