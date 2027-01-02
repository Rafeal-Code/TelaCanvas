// Settings, new/open project, toasts.

import { Download, ExternalLink, FolderOpen, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppSettings, ProjectSummary } from '../../core/contract';
import { RPC } from '../../core/contract';
import { getClient, isMockMode } from '../bridge';
import { StudioPanel } from './StudioPanel';
import { cn } from '../lib/cn';
import { relTime } from '../lib/format';
import { Button, Field, Modal, Select, Switch, TextInput } from '../components/ui';
import { useHost } from '../state/host';
import { useShell } from '../state/shell';
import { setThemeMode } from '../lib/theme';

/** The GitHub routes the one-click install knows; anything else is typed in as a mirror prefix. */
const knownMirrors = [
  { value: 'auto', label: '自动：先直连 GitHub，慢了再换镜像' },
  { value: 'off', label: '只用 GitHub 直连，不走镜像' },
  { value: 'https://ghproxy.net/', label: '镜像 ghproxy.net' },
  { value: 'https://gh-proxy.com/', label: '镜像 gh-proxy.com' },
];

export function SettingsDialog() {
  const open = useShell((s) => s.settingsOpen);
  const tab = useShell(s => s.settingsTab);
  const settings = useHost((s) => s.settings);
  const version = useHost((s) => s.appVersion);
  const [draft, setDraft] = useState<AppSettings | null>(null);
  useEffect(() => {
    if (open && settings) setDraft(structuredClone(settings));
  }, [open, settings]);
  if (!draft) return null;
  const set = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => setDraft({ ...draft, [key]: value });
  const save = async () => {
    await useHost.getState().saveSettings(draft);
    useShell.getState().set({ settingsOpen: false });
    useHost.getState().toast('设置已保存', 'ok');
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => useShell.getState().set({ settingsOpen: o })}
      title="设置"
      width={760}
      footer={tab === 'general' && (
        <>
          <Button variant="ghost" onClick={() => useShell.getState().set({ settingsOpen: false })}>
            取消
          </Button>
          <Button variant="primary" onClick={() => void save()}>
            保存
          </Button>
        </>
      )}
    >
      <nav className="sticky top-0 z-10 mb-4 flex gap-1 border-b border-line bg-ink-1 pb-2">
        {(['general','models','hardware'] as const).map((id,i) => <button key={id} aria-pressed={tab===id} className={cn('rounded-lg px-3 py-2 text-[13px]', tab===id ? 'bg-ink-4 text-fg' : 'text-fg-3 hover:text-fg')} onClick={(e) => { e.currentTarget.parentElement!.parentElement!.scrollTop=0; useShell.getState().set({settingsTab:id}); }}>{['常规','模型下载','环境检测'][i]}</button>)}
      </nav>
      {tab !== 'general' ? <StudioPanel tab={tab}/> : <div className="flex flex-col gap-4">
        <section>
          <h3 className="mb-2 text-[13px] font-medium text-fg-2">外观主题</h3>
          <div className="grid grid-cols-3 gap-2">
            {([{id:'dark',label:'深色',desc:'夜间创作，护眼专注'},{id:'light',label:'浅色',desc:'明亮纸感，清晰干净'},{id:'system',label:'跟随系统',desc:'白天浅色、晚上深色'}] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={draft.theme === t.id}
                onClick={() => { set('theme', t.id); setThemeMode(t.id); }}
                className={cn('rounded-xl border px-3 py-2.5 text-left transition-colors', draft.theme === t.id ? 'border-amber bg-amber-soft text-fg' : 'border-line bg-ink-2 text-fg hover:border-line-strong')}
              >
                <div className="text-[13px] font-medium">{t.label}</div>
                <div className="mt-0.5 text-[11px] text-fg-3">{t.desc}</div>
              </button>
            ))}
          </div>
        </section>
        <section>
          <h3 className="mb-2 flex items-center justify-between text-[13px] font-medium text-fg-2">
            <span>Tela Studio</span>
            <Button variant="ghost" icon={<Download size={14} />} onClick={() => useShell.getState().set({ settingsOpen: false, setupOpen: true })}>
              检测 / 安装引擎…
            </Button>
          </h3>
          <div className="flex flex-col gap-3">
            <Field label="Studio 地址" hint="和 Studio 里显示的端口一致">
              <TextInput value={draft.studioBaseUrl} onChange={(e) => set('studioBaseUrl', e.target.value)} spellCheck={false} />
            </Field>
            <Field label="Studio 安装目录" hint="用来帮你启动引擎">
              <TextInput value={draft.studioDir ?? ''} onChange={(e) => set('studioDir', e.target.value.trim() || null)} spellCheck={false} placeholder="例如 E:\small model\Tela" />
            </Field>
            <div className="flex items-center justify-between gap-3 text-[13px] text-fg-2">
              <span>
                打开画布时自动启动引擎
                <span className="block text-[11px] text-fg-3">保存后立刻启动一次；以后每次打开画布也会自动拉起</span>
              </span>
              <Switch checked={draft.autoStartStudio} onChange={(v) => set('autoStartStudio', v)} label="打开画布时自动启动引擎" />
            </div>
            <Field label="一键安装的 GitHub 下载路线" hint="国内直连慢就换镜像；镜像站地址经常变，也可以自己填">
              <Select
                ariaLabel="GitHub 下载路线"
                className="w-full rounded-lg bg-ink-2"
                value={knownMirrors.some((m) => m.value === draft.githubMirror) ? draft.githubMirror : 'custom'}
                options={[...knownMirrors, { value: 'custom', label: '自定义镜像前缀…' }]}
                onChange={(v) => {
                  if (v !== 'custom') set('githubMirror', v);
                }}
              />
            </Field>
            {!knownMirrors.some((m) => m.value === draft.githubMirror) && (
              <TextInput value={draft.githubMirror} onChange={(e) => set('githubMirror', e.target.value.trim())} spellCheck={false} placeholder="https://ghproxy.net/" />
            )}
          </div>
        </section>
        <section>
          <h3 className="mb-2 text-[13px] font-medium text-fg-2">文件</h3>
          <div className="flex flex-col gap-3">
            <Field label="新建工程的存放位置">
              <TextInput value={draft.projectsDir} onChange={(e) => set('projectsDir', e.target.value)} spellCheck={false} />
            </Field>
            <Field label="FFmpeg 路径" hint="留空 = 用系统里的">
              <TextInput value={draft.ffmpegPath ?? ''} onChange={(e) => set('ffmpegPath', e.target.value.trim() || null)} spellCheck={false} placeholder="ffmpeg" />
            </Field>
            <label className="flex items-center justify-between text-[13px] text-fg-2">
              <span>
                生成时每隔几秒问一次进度
                <span className="block text-[11px] text-fg-3">越小越及时，也越占一点资源</span>
              </span>
              <input
                type="number"
                min={1}
                max={15}
                value={draft.pollSeconds}
                onChange={(e) => set('pollSeconds', Math.max(1, Math.min(15, Number(e.target.value) || 3)))}
                className="h-8 w-16 rounded-lg bg-ink-3 px-2 text-[13px] text-fg focus:outline-none"
              />
            </label>
          </div>
        </section>
        <section>
          <h3 className="mb-2 text-[13px] font-medium text-fg-2">素材库文件夹</h3>
          {draft.libraryRoots.length === 0 && <div className="text-[12px] text-fg-3">还没有添加。在左侧素材库里点「添加文件夹」。</div>}
          {draft.libraryRoots.map((r) => (
            <div key={r} className="mb-1.5 flex items-center gap-2 rounded-lg bg-ink-2 px-2.5 py-1.5 text-[12px]">
              <span className="min-w-0 flex-1 truncate text-fg-2">{r}</span>
              <button type="button" className="text-fg-3 hover:text-danger" onClick={() => set('libraryRoots', draft.libraryRoots.filter((x) => x !== r))}>
                移除
              </button>
            </div>
          ))}
        </section>
        <div className="rounded-xl bg-ink-2 px-3 py-2 text-[12px] text-fg-3">
          TelaCanvas {version}
          {isMockMode() ? ' · 演示模式（#mock=1）' : ''} · 引擎由本机 Tela Studio 提供
        </div>
      </div>}
    </Modal>
  );
}

