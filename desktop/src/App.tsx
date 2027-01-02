// Application shell: canvas in the middle, floating panels around it.

import { ReactFlowProvider } from '@xyflow/react';
import { useEffect } from 'react';
import type { HostEvent } from '../core/contract';
import { getClient, hasAccess } from './bridge';
import { FlowCanvas } from './canvas/FlowCanvas';
import { Lightbox } from './canvas/MediaView';
import { resetPosters } from './state/media';
import { Inspector } from './panels/Inspector';
import { LeftPanel } from './panels/LeftPanel';
import { QueuePill, TopBar } from './panels/Chrome';
import { ProjectDialog, SettingsDialog, Toasts } from './panels/Dialogs';
import { SetupDialog } from './panels/SetupDialog';
import { useGraph } from './state/graph';
import { useHost } from './state/host';
import { useRuns } from './state/runs';
import { reconcileRuns, refetchRuns } from './state/sync';
import { useShell } from './state/shell';
import { getThemeMode, setThemeMode } from './lib/theme';

export default function App() {
  return (
    <ReactFlowProvider>
      <Shell />
    </ReactFlowProvider>
  );
}

function Shell() {
  const boot = useHost((s) => s.boot);
  const bootError = useHost((s) => s.bootError);
  const projectDir = useHost((s) => s.projectDir);
  const themeSetting = useHost((s) => s.settings?.theme);

  // Adopt a theme saved in server settings (or changed from another window), unless this window just set it.
  useEffect(() => {
    if (themeSetting && themeSetting !== getThemeMode()) setThemeMode(themeSetting, false);
  }, [themeSetting]);

  useEffect(() => {
    if (!hasAccess()) {
      useHost.setState({ boot: 'error', bootError: { message: '缺少访问钥匙：请从 TelaCanvas 启动时给出的完整地址打开（地址末尾带着 #k=…）', noToken: true } });
      return;
    }
    void useHost.getState().bootstrap();
  }, []);

  useEffect(() => {
    if (!hasAccess()) return;
    const client = getClient();
    client.onReconnect = () => {
      resetPosters();
      void refetchRuns();
    };
    const unsubscribe = client.subscribe(onHostEvent);
    // Whatever way a run's state arrives, its result is attached to the node from one place.
    const unsubscribeRuns = useRuns.subscribe(reconcileRuns);
    // Coming back to the window is a cheap moment to catch up, in case the event stream stalled silently.
    const onFocus = () => void refetchRuns();
    window.addEventListener('focus', onFocus);
    return () => {
      unsubscribe();
      unsubscribeRuns();
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (boot === 'error') return <BootError message={bootError?.message ?? '启动失败'} />;
  if (boot !== 'ready') return <BootSplash />;

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-ink-0 text-fg">
      <FlowCanvas />
      <TopBar />
      {projectDir && <>
        <LeftPanel key={projectDir} />
        <Inspector />
        <QueuePill />
      </>}
      <Toasts />
      <Lightbox />
      <SettingsDialog />
      <SetupDialog />
      <ProjectDialog />
      {projectDir === null && <NoProjectCard />}
    </div>
  );
}

/** Shown until a project is open: start something new, or pick up an earlier one. */
function NoProjectCard() {
  const hasProjects = useHost((s) => s.projects.length > 0);
  const open = (mode: 'new' | 'open') => useShell.getState().set({ projectDialog: mode });
  return (
    <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
      <div className="tc-panel tc-fade-in pointer-events-auto flex w-[380px] max-w-[92vw] flex-col gap-3 p-6 text-center" data-testid="no-project">
        <div className="text-[17px] font-medium">创建你的画布</div>
        <div className="text-[12px] leading-relaxed text-fg-3">
          {hasProjects ? '新建一个画布，或者接着做以前的作品。' : '从一句提示词或一张图片开始，连接节点生成视频。'}
        </div>
        <button type="button" onClick={() => open('new')} className="h-10 w-full rounded-[12px] bg-fg text-[14px] font-medium text-[var(--color-on-fg)] hover:opacity-90">
          新建画布
        </button>
        {hasProjects && (
          <button type="button" onClick={() => open('open')} className="h-10 w-full rounded-[12px] bg-ink-3 text-[14px] text-fg hover:bg-ink-4">
            打开以前的画布
          </button>
        )}
      </div>
    </div>
  );
}

function onHostEvent(event: HostEvent): void {
  switch (event.event) {
    case 'run.updated':
      // Attaching a finished result happens in the run-store subscription (see state/sync.ts).
      useRuns.getState().upsert(event.data.run);
      break;
    case 'engine.status':
      useHost.setState({ engine: event.data.status });
      break;
    case 'setup.progress': {
      // The install talks through events; the engine light is re-read once it is over, because the install changes it.
      useHost.setState({ setupRun: event.data.run });
      if (event.data.run.state === 'done') void useHost.getState().refreshEngine(true);
      break;
    }
    case 'settings.changed':
      useHost.setState({ settings: event.data.settings });
      break;
    case 'project.changed':
      // A pan is read over; an edit the user made still gets to choose (see state/graph.ts). The
      // revision and document in the event let the page skip its own save coming back.
      void useGraph.getState().onExternalChange(event.data);
      break;
    case 'project.opened':
      // Another tab or the agent switched projects: this page follows, or asks when it has unsaved edits.
      void useGraph.getState().onHostOpened(event.data);
      break;
  }
}

function BootSplash() {
  return (
    <div className="grid h-full w-full place-items-center bg-ink-0 text-fg-2">
      <div className="flex items-center gap-3 text-[13px]">
        <span className="tc-spin inline-block h-4 w-4 rounded-full border-2 border-line-strong border-t-fg" />
        正在连接本地服务…
      </div>
    </div>
  );
}

function BootError({ message }: { message: string }) {
  return (
    <div className="grid h-full w-full place-items-center bg-ink-0 px-6 text-fg">
      <div className="tc-panel flex max-w-[520px] flex-col gap-3 p-6">
        <div className="text-[16px] font-medium">TelaCanvas 没能启动</div>
        <div className="text-[13px] leading-relaxed text-fg-2">{message}</div>
        <div className="text-[12px] leading-relaxed text-fg-3">
          重新打开的方法：在 desktop 文件夹里运行 <code className="rounded bg-ink-3 px-1.5 py-0.5 font-mono text-[11px]">npm start</code>，然后用它打印出来的地址打开。
        </div>
        <button type="button" onClick={() => location.reload()} className="h-9 self-start rounded-[10px] bg-fg px-4 text-[13px] font-medium text-[var(--color-on-fg)] hover:opacity-90">
          重试
        </button>
      </div>
    </div>
  );
}
