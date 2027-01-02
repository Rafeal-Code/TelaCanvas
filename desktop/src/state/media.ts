// Posters are made by the host on first use and cached here for the session.

import { useSyncExternalStore } from 'react';
import type { MediaRef } from '../../core/media';
import { RPC } from '../../core/contract';
import { getClient } from '../bridge';

const refs = new Map<string, MediaRef>();
let pending = new Set<string>();
export function resetPosters(){
  refs.clear();
  pending = new Set<string>();
  emit();
}

/** Drop a cached poster entry and ask the host for it again (re-registers allowlist on the host too). */
export function refreshPoster(path: string | null | undefined): void {
  if (!path || /^(data:|blob:|mock:)/.test(path)) return;
  const cur = refs.get(path);
  if (cur) refs.set(path, { ...cur, poster: undefined });
  pending.delete(path);
  ensurePoster(path);
  emit();
}
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** Make sure a poster exists for `path` (no-op when the ref already carries one). */
export function ensurePoster(path: string | null | undefined, known?: MediaRef): void {
  if (!path || /^(data:|blob:|mock:)/.test(path)) return;
  const have = refs.get(path);
  if (have?.poster || known?.poster) {
    if (!have && known) {
      refs.set(path, known);
      emit();
    }
    return;
  }
  if (!have && known) {
    refs.set(path, known);
    emit();
  }
  if (pending.has(path)) return;
  const batch = pending;
  batch.add(path);
  getClient()
    .call(RPC.mediaPoster, { path })
    .then((res) => {
      if(batch!==pending)return;
      batch.delete(path);
      if (res.ref) {
        refs.set(path, res.ref);
        emit();
      }
    })
    .catch(() => {
      batch.delete(path);
    });
}

export function rememberRefs(items: MediaRef[]): void {
  let changed = false;
  for (const item of items) {
    const have = refs.get(item.path);
    if (!have || (!have.poster && item.poster)) {
      refs.set(item.path, item);
      changed = true;
    }
  }
  if (changed) emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The best known MediaRef for a path (metadata + poster), refreshed when the host answers. */
export function useMediaRef(path: string | null | undefined, fallback?: MediaRef | null): MediaRef | null {
  return useSyncExternalStore(
    subscribe,
    () => (path ? (refs.get(path) ?? fallback ?? null) : (fallback ?? null)),
    () => (path ? (refs.get(path) ?? fallback ?? null) : (fallback ?? null)),
  );
}

/** Resolve a media path to something the page can load. */
export function useMediaSrc(path: string | null | undefined): string {
  return useSyncExternalStore(
    subscribe,
    () => (path ? getClient().mediaUrl(path) : ''),
    () => (path ? getClient().mediaUrl(path) : ''),
  );
}
