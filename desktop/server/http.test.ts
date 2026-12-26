import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { createHttpServer, JSON_BODY_LIMIT, parseRange, resolveStatic, type HostHttpServer } from './http';
import { makeHost, sleep, type TestHost } from './testing';

const TOKEN = 'a'.repeat(32);

describe('parseRange (unit)', () => {
  const size = 1000;
  it('handles the three single-range forms', () => {
    expect(parseRange(undefined, size)).toEqual({ kind: 'full' });
    expect(parseRange('', size)).toEqual({ kind: 'full' });
    expect(parseRange('bytes=0-', size)).toEqual({ kind: 'range', start: 0, end: 999 });
    expect(parseRange('bytes=100-199', size)).toEqual({ kind: 'range', start: 100, end: 199 });
    expect(parseRange('bytes=900-', size)).toEqual({ kind: 'range', start: 900, end: 999 });
    expect(parseRange('bytes=-100', size)).toEqual({ kind: 'range', start: 900, end: 999 });
    expect(parseRange('bytes=-5000', size)).toEqual({ kind: 'range', start: 0, end: 999 });
    expect(parseRange('bytes=0-99999', size)).toEqual({ kind: 'range', start: 0, end: 999 });
    expect(parseRange('bytes=999-999', size)).toEqual({ kind: 'range', start: 999, end: 999 });
  });
  it('is unsatisfiable for malformed or past-the-end ranges', () => {
    for (const bad of ['bytes=1000-', 'bytes=1000-100', 'bytes=5-2', 'bytes=-', 'bytes=abc', 'bytes=', 'items=0-1', 'bytes=1e2-', 'bytes=-0', 'nonsense']) {
      expect(parseRange(bad, size), bad).toEqual({ kind: 'unsatisfiable' });
    }
    expect(parseRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
  });
  it('honours only the first range of a multi-range request', () => {
    expect(parseRange('bytes=0-1,5-9', size)).toEqual({ kind: 'range', start: 0, end: 1 });
  });
});

describe('resolveStatic (unit)', () => {
  it('maps URL paths into the folder and refuses traversal', () => {
    const root = join('C:\\app', 'dist');
    expect(resolveStatic(root, '/')).toBe(join(root, 'index.html'));
    expect(resolveStatic(root, '/assets/app.js')).toBe(join(root, 'assets', 'app.js'));
    expect(resolveStatic(root, '/%E4%B8%AD%E6%96%87.js')).toBe(join(root, '中文.js'));
    expect(resolveStatic(root, '/../package.json')).toBeNull();
    expect(resolveStatic(root, '/%2e%2e/%2e%2e/package.json')).toBeNull();
    expect(resolveStatic(root, '/..%5c..%5csecret.txt')).toBeNull();
    expect(resolveStatic(root, '/a/../../..')).toBeNull();
    expect(resolveStatic(root, '/%zz')).toBeNull();
    expect(resolveStatic(root, '/a%00b')).toBeNull();
  });
});

describe('HTTP server', () => {
  let host: TestHost;
  let http: HostHttpServer;
  let base: string;
  let staticDir: string;
  let mediaFile: string;

  beforeEach(async () => {
    host = await makeHost({ fake: false });
    staticDir = join(host.tmp, 'static');
    mkdirSync(join(staticDir, 'assets'), { recursive: true });
    writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>canvas</title>');
    writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log("x")');
    writeFileSync(join(staticDir, 'assets', 'style.css'), 'body{}');
    mediaFile = join(host.tmp, 'media', 'clip.mp4');
    mkdirSync(join(host.tmp, 'media'));
    writeFileSync(mediaFile, Buffer.alloc(4096, 7));
    http = createHttpServer({ app: host.app, token: TOKEN, staticDir, heartbeatMs: 60 });
    await new Promise<void>((r) => http.server.listen(0, '127.0.0.1', r));
    const address = http.server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });

  afterEach(async () => {
    await http.close();
    await host.close();
  });

  const post = (path: string, body: string, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

  describe('token', () => {
    it('is required on /rpc, /events and /media; wrong tokens do not pass', async () => {
      expect((await post('/rpc', '{"method":"app.bootstrap","params":{}}')).status).toBe(401);
      expect((await post('/rpc', '{"method":"app.bootstrap","params":{}}', { authorization: 'Bearer nope' })).status).toBe(401);
      expect((await post('/rpc', '{"method":"app.bootstrap","params":{}}', { authorization: `Basic ${TOKEN}` })).status).toBe(401);
      expect((await fetch(`${base}/events`)).status).toBe(401);
      expect((await fetch(`${base}/events?k=wrong`)).status).toBe(401);
      expect((await fetch(`${base}/media?path=${encodeURIComponent(mediaFile)}`)).status).toBe(401);
      const ok = await post('/rpc', '{"method":"app.bootstrap","params":{}}', { authorization: `Bearer ${TOKEN}` });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { ok: boolean }).ok).toBe(true);
      const viaQuery = await fetch(`${base}/events?k=${TOKEN}`);
      expect(viaQuery.status).toBe(200);
      expect(viaQuery.headers.get('content-type')).toContain('text/event-stream');
      await viaQuery.body?.cancel();
    });

    it('healthz needs no token and static files stay public', async () => {
      const health = await fetch(`${base}/healthz`);
      expect(health.status).toBe(200);
      expect(((await health.json()) as { ok: boolean }).ok).toBe(true);
      expect((await fetch(`${base}/`)).status).toBe(200);
    });

    it('rejects non-loopback Host headers', async () => {
      // fetch() will not send a forged Host header, so the request goes out raw (as a rebinding attack would).
      const statusOf = (host: string) =>
        new Promise<number | undefined>((resolve, reject) => {
          const req = request(`${base}/healthz`, { headers: { host } }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          });
          req.on('error', reject);
          req.end();
        });
      expect(await statusOf('evil.example.com')).toBe(403);
      expect(await statusOf('127.0.0.1.evil.example.com')).toBe(403);
      expect(await statusOf('127.0.0.1')).toBe(200);
    });
  });

  describe('/rpc', () => {
    it('wraps results and failures in the envelope', async () => {
      const ok = await post('/rpc', '{"method":"settings.set","params":{"patch":{"pollSeconds":4}}}', { authorization: `Bearer ${TOKEN}` });
      expect(await ok.json()).toMatchObject({ ok: true, result: { settings: { pollSeconds: 4 } } });
      const fail = await post('/rpc', '{"method":"project.open","params":{"dir":"C:/nope/nope"}}', { authorization: `Bearer ${TOKEN}` });
      const body = (await fail.json()) as { ok: boolean; error: { code: string; message: string } };
      expect(fail.status).toBe(200);
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('not_found');
      const unknown = await post('/rpc', '{"method":"bogus.method","params":{}}', { authorization: `Bearer ${TOKEN}` });
      expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe('bad_request');
    });

    it('rejects malformed bodies and oversized payloads', async () => {
      const headers = { authorization: `Bearer ${TOKEN}` };
      expect((await post('/rpc', '{not json', headers)).status).toBe(400);
      expect((await post('/rpc', '{"params":{}}', headers)).status).toBe(400);
      expect((await post('/rpc', '', headers)).status).toBe(400);
      const big = JSON.stringify({ method: 'project.save', params: { doc: { title: 'x'.repeat(JSON_BODY_LIMIT) } } });
      const res = await post('/rpc', big, headers);
      expect(res.status).toBe(413);
      expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/太大/);
      expect((await fetch(`${base}/rpc`, { method: 'GET' })).status).toBe(405);
    });
  });

  describe('/events', () => {
    it('streams whole HostEvents as unnamed messages and beats every interval', async () => {
      const res = await fetch(`${base}/events?k=${TOKEN}`);
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let text = '';
      const readUntil = async (needle: string) => {
        while (!text.includes(needle)) {
          const { done, value } = await reader.read();
          if (done) throw new Error(`stream ended before "${needle}": ${text}`);
          text += decoder.decode(value, { stream: true });
        }
      };
      await readUntil('retry: 2000');
      expect(host.app.listenerCount).toBe(1);
      await host.app.handle('settings.set', { patch: { pollSeconds: 9 } });
      await readUntil('"event":"settings.changed"');
      const frame = text.split('\n\n').find((f) => f.includes('settings.changed')) ?? '';
      expect(frame.startsWith('data: ')).toBe(true);
      expect(frame).not.toContain('event:');
      expect(JSON.parse(frame.slice('data: '.length))).toMatchObject({ event: 'settings.changed', data: { settings: { pollSeconds: 9 } } });
      await readUntil(': hb');
      await reader.cancel();
      await sleep(50);
      expect(host.app.listenerCount).toBe(0);
    });
  });

  describe('static files', () => {
    it('serves the build with correct MIME types, ETags and an SPA fallback', async () => {
      const index = await fetch(`${base}/`);
      expect(index.headers.get('content-type')).toContain('text/html');
      expect(await index.text()).toContain('canvas');
      const js = await fetch(`${base}/assets/app.js`);
      expect(js.headers.get('content-type')).toContain('text/javascript');
      const css = await fetch(`${base}/assets/style.css`);
      expect(css.headers.get('content-type')).toContain('text/css');
      expect((await fetch(`${base}/some/client/route`)).status).toBe(200);
      expect((await fetch(`${base}/assets/missing.png`)).status).toBe(404);
      const again = await fetch(`${base}/assets/app.js`, { headers: { 'if-none-match': js.headers.get('etag') ?? '' } });
      expect(again.status).toBe(304);
      const head = await fetch(`${base}/assets/app.js`, { method: 'HEAD' });
      expect(head.status).toBe(200);
      expect(await head.text()).toBe('');
    });

    it('never serves files outside the static folder', async () => {
      for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%5cpackage.json', '/assets/..%2f..%2fpackage.json']) {
        const res = await fetch(`${base}${p}`);
        expect([403, 404], p).toContain(res.status);
        expect(await res.text()).not.toContain('"name"');
      }
    });

    it('shows a plain placeholder when the build is missing', async () => {
      const missing = join(host.tmp, 'no-dist');
      await http.close();
      http = createHttpServer({ app: host.app, token: TOKEN, staticDir: missing });
      await new Promise<void>((r) => http.server.listen(0, '127.0.0.1', r));
      const address = http.server.address();
      base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      const res = await fetch(`${base}/`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html; charset=utf-8');
      const text = await res.text();
      expect(text).toContain('TelaCanvas');
      expect(text).toContain('build:ui');
    });
  });

  describe('/media', () => {
    const mediaUrl = () => `${base}/media?k=${TOKEN}&path=${encodeURIComponent(mediaFile)}`;

    it('serves allowlisted files with single byte ranges', async () => {
      host.app.allowlist.add(mediaFile);
      const full = await fetch(mediaUrl());
      expect(full.status).toBe(200);
      expect(full.headers.get('content-type')).toBe('video/mp4');
      expect(full.headers.get('accept-ranges')).toBe('bytes');
      expect((await full.arrayBuffer()).byteLength).toBe(4096);

      const part = await fetch(mediaUrl(), { headers: { range: 'bytes=100-199' } });
      expect(part.status).toBe(206);
      expect(part.headers.get('content-range')).toBe('bytes 100-199/4096');
      expect(part.headers.get('content-length')).toBe('100');
      expect((await part.arrayBuffer()).byteLength).toBe(100);

      const tail = await fetch(mediaUrl(), { headers: { range: 'bytes=-16' } });
      expect(tail.status).toBe(206);
      expect(tail.headers.get('content-range')).toBe('bytes 4080-4095/4096');

      const openEnd = await fetch(mediaUrl(), { headers: { range: 'bytes=4090-' } });
      expect(openEnd.headers.get('content-range')).toBe('bytes 4090-4095/4096');

      const bad = await fetch(mediaUrl(), { headers: { range: 'bytes=9999-' } });
      expect(bad.status).toBe(416);
      expect(bad.headers.get('content-range')).toBe('bytes */4096');
      const malformed = await fetch(mediaUrl(), { headers: { range: 'bytes=zz' } });
      expect(malformed.status).toBe(416);

      const head = await fetch(mediaUrl(), { method: 'HEAD', headers: { range: 'bytes=0-9' } });
      expect(head.status).toBe(206);
      expect(head.headers.get('content-length')).toBe('10');
      expect(await head.text()).toBe('');

      const etag = full.headers.get('etag');
      expect(etag).toBe(`"4096-${Math.round(statSync(mediaFile).mtimeMs)}"`);
      const revalidated = await fetch(mediaUrl(), { headers: { 'if-none-match': etag ?? '' } });
      expect(revalidated.status).toBe(304);
    });

    it('is 403 for anything not in the allowlist and 404 for files that vanished', async () => {
      const secret = join(host.tmp, 'secret.txt');
      writeFileSync(secret, 'nope');
      const res = await fetch(`${base}/media?k=${TOKEN}&path=${encodeURIComponent(secret)}`);
      expect(res.status).toBe(403);
      expect((await fetch(`${base}/media?k=${TOKEN}&path=${encodeURIComponent('C:/Windows/win.ini')}`)).status).toBe(403);
      expect((await fetch(`${base}/media?k=${TOKEN}`)).status).toBe(403);
      host.app.allowlist.add(mediaFile);
      const gone = join(host.tmp, 'gone.mp4');
      writeFileSync(gone, 'x');
      host.app.allowlist.add(gone);
      // the file disappears after being registered
      unlinkSync(gone);
      expect((await fetch(`${base}/media?k=${TOKEN}&path=${encodeURIComponent(gone)}`)).status).toBe(404);
      expect((await fetch(`${base}/media?k=${TOKEN}&path=${encodeURIComponent(mediaFile)}`, { method: 'POST' })).status).toBe(405);
    });
  });
});
