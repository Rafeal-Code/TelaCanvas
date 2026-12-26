// Run records by id, plus the run each node is currently showing.

import { create } from 'zustand';
import type { RunRecord } from '../../core/contract';
import { RPC } from '../../core/contract';
import { getClient } from '../bridge';

export interface RunsState {
  runs: Record<string, RunRecord>;
  /** Newest run per node (queued, running or the last finished one). */
  nodeRun: Record<string, string>;
  load(runs: RunRecord[]): void;
  upsert(run: RunRecord): void;
  remove(id: string): void;
  submit(plan: RunRecord['plan']): Promise<RunRecord>;
  refetch(): Promise<void>;
}

function isNewer(a: RunRecord | undefined, b: RunRecord): boolean {
  if (!a) return true;
  if (a.id === b.id) return true;
  return b.createdAt >= a.createdAt;
}

/** The newest run for each node. */
function newestPerNode(runs: Record<string, RunRecord>): Record<string, string> {
  const nodeRun: Record<string, string> = {};
  for (const r of Object.values(runs)) {
    if (!nodeRun[r.nodeId] || isNewer(runs[nodeRun[r.nodeId]], r)) nodeRun[r.nodeId] = r.id;
  }
  return nodeRun;
}

export const useRuns = create<RunsState>((set, get) => ({
  runs: {},
  nodeRun: {},

  load: (runs) => {
    const map: Record<string, RunRecord> = {};
    for (const r of runs) map[r.id] = r;
    set({ runs: map, nodeRun: newestPerNode(map) });
  },

  upsert: (run) => {
    const { runs, nodeRun } = get();
    // The submit response can arrive after a newer update on the event stream.
    if (runs[run.id]?.updatedAt > run.updatedAt) return;
    const currentId = nodeRun[run.nodeId];
    const current = currentId ? runs[currentId] : undefined;
    set({
      runs: { ...runs, [run.id]: run },
      nodeRun: isNewer(current, run) ? { ...nodeRun, [run.nodeId]: run.id } : nodeRun,
    });
  },

  remove: (id) => {
    const runs = { ...get().runs };
    if (!runs[id]) return;
    delete runs[id];
    set({ runs, nodeRun: newestPerNode(runs) });
  },

  submit: async (plan) => {
    const res = await getClient().call(RPC.runSubmit, { plan });
    get().upsert(res.run);
    return res.run;
  },

  refetch: async () => {
    const res = await getClient().call(RPC.runList, {});
    // Merge rather than replace: an event that arrived while the answer was in transit is the fresher one.
    const next = { ...get().runs };
    for (const r of res.runs) {
      const current = next[r.id];
      if (!current || r.updatedAt >= current.updatedAt) next[r.id] = r;
    }
    set({ runs: next, nodeRun: newestPerNode(next) });
  },
}));

/** The run a node should display, or null when it has never run. */
export function selectNodeRun(state: RunsState, nodeId: string): RunRecord | null {
  const id = state.nodeRun[nodeId];
  return id ? (state.runs[id] ?? null) : null;
}

// Selectors must return the same value while the store is unchanged, or React re-renders forever.

let listCache: { runs: Record<string, RunRecord>; list: RunRecord[] } | null = null;

export function selectRunList(state: RunsState): RunRecord[] {
  if (listCache?.runs === state.runs) return listCache.list;
  const list = Object.values(state.runs).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  listCache = { runs: state.runs, list };
  return list;
}

export function selectActiveCount(state: RunsState): number {
  return Object.values(state.runs).filter((r) => r.state === 'queued' || r.state === 'running').length;
}
