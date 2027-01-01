// Theme mode ('dark' | 'light' | 'system') applied to <html data-theme>, .dark and color-scheme.

import { useSyncExternalStore } from 'react';
import type { ThemeMode } from '../../core/contract';
import { useHost } from '../state/host';

const STORAGE_KEY = 'tc-theme';
let mode: ThemeMode = readInitial();
const listeners = new Set<() => void>();
let mediaCleanup: (() => void) | null = null;

function readInitial(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light' || saved === 'system') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'dark';
}

export function isSystemDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveTheme(m: ThemeMode = mode): 'dark' | 'light' {
  return m === 'system' ? (isSystemDark() ? 'dark' : 'light') : m;
}

export function applyThemeDom(m: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const resolved = resolveTheme(m);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themeMode = m;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolved);
  try {
    localStorage.setItem(STORAGE_KEY, m);
  } catch {
    /* ignore */
  }
}

export function getThemeMode(): ThemeMode {
  return mode;
}

export function setThemeMode(next: ThemeMode, persist = true): void {
  mode = next;
  applyThemeDom(next);
  for (const fn of listeners) fn();
  if (persist) void useHost.getState().saveSettings({ theme: next }).catch(() => {});
}

export function initTheme(): () => void {
  applyThemeDom(mode);
  if (mediaCleanup) return mediaCleanup;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (mode === 'system') applyThemeDom(mode);
  };
  mq.addEventListener('change', onChange);
  mediaCleanup = () => mq.removeEventListener('change', onChange);
  return mediaCleanup;
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => mode,
  );
}

export const THEME_LABEL: Record<ThemeMode, string> = {
  dark: '深色',
  light: '浅色',
  system: '跟随系统',
};
