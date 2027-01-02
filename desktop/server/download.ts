// Downloads for the one-click install: resumable (.part + Range), with a speed probe so a dead or
// crawling route is left quickly for the next one, a stall watchdog, size and sha256 checks.
// Only public release files are fetched here; no token or cookie is ever sent, to a mirror most of all.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ReadableStream as WebReadableStream } from 'stream/web';
import { Readable } from 'node:stream';

export type DownloadFetch = typeof fetch;
export type DownloadReason = 'http' | 'slow' | 'stalled' | 'network' | 'size' | 'checksum' | 'aborted';

export interface DownloadAttempt {
  url: string;
  error: string;
  reason: DownloadReason;
}

export class DownloadError extends Error {
  constructor(message: string, readonly reason: DownloadReason, readonly attempts: DownloadAttempt[] = []) {
    super(message);
    this.name = 'DownloadError';
  }
}

/** GitHub acceleration prefixes tried (after the direct route) when the setting is 'auto'. */
export const PUBLIC_MIRRORS = ['https://ghproxy.net/', 'https://gh-proxy.com/'];
export const DEFAULT_PROBE_MS = 5_000;
export const DEFAULT_MIN_BYTES_PER_SECOND = 300 * 1024;
export const DEFAULT_HEADER_TIMEOUT_MS = 20_000;
export const DEFAULT_STALL_MS = 60_000;
const UA = 'TelaCanvas-setup/0.1 (+local canvas installer)';

/**
 * The routes a release file is tried on, in order. 'off' is the direct route only; 'auto' is
 * direct first (the probe drops it when it crawls) then the public mirrors; anything else is a
 * mirror prefix (or a `{url}` template) the user chose, tried first with the direct route behind it.
 */
export function candidateUrls(url: string, githubMirror: string): string[] {
  if (githubMirror === 'off') return [url];
  if (githubMirror === 'auto') return [url, ...PUBLIC_MIRRORS.map((m) => m + url)];
  const custom = githubMirror.includes('{url}') ? githubMirror.replaceAll('{url}', url) : githubMirror + url;
  return custom === url ? [url] : [custom, url];
}

/** `github.com` or `ghproxy.net`: enough to tell routes apart in a message, never the signed query string. */
export function routeLabel(url: string): string {
  try {
    return new URL(url).host || url.slice(0, 40);
  } catch {
    return url.slice(0, 40);
  }
}

export interface DownloadOptions {
  /** Tried in order; each one resumes what the previous ones already fetched. */
  urls: string[];
  /** Final path. The in-progress file is `<dest>.part` next to it. */
  dest: string;
  /** Size the release metadata announced; the finished file must match exactly. */
  expectedBytes?: number | null;
  /** Hex sha256 from the release; checked before the file is put in place. */
  sha256?: string | null;
  onProgress?: (p: { done: number; total: number | null; url: string }) => void;
  probeMs?: number;
  minBytesPerSecond?: number;
  headerTimeoutMs?: number;
  stallMs?: number;
  fetchImpl?: DownloadFetch;
  signal?: AbortSignal;
  /** Extra headers for every request (no credentials ever belong here). */
  headers?: Record<string, string>;
}

export interface DownloadResult {
  bytes: number;
  url: string;
  /** Bytes a previous attempt had already fetched and this one continued from. */
  resumedFrom: number;
}

function fileBytes(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** Total size from the response: the Content-Range total when present, else Content-Length. */
function totalOf(res: Response, have: number): number | null {
  const range = res.headers.get('content-range');
  if (range) {
    const total = /\/(\d+|\*)\s*$/.exec(range)?.[1];
    if (total && total !== '*') return Number(total);
  }
  const length = res.headers.get('content-length');
  if (length && /^\d+$/.test(length)) return Number(length) + (res.status === 206 ? have : 0);
  return null;
}

function describe(err: unknown): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return '连接超时';
  const code = e?.cause?.code ?? '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '域名解析失败';
  if (code === 'ECONNREFUSED') return '连接被拒绝';
  if (code === 'ECONNRESET') return '连接被重置';
  if (code === 'UND_ERR_CONNECT_TIMEOUT') return '连接超时';
  if (code === 'CERT_HAS_EXPIRED' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'SELF_SIGNED_CERT_IN_CHAIN') return '证书校验失败';
  return (e?.cause?.message ?? e?.message ?? '网络错误').split('\n')[0].slice(0, 120);
}

async function sha256Of(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk: string | Buffer) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Fetch `urls` in order until one delivers the whole file. A route is abandoned when it answers
 * with an error, takes longer than `probeMs` to show at least `minBytesPerSecond`, or stops
 * sending for `stallMs`; the next route resumes from the `.part`. Only a finished, size-checked,
 * checksum-checked file is renamed into place.
 */
