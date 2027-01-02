// Asset-level operations for the history panel.
// Kept in one self-contained module so the feature can be audited or removed without
// touching the run queue or the canvas document schema.

import { existsSync, unlinkSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { RunRecord } from '../core/contract';
import { nowIso, pathKey } from './fsx';
import type { RunStore } from './run-store';
import { conflict, notFound } from './rpc';

/** Case-insensitive containment (pathKey resolves and lowercases on every platform). */
function strictlyUnder(parent: string, child: string): boolean {
  const rootKey = pathKey(parent);
  const rootNorm = rootKey.endsWith('\\') || rootKey.endsWith('/') ? rootKey.slice(0, -1) : rootKey;
  const childKey = pathKey(child);
  return childKey !== rootNorm && childKey.startsWith(rootNorm + sep);
}

export interface DeleteAssetDeps {
  projectDir: string;
  runs: RunStore;
  docPaths: string[];
  favorites: Array<{ path: string; label: string; group: string }>;
  patchFavorites: (next: Array<{ path: string; label: string; group: string }>) => void;
}

export interface DeleteAssetOutcome {
  run: RunRecord;
  fileDeleted: boolean;
  fileKeptReason: string | null;
  removedFavorite: boolean;
}

/**
 * Remove one generated version from a run record and, when it is safe, from disk.
 * Safety rules:
 *  - a queued/running run is never touched;
 *  - the file is deleted ONLY inside `<project>/outputs/` (never an imported original elsewhere);
 *  - the file is deleted ONLY when no remaining version on the canvas, other run, or favorite still points to it.
 */
export function deleteRunAsset(deps: DeleteAssetDeps, runId: string, versionId: string): DeleteAssetOutcome {
  const run = deps.runs.get(runId);
  if (!run) throw notFound('找不到这条生成记录，可能已经被清理了');
  if (run.state === 'queued' || run.state === 'running') throw conflict('这个任务还在进行中，等它结束后再处理资产');
  const target = run.versions.find((v) => v.id === versionId);
  if (!target) {
    return { run, fileDeleted: false, fileKeptReason: null, removedFavorite: false };
  }

  const targetPath = target.media.path;
  const remainingVersions = run.versions.filter((v) => v.id !== versionId);
  const nextRun: RunRecord = { ...run, versions: remainingVersions, updatedAt: nowIso() };
  deps.runs.save(nextRun);

  const key = pathKey(targetPath);
  const hadFavorite = deps.favorites.some((f) => pathKey(f.path) === key);
  const nextFavorites = deps.favorites.filter((f) => pathKey(f.path) !== key);
  if (hadFavorite) deps.patchFavorites(nextFavorites);

  // Any remaining reference keeps the file alive (e.g. two versions downloaded once, or another node uses it as a source).
  const stillUsed = new Set<string>();
  for (const p of deps.docPaths) if (p) stillUsed.add(pathKey(p));
  for (const v of remainingVersions) stillUsed.add(pathKey(v.media.path));
  for (const r of deps.runs.listAll()) for (const v of r.versions) stillUsed.add(pathKey(v.media.path));
  for (const f of nextFavorites) stillUsed.add(pathKey(f.path));

  let fileDeleted = false;
  let fileKeptReason: string | null = null;
  if (stillUsed.has(key)) {
    fileKeptReason = '画布或素材库中还有地方在用它，已只从这条记录移除，文件保留未删';
  } else if (!strictlyUnder(join(deps.projectDir, 'outputs'), targetPath)) {
    fileKeptReason = '文件在工程 outputs 文件夹之外，为避免误删原文件只移除了记录';
  } else if (existsSync(targetPath)) {
    try {
      unlinkSync(targetPath);
      fileDeleted = true;
    } catch {
      fileKeptReason = '本地文件正被占用没能删掉，已先从记录移除，文件保留在磁盘上';
    }
  }

  return { run: nextRun, fileDeleted, fileKeptReason, removedFavorite: hadFavorite };
}
