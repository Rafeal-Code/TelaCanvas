// Host facts the whole app needs: settings, engine status, which project is open, toasts.

import { create } from 'zustand';
import type { AppSettings, EngineStatus, ProjectSummary, RpcError, SetupPlan, SetupRequest, SetupRun, SetupStatus } from '../../core/contract';
import { RPC } from '../../core/contract';
import { getClient, isRpcFailure } from '../bridge';
import { saveBeforeSwitch, registerHostDirReader, registerProjectAdopter, useGraph } from './graph';
import { resetPosters } from './media';
import { useRuns } from './runs';

export type ToastKind = 'info' | 'ok' | 'error';
export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

export interface HostState {
  boot: 'idle' | 'loading' | 'ready' | 'error';
  bootError: { message: string; noToken: boolean } | null;
  appVersion: string;
  settings: AppSettings | null;
  ffmpeg: { ok: boolean; version: string | null } | null;
  pickers: boolean;
  engine: EngineStatus | null;
  engineStarting: boolean;
  projectDir: string | null;
  projectTitle: string;
  projects: ProjectSummary[];
  toasts: Toast[];
  /** What the machine has (GPU, Studio, engine, models, disk) for the setup dialog; null until asked for. */
  setupStatus: SetupStatus | null;
  /** The one-click install as the host sees it now (also idle, failed or interrupted from last time); null before the first answer. */
  setupRun: SetupRun | null;

  bootstrap(): Promise<void>;
  refreshProjects(): Promise<void>;
  refreshEngine(fresh?: boolean): Promise<void>;
  startEngine(): Promise<void>;
  openStudio(): Promise<void>;
  revealStudio(): Promise<void>;
  refreshSetup(fresh?: boolean): Promise<void>;
  planSetup(dir: string): Promise<{ plan: SetupPlan; freeGb: number | null }>;
  startSetup(request: SetupRequest): Promise<void>;
  retrySetup(): Promise<void>;
  cancelSetup(): Promise<void>;
  dismissSetup(): Promise<void>;
  saveSettings(patch: Partial<AppSettings>): Promise<void>;
  openProject(dir: string): Promise<void>;
  /** Show a project the host switched to from elsewhere (another tab, the agent) without asking it to open anything. */
  adoptOpenedProject(dir: string): Promise<void>;
  createProject(title: string): Promise<void>;
  closeProject(): Promise<void>;
  setProjectTitle(title: string): void;
  toast(text: string, kind?: ToastKind): void;
  dismissToast(id: number): void;
}

let toastSeq = 0;

function fail(e: unknown): string {
  if (isRpcFailure(e)) return e.message;
  return e instanceof Error ? e.message : String(e);
}

/** The browser tab names the canvas that is open, so several tabs are told apart at a glance. */
function showTitle(title: string, open: boolean): void {
  if (typeof document === 'undefined') return;
  document.title = open ? `${title.trim() || '未命名画布'} · TelaCanvas` : 'TelaCanvas';
}

