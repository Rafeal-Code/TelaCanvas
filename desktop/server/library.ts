// The asset library browser: read-only listing of a folder the user added as a library root.
// Folders first, then media files, both in natural order (clip2 before clip10).

import { readdirSync, statSync, type Dirent, type Stats } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LibraryEntry, RpcResult } from '../core/contract';
import { RPC } from '../core/contract';
import { mediaKindFromPath } from '../core/media';
import { insideDir, isAbsPath } from './fsx';
import type { MediaAllowlist } from './media';
import { badRequest, notFound } from './rpc';

export const LIBRARY_CAP = 800;
const HIDDEN = /^[.$]/;

type LibraryListResult = RpcResult[(typeof RPC)['libraryList']];

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name);

export interface LibraryDeps {
  allowlist: MediaAllowlist;
}

export function listLibrary(params: Record<string, unknown>, deps: LibraryDeps): LibraryListResult {
  const root = params.root;
  if (typeof root !== 'string' || !isAbsPath(root)) throw badRequest('素材库路径应该是完整的绝对路径');
  const rootDir = resolve(root);
  let rootSt: Stats;
  try {
    rootSt = statSync(rootDir);
  } catch {
    throw notFound('素材库目录不存在', rootDir);
  }
  if (!rootSt.isDirectory()) throw notFound('这个路径不是文件夹', rootDir);
  const sub = params.sub === undefined || params.sub === null ? '' : String(params.sub);
  const dir = sub ? resolve(rootDir, sub) : rootDir;
  if (!insideDir(rootDir, dir)) throw badRequest('不能浏览素材库以外的位置');
  let names: Dirent[];
  try {
    names = readdirSync(dir, { withFileTypes: true });
  } catch {
    throw notFound('这个文件夹读不了', dir);
  }
  const folders: Array<{ name: string; path: string }> = [];
  const items: LibraryEntry[] = [];
  for (const entry of names) {
    if (HIDDEN.test(entry.name)) continue;
    const full = join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        folders.push({ name: entry.name, path: full });
        continue;
      }
      const isFile = entry.isFile() || (entry.isSymbolicLink() && statSync(full).isFile());
      if (!isFile) continue;
      const kind = mediaKindFromPath(entry.name);
      if (!kind) continue;
      items.push({ path: full, name: entry.name, kind, bytes: statSync(full).size });
    } catch {
      /* a broken symlink or locked entry is simply not listed */
    }
  }
  folders.sort(byName);
  items.sort(byName);
  const truncated = items.length > LIBRARY_CAP;
  const visible = truncated ? items.slice(0, LIBRARY_CAP) : items;
  for (const item of visible) deps.allowlist.add(item.path);
  return { folders, items: visible, truncated };
}