export function ProjectDialog() {
  const mode = useShell((s) => s.projectDialog);
  const set = useShell((s) => s.set);
  const projects = useHost((s) => s.projects);
  const current = useHost((s) => s.projectDir);
  const projectsDir = useHost((s) => s.settings?.projectsDir ?? '');
  const [tab, setTab] = useState<'open' | 'new'>('open');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mode === 'new') setTab('new');
    if (mode === 'open') setTab('open');
    void useHost.getState().refreshProjects();
  }, [mode]);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await useHost.getState().createProject(title.trim() || '未命名画布');
      set({ projectDialog: null });
      setTitle('');
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '新建失败', 'error');
    }
    setBusy(false);
  };
  const openProject = async (dir: string) => {
    setBusy(true);
    try {
      await useHost.getState().openProject(dir);
      set({ projectDialog: null });
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '打开失败', 'error');
    }
    setBusy(false);
  };

  return (
    <Modal
      open={mode !== null}
      onOpenChange={(o) => !o && set({ projectDialog: null })}
      title={tab === 'new' ? '新建画布' : '打开画布'}
      width={620}
      footer={
        tab === 'new' ? (
          <>
            <Button variant="ghost" onClick={() => setTab('open')}>
              返回
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void create()}>
              新建
            </Button>
          </>
        ) : (
          <>
            <span title={projectsDir} className="mr-auto min-w-0 truncate text-[12px] text-fg-3">保存位置 · {projectsDir.split(/[\\/]/).pop()}</span>
            <Button variant="ghost" icon={<ExternalLink size={14} />} onClick={() => void getClient().call(RPC.projectReveal, {})}>
              打开工程文件夹
            </Button>
            <Button variant="primary" icon={<Plus size={14} />} onClick={() => setTab('new')}>
              新建画布
            </Button>
          </>
        )
      }
    >
      {tab === 'new' ? (
        <div className="flex flex-col gap-3">
          <Field label="给画布起个名字">
            <TextInput autoFocus value={title} placeholder="比如：基石 · 夜港栈桥" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && void create()} />
          </Field>
          <p className="text-[12px] text-fg-3">每个画布是一个文件夹，里面放画布本身和生成出来的图片、视频。你原有的素材不会被复制进来。</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {projects.length === 0 && <div className="rounded-xl border border-dashed border-line-strong px-3 py-8 text-center text-[12px] text-fg-3">还没有画布，点右下角「新建画布」。</div>}
          {projects.map((p) => (
            <ProjectRow key={p.dir} p={p} active={p.dir === current} busy={busy} onOpen={() => void openProject(p.dir)} />
          ))}
        </div>
      )}
    </Modal>
  );
}

