// Tiny real-time CPU / RAM / GPU meter sitting just left of the engine pill.
// Sparklines come pre-filled from the server's rolling history, so it is useful on first paint.

import { useEffect, useState } from 'react';
import type { SystemStats } from '../../core/contract';
import { RPC } from '../../core/contract';
import { getClient, isMockMode } from '../bridge';
import { cn } from '../lib/cn';

function Sparkline({ values, color, max }: { values: number[]; color: string; max?: number }) {
  const data = values.length >= 2 ? values.slice(-28) : [values[0] ?? 0, values[0] ?? 0];
  const ceiling = Math.max(max ?? 100, ...data, 1);
  const w = 26;
  const h = 12;
  const pts = data
    .map((v, i) => {
      const x = (i / Math.max(1, data.length - 1)) * (w - 2) + 1;
      const y = h - 1.5 - (Math.min(v, ceiling) / ceiling) * (h - 3);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function MeterRow({ label, value, detail, sub, color }: { label: string; value: number | null; detail: string; sub?: string; color: string }) {
  return (
    <div className="py-1.5">
      <div className="flex items-center justify-between text-[12px]">
        <span className="font-medium text-fg">{label}</span>
        <span className="tabular-nums text-fg">{value === null ? '—' : `${Math.round(value)}%`}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-3">
        {value !== null && <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(2, Math.min(100, value))}%`, background: color }} />}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-fg-3">
        <span className="truncate" title={detail}>{detail}</span>
        {sub && <span className="shrink-0 tabular-nums">{sub}</span>}
      </div>
    </div>
  );
}

export function SystemHud() {
  const [stats, setStats] = useState<SystemStats | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let busy = false;
    const tick = async () => {
      if (!alive || busy) return;
      if (document.hidden) {
        timer = setTimeout(tick, 4000);
        return;
      }
      busy = true;
      try {
        const next = await getClient().call(RPC.systemStats, {});
        if (alive) setStats(next);
      } catch {
        /* keep last known sample */
      } finally {
        busy = false;
        if (alive) timer = setTimeout(tick, 2000);
      }
    };
    void tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const cpu = stats?.cpu.percent ?? null;
  const ram = stats?.ram.percent ?? null;
  const gpu = stats?.gpu ? stats.gpu.percent : null;
  const hot = (v: number | null) => v !== null && v >= 90;

  return (
    <div
      className="tc-panel tc-hud group relative flex h-9 shrink-0 cursor-default items-center gap-2.5 rounded-full px-3 text-fg"
      data-testid="system-hud"
      aria-label="电脑资源占用"
    >
      <div className="flex items-center gap-1">
        <span className="text-[10px] font-medium tracking-wide text-fg-3">GPU</span>
        {stats?.gpu ? <Sparkline values={stats.gpu.history} color="var(--hud-gpu)" /> : null}
        <span className={cn('w-[30px] text-right text-[11px] font-medium tabular-nums', hot(gpu) && 'text-danger')}>{gpu === null ? '—' : `${gpu}%`}</span>
      </div>
      <span className="h-3 w-px bg-line" />
      <div className="flex items-center gap-1">
        <span className="text-[10px] font-medium tracking-wide text-fg-3">CPU</span>
        {stats ? <Sparkline values={stats.cpu.history} color="var(--hud-cpu)" /> : null}
        <span className={cn('w-[30px] text-right text-[11px] font-medium tabular-nums', hot(cpu) && 'text-danger')}>{cpu === null ? '—' : `${cpu}%`}</span>
      </div>
      <span className="h-3 w-px bg-line" />
      <div className="flex items-center gap-1">
        <span className="text-[10px] font-medium tracking-wide text-fg-3">内存</span>
        {stats ? <Sparkline values={stats.ram.history} color="var(--hud-ram)" max={100} /> : null}
        <span className={cn('w-[30px] text-right text-[11px] font-medium tabular-nums', hot(ram) && 'text-danger')}>{ram === null ? '—' : `${ram}%`}</span>
      </div>

      <div className="pointer-events-none invisible absolute right-0 top-11 z-50 w-[276px] rounded-2xl border border-line bg-ink-1 p-3.5 opacity-0 shadow-menu transition-opacity duration-150 group-hover:visible group-hover:opacity-100">
        <div className="flex items-center justify-between pb-1 text-[11px] text-fg-3">
          <span>本机资源占用</span>
          <span>{stats ? '每 2 秒刷新' : '读取中…'}</span>
        </div>
        <MeterRow
          label="显卡 GPU"
          value={gpu}
          color="var(--hud-gpu)"
          detail={stats?.gpu ? stats.gpu.name : '未检测到 NVIDIA 显卡数据'}
          sub={
            stats?.gpu
              ? `显存 ${stats.gpu.vramUsedGb.toFixed(1)}/${stats.gpu.vramTotalGb.toFixed(0)}GB${stats.gpu.tempC !== null ? ` · ${stats.gpu.tempC}°C` : ''}`
              : undefined
          }
        />
        <MeterRow label="处理器 CPU" value={cpu} color="var(--hud-cpu)" detail={stats?.cpu.model ?? '读取中'} sub={stats ? `${stats.cpu.cores} 线程` : undefined} />
        <MeterRow
          label="内存 RAM"
          value={ram}
          color="var(--hud-ram)"
          detail={stats ? `已用 ${stats.ram.usedGb.toFixed(1)} / ${stats.ram.totalGb.toFixed(0)} GB` : '读取中'}
        />
        {isMockMode() && <div className="pt-1 text-[10px] text-amber">演示模式数据</div>}
      </div>
    </div>
  );
}
