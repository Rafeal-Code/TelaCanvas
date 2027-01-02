// The open canvas: document, undo/redo and autosave.
// Nodes and wires live here as plain data; React Flow reads them and reports changes back.

import { create } from 'zustand';
import type { CanvasDocument, CanvasEdge, CanvasNode, NodeType, Vec2 } from '../../core/graph';
import { NODE_LABEL, connect as connectNodes, connectToNode, createNode as makeNode } from '../../core/graph';
import type { ConnectResult, NodeDataOf, PortChoice } from '../../core/graph';
import { RPC } from '../../core/contract';
import { randomId } from '../../core/ids';
import { getClient, isRpcFailure } from '../bridge';

type Snapshot = { nodes: CanvasNode[]; edges: CanvasEdge[] };
type Mutator = (g: { nodes: CanvasNode[]; edges: CanvasEdge[] }) => { nodes: CanvasNode[]; edges: CanvasEdge[] };

const HISTORY_LIMIT = 100;
const GROUP_WINDOW_MS = 700;
const SAVE_DELAY_MS = 700;

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveDueAt = 0;
let clipboard: Snapshot | null = null;
/** The document as last read from or written to the file: what "unsaved" is measured against. */
let savedDoc: CanvasDocument | null = null;

const CONFLICT_TEXT = '画布文件在别处被改动过，请选择保留哪一份';

/** Reading the file again loses nothing when the unsaved part is only the view or the title. */
export function onlyViewUnsaved(state: GraphState): boolean {
  const { doc } = state;
  if (!savedDoc || !doc) return false;
  return doc.title === savedDoc.title && JSON.stringify(doc.nodes) === JSON.stringify(savedDoc.nodes) && JSON.stringify(doc.edges) === JSON.stringify(savedDoc.edges);
}

/** What to do when the file changed underneath the page: read it again, unless that would drop an edit. */
export function decideExternalChange(state: GraphState): 'reload' | 'conflict' {
  return !state.dirty || onlyViewUnsaved(state) ? 'reload' : 'conflict';
}

export function scheduleSave(delay = SAVE_DELAY_MS): void {
  // A later ask (a pan or zoom only needs saving eventually) never pushes an earlier one back:
  // edits that are already waiting still get written on time.
  const due = Date.now() + delay;
  if (saveTimer !== null && saveDueAt <= due) return;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveDueAt = due;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushSave();
  }, delay);
}

