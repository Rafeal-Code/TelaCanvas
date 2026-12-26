// The HTTP surface of the host, all on one loopback port:
//   POST /rpc     token required, JSON in, { ok, result | error } out, 8 MB body limit
//   GET  /events  token required, SSE with a 20 s heartbeat
//   GET  /media   token required, single byte range, only allowlisted paths (else 403)
//   GET  /healthz no token, just liveness (and the instance id of this run)
//   GET  /...     the renderer build from dist/ (never traverses outside it)

import { timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, statSync, type Stats } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import type { HostEvent } from '../core/contract';
import type { HostApp } from './app';
import { mimeOf } from './mime';
import { toRpcError } from './rpc';

export const JSON_BODY_LIMIT = 8 * 1024 * 1024;
/** How much of an oversized body is read and thrown away before the connection is cut. */
const OVERSIZE_DRAIN_LIMIT = 64 * 1024 * 1024;
const OVERSIZE_DRAIN_MS = 10_000;
export const HEARTBEAT_MS = 20_000;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export type ParsedRange = { kind: 'full' } | { kind: 'range'; start: number; end: number } | { kind: 'unsatisfiable' };

/**
 * Single byte range for the /media endpoint:
 *   bytes=a-b, a-, -n  -> { kind: 'range' }
 *   no header          -> { kind: 'full' }
 *   anything malformed or past the end of the file -> { kind: 'unsatisfiable' } (HTTP 416)
 * Only the first range of a multi-range request is honoured.
 */
export function parseRange(header: string | undefined, size: number): ParsedRange {
  if (header === undefined || header === null) return { kind: 'full' };
  const text = String(header).trim();
  if (!text) return { kind: 'full' };
  const m = /^bytes=(.*)$/i.exec(text);
  if (!m) return { kind: 'unsatisfiable' };
  const first = m[1].split(',')[0]?.trim() ?? '';
  const spec = /^(\d*)-(\d*)$/.exec(first);
  if (!spec) return { kind: 'unsatisfiable' };
  const [, rawStart, rawEnd] = spec;
  if (!rawStart && !rawEnd) return { kind: 'unsatisfiable' };
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'unsatisfiable' };
    return { kind: 'range', start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return { kind: 'unsatisfiable' };
  const end = rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1;
  if (!Number.isSafeInteger(end) || end < start) return { kind: 'unsatisfiable' };
  return { kind: 'range', start, end };
}

export function etagOf(st: Stats): string {
  return `"${st.size}-${Math.round(st.mtimeMs)}"`;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** The token may travel as `Authorization: Bearer <token>` or as `?k=<token>` (media, events). */
export function isAuthorized(req: IncomingMessage, url: URL, token: string): boolean {
  const auth = req.headers.authorization;
  const bearer = typeof auth === 'string' && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
  const k = url.searchParams.get('k') ?? '';
  return (bearer.length > 0 && safeEqual(bearer, token)) || (k.length > 0 && safeEqual(k, token));
}

function isLoopbackHost(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').trim().toLowerCase();
  if (!host) return true;
  const hostname = host.replace(/:\d+$/, '');
  return LOOPBACK_HOSTS.has(hostname);
}

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
  res.end(text);
}

function sendError(res: ServerResponse, status: number, message: string): void {
  sendJson(res, status, { ok: false, error: { code: status === 401 ? 'unauthorized' : 'http_error', message } });
}

/** An HTTP-level failure (status + plain message) raised while parsing a request. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function readJsonBody(req: IncomingMessage, limit = JSON_BODY_LIMIT): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let over = false;
    let done = false;
    let drainTimer: NodeJS.Timeout | null = null;
    const settle = (fn: () => void) => {
      if (done) return;
      done = true;
      if (drainTimer) clearTimeout(drainTimer);
      fn();
    };
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      total += chunk.length;
      if (total > limit) {
        // Keep reading (and throwing away) so the sender can finish and still read the 413 answer;
        // a body that never ends is cut off after a while.
        if (!over) {
          over = true;
          chunks.length = 0;
          drainTimer = setTimeout(() => {
            settle(() => rejectBody(new HttpError(413, '请求内容太大了')));
            req.destroy();
          }, OVERSIZE_DRAIN_MS);
          drainTimer.unref();
        }
        if (total > limit + OVERSIZE_DRAIN_LIMIT) {
          settle(() => rejectBody(new HttpError(413, '请求内容太大了')));
          req.destroy();
        }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () =>
      settle(() => {
        if (over) return rejectBody(new HttpError(413, '请求内容太大了（最多 8 MB）'));
        const text = Buffer.concat(chunks).toString('utf8');
        if (!text.trim()) return resolveBody({});
        try {
          resolveBody(JSON.parse(text));
        } catch {
          rejectBody(new HttpError(400, '请求内容不是合法的 JSON'));
        }
      }),
    );
    req.on('error', (err) =>
      settle(() => {
        rejectBody(err instanceof HttpError ? err : new HttpError(400, '请求没有读完'));
      }),
    );
  });
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

/** Map a URL path to a file inside `root`, or null when it escapes the folder. */
export function resolveStatic(root: string, urlPath: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(urlPath.split('?')[0] ?? '/');
  } catch {
    return null;
  }
  if (pathname.includes('\u0000') || pathname.includes('\\')) return null;
  const base = resolve(root);
  const target = resolve(base, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (target !== base && !target.startsWith(base + sep)) return null;
  return target;
}

