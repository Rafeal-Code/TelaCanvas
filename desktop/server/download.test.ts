// The installer's downloader against a local HTTP server (random port, loopback only): Range
// resume, a route that crawls or stalls being left for the next one, size and sha256 checks.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidateUrls, DownloadError, downloadFile, routeLabel } from './download';
import { tempDir } from './testing';

const payload = Buffer.alloc(400 * 1024);
for (let i = 0; i < payload.length; i++) payload[i] = (i * 7 + (i >> 8)) & 0xff;
const sha = createHash('sha256').update(payload).digest('hex');
const requests: Array<{ path: string; range: string | undefined }> = [];
let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const range = req.headers.range as string | undefined;
    requests.push({ path: url.pathname, range });
    const send = (status: number, body: Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-length': String(body.length), ...headers });
      res.end(body);
    };
    if (url.pathname === '/file') {
      if (range) {
        const start = Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0);
        if (start >= payload.length) return send(416, Buffer.alloc(0), { 'content-range': `bytes */${payload.length}` });
        const body = payload.subarray(start);
        return send(206, body, { 'content-range': `bytes ${start}-${payload.length - 1}/${payload.length}` });
      }
      return send(200, payload, { 'accept-ranges': 'bytes' });
    }
    if (url.pathname === '/ignore-range') return send(200, payload);
    if (url.pathname === '/garbage') return send(200, Buffer.alloc(payload.length, 9));
    if (url.pathname === '/short') {
      // Says 400 KB in the header, sends half, then the connection goes: the part must survive for a resume.
      res.writeHead(200, { 'content-length': String(payload.length) });
      res.write(payload.subarray(0, payload.length / 2));
      setTimeout(() => res.destroy(), 300);
      return;
    }
    if (url.pathname === '/slow') {
      // The real bytes, 2 KB per tick: never reaches the probe threshold.
      res.writeHead(200, { 'content-length': String(payload.length) });
      let sent = 0;
      const timer = setInterval(() => {
        if (sent >= payload.length) {
          clearInterval(timer);
          res.end();
          return;
        }
        const chunk = payload.subarray(sent, sent + 2048);
        sent += chunk.length;
        res.write(chunk);
      }, 100);
      req.on('close', () => clearInterval(timer));
      return;
    }
    if (url.pathname === '/stall') {
      // A good burst, then silence until the client gives up.
      res.writeHead(200, { 'content-length': String(payload.length) });
      res.write(payload.subarray(0, 64 * 1024));
      return;
    }
    if (url.pathname === '/redirect') {
      res.writeHead(302, { location: `${base}/file` });
      res.end();
      return;
    }
    send(404, Buffer.from('not found'));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const dirs: string[] = [];
const work = () => {
  const d = tempDir('telacanvas-download');
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  requests.length = 0;
});

const fast = { probeMs: 400, minBytesPerSecond: 50 * 1024, headerTimeoutMs: 3_000, stallMs: 1_500 };