// Closing or reloading the page right after an edit: hand the host the canvas before the page goes.
// One listener is enough (pagehide is the last moment on load, close and crash-alike); it names
// the project, so a host that has moved on to another one refuses it instead of writing it there.
if (typeof window !== 'undefined') {
  const flushOnHide = () => {
    const s = useGraph.getState();
    const dir = useHostDir();
    if (s.doc && s.dirty && !s.conflict) getClient().beacon?.(RPC.projectSave, { doc: s.doc, expectedRevision: s.revision, ...(dir ? { dir } : {}) });
  };
  window.addEventListener('pagehide', flushOnHide);
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Same title, nodes and wires: two readings of one canvas that differ at most in the camera. */
function sameContent(a: CanvasDocument, b: CanvasDocument): boolean {
  return a.title === b.title && JSON.stringify(a.nodes) === JSON.stringify(b.nodes) && JSON.stringify(a.edges) === JSON.stringify(b.edges);
}

/** What the host broadcast about the open project's file or about the project it switched to. */
export interface ProjectChangedEvent {
  dir: string;
  docId: string;
  revision: number;
}

export interface OpenedElsewhere {
  dir: string;
  title: string;
}

export interface GraphState {
  doc: CanvasDocument | null;
  /** Revision of the file as last written or read by the host. */
  revision: number;
  dirty: boolean;
  saving: boolean;
  savedAt: string | null;
  conflict: boolean;
  lastError: string | null;
  /** The host switched to another project while this page still shows (and maybe edits) the old one. */
  elsewhere: OpenedElsewhere | null;
  past: Snapshot[];
  future: Snapshot[];
  lastGroup: { key: string; at: number } | null;
  /** The one node the inspector shows: set when exactly one node is selected. */
  selectedNodeId: string | null;
  /** What React Flow shows as selected. Lives here, not in the document, so it is never saved. */
  selectedIds: string[];
  selectedEdgeIds: string[];

  load(doc: CanvasDocument, revision: number): void;
  unload(): void;
  pushHistory(group?: string): void;
  mutate(fn: Mutator, opts?: { history?: boolean; group?: string }): void;
  setNodes(nodes: CanvasNode[], opts?: { history?: boolean }): void;
  setEdges(edges: CanvasEdge[]): void;
  setSelected(id: string | null): void;
  setSelectedIds(ids: string[]): void;
  setSelectedEdgeIds(ids: string[]): void;
  updateNodeData<T extends NodeType>(id: string, patch: Partial<NodeDataOf<T>>, opts?: { history?: boolean; group?: string }): void;
  addNode(type: NodeType, position: Vec2, init?: Partial<NodeDataOf<NodeType>>): CanvasNode | null;
  addNodes(nodes: CanvasNode[], edges?: CanvasEdge[]): void;
  /** A new node already wired to `source`'s output, as one undo step (or part of one, with `group`). */
  addConnected(type: NodeType, position: Vec2, source: string, portId: string, group?: string): { ok: true; node: CanvasNode } | { ok: false; reason: string };
  /** A new node whose output already feeds `target`'s input, as one undo step. */
  addFeeding(type: NodeType, position: Vec2, target: string, portId: string, handleId: string | null, init?: Partial<NodeDataOf<NodeType>>): { ok: true; node: CanvasNode } | { ok: false; reason: string };
  removeNodes(ids: string[]): void;
  connect(source: string, target: string, portId: string, targetHandle?: string | null): ConnectResult;
  /** Wire `source` into whichever input of `target` fits: for a wire dropped on a node rather than on one of its rings. */
  link(source: string, target: string): PortChoice;
  removeEdge(id: string): void;
  removeEdges(ids: string[]): void;
  copy(ids: string[]): void;
  paste(at?: Vec2): CanvasNode[] | null;
  duplicate(ids: string[]): CanvasNode[];
  undo(): void;
  redo(): void;
  rename(title: string): void;
  setViewport(viewport: Vec2 & { zoom: number }): void;
  applyRunVersions(runId: string, nodeId: string, versions: CanvasNode['data']['versions'], inputSig: string): void;
  reloadFromHost(): Promise<void>;
  /** The file changed on disk: read it again, keeping the view, unless that would drop an edit the user made. */
  onExternalChange(event?: ProjectChangedEvent): Promise<void>;
  /** Read the open project from the host and show it as it is now, keeping the undo history, the selection and the camera. */
  applyExternalDoc(): Promise<boolean>;
  /** The host opened another project (another tab or the agent): follow it, or ask when this page has unsaved edits. */
  onHostOpened(opened: OpenedElsewhere & { docId: string; revision?: number }): Promise<void>;
  /** Give up this page's unsaved edits and show the project the host switched to. */
  leaveForElsewhere(): Promise<void>;
  dismissElsewhere(): void;
  keepLocal(): Promise<void>;
  saveNow(): Promise<void>;
}

function patchNode(nodes: CanvasNode[], id: string, patch: Record<string, unknown>): CanvasNode[] {
  return nodes.map((n) => (n.id === id ? ({ ...n, data: { ...n.data, ...patch } } as CanvasNode) : n));
}

export const useGraph = create<GraphState>((set, get) => ({
  doc: null,
  revision: 0,
  dirty: false,
  saving: false,
  savedAt: null,
  conflict: false,
  lastError: null,
  elsewhere: null,
  past: [],
  future: [],
  lastGroup: null,
  selectedNodeId: null,
  selectedIds: [],
  selectedEdgeIds: [],

  load: (doc, revision) => {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    clipboard = null;
    savedDoc = doc;
    set({
      doc,
      revision,
      dirty: false,
      saving: false,
      savedAt: null,
      conflict: false,
      lastError: null,
      elsewhere: null,
      past: [],
      future: [],
      lastGroup: null,
      selectedNodeId: null,
      selectedIds: [],
      selectedEdgeIds: [],
    });
  },

  unload: () => {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    savedDoc = null;
    set({ doc: null, dirty: false, saving: false, conflict: false, lastError: null, elsewhere: null, past: [], future: [], selectedNodeId: null, selectedIds: [], selectedEdgeIds: [], revision: 0 });
  },

  pushHistory: (group) => {
    const { doc, past, lastGroup } = get();
    if (!doc) return;
    const at = Date.now();
    if (group && lastGroup && lastGroup.key === group && at - lastGroup.at < GROUP_WINDOW_MS) {
      set({ lastGroup: { key: group, at } });
      return;
    }
    set({
      past: [...past.slice(-(HISTORY_LIMIT - 1)), { nodes: doc.nodes, edges: doc.edges }],
      future: [],
      lastGroup: group ? { key: group, at } : null,
    });
  },

  mutate: (fn, opts) => {
    const { doc } = get();
    if (!doc) return;
    if (opts?.history !== false) get().pushHistory(opts?.group);
    const next = fn({ nodes: doc.nodes, edges: doc.edges });
    set({ doc: { ...doc, ...next, updatedAt: new Date().toISOString() }, dirty: true });
    scheduleSave();
  },

  setNodes: (nodes, opts) => {
    const { doc } = get();
    if (!doc) return;
    if (opts?.history) get().pushHistory();
    set({ doc: { ...doc, nodes, updatedAt: new Date().toISOString() }, dirty: true });
    scheduleSave();
  },

  setEdges: (edges) => {
    const { doc } = get();
    if (!doc) return;
    set({ doc: { ...doc, edges, updatedAt: new Date().toISOString() }, dirty: true });
    scheduleSave();
  },

  setSelected: (id) => set({ selectedIds: id ? [id] : [], selectedNodeId: id ?? null, selectedEdgeIds: id ? [] : get().selectedEdgeIds }),
  setSelectedIds: (ids) => set({ selectedIds: ids, selectedNodeId: ids.length === 1 ? ids[0] : null }),
  setSelectedEdgeIds: (ids) => set({ selectedEdgeIds: ids }),

  updateNodeData: (id, patch, opts) => {
    const { doc } = get();
    if (!doc) return;
    if (opts?.history !== false) get().pushHistory(opts?.group);
    set({ doc: { ...doc, nodes: patchNode(doc.nodes, id, patch as Record<string, unknown>), updatedAt: new Date().toISOString() }, dirty: true });
    scheduleSave();
  },

  addNode: (type, position, init) => {
    const node = makeNode(type, position, nextNumber(get().doc, type));
    if (init) node.data = { ...node.data, ...init } as CanvasNode['data'];
    get().mutate((g) => ({ nodes: [...g.nodes, node], edges: g.edges }));
    return node;
  },

  addNodes: (nodes, edges = []) => {
    if (!nodes.length) return;
    get().mutate((g) => ({ nodes: [...g.nodes, ...nodes], edges: [...g.edges, ...edges] }));
  },

  addConnected: (type, position, source, portId, group) => {
    const base = get().doc;
    if (!base) return { ok: false, reason: '没有打开的画布' };
    const node = makeNode(type, position, nextNumber(base, type));
    // Try the wiring on a copy first, so a refused connection leaves no half-made node behind.
    const result = connectNodes({ ...base, nodes: [...base.nodes, node] }, source, node.id, portId);
    if (!result.ok) return result;
    get().mutate((g) => ({ nodes: [...g.nodes, node], edges: [...g.edges.filter((e) => e.id !== result.replaced?.id), result.edge] }), { group });
    return { ok: true, node };
  },

  addFeeding: (type, position, target, portId, handleId, init) => {
    const base = get().doc;
    if (!base) return { ok: false, reason: '没有打开的画布' };
    const node = makeNode(type, position, nextNumber(base, type));
    if (init) node.data = { ...node.data, ...init } as CanvasNode['data'];
    // The wiring is tried on a copy first, as in addConnected, so a refusal leaves no stray node.
    const result = connectNodes({ ...base, nodes: [...base.nodes, node] }, node.id, target, portId, handleId);
    if (!result.ok) return result;
    get().mutate((g) => ({ nodes: [...g.nodes, node], edges: [...g.edges.filter((e) => e.id !== result.replaced?.id), result.edge] }));
    return { ok: true, node };
  },

  removeNodes: (ids) => {
    const drop = new Set(ids);
    if (!drop.size) return;
    get().mutate((g) => ({
      nodes: g.nodes.filter((n) => !drop.has(n.id)),
      edges: g.edges.filter((e) => !drop.has(e.source) && !drop.has(e.target)),
    }));
    const current = get();
    if (current.doc) set(retainedSelection(current, current.doc));
  },

  connect: (source, target, portId, targetHandle) => {
    const { doc } = get();
    if (!doc) return { ok: false, reason: '没有打开的工程' };
    const result = connectNodes(doc, source, target, portId, targetHandle);
    if (!result.ok) return result;
    get().mutate((g) => ({
      nodes: g.nodes,
      edges: [...g.edges.filter((e) => e.id !== result.replaced?.id), result.edge],
    }));
    return result;
  },

  link: (source, target) => {
    const { doc } = get();
    if (!doc) return { ok: false, reason: '没有打开的工程', alreadyLinked: false };
    const result = connectToNode(doc, source, target);
    if (!result.ok || !result.edge) return result;
    get().mutate((g) => ({
      nodes: g.nodes,
      edges: [...g.edges.filter((e) => e.id !== result.replacedEdge?.id), result.edge as CanvasEdge],
    }));
    return result;
  },
  removeEdge: (id) => {
    get().mutate((g) => ({ nodes: g.nodes, edges: g.edges.filter((e) => e.id !== id) }));
  },

  removeEdges: (ids) => {
    const drop = new Set(ids);
    if (!drop.size) return;
    get().mutate((g) => ({ nodes: g.nodes, edges: g.edges.filter((e) => !drop.has(e.id)) }));
    set({ selectedEdgeIds: get().selectedEdgeIds.filter((id) => !drop.has(id)) });
  },

  copy: (ids) => {
    const { doc } = get();
    if (!doc || !ids.length) return;
    const keep = new Set(ids);
    clipboard = {
      nodes: doc.nodes.filter((n) => keep.has(n.id)).map((n) => structuredClone(n)),
      edges: doc.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
    };
  },

  paste: (at) => {
    if (!clipboard || !clipboard.nodes.length) return null;
    const created = cloneNodes(clipboard.nodes, clipboard.edges, at ?? null);
    get().mutate((g) => ({ nodes: [...g.nodes, ...created.nodes], edges: [...g.edges, ...created.edges] }));
    get().setSelectedIds(created.nodes.map(n => n.id));
    get().setSelectedEdgeIds([]);
    return created.nodes;
  },

  duplicate: (ids) => {
    const { doc } = get();
    if (!doc) return [];
    const keep = new Set(ids);
    const nodes = doc.nodes.filter((n) => keep.has(n.id));
    if (!nodes.length) return [];
    const created = cloneNodes(structuredClone(nodes), doc.edges.filter((e) => keep.has(e.source) && keep.has(e.target)), null);
    get().mutate((g) => ({ nodes: [...g.nodes, ...created.nodes], edges: [...g.edges, ...created.edges] }));
    get().setSelectedIds(created.nodes.map(n => n.id));
    get().setSelectedEdgeIds([]);
    return created.nodes;
  },

  undo: () => {
    const { past, future, doc } = get();
    if (!doc || !past.length) return;
    const prev = past[past.length - 1];
    set({ ...retainedSelection(get(), prev), doc: { ...doc, ...prev, updatedAt: new Date().toISOString() }, past: past.slice(0, -1), future: [...future, { nodes: doc.nodes, edges: doc.edges }], dirty: true, lastGroup: null });
    scheduleSave();
  },

  redo: () => {
    const { past, future, doc } = get();
    if (!doc || !future.length) return;
    const next = future[future.length - 1];
    set({ ...retainedSelection(get(), next), doc: { ...doc, ...next, updatedAt: new Date().toISOString() }, future: future.slice(0, -1), past: [...past, { nodes: doc.nodes, edges: doc.edges }], dirty: true, lastGroup: null });
    scheduleSave();
  },

  rename: (title) => {
    const { doc } = get();
    if (!doc) return;
    set({ doc: { ...doc, title: title.trim() || '未命名画布', updatedAt: new Date().toISOString() }, dirty: true });
    scheduleSave();
  },

  setViewport: (viewport) => {
    const { doc } = get();
    if (!doc) return;
    // Restoring the saved view on open lands here too; an unchanged view is not an edit.
    const vp = doc.viewport;
    if (Math.abs(vp.x - viewport.x) < 0.5 && Math.abs(vp.y - viewport.y) < 0.5 && Math.abs(vp.zoom - viewport.zoom) < 0.001) return;
    set({ doc: { ...doc, viewport }, dirty: true });
    scheduleSave(2000);
  },

  // A result arriving from the engine is not something the user did, so it gets no undo step
  // (and attaching it again after a missed event must stay harmless).
  applyRunVersions: (runId, nodeId, versions, inputSig) => {
    const node = get().doc?.nodes.find((n) => n.id === nodeId);
    if (!node || !versions.length) return;
    const fresh = versions.map((v) => ({ ...v, runId }));
    // The result belongs to the node in every editing snapshot. Keep each snapshot's
    // own prompt, wiring and earlier versions, including intentional removals.
    const attach = (snapshot: Snapshot): Snapshot => {
      const target = snapshot.nodes.find(n => n.id === nodeId);
      if (!target) return snapshot;
      return {
        edges: snapshot.edges,
        nodes: patchNode(snapshot.nodes, nodeId, {
          versions: [...target.data.versions.filter(v => v.runId !== runId), ...fresh],
          activeVersionId: fresh[0].id,
          runId,
          inputSig,
        }),
      };
    };
    const { doc, past, future } = get();
    if (!doc) return;
    set({
      doc: { ...doc, ...attach(doc), updatedAt: new Date().toISOString() },
      past: past.map(attach),
      future: future.map(attach),
      dirty: true,
    });
    scheduleSave();
  },

  reloadFromHost: async () => {
    const dir = useHostDir();
    if (!dir) return;
    const res = await getClient().call(RPC.projectCurrent, {});
    if (res.dir.toLowerCase() !== dir.toLowerCase()) {
      // The host is on another project now; following it is the page's decision (see onHostOpened).
      await get().onHostOpened({ dir: res.dir, title: res.doc.title, docId: res.doc.id });
      return;
    }
    get().load(res.doc, res.revision);
  },

  onExternalChange: async (event) => {
    const dir = useHostDir();
    const state = get();
    if (!dir || !state.doc) return;
    // A save of our own coming back over the events stream, or the revision we already hold: nothing to read.
    if (state.saving) return;
    if (!state.dirty && event && event.revision === state.revision && event.docId === state.doc.id) return;
    if (decideExternalChange(state) === 'conflict') {
      set({ conflict: true, lastError: CONFLICT_TEXT });
      return;
    }
    await get().applyExternalDoc();
  },

  applyExternalDoc: async () => {
    const dir = useHostDir();
    if (!dir || !get().doc) return false;
    const res = await getClient().call(RPC.projectCurrent, {});
    if (dir !== useHostDir()) return false;
    if (res.dir.toLowerCase() !== dir.toLowerCase()) {
      await get().onHostOpened({ dir: res.dir, title: res.doc.title, docId: res.doc.id });
      return false;
    }
    const now = get();
    if (!now.doc) return false;
    if (now.doc.id !== res.doc.id) {
      // The file now holds another document under the same folder: only a plain reload is honest.
      get().load(res.doc, res.revision);
      return true;
    }
    // An edit made while the file was being read is a real conflict, not something to read away.
    if (decideExternalChange(now) === 'conflict') {
      set({ conflict: true, lastError: CONFLICT_TEXT });
      return false;
    }
    // Here `dirty` can only mean the camera moved (decideExternalChange said so above).
    const viewUnsaved = now.dirty;
    savedDoc = res.doc;
    if (sameContent(now.doc, res.doc)) {
      // Nothing that matters changed since we last held the file: just adopt its revision.
      if (!now.dirty) set({ revision: res.revision, conflict: false, lastError: null, elsewhere: null });
      return true;
    }
    // The undo history and the selection stay; the camera stays where the user put it.
    const view = now.doc.viewport;
    set({
      doc: { ...res.doc, viewport: view },
      revision: res.revision,
      conflict: false,
      lastError: null,
      elsewhere: null,
      ...retainedSelection(now, { nodes: res.doc.nodes, edges: res.doc.edges }),
    });
    if (viewUnsaved) get().setViewport(view); // the file is brought back to the camera, as before
    return true;
  },

  onHostOpened: async (opened) => {
    const dir = useHostDir();
    if (dir && dir.toLowerCase() === opened.dir.toLowerCase()) return;
    const state = get();
    // A pan is nothing to lose; a real unsaved edit is, and the host has already moved on, so it
    // cannot be written anywhere. Then the user decides instead of losing it silently.
    if (dir && state.doc && state.doc.id !== opened.docId && state.dirty && !onlyViewUnsaved(state)) {
      set({ elsewhere: { dir: opened.dir, title: opened.title }, conflict: false, lastError: null });
      return;
    }
    await projectAdopter(opened.dir);
  },

  leaveForElsewhere: async () => {
    const target = get().elsewhere;
    if (!target) return;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    set({ dirty: false, saving: false, conflict: false, lastError: null, elsewhere: null });
    await projectAdopter(target.dir);
  },

  dismissElsewhere: () => set({ elsewhere: null }),

  keepLocal: async () => {
    const dir = useHostDir();
    const current = get();
    if (!dir || !current.conflict || !current.doc || current.saving) return;
    // Rebase only after explicit confirmation. A further edit on disk still fails the revision check.
    const disk = await getClient().call(RPC.projectCurrent, {});
    if (dir !== useHostDir() || disk.dir.toLowerCase() !== dir.toLowerCase() || current.doc.id !== disk.doc.id || current.doc.id !== get().doc?.id || !get().conflict) {
      throw new Error('画布已切换，请重新检查文件');
    }
    set({ revision: disk.revision, conflict: false });
    await flushSave();
  },
  saveNow: () => flushSave(),
}));

function nextNumber(doc: CanvasDocument | null, type: NodeType): number {
  const titles = new Set(doc?.nodes.filter(n => n.type === type).map(n => n.data.title));
  let index = 1;
  while (titles.has(NODE_LABEL[type] + ' ' + index)) index++;
  return index;
}

function retainedSelection(state: GraphState, snapshot: Snapshot) {
  const selectedIds = state.selectedIds.filter(id => snapshot.nodes.some(n => n.id === id));
  const selectedEdgeIds = state.selectedEdgeIds.filter(id => snapshot.edges.some(e => e.id === id));
  return { selectedIds, selectedNodeId: selectedIds.length === 1 ? selectedIds[0] : null, selectedEdgeIds };
}

export function canPaste(): boolean {
  return !!clipboard && clipboard.nodes.length > 0;
}

/** New ids for copied nodes, wires between them remapped, run state cleared, results kept. */
function cloneNodes(nodes: CanvasNode[], edges: CanvasEdge[], at: Vec2 | null): Snapshot {
  const map = new Map<string, string>();
  const dx = at ? at.x - Math.min(...nodes.map(n => n.position.x)) : 40;
  const dy = at ? at.y - Math.min(...nodes.map(n => n.position.y)) : 40;
  const out = nodes.map((n) => {
    const id = randomId('n');
    map.set(n.id, id);
    const copy = structuredClone(n) as CanvasNode & { selected?: boolean };
    delete copy.selected;
    copy.id = id;
    copy.data = { ...copy.data, runId: null } as CanvasNode['data'];
    copy.position = { x: n.position.x + dx, y: n.position.y + dy };
    return copy as CanvasNode;
  });
  const outEdges = edges
    .filter((e) => map.has(e.source) && map.has(e.target))
    .map((e) => ({ ...e, id: randomId('e', 8), source: map.get(e.source) as string, target: map.get(e.target) as string }));
  return { nodes: out, edges: outEdges };
}

// The host store owns the project dir; read it lazily to avoid a circular import.
let hostDirReader: () => string | null = () => null;
export function registerHostDirReader(fn: () => string | null): void {
  hostDirReader = fn;
}
function useHostDir(): string | null {
  return hostDirReader();
}

// The host store owns everything that changes with the project (runs, posters, title bar); graph.ts
// only asks it to show the project the host switched to.
let projectAdopter: (dir: string) => Promise<void> = async () => {};
export function registerProjectAdopter(fn: (dir: string) => Promise<void>): void {
  projectAdopter = fn;
}

let pendingSave: Promise<void> | null = null;

async function flushSave(): Promise<void> {
  if (pendingSave) await pendingSave;
  if (!pendingSave) pendingSave = writeSnapshot().finally(() => { pendingSave = null; });
  await pendingSave;
}

export async function saveBeforeSwitch(): Promise<void> {
  if (!useGraph.getState().dirty) return;
  await flushSave();
  const state = useGraph.getState();
  if (state.dirty) throw new Error(state.lastError || '画布仍有未保存的更改，请稍后再试');
}

async function writeSnapshot(): Promise<void> {
  const state = useGraph.getState();
  // Outside a page (unit tests) there is no host to talk to.
  if (typeof location === 'undefined') return;
  const doc = state.doc;
  if (!doc || !state.dirty || state.saving || state.conflict) return;
  const dir = useHostDir();
  useGraph.setState({ saving: true, lastError: null });
  try {
    const res = await getClient().call(RPC.projectSave, { doc, expectedRevision: state.revision, ...(dir ? { dir } : {}) });
    if (useGraph.getState().doc?.id !== doc.id) return;
    const stillSame = useGraph.getState().doc === doc;
    savedDoc = doc;
    useGraph.setState({ saving: false, revision: res.revision, savedAt: res.savedAt, conflict: false, elsewhere: null, dirty: stillSame ? false : useGraph.getState().dirty });
  } catch (e) {
    if (useGraph.getState().doc?.id !== doc.id) return;
    if (isRpcFailure(e) && e.code === 'project_mismatch') {
      // The host is on another project: this page's edits cannot be written anywhere until it
      // follows or the user goes back. Say which project the host shows instead of retrying forever.
      useGraph.setState({ saving: false });
      void noteHostElsewhere();
      return;
    }
    if (isRpcFailure(e) && e.code === 'revision_conflict') {
      useGraph.setState({ saving: false });
      // Only the view is unsaved: the newer file has nothing to lose to, so read it instead of asking.
      if (onlyViewUnsaved(useGraph.getState())) {
        void useGraph.getState().onExternalChange();
        return;
      }
      useGraph.setState({ conflict: true, lastError: CONFLICT_TEXT });
      return;
    }
    useGraph.setState({ saving: false, lastError: `保存失败：${message(e)}` });
  }
  if (useGraph.getState().dirty) scheduleSave(2500);
}

/** After a refused save: find out which project the host shows now, so the page can offer to follow it. */
async function noteHostElsewhere(): Promise<void> {
  try {
    const res = await getClient().call(RPC.projectCurrent, {});
    await useGraph.getState().onHostOpened({ dir: res.dir, title: res.doc.title, docId: res.doc.id });
  } catch {
    /* the host has no project open at all: the next save attempt will say so */
  }
}