function serveFile(req: IncomingMessage, res: ServerResponse, file: string, mime: string, headOnly: boolean): void {
  let st: Stats;
  try {
    st = statSync(file);
  } catch {
    sendError(res, 404, '文件不存在');
    return;
  }
  if (!st.isFile()) {
    sendError(res, 404, '文件不存在');
    return;
  }
  const etag = etagOf(st);
  const headers = {
    'content-type': mime,
    'content-length': String(st.size),
    'cache-control': 'no-cache',
    etag,
    'x-content-type-options': 'nosniff',
  };
  const noneMatch = req.headers['if-none-match'];
  if (typeof noneMatch === 'string' && noneMatch.split(',').map((s) => s.trim()).includes(etag)) {
    res.writeHead(304, { etag, 'cache-control': 'no-cache' });
    res.end();
    return;
  }
  res.writeHead(200, headers);
  if (headOnly) {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

const PLACEHOLDER_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>TelaCanvas</title>
<style>body{font-family:system-ui,"Microsoft YaHei",sans-serif;background:#0b0d12;color:#e6e8ee;display:grid;place-items:center;height:100vh;margin:0}
main{max-width:560px;padding:32px;line-height:1.7}code{background:#1a1f2b;padding:2px 8px;border-radius:6px}</style></head>
<body><main><h1>TelaCanvas 宿主服务已经在运行</h1>
<p>界面还没有构建出来，所以这里暂时没有画布。</p>
<p>在 desktop 目录运行 <code>npm run build:ui</code>，然后刷新这个页面。</p>
<p>接口本身已经可用：<code>/rpc</code>、<code>/events</code>、<code>/media</code>、<code>/healthz</code>。</p>
</main></body></html>`;

// ---------------------------------------------------------------------------
// SSE hub
// ---------------------------------------------------------------------------

export class SseHub {
  private readonly clients = new Set<ServerResponse>();
  private readonly app: HostApp;
  private readonly heartbeatMs: number;
  private timer: NodeJS.Timeout | null = null;

  constructor(app: HostApp, heartbeatMs = HEARTBEAT_MS) {
    this.app = app;
    this.heartbeatMs = heartbeatMs;
  }

  get count(): number {
    return this.clients.size;
  }

  add(res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
    });
    res.write('retry: 2000\n\n: connected\n\n');
    this.clients.add(res);
    this.app.setSseListenerCount(this.count);
    res.on('close', () => {
      this.clients.delete(res);
      this.app.setSseListenerCount(this.count);
    });
    if (!this.timer) {
      this.timer = setInterval(() => this.beat(), this.heartbeatMs);
      this.timer.unref();
    }
  }

  broadcast(event: HostEvent): void {
    // Unnamed messages only: the renderer listens with EventSource.onmessage and reads the
    // whole HostEvent (`{ event, data }`) from `data:`.
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(payload);
      } catch {
        this.clients.delete(res);
        this.app.setSseListenerCount(this.count);
      }
    }
  }

  private beat(): void {
    for (const res of this.clients) {
      try {
        res.write(': hb\n\n');
      } catch {
        this.clients.delete(res);
        this.app.setSseListenerCount(this.count);
      }
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        /* already gone */
      }
    }
    this.clients.clear();
    this.app.setSseListenerCount(0);
  }
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

export interface HttpServerOptions {
  app: HostApp;
  token: string;
  staticDir: string;
  heartbeatMs?: number;
  /** this run's instance id, echoed by /healthz so a later start can tell who is alive */
  instance?: string;
}

export interface HostHttpServer {
  server: Server;
  hub: SseHub;
  close(): Promise<void>;
}

export function createHttpServer(opts: HttpServerOptions): HostHttpServer {
  const { app, token, instance } = opts;
  const staticRoot = resolve(opts.staticDir);
  const hub = new SseHub(app, opts.heartbeatMs);
  const unsubscribe = app.onEvent((event) => hub.broadcast(event));

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    if (!isLoopbackHost(req)) return sendError(res, 403, '只接受本机访问');

    if (path === '/healthz') {
      return sendJson(res, 200, { ok: true, app: 'telacanvas', version: app.appVersion, ...(instance ? { instance } : {}) });
    }

    if (path === '/rpc') {
      if (method !== 'POST') return sendError(res, 405, '/rpc 只接受 POST');
      if (!isAuthorized(req, url, token)) return sendJson(res, 401, { ok: false, error: { code: 'unavailable', message: '访问钥匙不对：请从启动时给出的地址打开' } });
      let params: unknown;
      let rpcName = '';
      try {
        const body = await readJsonBody(req);
        const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
        rpcName = typeof rec.method === 'string' ? rec.method : '';
        params = rec.params;
        if (!rpcName) throw new HttpError(400, '缺少「method」');
      } catch (err) {
        const status = err instanceof HttpError ? err.status : 400;
        const message = err instanceof Error ? err.message : '请求内容不对';
        // After a refused upload the connection has nothing left to carry.
        return sendJson(res, status, { ok: false, error: { code: 'bad_request', message } }, status === 413 ? { connection: 'close' } : {});
      }
      try {
        const result = await app.handle(rpcName, params);
        return sendJson(res, 200, { ok: true, result });
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: toRpcError(err) });
      }
    }

    if (path === '/events') {
      if (!isAuthorized(req, url, token)) return sendError(res, 401, '缺少访问令牌');
      if (method !== 'GET') return sendError(res, 405, '/events 只接受 GET');
      hub.add(res);
      return;
    }

    if (path === '/media') {
      if (!isAuthorized(req, url, token)) return sendError(res, 401, '缺少访问令牌');
      if (method !== 'GET' && method !== 'HEAD') return sendError(res, 405, '/media 只接受 GET / HEAD');
      return handleMedia(req, res, url, method === 'HEAD');
    }

    if (method !== 'GET' && method !== 'HEAD') return sendError(res, 405, '只接受 GET / HEAD');

    // static renderer build
    let file = resolveStatic(staticRoot, path);
    const wantsFallback = file !== null && !existsSync(file) && !extname(path);
    if (file === null) return sendError(res, 403, '不能访问这里');
    if (wantsFallback) file = resolve(staticRoot, 'index.html');
    if (file && existsSync(file) && statSync(file).isDirectory()) file = resolve(file, 'index.html');
    if (!file || !existsSync(file)) {
      if (path === '/' || wantsFallback) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
        return void res.end(method === 'HEAD' ? undefined : PLACEHOLDER_HTML);
      }
      return sendError(res, 404, '文件不存在');
    }
    return serveFile(req, res, file, mimeOf(file), method === 'HEAD');
  }

  function handleMedia(req: IncomingMessage, res: ServerResponse, url: URL, headOnly: boolean): void {
    const raw = url.searchParams.get('path') ?? '';
    const info = app.mediaFile(raw);
    if (!info.allowed) {
      return sendError(res, info.reason === 'missing' ? 404 : 403, info.reason === 'missing' ? '文件不存在' : '这个路径不允许访问');
    }
    let st: Stats;
    try {
      st = statSync(info.file);
    } catch {
      return sendError(res, 404, '文件不存在');
    }
    const range = parseRange(req.headers.range, st.size);
    const etag = etagOf(st);
    const base = { 'accept-ranges': 'bytes', etag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
    const noneMatch = req.headers['if-none-match'];
    // A cached copy still matches: the browser keeps what it has.
    if (range.kind === 'full' && typeof noneMatch === 'string' && noneMatch.split(',').map((s) => s.trim()).includes(etag)) {
      res.writeHead(304, { etag, 'cache-control': 'no-cache' });
      return void res.end();
    }
    if (range.kind === 'unsatisfiable') {
      res.writeHead(416, { ...base, 'content-range': `bytes */${st.size}`, 'content-length': '0' });
      return void res.end();
    }
    if (range.kind === 'full') {
      res.writeHead(200, { ...base, 'content-type': mimeOf(info.file), 'content-length': String(st.size) });
      if (headOnly) return void res.end();
      const stream = createReadStream(info.file);
      stream.on('error', () => res.destroy());
      return void stream.pipe(res);
    }
    const length = range.end - range.start + 1;
    res.writeHead(206, { ...base, 'content-type': mimeOf(info.file), 'content-length': String(length), 'content-range': `bytes ${range.start}-${range.end}/${st.size}` });
    if (headOnly) return void res.end();
    const stream = createReadStream(info.file, { start: range.start, end: range.end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendError(res, 500, '服务出了点问题');
      else res.destroy();
    });
  });

  return {
    server,
    hub,
    async close(): Promise<void> {
      unsubscribe();
      hub.close();
      server.closeIdleConnections();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        // streams or keep-alive sockets that ignore the shutdown get cut after 2 s
        const force = setTimeout(() => {
          server.closeAllConnections();
          resolveClose();
        }, 2_000);
        force.unref();
      });
    },
  };
}
