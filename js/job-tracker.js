// Job polling supervision. Storage or transport failures must never stop the
// loop or silently drop a job id; only a confirmed server-side miss clears it.

export function classifyPollError(error) {
  const status = Number(error?.status) || 0;
  const message = String(error?.message || error || "");
  if (error?.code === "not_found") return "not_found";
  if (/找不到指定任务|任务不存在|not\s*found|no such/i.test(message)) {
    return "not_found";
  }
  if (
    error?.offline ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /Failed to fetch|NetworkError|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|暂未连接|网络连接|超时/i.test(
      message,
    )
  ) {
    return "offline";
  }
  return "unknown";
}

export function markSyncOk(node) {
  delete node.queued;
  delete node.syncFail;
  delete node.syncUnknown;
  delete node.miss;
}

// Unknown is a first-class state: keep the job id, never resubmit on our own.
export function markSyncUnknown(node, reason) {
  // A valid response with no matching job ends the offline retry streak.
  delete node.syncFail;
  node.syncUnknown = true;
  delete node.pct;
  node.msg = "状态未知 · " + (reason || "暂时无法确认任务状态");
  return { drop: false, kind: "unknown" };
}

// Only an authoritative answer from the owning service clears a job id.
export function markSyncGone(node) {
  delete node.job;
  delete node.pct;
  delete node.queued;
  delete node.syncFail;
  delete node.syncUnknown;
  delete node.miss;
  node.jobLost = true;
  node.msg = "任务在服务端已不存在 · 请查看生成历史";
  return { drop: true, kind: "gone" };
}

export function markSyncError(node, error) {
  const kind = classifyPollError(error);
  if (kind === "offline") {
    node.syncFail = (node.syncFail || 0) + 1;
    node.msg = `服务暂时不可用 · 第 ${node.syncFail} 次重试中`;
    return { drop: false, kind };
  }
  if (kind === "not_found") {
    return markSyncUnknown(node, "服务未返回此任务，可能被清理或路由不可用");
  }
  return markSyncUnknown(node, `同步失败：${error?.message || error}`);
}

// One completion notice per job id, even if several boards are open.
export function claimNotice(seen, jobId) {
  if (!jobId) return true;
  if (seen.has(jobId)) return false;
  seen.add(jobId);
  return true;
}

// Studio stops the active worker, not a named job. Two queue snapshots taken
// together must not both dispatch a stop after the worker changes hands.
export function createCancellationGuard() {
  const pending = new Map();
  const keyOf = (adapter, job) => adapter.id + ":" + job;
  return {
    async cancel(adapter, node, context) {
      const job = node.job;
      const key = keyOf(adapter, job);
      if (!job || pending.has(key)) return;
      const request = { sent: false };
      pending.set(key, request);
      try {
        const response = await adapter.cancel(node, context);
        request.sent = response !== undefined && node.job === job;
      } finally {
        if (!request.sent) pending.delete(key);
      }
    },
    async poll(adapter, node, context) {
      const key = keyOf(adapter, node.job);
      const request = pending.get(key);
      // An in-flight poll started before the stop cannot confirm it is safe
      // to retry. Wait for a fresh response or a definitive terminal state.
      const sent = request?.sent;
      const result = await adapter.poll(node, context);
      const terminal = result.status === "done" || result.status === "error" || result.confirmed;
      const current = pending.get(key);
      if (current?.sent && (terminal || (sent && result.status === "running" && current === request))) {
        pending.delete(key);
      }
      return result;
    },
    forget(adapter, job) {
      const key = keyOf(adapter, job);
      if (pending.get(key)?.sent) pending.delete(key);
    },
  };
}

/**
 * @param {{
 *   getBoards: () => any[],
 *   poll: (node: any, board: any) => Promise<void>,
 *   persist?: () => boolean,
 *   onNode?: (board: any, node: any) => void,
 *   schedule?: (fn: () => void, ms: number) => any,
 *   cancel?: (handle: any) => void,
 *   interval?: number,
 * }} options
 */
export function createJobLoop({
  getBoards,
  poll,
  persist = () => true,
  onNode = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (handle) => clearTimeout(handle),
  interval = 1100,
}) {
  let started = false;
  let stopped = false;
  let running = false;
  let scheduled;
  let dirty = false;
  let retry = false;
  const nextLookup = new WeakMap();

  // BoardArchive serializes every board. Batch progress updates, but persist
  // task identity changes before the next request can block or the page closes.
  function flush() {
    if (!dirty) return;
    dirty = false;
    try {
      retry = persist() === false;
    } catch {
      retry = true;
    }
  }

  async function tick() {
    if (running || stopped) return;
    running = true;
    // Retry on the next tick even when the final task has disappeared.
    dirty = retry;
    scheduled = undefined;
    try {
      for (const board of getBoards()) {
        for (const node of board.nodes) {
          if (node.busy || (!node.job && !node.submissionId)) continue;
          if (!node.job && node.submissionId) {
            const last = nextLookup.get(node);
            if (last?.id === node.submissionId && last.time > Date.now()) continue;
            nextLookup.set(node, { id: node.submissionId, time: Date.now() + 10000 });
          }
          const { job, submissionId, msg, pct, queued, syncUnknown, syncFail } = node;
          try {
            await poll(node, board);
          } catch (error) {
            if (job === node.job && submissionId === node.submissionId) markSyncError(node, error);
          }
          if (stopped) return;
          const transition = node.job !== job || node.submissionId !== submissionId;
          if (!transition && node.msg === msg && node.pct === pct &&
              node.queued === queued && node.syncUnknown === syncUnknown && node.syncFail === syncFail) continue;
          dirty = true;
          try {
            onNode(board, node);
          } catch {}
          if (transition) flush();
        }
      }
    } finally {
      if (!stopped) flush();
      running = false;
      if (!stopped) scheduled = schedule(tick, interval);
    }
  }

  return {
    tick,
    start() {
      if (started) return;
      started = true;
      tick();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (scheduled !== undefined) cancel(scheduled);
      scheduled = undefined;
      dirty ||= retry;
      flush();
    },
  };
}