function ProjectRow({ p, active, busy, onOpen }: { p: ProjectSummary; active: boolean; busy: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onOpen}
      className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-ink-2', active && 'bg-ink-2')}
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-ink-3 text-fg-2">
        <FolderOpen size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] text-fg">{p.title}</span>
        <span title={p.dir} className="block truncate text-[12px] text-fg-3">{p.dir.split(/[\\/]/).pop()}</span>
      </span>
      <span className="shrink-0 text-[11px] text-fg-3">{active ? '当前' : relTime(p.updatedAt)}</span>
    </button>
  );
}

export function Toasts() {
  const toasts = useHost((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none absolute bottom-[64px] left-1/2 z-[90] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cn(
            'tc-fade-in pointer-events-auto flex max-w-[560px] items-start gap-2 rounded-xl px-3.5 py-2.5 text-[13px] shadow-menu',
            t.kind === 'error' ? 'bg-ink-5 text-danger ring-1 ring-danger/40' : t.kind === 'ok' ? 'bg-ink-5 text-fg ring-1 ring-ok/40' : 'bg-ink-5 text-fg ring-1 ring-line',
          )}
        >
          <span className="mt-0.5 shrink-0">{t.kind === 'error' ? '!' : t.kind === 'ok' ? '✓' : '·'}</span>
          <span className="leading-relaxed">{t.text}</span>
        </div>
      ))}
    </div>
  );
}
