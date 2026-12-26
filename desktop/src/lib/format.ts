import type { RunRecord } from '../../core/contract';

export function runSummary(run: Pick<RunRecord, 'state' | 'message' | 'error'>): string {
  if (run.state !== 'failed') return run.message;
  const raw = [run.message, run.error?.message, run.error?.detail].join(' ');
  if (/host RAM|RAM headroom|system memory|--ram-budget/i.test(raw)) {
    return '系统内存不足，生成失败。请缩短视频时长或降低分辨率后重试。';
  }
  if (/CUDA out of memory|out of (?:GPU )?memory|VRAM/i.test(raw)) {
    return '显存不足，生成失败。请降低分辨率或减少生成数量后重试。';
  }
  return run.message || run.error?.message || '生成失败，请查看运行记录。';
}

export function fmtSec(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '';
  if (sec < 60) return `${Math.round(sec)} 秒`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}

export function relTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, now - t) / 1000;
  if (diff < 10) return '刚刚';
  if (diff < 60) return `${Math.floor(diff)} 秒前`;
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function clock(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Two decimals at most, no trailing zeros. */
export function fmtNum(n: number): string {
  return String(Math.round(n * 100) / 100);
}
