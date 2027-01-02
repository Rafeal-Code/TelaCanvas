// The engine setup dialog: what this machine has, whether Tela can be installed here, and the
// one-click install itself (progress, failure, retry). Nothing here decides anything on its own:
// the host looks at the machine and runs the install; the dialog asks and shows.

import { Check, ExternalLink, FolderOpen, Play, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { SetupDownloadSource, SetupModelSet, SetupPlan, SetupRun, SetupStatus, SetupStep } from '../../core/contract';
import { RPC, bundleEstimateGb } from '../../core/contract';
import { getClient } from '../bridge';
import { cn } from '../lib/cn';
import { Button, Field, Modal, Select, Spinner, Switch, TextInput } from '../components/ui';
import { useHost } from '../state/host';
import { useShell } from '../state/shell';

/** The pipeline in order, as the host runs it (server/setup-runner.ts). */
const STEPS: Array<{ id: SetupStep; label: string }> = [
  { id: 'precheck', label: '检查显卡和磁盘' },
  { id: 'engine', label: '下载引擎' },
  { id: 'studio', label: '下载 Studio 界面' },
  { id: 'python', label: '准备 Python 环境' },
  { id: 'launch', label: '启动 Studio' },
  { id: 'envfix', label: '补齐运行库和 FFmpeg' },
  { id: 'models', label: '下载基础模型' },
  { id: 'verify', label: '验收' },
];

const MODEL_SETS: Array<{ value: SetupModelSet; label: string; desc: string }> = [
  { value: 'image', label: '最小可用', desc: '只出图' },
  { value: 'image-video', label: '完整常用', desc: '出图 + 视频' },
];

const SOURCES: Array<{ value: SetupDownloadSource; label: string }> = [
  { value: 'auto', label: '自动：先国内源，不行再换' },
  { value: 'modelscope', label: 'ModelScope（国内，推荐）' },
  { value: 'hf_mirror', label: 'HF-mirror（国内镜像）' },
  { value: 'huggingface', label: 'Hugging Face 官方（能直连时）' },
];

const STUDIO_STATE_TEXT: Record<SetupStatus['studio']['state'], string> = {
  running: '正在运行',
  installed: '已安装，没在运行',
  'not-installed': '没找到安装',
  incompatible: '版本不兼容',
  'port-conflict': '端口被别的程序占了',
};

const fail = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function SetupDialog() {
  const open = useShell((s) => s.setupOpen);
  const setShell = useShell((s) => s.set);
  const status = useHost((s) => s.setupStatus);
  const run = useHost((s) => s.setupRun);
  const form = useInstallForm(status);

  // Every time it opens: look at the machine again and read the install state (it may have moved while closed).
  useEffect(() => {
    if (!open) return;
    const host = useHost.getState();
    void host.refreshSetup(true).catch((e) => host.toast(`检测失败：${fail(e)}`, 'error'));
    getClient()
      .call(RPC.setupRun, {})
      .then((res) => useHost.setState({ setupRun: res.run }))
      .catch(() => {
        /* the install state arrives with the next event otherwise */
      });
  }, [open]);

  // Once the install is over, the summary at the top describes the machine as it was before: look again.
  const runState = run?.state;
  useEffect(() => {
    if (open && runState === 'done') void useHost.getState().refreshSetup(true).catch(() => undefined);
  }, [open, runState]);

  if (!open) return null;

  /** A run that is over and was acknowledged has no request: the dialog is back to the form. */
  const active = !!run?.request;
  const running = run?.state === 'running';
  const stuck = run?.state === 'failed' || run?.state === 'cancelled' || run?.state === 'interrupted';
  const finished = run?.state === 'done' && active;
  const close = () => {
    // Closing on the result screen means the same as "完成": the result is acknowledged.
    if (finished) void useHost.getState().dismissSetup().catch(() => undefined);
    setShell({ setupOpen: false });
  };

  const footer = running ? (
    <>
      <span className="mr-auto text-[12px] text-fg-3">关掉这个窗口安装也会在后台继续；右上角引擎按钮能随时回来看。</span>
      <Button variant="ghost" onClick={() => void useHost.getState().cancelSetup().catch((e) => useHost.getState().toast(fail(e), 'error'))} data-testid="setup-cancel">
        取消安装
      </Button>
      <Button variant="primary" onClick={close}>转到后台</Button>
    </>
  ) : stuck && run ? (
    <>
      <Button variant="ghost" onClick={() => void useHost.getState().dismissSetup().catch((e) => useHost.getState().toast(fail(e), 'error'))} data-testid="setup-dismiss">
        放弃并清除记录
      </Button>
      <Button variant="primary" icon={<RefreshCw size={14} />} onClick={() => void useHost.getState().retrySetup().catch((e) => useHost.getState().toast(fail(e), 'error'))} data-testid="setup-retry">
        {run.state === 'failed' ? '重试本步' : '继续安装'}
      </Button>
    </>
  ) : finished && run ? (
    <>
      <Button icon={<ExternalLink size={14} />} onClick={() => void useHost.getState().openStudio()}>打开 Studio 界面</Button>
      {/* "Done" acknowledges the result: the next visit starts from the form again. */}
      <Button variant="primary" onClick={() => { void useHost.getState().dismissSetup().catch(() => undefined); close(); }} data-testid="setup-finish">完成</Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={close}>关闭</Button>
      <Button variant="primary" disabled={!form.ready} onClick={() => void form.submit()} data-testid="setup-start">
        {form.busy ? '正在开始…' : form.reuse ? '接入这套安装' : '开始安装'}
      </Button>
    </>
  );

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      title="检测 / 安装引擎"
      description="Tela 引擎跑在 Tela Studio 里：这里看本机有没有、能不能装，也能一键装好。"
      width={720}
      footer={footer}
    >
      <div className="flex flex-col gap-4">
        {/* While the install is on, the machine as it was would be a distraction; once it is over, read it in full. */}
        <MachineSummary status={status} compact={running || !!stuck} />
        {(running || stuck) && run && <RunPanel run={run} />}
        {finished && run && <DonePanel run={run} />}
        {!active && <InstallForm form={form} />}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// What the machine has
// ---------------------------------------------------------------------------

function MachineSummary({ status, compact }: { status: SetupStatus | null; compact: boolean }) {
  const engineStarting = useHost((s) => s.engineStarting);
  const host = useHost();
  if (!status) {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-ink-2 px-3 py-3 text-[12px] text-fg-3">
        <Spinner className="h-3.5 w-3.5" /> 正在检测显卡、Studio、引擎和磁盘…
      </div>
    );
  }
  const { hardware: hw, studio, engine, models, disk, blockers, warnings } = status;
  const rows: Array<[string, ReactNode]> = [
    ['显卡', hw.gpu ? `${hw.gpu.name} · 显存 ${hw.gpu.vramTotalGb.toFixed(0)} GB · 驱动 ${hw.driver || '版本读不出'}` : '没检测到 NVIDIA 显卡（或者驱动没装好）'],
    [
      'Studio',
      <span data-testid="setup-studio-state">
        {studio.dir ? `${STUDIO_STATE_TEXT[studio.state]}${studio.version ? ` ${studio.version}` : ''}` : STUDIO_STATE_TEXT[studio.state]}
        {studio.dir && <span className="block truncate text-[11px] text-fg-3" title={studio.dir}>{studio.dir}</span>}
        {studio.others.length > 0 && <span className="block text-[11px] text-fg-3">另外发现 {studio.others.length} 处安装：{studio.others.join('；')}</span>}
      </span>,
    ],
    ['引擎', engine.present ? `${engine.version ?? '版本读不出'}${engine.path ? ` · ${engine.path}` : ''}` : '没有（装好 Studio 后会一起装）'],
    ['模型', `${models.image ? '✓' : '✗'} 出图　${models.video ? '✓' : '✗'} 出视频${models.dir ? ` · ${models.dir}` : ''}`],
    ['磁盘', `${disk.dir ?? '—'} 剩余 ${disk.freeGb === null ? '未知' : `${disk.freeGb.toFixed(0)} GB`}${disk.freeGb !== null && disk.freeGb < disk.warnBelowGb ? `（官方建议留 ${disk.warnBelowGb} GB 给模型）` : ''}`],
  ];
  const canStart = studio.state === 'installed' && !engineStarting;
  return (
    <section className={cn('flex flex-col gap-2', compact && 'opacity-80')}>
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-medium text-fg-2">本机情况</h3>
        <div className="flex items-center gap-3 text-[12px]">
          {canStart && (
            <button type="button" className="flex items-center gap-1 text-fg-2 hover:text-fg" onClick={() => void host.startEngine()} data-testid="setup-start-engine">
              <Play size={12} /> 启动引擎
            </button>
          )}
          {(studio.state === 'running' || studio.state === 'installed' || studio.state === 'incompatible') && (
            <button type="button" className="flex items-center gap-1 text-fg-2 hover:text-fg" onClick={() => void host.openStudio()}>
              <ExternalLink size={12} /> 打开 Studio 界面
            </button>
          )}
          <button type="button" className="flex items-center gap-1 text-fg-2 hover:text-fg" onClick={() => void host.refreshSetup(true).catch((e) => host.toast(`检测失败：${fail(e)}`, 'error'))} data-testid="setup-refresh">
            <RefreshCw size={12} /> 重新检测
          </button>
        </div>
      </div>
      {!compact && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl bg-ink-2 px-3 py-2.5 text-[12px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-fg-3">{k}</dt>
              <dd className="min-w-0 break-all text-fg-2">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {blockers.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-xl bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="setup-blockers">
          {blockers.map((b) => <li key={b}>✗ {b}</li>)}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-xl bg-amber-soft px-3 py-2 text-[12px] text-amber" data-testid="setup-warnings">
          {warnings.map((w) => <li key={w}>! {w}</li>)}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The form before an install
// ---------------------------------------------------------------------------

interface InstallFormState {
  dir: string;
  setDir(dir: string): void;
  models: SetupModelSet;
  setModels(m: SetupModelSet): void;
  source: SetupDownloadSource;
  setSource(s: SetupDownloadSource): void;
  autoStart: boolean;
  setAutoStart(on: boolean): void;
  /** What installing into `dir` would mean, as the host explains it. */
  plan: { plan: SetupPlan | null; freeGb: number | null; error: string | null; checking: boolean };
  busy: boolean;
  ready: boolean;
  reuse: boolean;
  submit(): Promise<void>;
}

function useInstallForm(status: SetupStatus | null): InstallFormState {
  const [dir, setDir] = useState(status?.disk.dir ?? '');
  const [models, setModels] = useState<SetupModelSet>('image');
  const [source, setSource] = useState<SetupDownloadSource>('auto');
  // Checked by default: someone installing wants it to come up with the canvas from then on.
  const [autoStart, setAutoStart] = useState(true);
  const [plan, setPlan] = useState<InstallFormState['plan']>({ plan: null, freeGb: null, error: null, checking: false });
  const [busy, setBusy] = useState(false);

  // The roomiest drive is where an install goes by default; it is only known once the host has looked.
  useEffect(() => {
    if (!dir && status?.disk.dir) setDir(status.disk.dir);
  }, [status?.disk.dir]);

  // What installing into that folder would mean, asked as the user types (never writes anything).
  useEffect(() => {
    const text = dir.trim();
    if (!text) {
      setPlan({ plan: null, freeGb: null, error: null, checking: false });
      return;
    }
    let cancelled = false;
    setPlan((p) => ({ ...p, checking: true }));
    const timer = setTimeout(() => {
      useHost.getState()
        .planSetup(text)
        .then((r) => !cancelled && setPlan({ plan: r.plan, freeGb: r.freeGb, error: null, checking: false }))
        .catch((e) => !cancelled && setPlan({ plan: null, freeGb: null, error: fail(e), checking: false }));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [dir]);

  const blocked = !!status && !status.canInstall;
  const ready = !!dir.trim() && !plan.checking && !plan.error && !blocked && !busy;
  const reuse = plan.plan?.kind === 'reuse';

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await useHost.getState().startSetup({ dir: dir.trim(), models, source, autoStart });
    } catch (e) {
      useHost.getState().toast(`没能开始安装：${fail(e)}`, 'error');
    }
    setBusy(false);
  };

  return { dir, setDir, models, setModels, source, setSource, autoStart, setAutoStart, plan, busy, ready, reuse, submit };
}

function InstallForm({ form }: { form: InstallFormState }) {
  const status = useHost((s) => s.setupStatus);
  const pickers = useHost((s) => s.pickers);
  const { dir, setDir, models, setModels, source, setSource, autoStart, setAutoStart, plan } = form;

  const browse = async () => {
    try {
      const r = await getClient().call(RPC.dialogPickFolder, { title: '选择 Tela 的安装位置' });
      if (r.path) setDir(r.path);
    } catch (e) {
      useHost.getState().toast(fail(e), 'error');
    }
  };

  const blocked = !!status && !status.canInstall;
  return (
    <section className="flex flex-col gap-3" data-testid="setup-form">
      <h3 className="text-[13px] font-medium text-fg-2">{form.reuse ? '接入已有的安装' : '一键安装'}</h3>
      <Field label="安装到哪个文件夹" hint="装在它的 Tela 子文件夹里；如果那里已经是一套 Tela，就直接接入，不会重新下载">
        <div className="flex items-center gap-2">
          <TextInput value={dir} onChange={(e) => setDir(e.target.value)} spellCheck={false} placeholder="例如 E:\\AI" className="flex-1" data-testid="setup-dir" />
          {pickers && (
            <Button icon={<FolderOpen size={14} />} onClick={() => void browse()} data-testid="setup-browse">浏览…</Button>
          )}
        </div>
        <div className={cn('text-[12px]', plan.error ? 'text-danger' : 'text-fg-3')} data-testid="setup-plan">
          {plan.checking ? '看这个文件夹…' : plan.error ? plan.error : plan.plan ? `${plan.plan.message} 这个盘剩余 ${plan.freeGb === null ? '未知' : `${plan.freeGb.toFixed(0)} GB`}。` : '先选一个位置。'}
        </div>
      </Field>
      <Field label="要下载的基础模型" hint="Studio 会按显卡推荐精度（显存 8 GB 一般是 INT4）；大小是粗估，Studio 跑的时候按实际清单来">
        <div className="grid grid-cols-2 gap-2">
          {MODEL_SETS.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={models === m.value}
              onClick={() => setModels(m.value)}
              className={cn('rounded-xl border px-3 py-2.5 text-left transition-colors', models === m.value ? 'border-amber bg-amber-soft text-fg' : 'border-line bg-ink-2 text-fg hover:border-line-strong')}
              data-testid={`setup-models-${m.value}`}
            >
              <div className="text-[13px] font-medium">{m.label} <span className="text-fg-3">· {m.desc}</span></div>
              <div className="mt-0.5 text-[11px] text-fg-3">模型约 {bundleEstimateGb(m.value, 'int4')} GB</div>
            </button>
          ))}
        </div>
      </Field>
      <Field label="模型从哪里下" hint="国内网络选自动或 ModelScope 最稳；引擎和界面两个安装包走 GitHub，路线在「设置」里换">
        <Select ariaLabel="模型下载源" className="w-full rounded-lg bg-ink-2" value={source} options={SOURCES} onChange={setSource} />
      </Field>
      <div className="flex items-center justify-between gap-3 text-[13px] text-fg-2">
        <span>
          装好后自动启动引擎
          <span className="block text-[11px] text-fg-3">以后每次打开画布也会自动拉起 Studio</span>
        </span>
        <Switch checked={autoStart} onChange={setAutoStart} label="装好后自动启动引擎" />
      </div>
      <button type="button" className="self-start text-[12px] text-fg-3 hover:text-fg" onClick={() => useShell.getState().set({ setupOpen: false, settingsOpen: true, settingsTab: 'general' })}>
        GitHub 下载路线在「设置」里改 →
      </button>
      {blocked && <div className="rounded-xl bg-danger/10 px-3 py-2 text-[12px] text-danger">上面标红的问题解决之前不能一键装。</div>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The install while it runs, and when it stops short
// ---------------------------------------------------------------------------

function useElapsed(startedAt: string | null, ticking: boolean): string {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => bump((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  if (!startedAt) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(startedAt).getTime()) / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m} 分 ${s % 60} 秒` : `${s} 秒`;
}

function RunPanel({ run }: { run: SetupRun }) {
  const running = run.state === 'running';
  const elapsed = useElapsed(run.startedAt, running);
  const failed = run.state === 'failed';
  const headline = failed ? `${stepLabel(run.step)}没完成` : run.state === 'cancelled' ? '安装取消了' : run.state === 'interrupted' ? '上次没装完' : run.message;
  return (
    <section className="flex flex-col gap-3" data-testid="setup-run">
      <div className="flex items-center gap-3">
        {running && <Spinner className="h-4 w-4 shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium">{headline}</div>
          {running && run.message !== headline && <div className="truncate text-[12px] text-fg-3">{run.message}</div>}
        </div>
        <div className="shrink-0 text-[13px] tabular-nums text-fg-2">{run.percent}%{elapsed ? ` · ${elapsed}` : ''}</div>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-3" role="progressbar" aria-valuenow={run.percent} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn('h-full rounded-full transition-[width] duration-300', failed ? 'bg-danger' : 'bg-fg')} style={{ width: `${run.percent}%` }} />
      </div>
      <ol className="flex flex-col gap-1">
        {STEPS.map((s) => {
          const done = run.done.includes(s.id);
          const current = run.step === s.id && !done;
          return (
            <li key={s.id} className={cn('flex items-start gap-2 text-[12px]', done ? 'text-fg-2' : current ? 'text-fg' : 'text-fg-3')} data-testid={`setup-step-${s.id}`} data-state={done ? 'done' : current ? run.state : 'pending'}>
              <span className="mt-0.5 w-3.5 shrink-0 text-center">
                {done ? <Check size={12} className="inline text-ok" /> : current ? (failed ? <X size={12} className="inline text-danger" /> : running ? <Spinner className="h-3 w-3" /> : <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber" />) : <span className="inline-block h-1.5 w-1.5 rounded-full bg-line-strong" />}
              </span>
              <span className="min-w-0 flex-1">
                {s.label}
                {current && !running && run.message && run.message !== headline && <span className="block truncate text-fg-3">{run.message}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {run.error && (
        <div className={cn('rounded-xl px-3 py-2 text-[12px]', failed ? 'bg-danger/10 text-danger' : 'bg-amber-soft text-amber')} data-testid="setup-error">
          {run.error}
        </div>
      )}
      {run.detail && (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-ink-2 px-3 py-2 font-mono text-[11px] leading-relaxed text-fg-2" data-testid="setup-detail">
          {run.detail}
        </pre>
      )}
    </section>
  );
}

function DonePanel({ run }: { run: SetupRun }) {
  return (
    <section className="flex flex-col gap-2 rounded-xl bg-ok/10 px-3 py-3 text-[13px]" data-testid="setup-done">
      <div className="flex items-center gap-2 font-medium text-ok">
        <Check size={16} /> {run.message || '引擎就绪'}
      </div>
      <div className="text-[12px] text-fg-2">
        Studio {run.studioVersion ?? ''} · 引擎 {run.engineVersion ?? ''}
        {run.dir && <span className="block break-all text-fg-3">{run.dir}</span>}
      </div>
    </section>
  );
}

function stepLabel(step: SetupRun['step']): string {
  return STEPS.find((s) => s.id === step)?.label ?? '安装';
}
