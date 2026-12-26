// Keeping the canvas and the run list in step when events were missed:
// a finished run whose result is not on its node yet gets attached.

import type { RunRecord } from '../../core/contract';
import type { CanvasNode } from '../../core/graph';
import { useGraph } from './graph';
import { useRuns } from './runs';

const SETTLED = new Set<RunRecord['state']>(['done', 'failed', 'unknown', 'archive_failed']);

/**
 * A finished run needs attaching when none of its versions are on the node and it
 * came after the last run the node settled. An older run with no versions left was
 * removed there on purpose and stays removed.
 */
function needsAttach(node: CanvasNode, run: RunRecord, runs: Record<string, RunRecord>): boolean {
  if (run.state !== 'done' || !run.versions.length) return false;
  const versions = node.data.versions;
  if (versions.some((v) => v.runId === run.id)) return false;
  const settledId = node.data.runId;
  if (!settledId) return true;
  if (settledId === run.id) return false;
  const settled = runs[settledId];
  if (settled) return run.createdAt > settled.createdAt;
  // The settled run is no longer listed; a run started after the newest result can only be new.
  const newest = versions.reduce((m, v) => (v.createdAt > m ? v.createdAt : m), '');
  return run.createdAt > newest;
}

/**
 * Attach every finished-but-missing run to its node, oldest first. Runs whenever the
 * run list changes, so a result arrives exactly once whether it came by event, by a
 * refetch after a dropped connection, or was already there when the project opened.
 */
export function reconcileRuns(): void {
  if (!useGraph.getState().doc) return;
  const runs = useRuns.getState().runs;
  const missing = Object.values(runs)
    .filter((r) => r.state === 'done' && r.versions.length > 0)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  for (const run of missing) {
    const node = useGraph.getState().doc?.nodes.find((n) => n.id === run.nodeId);
    if (node && needsAttach(node, run, runs)) useGraph.getState().applyRunVersions(run.id, run.nodeId, run.versions, run.plan.inputSig);
  }
}

/** Ask the host for the whole run list again; attaching follows from the list changing. */
export async function refetchRuns(): Promise<void> {
  try {
    await useRuns.getState().refetch();
  } catch {
    /* the next reconnect or focus tries again */
  }
}

// One poller serves everyone waiting on a run, so a dropped event stream cannot hang a chain.
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollUsers = 0;

function startPolling(): void {
  pollUsers += 1;
  if (pollTimer === null) pollTimer = setInterval(() => void refetchRuns(), 12_000);
}

function stopPolling(): void {
  pollUsers = Math.max(0, pollUsers - 1);
  if (pollUsers === 0 && pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

/** Resolves once the run is settled (finished, failed, or needs attention), or with null if it vanished. */
export function waitForRun(runId: string): Promise<RunRecord | null> {
  return new Promise((resolve) => {
    const check = (): boolean => {
      const run = useRuns.getState().runs[runId];
      if (!run || SETTLED.has(run.state)) {
        resolve(run ?? null);
        return true;
      }
      return false;
    };
    if (check()) return;
    startPolling();
    const unsubscribe = useRuns.subscribe(() => {
      if (check()) {
        unsubscribe();
        stopPolling();
      }
    });
  });
}