export const useHost = create<HostState>((set, get) => ({
  boot: 'idle',
  bootError: null,
  appVersion: '',
  settings: null,
  ffmpeg: null,
  pickers: true,
  engine: null,
  engineStarting: false,
  projectDir: null,
  projectTitle: '',
  projects: [],
  toasts: [],
  setupStatus: null,
  setupRun: null,

  bootstrap: async () => {
    if (get().boot === 'loading') return;
    set({ boot: 'loading', bootError: null });
    try {
      const b = await getClient().call(RPC.appBootstrap, {});
      set({
        boot: 'ready',
        appVersion: b.appVersion,
        settings: b.settings,
        ffmpeg: b.ffmpeg,
        pickers: b.pickers,
        engine: b.engine,
      });
      // An install that was cut off last time is offered, not resumed: say so once.
      getClient()
        .call(RPC.setupRun, {})
        .then((res) => {
          set({ setupRun: res.run });
          if (res.run.state === 'interrupted') get().toast('上次的引擎安装没装完：点右上角引擎按钮 →「检测 / 安装引擎」可以接着装', 'info');
        })
        .catch(() => {
          /* the install state is optional at boot */
        });
      await get().refreshProjects();
      const last = b.settings.lastProjectDir;
      if (last) {
        try {
          await get().openProject(last);
          return;
        } catch {
          // The last project is gone; fall through to the newest one.
        }
      }
      const first = get().projects[0];
      if (first) await get().openProject(first.dir);
    } catch (e) {
      const noToken = isRpcFailure(e) && e.code === 'no-token';
      set({ boot: 'error', bootError: { message: fail(e), noToken } });
    }
  },

  refreshProjects: async () => {
    try {
      const res = await getClient().call(RPC.projectList, {});
      set({ projects: res.items });
    } catch {
      /* listing is best effort */
    }
  },

  refreshEngine: async (fresh = false) => {
    try {
      const res = await getClient().call(RPC.engineStatus, { fresh });
      set({ engine: res.status });
    } catch (e) {
      if (isRpcFailure(e) && (e.code === 'unavailable' || e.code === 'no-token')) {
        set({ engine: null });
        return;
      }
      set({
        engine: {
          state: 'not-running',
          baseUrl: get().settings?.studioBaseUrl ?? '',
          studioVersion: null,
          engineVersion: null,
          compatible: true,
          systemBusy: false,
          pending: 0,
          active: false,
          progressText: null,
          gpu: null,
          modelsDir: null,
          canLaunch: false,
          message: fail(e),
          detail: null,
          checkedAt: new Date().toISOString(),
        },
      });
    }
  },

  startEngine: async () => {
    if (get().engineStarting) return;
    set({ engineStarting: true });
    try {
      const res = await getClient().call(RPC.engineStart, {});
      set({ engine: res.status, engineStarting: false });
      // The host waits for the engine and comes back with its status either way; only "nothing to launch" throws.
      if (res.status.state !== 'connected') get().toast(`引擎没能启动：${res.status.message}`, 'error');
    } catch (e) {
      set({ engineStarting: false });
      get().toast(`启动引擎失败：${fail(e)}`, 'error');
    }
  },

  /** Show Studio's page; the host starts the engine first when it is down, and says so when it could not. */
  openStudio: async () => {
    set({ engineStarting: true });
    try {
      const res = await getClient().call(RPC.engineOpen, {});
      set({ engine: res.status, engineStarting: false });
      if (!res.opened) get().toast(`没能打开 Studio：${res.reason ?? res.status.message}`, 'error');
    } catch (e) {
      set({ engineStarting: false });
      get().toast(`打开 Studio 失败：${fail(e)}`, 'error');
    }
  },

  /** Open the Tela install folder in Explorer (where its own launcher lives). */
  revealStudio: async () => {
    try {
      await getClient().call(RPC.engineReveal, {});
    } catch (e) {
      get().toast(fail(e), 'error');
    }
  },

  /** Look at the machine again (GPU, Studio installs, models, disk). Errors are shown by the caller. */
  refreshSetup: async (fresh = true) => {
    const res = await getClient().call(RPC.setupStatus, { fresh });
    set({ setupStatus: res.status });
  },

  planSetup: async (dir) => (await getClient().call(RPC.setupPlan, { dir })),

  /** The host runs the install and reports through `setup.progress`; errors (busy, bad folder) are thrown to the dialog. */
  startSetup: async (request) => {
    const res = await getClient().call(RPC.setupStart, { request });
    set({ setupRun: res.run });
  },

  retrySetup: async () => {
    const res = await getClient().call(RPC.setupRetry, {});
    set({ setupRun: res.run });
  },

  cancelSetup: async () => {
    const res = await getClient().call(RPC.setupCancel, {});
    set({ setupRun: res.run });
  },

  dismissSetup: async () => {
    const res = await getClient().call(RPC.setupDismiss, {});
    set({ setupRun: res.run });
  },

  saveSettings: async (patch) => {
    try {
      const res = await getClient().call(RPC.settingsSet, { patch });
      set({ settings: res.settings });
    } catch (e) {
      get().toast(`设置没保存上：${fail(e)}`, 'error');
      throw e;
    }
  },

  openProject: async (dir) => {
    await saveBeforeSwitch();
    const res = await getClient().call(RPC.projectOpen, { dir });
    resetPosters();
    useGraph.getState().load(res.doc, res.revision);
    useRuns.getState().load(res.runs);
    set({ projectDir: res.dir, projectTitle: res.doc.title });
    showTitle(res.doc.title, true);
    void get().refreshEngine();
  },

  /**
   * Show the project the host has open now, without asking the host to open anything: it was
   * switched from somewhere else (another tab, the agent) and this page follows.
   */
  adoptOpenedProject: async (dir) => {
    const res = await getClient().call(RPC.projectCurrent, {});
    if (res.dir.toLowerCase() !== dir.toLowerCase()) return; // it moved on again; that switch announces itself
    resetPosters();
    useGraph.getState().load(res.doc, res.revision);
    useRuns.getState().load(res.runs);
    set({ projectDir: res.dir, projectTitle: res.doc.title });
    showTitle(res.doc.title, true);
    void get().refreshEngine();
    void get().refreshProjects();
  },

  createProject: async (title) => {
    await saveBeforeSwitch();
    const res = await getClient().call(RPC.projectCreate, { title });
    resetPosters();
    useGraph.getState().load(res.doc, res.revision);
    useRuns.getState().load([]);
    set({ projectDir: res.dir, projectTitle: res.doc.title });
    showTitle(res.doc.title, true);
    void get().refreshProjects();
  },

  closeProject: async () => {
    await saveBeforeSwitch();
    useGraph.getState().unload();
    useRuns.getState().load([]);
    set({ projectDir: null, projectTitle: '' });
    showTitle('', false);
    try {
      await getClient().call(RPC.projectClose, {});
    } catch {
      /* the host may already have nothing open */
    }
  },

  setProjectTitle: (title) => {
    title = title.trim() || '未命名画布';
    useGraph.getState().rename(title);
    set({ projectTitle: title });
    showTitle(title, true);
  },

  toast: (text, kind = 'info') => {
    const id = ++toastSeq;
    set({ toasts: [...get().toasts.slice(-3), { id, kind, text }] });
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : 3600);
  },

  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

registerHostDirReader(() => useHost.getState().projectDir);
registerProjectAdopter((dir) => useHost.getState().adoptOpenedProject(dir));

export function describeRpcError(e: unknown): { code: RpcError['code'] | string; message: string } {
  if (isRpcFailure(e)) return { code: e.code, message: e.message };
  return { code: 'internal', message: fail(e) };
}
