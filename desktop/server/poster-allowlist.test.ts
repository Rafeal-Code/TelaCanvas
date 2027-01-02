import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RPC } from '../core/contract';
import { createHttpServer, type HostHttpServer } from './http';
import { makeHost, type TestHost } from './testing';

const TOKEN = 'b'.repeat(32);

describe('history thumbnails stay servable across project.open refreshes', () => {
  let host: TestHost;
  let http: HostHttpServer;
  let base: string;

  beforeEach(async () => {
    host = await makeHost({ fake: false });
    const staticDir = join(host.tmp, 'static');
    mkdirSync(staticDir, { recursive: true });
    writeFileSync(join(staticDir, 'index.html'), '<!doctype html>');
    http = createHttpServer({ app: host.app, token: TOKEN, staticDir, heartbeatMs: 60 });
    await new Promise<void>((r) => http.server.listen(0, '127.0.0.1', r));
    const address = http.server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });

  afterEach(async () => {
    await http.close();
    await host.close();
  });

  const mediaStatus = async (path: string) =>
    (await fetch(`${base}/media?k=${TOKEN}&path=${encodeURIComponent(path)}`)).status;

  it('serves .cache/posters/*.jpg of the open project, and re-opening the same project never clears in-memory poster allowlist', async () => {
    await host.app.handle(RPC.projectCreate, { title: 'alpha' });
    const dir = host.app.projects.open!.dir;
    const poster = join(dir, '.cache', 'posters', 'thumb1.jpg');
    mkdirSync(join(dir, '.cache', 'posters'), { recursive: true });
    writeFileSync(poster, Buffer.from('fake-jpeg-bytes'));

    // Even before allowlist knows it (it only lives in front-end memory), project posters are served.
    expect(await mediaStatus(poster)).toBe(200);

    // In-memory poster / imported ref path not persisted in canvas.json:
    const inMemoryRef = join(host.tmp, 'ext', 'imported-poster.jpg');
    mkdirSync(join(host.tmp, 'ext'), { recursive: true });
    writeFileSync(inMemoryRef, Buffer.from('imported'));
    host.app.allowlist.add(inMemoryRef);
    expect(await mediaStatus(inMemoryRef)).toBe(200);

    // Repeated project.open on the SAME project (watcher reloads) used to wipe this and 403 lazy <img>s.
    await host.app.handle(RPC.projectOpen, { dir });
    expect(host.app.allowlist.has(inMemoryRef)).toBe(true);
    expect(await mediaStatus(inMemoryRef)).toBe(200);
    expect(await mediaStatus(poster)).toBe(200);
  });

  it('still refuses non-poster files, nested paths outside posters dir, and resets when switching projects', async () => {
    await host.app.handle(RPC.projectCreate, { title: 'one' });
    const dir1 = host.app.projects.open!.dir;
    const secretTxt = join(dir1, '.cache', 'posters', 'notes.txt');
    mkdirSync(join(dir1, '.cache', 'posters', 'sub'), { recursive: true });
    writeFileSync(secretTxt, Buffer.from('secret'));
    writeFileSync(join(dir1, '.cache', 'posters', 'sub', 'nested.jpg'), Buffer.from('nested'));
    expect(await mediaStatus(secretTxt)).toBe(403);
    expect(await mediaStatus(join(dir1, '.cache', 'posters', 'sub', 'nested.jpg'))).toBe(403);

    const extra = join(host.tmp, 'ext2.jpg');
    writeFileSync(extra, Buffer.from('extra'));
    host.app.allowlist.add(extra);
    await host.app.handle(RPC.projectCreate, { title: 'two' });
    // Switching to a different project clears stale allowlist entries.
    expect(host.app.allowlist.has(extra)).toBe(false);
    expect(await mediaStatus(extra)).toBe(403);
  });
});
