import { useEffect, useState } from 'react';
import { Cpu, Download, FolderOpen, HardDrive, MemoryStick, Monitor, RefreshCw } from 'lucide-react';
import { RPC, type SystemReport } from '../../core/contract';
import { getClient } from '../bridge';
import { Button, Select, TextInput } from '../components/ui';
import { useHost } from '../state/host';

const sources = [
  { value: 'auto', label: '自动选择' },
  { value: 'modelscope', label: 'ModelScope' },
  { value: 'hf_mirror', label: 'HF 镜像' },
  { value: 'huggingface', label: 'Hugging Face' },
];
const status = (ok: boolean | null) => (ok === null ? '未检测' : ok ? '正常' : '缺失');
const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请重新检测');

function Hardware({ data: d }: { data: SystemReport }) {
  const ffmpeg = useHost((s) => s.ffmpeg);
  const gpu = d.gpu;
  const cards = [
    { Icon: Cpu, label: '处理器', name: d.cpu, detail: d.threads + ' 个逻辑处理器' },
    { Icon: Monitor, label: '显卡', name: gpu?.name || '未获取显卡信息', detail: d.driver ? '驱动 ' + d.driver : '请检查 Studio 连接和驱动' },
    { Icon: MemoryStick, label: '系统内存', name: d.free + ' / ' + d.ram + ' GB 可用', used: 1 - d.free / d.ram },
    {
      Icon: HardDrive,
      label: '显存',
      name: gpu ? gpu.vramFreeGb + ' / ' + gpu.vramTotalGb + ' GB 可用' : '暂无数据',
      used: gpu?.vramTotalGb ? 1 - gpu.vramFreeGb / gpu.vramTotalGb : undefined,
    },
  ];
  return (
    <div className="grid gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {cards.map(({ Icon, label, name, detail, used }) => (
          <div key={label} className="rounded-xl border border-line bg-ink-2 p-4">
            <div className="mb-2 flex items-center gap-2 text-fg-3">
              <Icon size={16} />
              {label}
            </div>
            <strong className="font-medium">{name}</strong>
            {detail && <div className="mt-1 text-xs text-fg-3">{detail}</div>}
            {used !== undefined && (
              <div title={Math.round(used * 100) + '% 已用'} className="mt-3 h-1.5 overflow-hidden rounded bg-ink-4">
                <div className={used > 0.85 ? 'h-full bg-amber' : 'h-full bg-fg-2'} style={{ width: Math.min(100, Math.max(0, used * 100)) + '%' }} />
              </div>
            )}
          </div>
        ))}
      </div>
      {d.free < Math.max(3, d.ram * 0.13) && <p className="text-amber">系统内存偏紧，视频解码可能失败。建议先缩短视频或释放内存。</p>}
      <dl className="divide-y divide-line rounded-xl bg-ink-2 px-4">
        {Object.entries({
          操作系统: d.os,
          Studio: d.studio || '未连接',
          'CUDA / cuBLAS': (d.cuda || '—') + ' / ' + status(d.blas),
          'FFmpeg · 画布 / Studio': status(ffmpeg?.ok ?? null) + ' / ' + status(d.ffmpeg),
          模型盘可用空间: d.available === null ? '未检测' : d.available + ' GB',
          引擎建议精度: d.recommended.toUpperCase() || '—',
        }).map(([label, value]) => (
          <div className="flex justify-between gap-3 py-2.5" key={label}>
            <dt className="text-fg-3">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function StudioPanel({ tab }: { tab: 'models' | 'hardware' }) {
  const [data, setData] = useState<SystemReport>();
  const [dir, setDir] = useState('');
  const [source, setSource] = useState('auto');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState('全部');
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dismissedError, setDismissedError] = useState('');
  const [notice, setNotice] = useState('');
  const refresh = async (success = '') => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await getClient().call(RPC.systemReport, {});
      setData(res);
      setDir(res.dir);
      setSource(res.source);
      setIds([]);
      setNotice(success);
    } catch (e) {
      setData(undefined);
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (!data?.busy) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const task = await getClient().call(RPC.modelProgress, {});
        if (stopped) return;
        if (!task.active) {
          setNotice('');
          await refresh();
          return;
        }
        setNotice(task.progressText || 'Studio 正在处理任务…');
        timer = setTimeout(poll, 2500);
      } catch (e) {
        if (!stopped) setError(message(e));
      }
    };
    timer = setTimeout(poll, 2000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [data]);
  const apply = async (download: boolean) => {
    if (!data || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await getClient().call(RPC.modelApply, { dir: dir.trim(), source, ids: download ? ids : [] });
      if (download) {
        setData({ ...data, busy: true, downloading: true, source, error: '', progress: '' });
        setNotice('已提交给 Studio，关闭设置后仍会继续下载');
        setIds([]);
      } else {
        await refresh('模型配置已应用');
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const items = data?.catalog || [];
  const categories: Record<string, string> = {
    diffusion_models: '扩散模型',
    text_encoders: '文本编码器',
    vae: '编解码器',
    loras: 'LoRA',
    latent_upscale_models: '潜空间放大',
    controlnet: '控制网络',
    upscale_models: '超分模型',
  };
  const list = items.filter(
    (m) =>
      (!category || m.category === category) &&
      (filter === '全部' || m.installed === (filter === '已安装')) &&
      [m.name, m.filename, m.category, m.precision].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  const size = items.reduce((sum, m) => sum + (ids.includes(m.id) ? m.size : 0), 0);
  const locked = busy || data?.busy || !data?.studio.startsWith('0.5.');
  const changed = dir.trim() !== data?.dir;
  const short = data?.available != null && data.available < size;
  return (
    <div className="grid min-w-0 gap-3 text-[13px]">
      <header className="flex items-center justify-between gap-2 text-fg-2">
        <span>
          {busy
            ? '正在检测…'
            : !data
              ? '无法读取画布服务的环境信息'
              : !data.studio
              ? 'Studio 未连接，可在常规设置中检查地址'
              : !data.studio.startsWith('0.5.')
                ? '请连接 Studio 0.5.x'
                : tab === 'hardware'
                  ? '本机环境'
                  : '图片' +
                    (data.image ? '就绪' : '未就绪') +
                    '　视频' +
                    (data.video ? '就绪' : '未就绪') +
                    (data.recommended ? '　建议 ' + data.recommended.toUpperCase() : '')}
        </span>
        <Button
          size="xs"
          disabled={busy}
          icon={<RefreshCw size={13} />}
          onClick={() => {
            setNotice('');
            void refresh();
          }}
        >
          重新检测
        </Button>
      </header>
      {(error || data?.error) && (error || data?.error) !== dismissedError && (
        <div className="flex items-start gap-2" role="alert">
          <p className="min-w-0 flex-1 break-all text-danger">{error || data?.error}</p>
          <Button size="xs" variant="ghost" onClick={() => setDismissedError(error || data?.error || '')}>
            知道了
          </Button>
        </div>
      )}
      {(notice || data?.busy) && (
        <p role="status" className="break-all text-amber">
          {notice || data?.progress || 'Studio 忙碌中'}
        </p>
      )}
      {data &&
        (tab === 'hardware' ? (
          <Hardware data={data} />
        ) : (
          <>
            <div className="grid min-w-0 gap-2 rounded-xl bg-ink-2 p-3">
              <label htmlFor="model-dir" className="text-xs text-fg-2">
                Studio 模型目录　{data.available !== null && !changed && '可用 ' + data.available + ' GB'}
              </label>
              <div className="flex items-center gap-2">
                <TextInput id="model-dir" className="min-w-0 flex-1" disabled={locked} value={dir} onChange={(e) => setDir(e.target.value)} />
                <Button
                  disabled={locked}
                  icon={<FolderOpen size={14} />}
                  onClick={async () => {
                    try {
                      const r = await getClient().call(RPC.dialogPickFolder, { title: '选择 Studio 模型目录' });
                      if (r.path) setDir(r.path);
                    } catch (e) {
                      setError(message(e));
                    }
                  }}
                >
                  浏览
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-fg-2">下载源</span>
                <Select ariaLabel="下载源" value={source} options={sources} onChange={setSource} />
                <Button
                  className="ml-auto"
                  disabled={locked || !dir.trim() || (!changed && source === data.source)}
                  onClick={() => void apply(false)}
                >
                  应用配置
                </Button>
              </div>
              {changed && <p className="text-xs text-amber">先应用目录再下载，原目录中的模型会保留。</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <TextInput className="min-w-32 flex-1" placeholder="搜索模型、精度或文件名" value={query} onChange={(e) => setQuery(e.target.value)} />
              <Select
                ariaLabel="模型类型"
                value={category}
                onChange={setCategory}
                options={[
                  { value: '', label: '全部类型' },
                  ...[...new Set(items.map((m) => m.category).filter(Boolean))].map((value) => ({ value, label: categories[value] || value })),
                ]}
              />
              {['全部', '已安装', '可下载'].map((f) => (
                <Button key={f} size="xs" variant={f === filter ? 'default' : 'ghost'} onClick={() => setFilter(f)}>
                  {f}
                </Button>
              ))}
            </div>
            <div className="max-h-[33dvh] min-w-0 divide-y divide-line overflow-y-auto rounded-xl border border-line" key={query + filter + category}>
              {list.map((m) => (
                <label key={m.id} className="flex items-center gap-3 px-3 py-2.5 hover:bg-ink-2">
                  <input
                    type="checkbox"
                    disabled={locked || m.installed || changed}
                    checked={m.installed || ids.includes(m.id)}
                    onChange={(e) => setIds(e.target.checked ? [...ids, m.id] : ids.filter((i) => i !== m.id))}
                  />
                  <span className="min-w-0 flex-1 break-words" title={m.description}>
                    {m.name}
                    <small className="mt-0.5 block truncate text-fg-3" title={m.filename}>
                      {m.filename}
                    </small>
                  </span>
                  <span className="text-right text-xs tabular-nums text-fg-2">
                    {m.size || '—'} GB{m.installed && <span className="block text-ok">已安装</span>}
                  </span>
                </label>
              ))}
              {!list.length && <p className="p-5 text-center text-fg-3">{items.length ? '没有匹配的模型' : '暂未获取模型清单'}</p>}
            </div>
            <div className="sticky bottom-0 flex flex-wrap items-center gap-2 bg-ink-1 py-1">
              <span>
                {short ? '空间不足' : list.length + ' 项 · 已选 ' + ids.length + ' 项'}　约 {size.toFixed(2)} GB
              </span>
              {!!ids.length && (
                <Button size="xs" variant="ghost" onClick={() => setIds([])}>
                  清空
                </Button>
              )}
              <Button
                className="ml-auto"
                icon={<Download size={14} />}
                variant="primary"
                disabled={locked || changed || !dir || !ids.length || short}
                onClick={() => void apply(true)}
              >
                {data.downloading ? '下载中…' : '开始下载'}
              </Button>
            </div>
          </>
        ))}
    </div>
  );
}
