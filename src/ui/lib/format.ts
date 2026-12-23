// Tiny display formatters for the panel — one place so float noise and broken dates never reach the screen.
import { round1 } from '../../core/selectors';

/** Duration for humans: "5" / "13.1" — at most one decimal, never 13.100000000000001 and never a trailing .0. */
export function fmtSeconds(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—';
  return String(round1(seconds));
}

/** 人物头像取字：去掉“小 / 老 / 阿”称呼前缀后取首字（小满→满、老陈→陈、阿霞→霞），无前缀或单字名取首字。 */
export function avatarChar(name: string): string {
  const chars = Array.from((name ?? '').trim());
  if (!chars.length) return '';
  return chars.length > 1 && (chars[0] === '小' || chars[0] === '老' || chars[0] === '阿') ? chars[1] : chars[0];
}

/** e.g. "2026/12/20 22:09"; empty string (never "Invalid Date") for missing or broken values. */
export function fmtTime(value: string | number | Date | null | undefined): string {
  const d = value == null ? null : new Date(value);
  if (!d || Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
