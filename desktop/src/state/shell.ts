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
  onSelect: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: MenuItem[];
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
  settingsOpen: boolean;
  projectDialog: 'new' | 'open' | null;
  queueOpen: boolean;
  preview: MediaRef | null;
  contextMenu: ContextMenuState | null;
  quickAdd: QuickAddState | null;
  set(partial: Partial<ShellState>): void;
  openContextMenu(menu: ContextMenuState | null): void;
}

export const useShell = create<ShellState>((set) => ({
  leftTab: 'assets',
  leftOpen: true,
  inspectorOpen: true,
  settingsOpen: false,
  projectDialog: null,
  queueOpen: false,
  preview: null,
  contextMenu: null,
  quickAdd: null,
  set: (partial) => set(partial),
  openContextMenu: (menu) => set({ contextMenu: menu, quickAdd: null }),
}));