describe('downloadFile', () => {
  it('fetches the whole file, checks size and sha256, and leaves only the finished file behind', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const progress: Array<{ done: number; total: number | null }> = [];
    const result = await downloadFile({ urls: [`${base}/file`], dest, expectedBytes: payload.length, sha256: sha, onProgress: (p) => progress.push(p), ...fast });
    expect(result).toMatchObject({ bytes: payload.length, url: `${base}/file`, resumedFrom: 0 });
    expect(readFileSync(dest).equals(payload)).toBe(true);
    expect(existsSync(`${dest}.part`)).toBe(false);
    expect(progress[progress.length - 1]).toMatchObject({ done: payload.length, total: payload.length });
  });

  it('follows redirects to the real file', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const result = await downloadFile({ urls: [`${base}/redirect`], dest, expectedBytes: payload.length, ...fast });
    expect(result.bytes).toBe(payload.length);
    expect(readFileSync(dest).equals(payload)).toBe(true);
  });

  it('resumes a .part left by an earlier attempt with a Range request', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    writeFileSync(`${dest}.part`, payload.subarray(0, 100 * 1024));
    const result = await downloadFile({ urls: [`${base}/file`], dest, expectedBytes: payload.length, sha256: sha, ...fast });
    expect(result.resumedFrom).toBe(100 * 1024);
    expect(requests[0]).toMatchObject({ path: '/file', range: 'bytes=102400-' });
    expect(readFileSync(dest).equals(payload)).toBe(true);
  });

  it('starts over when the route ignores the Range header, and finishes with the right bytes', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    writeFileSync(`${dest}.part`, payload.subarray(0, 100 * 1024));
    const result = await downloadFile({ urls: [`${base}/ignore-range`], dest, expectedBytes: payload.length, sha256: sha, ...fast });
    expect(result.resumedFrom).toBe(0);
    expect(readFileSync(dest).equals(payload)).toBe(true);
  });

  it('leaves a crawling route after the probe for the next one, which resumes what arrived', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const result = await downloadFile({ urls: [`${base}/slow`, `${base}/file`], dest, expectedBytes: payload.length, sha256: sha, ...fast });
    expect(result.url).toBe(`${base}/file`);
    expect(result.resumedFrom).toBeGreaterThan(0);
    expect(readFileSync(dest).equals(payload)).toBe(true);
    expect(requests[1]?.range).toMatch(/^bytes=\d+-$/);
  });

  it('gives up on a route that goes silent and continues on the next', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const result = await downloadFile({ urls: [`${base}/stall`, `${base}/file`], dest, expectedBytes: payload.length, ...fast });
    expect(result.url).toBe(`${base}/file`);
    expect(readFileSync(dest).equals(payload)).toBe(true);
  });

  it('lists every route when all of them fail, and keeps nothing of a 404', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const failure = await downloadFile({ urls: [`${base}/missing-a`, `${base}/missing-b`], dest, expectedBytes: payload.length, ...fast }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(DownloadError);
    const error = failure as DownloadError;
    expect(error.reason).toBe('http');
    expect(error.message).toContain('所有下载路线都没成功');
    expect(error.message).toContain('HTTP 404');
    expect(error.attempts.map((a) => a.url)).toEqual([`${base}/missing-a`, `${base}/missing-b`]);
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });

  it('refuses a file that does not hash to what the release announced, and drops the part', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const failure = await downloadFile({ urls: [`${base}/garbage`], dest, expectedBytes: payload.length, sha256: sha, ...fast }).catch((e: unknown) => e);
    expect((failure as DownloadError).reason).toBe('checksum');
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });

  it('a connection that ends early leaves no finished file, but keeps what arrived for the resume', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const failure = await downloadFile({ urls: [`${base}/short`], dest, expectedBytes: payload.length, ...fast }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(DownloadError);
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(true);
  });

  it('stops at once when aborted', async () => {
    const dir = work();
    const dest = join(dir, 'engine.zip');
    const controller = new AbortController();
    controller.abort();
    await expect(downloadFile({ urls: [`${base}/file`], dest, ...fast, signal: controller.signal })).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });
});

describe('candidateUrls', () => {
  const asset = 'https://github.com/sfumato-ai/tela/releases/download/v0.6.3/tela-windows-x86_64-cu134.zip';
  it('direct only when mirrors are off; direct first then the public mirrors on auto', () => {
    expect(candidateUrls(asset, 'off')).toEqual([asset]);
    expect(candidateUrls(asset, 'auto')).toEqual([asset, `https://ghproxy.net/${asset}`, `https://gh-proxy.com/${asset}`]);
  });
  it('a custom prefix goes first with the direct route behind it; a {url} template works too', () => {
    expect(candidateUrls(asset, 'https://my.mirror/')).toEqual([`https://my.mirror/${asset}`, asset]);
    expect(candidateUrls(asset, 'https://my.mirror/?u={url}')).toEqual([`https://my.mirror/?u=${asset}`, asset]);
  });
  it('labels a route by its host only, never by its signed query', () => {
    expect(routeLabel('https://release-assets.githubusercontent.com/x?sig=SECRET')).toBe('release-assets.githubusercontent.com');
  });
});