export async function downloadFile(opts: DownloadOptions): Promise<DownloadResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const probeMs = opts.probeMs ?? DEFAULT_PROBE_MS;
  const minBps = opts.minBytesPerSecond ?? DEFAULT_MIN_BYTES_PER_SECOND;
  const headerTimeoutMs = opts.headerTimeoutMs ?? DEFAULT_HEADER_TIMEOUT_MS;
  const stallMs = opts.stallMs ?? DEFAULT_STALL_MS;
  const part = `${opts.dest}.part`;
  mkdirSync(dirname(opts.dest), { recursive: true });
  const urls = [...new Set(opts.urls)];
  if (!urls.length) throw new DownloadError('没有可用的下载路线', 'http');
  const attempts: DownloadAttempt[] = [];
  let resumedFrom = 0;

  for (const url of urls) {
    opts.signal?.throwIfAborted();
    let have = fileBytes(part);
    try {
      // A part larger than the file is junk (a different build under the same name): start over.
      if (opts.expectedBytes != null && have > opts.expectedBytes) {
        unlinkSync(part);
        have = 0;
      }
      const result = await fetchFrom(url, have);
      await verify(result.bytes);
      renameSync(part, opts.dest);
      return { bytes: result.bytes, url, resumedFrom };
    } catch (err) {
      if (opts.signal?.aborted) throw new DownloadError('下载已取消', 'aborted', attempts);
      const reason: DownloadReason = err instanceof DownloadError ? err.reason : 'network';
      const message = err instanceof Error ? err.message : String(err);
      if (reason === 'checksum') unlinkSync(part);
      attempts.push({ url, error: message, reason });
    }
  }
  throw new DownloadError(
    `所有下载路线都没成功：${attempts.map((a) => `${routeLabel(a.url)}（${a.error}）`).join('；')}`,
    (attempts[attempts.length - 1] as DownloadAttempt | undefined)?.reason ?? 'network',
    attempts,
  );

  async function fetchFrom(url: string, haveAtStart: number): Promise<{ bytes: number }> {
    let have = haveAtStart;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    let headerTimer: NodeJS.Timeout | null = null;
    let stalled = false;
    try {
      const headers: Record<string, string> = { 'user-agent': UA, accept: 'application/octet-stream, */*', ...(opts.headers ?? {}) };
      if (have > 0) headers.range = `bytes=${have}-`;
      let res: Response;
      try {
        res = await Promise.race([
          fetchImpl(url, { headers, signal: controller.signal, redirect: 'follow' }),
          new Promise<never>((_, reject) => {
            headerTimer = setTimeout(() => {
              controller.abort();
              reject(new DownloadError(`${routeLabel(url)} ${Math.round(headerTimeoutMs / 1000)} 秒内没有回应`, 'network'));
            }, headerTimeoutMs);
          }),
        ]);
      } finally {
        if (headerTimer) clearTimeout(headerTimer);
      }
      if (res.status === 416) {
        // Nothing left to fetch — unless the part is longer than the file, which is handled above.
        if (opts.expectedBytes != null && have >= opts.expectedBytes) return { bytes: have };
        unlinkSync(part);
        throw new DownloadError('续传的位置超出了文件长度，已清掉重下', 'size');
      }
      if (res.status !== 200 && res.status !== 206) {
        throw new DownloadError(`HTTP ${res.status}${res.status === 404 ? '（这个地址上没有这个文件）' : ''}`, 'http');
      }
      if (res.status === 200 && have > 0) {
        // The route ignored the Range: what the previous routes fetched cannot be continued, start over.
        have = 0;
        resumedFrom = 0;
      }
      if (have > 0 && resumedFrom === 0) resumedFrom = have;
      const total = totalOf(res, have);
      if (!res.body) throw new DownloadError('没有收到文件内容', 'network');
      const out = createWriteStream(part, { flags: res.status === 206 ? 'a' : 'w' });
      const body = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
      const startedAt = Date.now();
      const startedWith = have;
      let lastDataAt = Date.now();
      let lastReport = 0;
      let probed = false;
      const watchdog = setInterval(() => {
        if (Date.now() - lastDataAt > stallMs) {
          stalled = true;
          controller.abort();
        }
      }, 1000);
      const report = (force = false) => {
        if (!opts.onProgress) return;
        if (force || Date.now() - lastReport > 200) {
          lastReport = Date.now();
          opts.onProgress({ done: have, total, url });
        }
      };
      try {
        for await (const chunk of body) {
          lastDataAt = Date.now();
          have += chunk.length;
          if (!out.write(chunk)) await new Promise<void>((resolveDrain) => out.once('drain', resolveDrain));
          if (!probed && Date.now() - startedAt >= probeMs) {
            probed = true;
            const bps = ((have - startedWith) * 1000) / (Date.now() - startedAt);
            // Only a route that still has real work ahead is judged; the tail of a file finishes however slowly.
            if (bps < minBps && (total === null || total - have > 4 * minBps)) {
              throw new DownloadError(`${routeLabel(url)} 太慢（${Math.round(bps / 1024)} KB/s）`, 'slow');
            }
          }
          report();
        }
      } catch (err) {
        if (stalled) throw new DownloadError(`${routeLabel(url)} 中断了 ${Math.round(stallMs / 1000)} 秒没有数据`, 'stalled');
        if (opts.signal?.aborted) throw new DownloadError('下载已取消', 'aborted');
        if (err instanceof DownloadError) throw err;
        throw new DownloadError(`${routeLabel(url)} ${describe(err)}`, 'network');
      } finally {
        clearInterval(watchdog);
        body.destroy();
        await new Promise<void>((resolveEnd) => out.end(() => resolveEnd()));
      }
      report(true);
      return { bytes: have };
    } finally {
      if (headerTimer) clearTimeout(headerTimer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  async function verify(bytes: number): Promise<void> {
    if (opts.expectedBytes != null && bytes !== opts.expectedBytes) {
      if (bytes > opts.expectedBytes) unlinkSync(part);
      throw new DownloadError(`文件不完整（${bytes} / ${opts.expectedBytes} 字节）`, 'size');
    }
    if (opts.sha256) {
      const actual = await sha256Of(part);
      if (actual.toLowerCase() !== opts.sha256.toLowerCase().replace(/^sha256:/, '')) {
        throw new DownloadError('sha256 校验不对，下载的文件可能被镜像站篡改或损坏', 'checksum');
      }
    }
  }
}

/** Whether a finished download already sits at `dest` with the announced size (a resumed install skips it). */
export function downloadComplete(dest: string, expectedBytes: number | null | undefined): boolean {
  return existsSync(dest) && (expectedBytes == null || fileBytes(dest) === expectedBytes);
}
