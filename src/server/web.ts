// Web mode: serves the panel over plain HTTP on 127.0.0.1 and exposes POST /api/<method>
// guarded by a per-process token (the panel gets it via the #k= hash). No CORS — the page is same-origin.
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { OpError } from '../core/ops';
import { ApiError, StoryDeskApp } from './api';
import { newToken, readPanel, VERSION } from './env';
import { parseRangeHeader } from './media';

export interface WebServerInfo {
  server: Server;
  url: string;
  token: string;
  port: number;
}

const MAX_BODY = 96 * 1024 * 1024; // uploads go through here too (512 KiB chunks, but be generous)

function readBody(request: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        rejectBody(new ApiError('params', '请求体太大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    request.on('error', rejectBody);
  });
}

function sendJson(response: import('node:http').ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  response.end(body);
}

const MEDIA_CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Range',
  'access-control-expose-headers': 'Content-Range, Accept-Ranges, Content-Length, Content-Type',
  'accept-ranges': 'bytes',
  'cache-control': 'private, max-age=0, no-store',
};

/** Controlled media route: short-lived grant token only; never accepts a local path, supports Range/206. */
function handleMedia(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, rawToken: string, app: StoryDeskApp): void {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, MEDIA_CORS);
    response.end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { ...MEDIA_CORS, 'content-type': 'text/plain; charset=utf-8' });
    response.end('method not allowed');
    return;
  }
  let token = '';
  try {
    token = decodeURIComponent(rawToken);
  } catch {
    token = '';
  }
  if (!token || token.length > 128 || token.includes('/')) {
    response.writeHead(403, { ...MEDIA_CORS, 'content-type': 'text/plain; charset=utf-8' });
    response.end('forbidden');
    return;
  }
  const resolved = app.resolveMediaToken(token);
  if ('code' in resolved) {
    const status = resolved.code === 'unauthorized' ? 403 : 404;
    response.writeHead(status, { ...MEDIA_CORS, 'content-type': 'text/plain; charset=utf-8' });
    response.end(resolved.code === 'unauthorized' ? 'forbidden' : 'not found');
    return;
  }
  const file = resolved.file;
  const range = parseRangeHeader(request.headers.range, file.size);
  if (range.kind === 'unsatisfiable') {
    response.writeHead(416, { ...MEDIA_CORS, 'content-range': `bytes */${file.size}`, 'content-type': 'text/plain; charset=utf-8' });
    response.end();
    return;
  }
  const start = range.kind === 'range' ? range.start : 0;
  const end = range.kind === 'range' ? range.end : file.size - 1;
  const length = end - start + 1;
  const headers: Record<string, string> = {
    ...MEDIA_CORS,
    'content-type': file.mime,
    'content-length': String(length),
    'content-disposition': 'inline',
  };
  if (range.kind === 'range') headers['content-range'] = `bytes ${start}-${end}/${file.size}`;
  response.writeHead(range.kind === 'range' ? 206 : 200, headers);
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  const stream = createReadStream(file.absolute, { start, end });
  stream.on('error', () => {
    try {
      response.destroy();
    } catch {
      /* already gone */
    }
  });
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

/** Every failure becomes the standard envelope; ApiError/OpError carry their codes. */
export function errorEnvelope(error: unknown): { ok: false; error: { code: string; message: string; detail?: string } } {
  if (error instanceof ApiError) {
    return { ok: false, error: { code: error.code, message: error.message, ...(error.detail ? { detail: error.detail } : {}) } };
  }
  if (error instanceof OpError) {
    return { ok: false, error: { code: 'ops', message: error.message } };
  }
  return { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } };
}

/** Start the HTTP side server. `port` 0 picks an ephemeral port. */
export function startWeb(app: StoryDeskApp, port = 0): Promise<WebServerInfo> {
  const token = newToken();
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      try {
        if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/panel.html')) {
          const html = readPanel(app.paths.pluginRoot);
          response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          response.end(html);
          return;
        }
        if (request.method === 'GET' && url.pathname === '/favicon.ico') {
          response.writeHead(204);
          response.end();
          return;
        }
        if (request.method === 'GET' && url.pathname === '/healthz') {
          sendJson(response, 200, { ok: true, version: VERSION });
          return;
        }
        if (url.pathname.startsWith('/media/')) {
          handleMedia(request, response, url.pathname.slice('/media/'.length), app);
          return;
        }
        if (request.method === 'POST' && url.pathname.startsWith('/api/')) {
          if (request.headers['x-storydesk-key'] !== token) {
            sendJson(response, 401, { ok: false, error: { code: 'unauthorized', message: '缺少或错误的访问密钥（x-storydesk-key）' } });
            return;
          }
          const method = decodeURIComponent(url.pathname.slice('/api/'.length));
          let params: unknown = {};
          const raw = await readBody(request);
          if (raw.trim()) {
            try {
              params = JSON.parse(raw);
            } catch {
              sendJson(response, 400, { ok: false, error: { code: 'params', message: '请求体不是合法 JSON' } });
              return;
            }
          }
          try {
            const envelope = await app.handle(method, params);
            sendJson(response, 200, envelope);
          } catch (error) {
            sendJson(response, 200, errorEnvelope(error));
          }
          return;
        }
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('not found');
      } catch (error) {
        sendJson(response, 500, { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } });
      }
    })();
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolveServer({ server, token, port: actualPort, url: `http://127.0.0.1:${actualPort}/#k=${token}` });
    });
  });
}
