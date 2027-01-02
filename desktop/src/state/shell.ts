// Transient interface state: which panels are open, what dialog or menu is showing.

import { create } from 'zustand';
import type { ReactNode } from 'react';
import type { MediaRef } from '../../core/media';
import type { NodeType } from '../../core/graph';
import type { PortType } from '../../core/node-types';

export type LeftTab = 'assets' | 'history' | 'script';

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  /** Horizontal rule is drawn above this item. */
  separatorAbove?: boolean;
  /** Group header shown in searchable menus when items carry group names. */
  group?: string;
  /** Extra keywords (pinyin initials, English aliases) matched by palette search. */
  keywords?: string;
  /** Optional shortcut hint on the right, e.g. "F". */
  shortcut?: string;
  onSelect: () => void;
}

export type PanMode = 'marquee' | 'pan';

export interface ContextMenuState {
  x: number;
  y: number;
  items: MenuItem[];
  /** Open as a command palette with a search box (add-node / Tab menu). */
  searchable?: boolean;
}

/**
 * A wire let go on empty canvas: pick what to attach to its dragged end. `dir` is `out` when the
 * wire was pulled from a node's output (the new node goes after it) and `in` when it was pulled
 * from an input ring (the new node goes before it and feeds that input).
 */
export type QuickAddState = {
  /** Screen position where the wire was released. */
  x: number;
  y: number;
  /** World position of the drop; the new node is placed clear of it. */
  worldX: number;
  worldY: number;
} & (
  | { dir: 'out'; sourceId: string; sourceType: NodeType; outputType: PortType }
  | { dir: 'in'; targetId: string; targetType: NodeType; portId: string; handleId: string | null }
);

export interface ShellState {
  leftTab: LeftTab;
  leftOpen: boolean;
  inspectorOpen: boolean;
  desktopInspector: boolean;
  settingsTab: 'general' | 'models' | 'hardware';
  settingsOpen: boolean;
  /** The engine setup dialog: detection, auto-start, and the one-click install. */
  setupOpen: boolean;
  projectDialog: 'new' | 'open' | null;
  queueOpen: boolean;
  preview: MediaRef | null;
  contextMenu: ContextMenuState | null;
  quickAdd: QuickAddState | null;
  panMode: PanMode;
  set(partial: Partial<ShellState>): void;
  openContextMenu(menu: ContextMenuState | null): void;
}

export const useShell = create<ShellState>((set, get) => ({
  leftTab: 'assets',
  leftOpen: false,
  desktopInspector: true,
  inspectorOpen: typeof window === 'undefined' || window.innerWidth >= 880,
  settingsTab: 'general',
  settingsOpen: false,
  setupOpen: false,
  projectDialog: null,
  queueOpen: false,
  preview: null,
  contextMenu: null,
  quickAdd: null,
  panMode: (() => { try { return localStorage.getItem('tc-pan-mode') === 'pan' ? 'pan' : 'marquee'; } catch { return 'marquee'; } })(),
  set: (partial) => {
    if (partial.panMode) {
      try { localStorage.setItem('tc-pan-mode', partial.panMode); } catch { /* ignore */ }
    }
    const width = typeof window === 'undefined' ? Infinity : window.innerWidth;
    if (width >= 880 && partial.inspectorOpen !== undefined) {
      partial = { ...partial, desktopInspector: partial.inspectorOpen };
    }
    if (width < 1200) {
      if (width >= 880 && partial.leftOpen === false && partial.inspectorOpen === undefined) {
        partial = { ...partial, inspectorOpen: get().desktopInspector };
      }
      if (partial.leftOpen) partial = { ...partial, inspectorOpen: false };
      if (partial.inspectorOpen) partial = { ...partial, leftOpen: false };
    }
    set(partial);
  },
  openContextMenu: (menu) => set({ contextMenu: menu, quickAdd: null }),
}));
