// Everything around the canvas: top bar, left rail, queue pill.

import { useReactFlow } from '@xyflow/react';
import { ChevronDown, Clock3, FolderOpen, History, Menu, Monitor, Moon, PanelRight, Plus, Scissors, Settings, Sun, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { EngineStatus } from '../../core/contract';
import { isMockMode } from '../bridge';
import { cn } from '../lib/cn';
import { fmtSec, relTime, runSummary } from '../lib/format';
import { IconButton, Spinner, Switch } from '../components/ui';
import { useGraph } from '../state/graph';
import { useHost } from '../state/host';
import { selectActiveCount, selectRunList, useRuns } from '../state/runs';
import { useShell } from '../state/shell';
import type { LeftTab } from '../state/shell';
import { MediaThumb } from '../canvas/MediaView';
import { pickMedia, placeMedia } from '../canvas/SimpleNodes';
import { fitToNodes, visibleArea } from '../canvas/fit';
import { SystemHud } from '../components/SystemHud';
import { setThemeMode, THEME_LABEL, useThemeMode } from '../lib/theme';
import type { ThemeMode } from '../../core/contract';

const TABS: Array<{ id: LeftTab; label: string; icon: ReactNode }> = [
  { id: 'assets', label: '素材库', icon: <FolderOpen size={20} /> },
  { id: 'history', label: '生成历史', icon: <History size={20} /> },
  { id: 'script', label: '剧本转分镜', icon: <Scissors size={20} /> },
];

export function TopBar() {
  const title = useGraph((s) => s.doc?.title ?? '');
  const projectOpen = useHost((s) => s.projectDir !== null);
  const engine = useHost((s) => s.engine);
  const engineStarting = useHost((s) => s.engineStarting);
  // The host also starts the engine on its own when asked to open Studio's page; its status says so.
  const starting = engineStarting || engine?.state === 'starting';
  const dirty = useGraph((s) => s.dirty);
  const saving = useGraph((s) => s.saving);
  const conflict = useGraph((s) => s.conflict);
  const elsewhere = useGraph((s) => s.elsewhere);
  const lastError = useGraph((s) => s.lastError);
  const inspectorOpen = useShell((s) => s.inspectorOpen);
  const [editing, setEditing] = useState(false);
  const [engineOpen, setEngineOpen] = useState(false);
  const engineRef = useRef<HTMLDivElement>(null);
  const setShell = useShell((s) => s.set);

  useEffect(() => {
    if (!engineOpen) return;
    const onDown = (e: PointerEvent) => {
      if (engineRef.current && !engineRef.current.contains(e.target as Node)) setEngineOpen(false);
    };
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setEngineOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', dismiss);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', dismiss);
    };
  }, [engineOpen]);

  // Which conflict button was clicked once and is waiting to be clicked again. confirm() does nothing
  // inside the ZCode side panel, so the second thought lives in the button instead of a dialog.
  const [confirming, setConfirming] = useState<'disk' | 'local' | 'leave' | null>(null);
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(null), 6000);
    return () => clearTimeout(timer);
  }, [confirming]);
  useEffect(() => {
    if (confirming === 'leave' ? !elsewhere : !conflict) setConfirming(null);
  }, [conflict, elsewhere, confirming]);

  const resolveConflict = async (which: 'disk' | 'local') => {
    if (confirming !== which) {
      setConfirming(which);
      return;
    }
    setConfirming(null);
    const g = useGraph.getState();
    try {
      if (which === 'local') await g.keepLocal();
      else await g.reloadFromHost();
    } catch (err) {
      useHost.getState().toast(err instanceof Error ? err.message : '处理冲突失败，请重试', 'error');
    }
  };
  const dot = engine?.state === 'connected' ? 'bg-ok' : starting ? 'bg-amber' : engine?.state === 'incompatible' || engine?.state === 'port-conflict' ? 'bg-danger' : 'bg-fg-3';
  const engineText = starting
    ? '引擎启动中…'
    : engine?.state === 'connected'
      ? '引擎就绪'
      : engine?.state === 'incompatible'
        ? '引擎版本不兼容'
        : engine?.state === 'port-conflict'
          ? '端口被占用'
          : engine?.state === 'not-found'
            ? '找不到 Studio'
            : '引擎未启动';

  return (
    <div className="tc-top pointer-events-none absolute inset-x-0 top-0 z-30 flex h-14 items-center gap-3 px-4">
      <div className="tc-panel pointer-events-auto flex h-10 min-w-0 items-center gap-0.5 rounded-xl pl-1.5 pr-2">
        <IconButton label="新建 / 打开画布" onClick={() => setShell({ projectDialog: 'open' })}>
          <Menu size={18} />
        </IconButton>
        {editing ? (
          <input
            autoFocus
            defaultValue={title}
            aria-label="工程名称"
            className="h-7 min-w-0 w-[220px] bg-transparent text-[14px] text-fg focus:outline-none"
            onBlur={(e) => {
              setEditing(false);
              useHost.getState().setProjectTitle(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <div className="flex min-w-0 items-center">
            <button type="button" disabled={!projectOpen} onClick={() => setEditing(true)} title="点击改名" className="max-w-[260px] truncate rounded-md px-1 text-[14px] font-medium text-fg hover:bg-ink-3 disabled:cursor-default">
              {projectOpen ? title || '未命名画布' : '还没有打开画布'}
            </button>
            <button
              type="button"
              aria-label="切换画布"
              title="切换 / 新建画布"
              disabled={!projectOpen}
              onClick={() => setShell({ projectDialog: 'open' })}
              className="grid h-6 w-5 place-items-center rounded-md text-fg-3 hover:bg-ink-3 hover:text-fg disabled:opacity-40"
            >
              <ChevronDown size={14} />
            </button>
          </div>
        )}
      </div>

      <div data-alert={!!(conflict || lastError || elsewhere)} className="tc-save pointer-events-auto flex min-w-0 items-center gap-2 text-[12px] text-fg-3">
        {!projectOpen ? null : elsewhere ? (
          <span data-testid="elsewhere" className="flex items-center gap-2 rounded-lg bg-amber-soft px-2.5 py-1 text-amber">
            画布服务已切到「{elsewhere.title}」，这页没保存的改动存不回原工程
            <button
              type="button"
              data-testid="elsewhere-leave"
              className={cn('underline underline-offset-2 hover:text-fg', confirming === 'leave' && 'text-fg')}
              onClick={() => {
                if (confirming !== 'leave') {
                  setConfirming('leave');
                  return;
                }
                setConfirming(null);
                void useGraph.getState().leaveForElsewhere();
              }}
            >
              {confirming === 'leave' ? '再点一次：丢掉这页的改动，切过去' : '切过去'}
            </button>
            <button
              type="button"
              data-testid="elsewhere-stay"
              className="underline underline-offset-2 hover:text-fg"
              onClick={() => {
                setConfirming(null);
                useGraph.getState().dismissElsewhere();
              }}
            >
              先留在这页
            </button>
          </span>
        ) : conflict ? (
          <span className="flex items-center gap-2 rounded-lg bg-amber-soft px-2.5 py-1 text-amber">
            画布文件在别处被改过
            <button type="button" data-testid="conflict-read-disk" className={cn('underline underline-offset-2 hover:text-fg', confirming === 'disk' && 'text-fg')} onClick={() => void resolveConflict('disk')}>
              {confirming === 'disk' ? '再点一次：读取磁盘版本，未保存的改动会丢' : '读取磁盘版本'}
            </button>
            <button type="button" data-testid="conflict-keep-local" className={cn('underline underline-offset-2 hover:text-fg', confirming === 'local' && 'text-fg')} onClick={() => void resolveConflict('local')}>
              {confirming === 'local' ? '再点一次：用当前画布覆盖磁盘上的版本' : '保留当前版本'}
            </button>
          </span>
        ) : lastError ? (
          <span className="text-danger">{lastError}</span>
        ) : saving ? (
          <span className="flex items-center gap-1.5">
            <Spinner className="h-3 w-3" /> 保存中…
          </span>
        ) : (
          <span>{dirty ? '有改动，稍后自动保存' : '已自动保存'}</span>
        )}
      </div>

      <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-2">
        {isMockMode() && <span className="tc-demo rounded-md bg-amber-soft px-2 py-0.5 text-[12px] text-amber">演示模式 · 不调用引擎</span>}
        <SystemHud />
        <div ref={engineRef} className="relative">
          <button
            type="button"
            data-testid="engine-pill"
            onClick={() => setEngineOpen((o) => !o)}
            className={cn('tc-panel flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] text-fg transition-colors', engineOpen && 'ring-1 ring-amber/50')}
            aria-label={engineText} title={engine?.message}
          >
            <span className={cn('h-2 w-2 rounded-full', dot, starting && 'animate-pulse')} />
            <span className="tc-engine-text">{engineText}</span>
            {engine && engine.pending > 0 ? <span className="text-fg-3">· 排队 {engine.pending}</span> : null}
          </button>
          {engineOpen && <EnginePopover close={() => setEngineOpen(false)} engine={engine} starting={starting} />}
        </div>
        <ThemeButton />
        <IconButton
          label={inspectorOpen ? '收起右侧参数面板' : '展开右侧参数面板（选中节点后显示它的参数）'}
          active={inspectorOpen} disabled={!projectOpen}
          className="tc-panel h-9 w-9 rounded-full data-[active=true]:text-amber"
          onClick={() => {
            if (!useGraph.getState().selectedIds.length) useHost.getState().toast(inspectorOpen ? '已关闭自动展开参数面板' : '选中节点后将显示参数');
            setShell({ inspectorOpen: !inspectorOpen });
          }}
        >
          <PanelRight size={18} />
        </IconButton>
        <IconButton label="设置" className="tc-panel h-9 w-9 rounded-full" onClick={() => setShell({ settingsOpen: true, settingsTab: 'general' })}>
          <Settings size={18} />
        </IconButton>
      </div>
    </div>
  );
}

export function ThemeButton() {
  const mode = useThemeMode();
  const next: ThemeMode = mode === 'dark' ? 'light' : mode === 'light' ? 'system' : 'dark';
  return (
    <IconButton
      label={`外观：${THEME_LABEL[mode]}（点击切换为${THEME_LABEL[next]}）`}
      className="tc-panel h-9 w-9 rounded-full"
      onClick={() => setThemeMode(next)}
    >
      {mode === 'dark' ? <Moon size={17} /> : mode === 'light' ? <Sun size={17} /> : <Monitor size={17} />}
    </IconButton>
  );
}

function EnginePopover({ engine, starting, close }: { close: () => void; engine: EngineStatus | null; starting: boolean }) {
  const host = useHost();
  const settings = useHost((s) => s.settings);
  const setupRun = useHost((s) => s.setupRun);
  const setShell = useShell((s) => s.set);
  const [opening, setOpening] = useState(false);
  const state = engine?.state;
  const connected = state === 'connected';
  // A Studio of another version still has a page worth opening.
  const incompatible = state === 'incompatible';
  const needsSettings = state === 'not-found' || state === 'port-conflict';
  const busy = starting || opening;
  // The one-click install runs in the host; this is where to come back to it while it does, or after it stopped short.
  const setupActive = !!setupRun?.request && setupRun.state !== 'done';
  const setupRunning = setupRun?.state === 'running';
  const setupWords = setupRunning
    ? `正在安装引擎 ${setupRun.percent}% · ${setupRun.message}`
    : setupRun?.state === 'failed'
      ? `引擎安装停在「${setupRun.message}」没完成`
      : setupRun?.state === 'interrupted'
        ? '上次的引擎安装没装完'
        : setupRun?.state === 'cancelled'
          ? '引擎安装取消了，还没接着装'
          : '';
  const title = connected
    ? 'Tela Studio 已连接'
    : incompatible
      ? 'Tela Studio 的版本不兼容'
      : starting
        ? '正在启动 Tela Studio…'
        : state === 'port-conflict'
          ? 'Studio 的端口被别的程序占了'
          : state === 'not-found'
            ? '找不到 Tela Studio'
            : 'Tela Studio 没有在运行';
  // One button does the obvious thing: Studio is brought up first when it is down, then its page opens.
  const open = async () => {
    setOpening(true);
    try {
      await host.openStudio();
    } finally {
      setOpening(false);
    }
  };
  const primary = 'h-8 rounded-[10px] bg-fg px-3 text-[13px] font-medium text-[var(--color-on-fg)] hover:opacity-90 disabled:opacity-40';
  const secondary = 'h-8 rounded-[10px] bg-ink-3 px-3 text-[13px] text-fg hover:bg-ink-4 disabled:opacity-40';

  return (
    <div className="tc-fade-in absolute right-0 top-11 w-[340px] rounded-2xl bg-ink-5 p-4 text-fg shadow-menu ring-1 ring-line" data-testid="engine-popover">
      <div className="flex items-center gap-2 text-[14px] font-medium">
        {busy && <Spinner className="h-3.5 w-3.5" />}
        {title}
      </div>
      <div className="mt-1 whitespace-pre-line text-[12px] leading-relaxed text-fg-3">{engine?.message}</div>
      {engine?.detail && <div className="mt-1.5 whitespace-pre-line text-[12px] leading-relaxed text-fg-2">{engine.detail}</div>}
      {setupActive && (
        <button
          type="button"
          data-testid="engine-setup-progress"
          onClick={() => { close(); setShell({ setupOpen: true }); }}
          className={cn('mt-3 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[12px]', setupRunning ? 'bg-ink-3 text-fg hover:bg-ink-4' : 'bg-amber-soft text-amber hover:opacity-90')}
        >
          {setupRunning && <Spinner className="h-3.5 w-3.5 shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{setupWords}</span>
          <span className="shrink-0 text-fg-3">{setupRunning ? '查看进度' : '去看看'}</span>
        </button>
      )}
      {engine && (connected || incompatible) && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
          <dt className="text-fg-3">Studio</dt>
          <dd className="text-fg-2">{engine.studioVersion ?? '—'}</dd>
          <dt className="text-fg-3">引擎</dt>
          <dd className="text-fg-2">{engine.engineVersion ?? '—'}</dd>
          <dt className="text-fg-3">显卡</dt>
          <dd className="text-fg-2">{engine.gpu ? `${engine.gpu.name} · 空闲 ${engine.gpu.vramFreeGb.toFixed(1)} / ${engine.gpu.vramTotalGb.toFixed(0)} GB` : '—'}</dd>
          <dt className="text-fg-3">地址</dt>
          <dd className="truncate font-mono text-[11px] text-fg-2">{engine.baseUrl}</dd>
        </dl>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className={secondary} onClick={() => { close(); setShell({ settingsOpen: true, settingsTab: 'models' }); }}>模型下载</button>
        <button className={secondary} onClick={() => { close(); setShell({ settingsOpen: true, settingsTab: 'hardware' }); }}>环境检测</button>
        {needsSettings ? (
          <>
            {state === 'not-found' && (
              <button type="button" data-testid="engine-install" onClick={() => { close(); setShell({ setupOpen: true }); }} className={primary}>
                自动安装引擎
              </button>
            )}
            <button type="button" data-testid="engine-pick-install" onClick={() => { close(); setShell({ setupOpen: true }); }} className={state === 'not-found' ? secondary : primary}>
              {state === 'not-found' ? '选择已有安装文件夹' : '去设置'}
            </button>
          </>
        ) : (
          <>
            {!connected && !incompatible && (
              <button type="button" disabled={busy || !engine?.canLaunch} onClick={() => void host.startEngine()} className={primary}>
                {starting ? '启动中…' : '启动引擎'}
              </button>
            )}
            <button type="button" data-testid="engine-open" disabled={busy || (!connected && !incompatible && !engine?.canLaunch)} onClick={() => void open()} className={connected || incompatible ? primary : secondary}>
              {opening ? '正在打开…' : connected || incompatible ? '打开 Studio 界面' : '启动并打开 Studio'}
            </button>
          </>
        )}
        <button type="button" disabled={busy} onClick={() => void host.refreshEngine(true)} className={secondary}>
          重新检测
        </button>
      </div>
      {engine?.canLaunch && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-[12px] text-fg-2">
            打开画布时自动启动引擎
            <span className="block text-[11px] text-fg-3">{settings?.autoStartStudio ? '现在开着：勾上时已启动一次，以后每次打开画布也会自动拉起' : '勾上后现在就启动，以后每次打开画布也自动拉起'}</span>
          </span>
          <Switch checked={!!settings?.autoStartStudio} onChange={(on) => void host.saveSettings({ autoStartStudio: on })} label="打开画布时自动启动引擎" />
        </div>
      )}
      <div className="mt-3 flex items-center gap-3 text-[12px] text-fg-3">
        {engine?.canLaunch && (
          <button type="button" onClick={() => void host.revealStudio()} className="hover:text-fg">
            打开 Tela 安装文件夹
          </button>
        )}
        <button type="button" data-testid="engine-setup" onClick={() => { close(); setShell({ setupOpen: true }); }} className="hover:text-fg">
          检测 / 安装引擎…
        </button>
      </div>
    </div>
  );
}

export function LeftRail({ onAdd }: { onAdd: (x: number, y: number) => void }) {
  const tab = useShell((s) => s.leftTab);
  const open = useShell((s) => s.leftOpen);
  const rf = useReactFlow();
  const onUpload = () =>
    void pickMedia(['image', 'video'], true).then((items) => {
      if (!items.length) return;
      if (innerWidth < 880) useShell.getState().set({ leftOpen: false });
      const area = visibleArea(rf);
      if (area) placeMedia(items, { x: area.x + area.w / 2 - 160, y: area.y + area.h / 2 - 120 }, rf);
    });
  return (
    <div className="tc-rail tc-panel absolute left-4 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1 rounded-[26px] px-1.5 py-2">
      <IconButton label="添加节点" className="h-10 w-10 rounded-xl bg-fg text-[var(--color-on-fg)] hover:opacity-90"
        onClick={(e) => { const rect = e.currentTarget.getBoundingClientRect(); onAdd(rect.right + 16, rect.top); }}>
        <Plus size={20} />
      </IconButton>
      <IconButton label="上传图片 / 视频" className="h-11 w-11 rounded-2xl [&_svg]:h-5 [&_svg]:w-5" onClick={onUpload}>
        <Upload size={20} />
      </IconButton>
      <span className="my-0.5 h-px w-6 bg-line" />
      {TABS.map((t) => (
        <IconButton
          key={t.id} data-testid={'rail-' + t.id}
          label={t.label}
          active={open && tab === t.id}
          className="h-11 w-11 rounded-2xl data-[active=true]:bg-ink-4 [&_svg]:h-5 [&_svg]:w-5"
          onClick={() => {
            const s = useShell.getState();
            s.set({ leftTab: t.id, leftOpen: !s.leftOpen || s.leftTab !== t.id });
          }}
        >
          {t.icon}
        </IconButton>
      ))}
    </div>
  );
}

export function QueuePill() {
  const active = useRuns(selectActiveCount);
  const list = useRuns(selectRunList);
  const open = useShell((s) => s.queueOpen);
  const setOpen = (v: boolean) => useShell.getState().set({ queueOpen: v });
  const unsettled = list.filter((r) => r.state === 'unknown' || r.state === 'archive_failed').length;
  if (!active && !unsettled && !open) return null;
  return (
    <div className="tc-queue absolute bottom-4 right-4 z-30 flex flex-col items-end gap-2">
      {open && (
        <div className="tc-fade-in tc-panel max-h-[46vh] w-[360px] max-w-[94vw] overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between px-4 pb-2 pt-3">
            <span className="text-[14px] font-medium">任务队列</span>
            <IconButton label="收起" onClick={() => setOpen(false)}>
              <X size={16} />
            </IconButton>
          </div>
          <div className="max-h-[38vh] overflow-y-auto px-2 pb-2">
            {list.length === 0 && <div className="px-2 py-6 text-center text-[12px] text-fg-3">还没有任务</div>}
            {list.slice(0, 30).map((r) => (
              <QueueRow key={r.id} runId={r.id} />
            ))}
          </div>
        </div>
      )}
      <button
        type="button"
        data-testid="queue-pill"
        onClick={() => setOpen(!open)}
        className={cn('tc-panel flex h-10 items-center gap-2 rounded-full px-4 text-[13px] text-fg transition-colors hover:bg-ink-2', unsettled && 'ring-1 ring-amber/60')}
      >
        {active ? <Spinner className="h-3.5 w-3.5" /> : <Clock3 size={16} className="text-fg-2" />}
        {active ? `生成中 · ${active}` : unsettled ? `${unsettled} 个任务需要你看一下` : '队列'}
      </button>
    </div>
  );
}

function QueueRow({ runId }: { runId: string }) {
  const run = useRuns((s) => s.runs[runId]);
  const rf = useReactFlow();
  if (!run) return null;
  const tone = run.state === 'failed' ? 'text-danger' : run.state === 'unknown' || run.state === 'archive_failed' ? 'text-amber' : run.state === 'done' ? 'text-ok' : 'text-fg-2';
  return (
    <button
      type="button"
      onClick={() => {
        useShell.getState().set({ queueOpen: false });
        useGraph.getState().setSelected(run.nodeId);
        void fitToNodes(rf, [run.nodeId]);
      }}
      className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-ink-2"
    >
      <span className="grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-md bg-ink-3">
        {run.versions[0] ? (
          <MediaThumb media={run.versions[0].media} className="h-full w-full object-cover" />
        ) : run.state === 'queued' || run.state === 'running' ? (
          <Spinner />
        ) : (
          <span className={cn('text-[14px]', tone)}>!</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-fg">{run.title}</span>
        <span className={cn('block truncate text-[12px]', tone)}>
          {runSummary(run)}
          {run.state === 'done' && run.elapsedSec ? ` · ${fmtSec(run.elapsedSec)}` : ''}
        </span>
      </span>
      <span className="shrink-0 text-[11px] text-fg-3">{relTime(run.createdAt)}</span>
    </button>
  );
}
