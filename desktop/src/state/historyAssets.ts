// Asset-level actions from the History tab: keep (= add to material library / favorites),
// delete (remove from run + node versions + disk when safe), or defer ("先不管").

import { RPC } from '../../core/contract';
import type { CanvasNode, Version } from '../../core/graph';
import type { MediaRef } from '../../core/media';
import { getClient } from '../bridge';
import { saveFavorites, toggleFavorite } from './favorites';
import { useGraph } from './graph';
import { useHost } from './host';
import { useRuns } from './runs';
import { useShell } from './shell';

export function toggleAssetKeep(media: MediaRef, label: string): Promise<void> {
  return toggleFavorite(media, label);
}

/** Explicit "保留": make sure the asset is in the material library (never accidentally toggles it off). */
export function keepAsset(media: MediaRef, label: string): Promise<void> {
  return saveFavorites([media], '未分类', false, label);
}

/** Explicit "取消保留": remove from the material library without touching canvas or run records. */
export function unkeepAsset(media: MediaRef): Promise<void> {
  const host = useHost.getState();
  const favs = host.settings?.favorites ?? [];
  const next = favs.filter((f) => f.path !== media.path);
  return host
    .saveSettings({ favorites: next })
    .then(() => undefined)
    .catch(() => undefined);
}

/**
 * Delete one generated asset everywhere:
 *  1. detach the version from every node (and from undo/redo snapshots, without creating an undo step of its own);
 *  2. flush the canvas save — and REFUSE to delete the file if the save did not land (e.g. conflict);
 *  3. ask the host to remove it from the run record, favorites and (only if inside project outputs & unreferenced) disk.
 * Undo after deleting can never resurrect a version whose file has already been removed from disk.
 */
export async function deleteHistoryAsset(runId: string, version: Version): Promise<{ fileDeleted: boolean }> {
  const run = useRuns.getState().runs[runId];
  if (run && (run.state === 'queued' || run.state === 'running')) throw new Error('这个任务还在进行中，暂时不能删除资产');

  const matches = (v: { id: string; runId?: string | null; media: { path: string } }) =>
    v.id === version.id || (v.runId === runId && v.media.path === version.media.path);

  const detachFrom = (nodes: CanvasNode[]): CanvasNode[] =>
    nodes.map((n) => {
      const list = n.data.versions;
      if (!list.length) return n;
      const rest = list.filter((v) => !matches(v));
      if (rest.length === list.length) return n;
      const activeVersionId = rest.some((v) => v.id === n.data.activeVersionId) ? n.data.activeVersionId : (rest[rest.length - 1]?.id ?? null);
      return { ...n, data: { ...n.data, versions: rest, activeVersionId } } as CanvasNode;
    });

  const g = useGraph.getState();
  if (g.doc) {
    g.mutate((s) => ({ edges: s.edges, nodes: detachFrom(s.nodes) }), { history: false });
    // Older undo snapshots may still point to this version; drop it there too so Ctrl+Z stays safe.
    useGraph.setState((s) => ({
      past: s.past.map((snap) => ({ ...snap, nodes: detachFrom(snap.nodes) })),
      future: s.future.map((snap) => ({ ...snap, nodes: detachFrom(snap.nodes) })),
    }));
    for (let i = 0; i < 2 && useGraph.getState().dirty; i++) {
      await useGraph.getState().saveNow().catch(() => undefined);
    }
    if (useGraph.getState().dirty || useGraph.getState().conflict) {
      throw new Error('画布还没有保存成功（可能存在版本冲突），文件没有删除。请先保存或处理画布冲突后再删除资产。');
    }
  }

  const shell = useShell.getState();
  if (shell.preview?.path === version.media.path) shell.set({ preview: null });

  const res = await getClient().call(RPC.runAssetDelete, { runId, versionId: version.id });
  useRuns.getState().upsert(res.run);

  const toast = useHost.getState().toast;
  if (res.fileDeleted) {
    toast(`已删除这个资产并清理本地文件${res.removedFavorite ? '（同时移出了素材库）' : ''}`, 'ok');
  } else if (res.fileKeptReason) {
    toast(res.fileKeptReason, 'info');
  } else {
    toast('已从这个资产所在的记录里移除', 'ok');
  }
  return { fileDeleted: res.fileDeleted };
}

// --- "先不管" memory (per browser, so choosing it clears the action buttons until asked for again) ---

const DEFER_KEY = 'tc-history-deferred-assets';

export function readDeferredAssets(): Set<string> {
  try {
    const raw = localStorage.getItem(DEFER_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(-1000) : []);
  } catch {
    return new Set();
  }
}

export function writeDeferredAssets(keys: Set<string>): void {
  try {
    localStorage.setItem(DEFER_KEY, JSON.stringify([...keys].slice(-1000)));
  } catch {
    /* storage full or unavailable: session state still works */
  }
}
