import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RPC, type ProjectOpened } from '../core/contract';
import { clearHostRecord, hostRecordPath, hostUrl, readHostRecord, runningHost, writeHostRecord, type HostRecord } from './instance';
import { main, parseArgs, startHost, type RunningHost } from './main';
import { removeDir, tempDir } from './testing';

const INSTANCE = 'feedfacefeedface';

const record = (over: Partial<HostRecord> = {}): HostRecord => ({
  port: 17880,
  token: 'a'.repeat(32),
  pid: 4242,
  startedAt: '2026-12-26T00:00:00.000Z',
  instance: INSTANCE,
  ...over,
});

/** A loopback server whose /healthz answers `body`; resolves with the port it took. */
async function answerHealthz(body: unknown): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  return { server, port: typeof address === 'object' && address ? address.port : 0 };
}

const closeServer = (server: Server) => new Promise<void>((done) => server.close(() => done()));

describe('host record (unit)', () => {
  let dir: string;
  const dirs: string[] = [];
  const tmp = () => {
    dir = tempDir('telacanvas-record');
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) removeDir(d);
  });

  it('is read back as written, and only the instance that wrote it is cleared', () => {
    const dataDir = tmp();
    expect(readHostRecord(dataDir)).toBeNull();
    expect(writeHostRecord(dataDir, record())).toBeNull();
    expect(readHostRecord(dataDir)).toEqual(record());
    expect(readFileSync(hostRecordPath(dataDir), 'utf8')).toContain('"instance"');
    clearHostRecord(dataDir, 'someone-else');
    expect(readHostRecord(dataDir)).toEqual(record());
    clearHostRecord(dataDir, INSTANCE);
    expect(readHostRecord(dataDir)).toBeNull();
    clearHostRecord(dataDir, INSTANCE);
  });

  it('reads a damaged record as "no host" instead of failing', () => {
    const dataDir = tmp();
    const cases: string[] = [
      '',
      'not json',
      'null',
      '[]',
      JSON.stringify({ ...record(), port: 70000 }),
      JSON.stringify({ ...record(), port: '17880' }),
      JSON.stringify({ ...record(), token: '' }),
      JSON.stringify({ ...record(), instance: undefined }),
    ];
    for (const text of cases) {
      writeFileSync(hostRecordPath(dataDir), text);
      expect(readHostRecord(dataDir), text || '(empty)').toBeNull();
    }
    // pid and startedAt are for humans only, so odd values there cost nothing
    writeFileSync(hostRecordPath(dataDir), JSON.stringify({ ...record(), pid: '4242', startedAt: 7 }));
    expect(readHostRecord(dataDir)).toEqual(record({ pid: 0, startedAt: '' }));
  });

  it('keeps the token in the fragment of the address, never in a request path', () => {
    expect(hostUrl(record())).toBe(`http://127.0.0.1:17880/#k=${'a'.repeat(32)}`);
  });
});

describe('runningHost', () => {
  let dir: string;
  beforeEach(() => {
    dir = tempDir('telacanvas-running');
  });
  afterEach(() => {
    removeDir(dir);
  });

  it('finds the host only while the recorded port answers with the recorded instance', async () => {
    const live = await answerHealthz({ ok: true, app: 'telacanvas', version: 'test', instance: INSTANCE });
    try {
      writeHostRecord(dir, record({ port: live.port }));
      expect(await runningHost(dir)).toEqual(record({ port: live.port }));
      await closeServer(live.server);
      expect(await runningHost(dir)).toBeNull();
    } finally {
      live.server.listening && (await closeServer(live.server));
    }
  });

  it('does not mistake another program on that port for the host', async () => {
    const stranger = await answerHealthz({ ok: true, app: 'telacanvas', version: 'test', instance: '0000000000000000' });
    try {
      writeHostRecord(dir, record({ port: stranger.port }));
      expect(await runningHost(dir)).toBeNull();
      stranger.server.removeAllListeners('request');
      stranger.server.on('request', (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('hello from some other program');
      });
      expect(await runningHost(dir, { timeoutMs: 3000 })).toBeNull();
    } finally {
      await closeServer(stranger.server);
    }
  });
});

describe('one data folder, one host', () => {
  let dir: string;
  const hosts: RunningHost[] = [];
  beforeEach(() => {
    dir = tempDir('telacanvas-one');
  });
  afterEach(async () => {
    for (const host of hosts.splice(0)) await host.close();
    removeDir(dir);
    vi.restoreAllMocks();
  });
  const startFirst = async (): Promise<RunningHost> => {
    const host = await startHost(parseArgs(['--port=0', `--data=${dir}`]), { announce: false });
    hosts.push(host);
    return host;
  };

  it('a second start on the same data folder opens the running host and starts nothing', async () => {
    const first = await startFirst();
    const lines: string[] = [];
    const opened: string[] = [];
    const code = await main([`--data=${dir}`], {}, { out: (line) => lines.push(line), openUrl: (url) => opened.push(url) });
    expect(code).toBe(0);
    expect(opened).toEqual([first.url]);
    expect(lines).toEqual([`TELACANVAS_URL=${first.url}`, expect.stringMatching(/已经在运行/)]);
    // the running host still owns the folder: its record was not replaced
    expect(readHostRecord(dir)?.port).toBe(first.port);
    expect(await runningHost(dir)).toMatchObject({ port: first.port, token: first.token });
  });

  it('the second start hands --project to the running host instead of ignoring it', async () => {
    const first = await startFirst();
    const rec = readHostRecord(dir);
    if (!rec) throw new Error('the first host left no record');
    const rpc = (method: string, params: unknown) =>
      fetch(`http://127.0.0.1:${rec.port}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${rec.token}` },
        body: JSON.stringify({ method, params }),
      }).then((res) => res.json() as Promise<{ ok: boolean; result?: ProjectOpened }>);

    const projects = join(dir, 'projects');
    mkdirSync(projects, { recursive: true });
    const made = await rpc(RPC.projectCreate, { title: 'handover', parentDir: projects });
    if (!made.ok || !made.result) throw new Error('could not make a project in the running host');

    const seen: { url: string; method: string; authorization: string | undefined; body: unknown; reply: unknown }[] = [];
    const fetchSpy: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      seen.push({
        url: String(input),
        method: init?.method ?? 'GET',
        authorization: new Headers(init?.headers).get('authorization') ?? undefined,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        reply: (init?.method ?? 'GET') === 'POST' ? await res.clone().json() : null,
      });
      return res;
    };
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((() => true) as never);

    const lines: string[] = [];
    const code = await main([`--data=${dir}`, '--no-open', `--project=${made.result.dir}`], {}, { out: (line) => lines.push(line), fetchImpl: fetchSpy });
    expect(code).toBe(0);
    expect(lines[0]).toBe(`TELACANVAS_URL=${first.url}`);
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([`GET http://127.0.0.1:${first.port}/healthz`, `POST http://127.0.0.1:${first.port}/rpc`]);
    expect(seen[1].authorization).toBe(`Bearer ${rec.token}`);
    expect(seen[1].body).toEqual({ method: RPC.projectOpen, params: { dir: made.result.dir } });
    expect(seen[1].reply).toMatchObject({ ok: true, result: { dir: made.result.dir } });
    expect(err.mock.calls).toHaveLength(0);

    // a project the running host refuses is reported on the console, and still starts nothing
    seen.length = 0;
    const second = await main([`--data=${dir}`, '--no-open', `--project=${join(dir, 'no-such-project')}`], {}, { out: () => undefined, fetchImpl: fetchSpy });
    expect(second).toBe(0);
    expect(seen).toHaveLength(2);
    expect(seen[1].reply).toMatchObject({ ok: false, error: { message: expect.any(String) } });
    expect(err.mock.calls.map((call) => String(call[0])).join('')).toMatch(/没能打开工程/);
    expect(readHostRecord(dir)?.port).toBe(first.port);
  });

  it('forgets the record when the host closes', async () => {
    const first = await startFirst();
    expect(readHostRecord(dir)?.port).toBe(first.port);
    await first.close();
    hosts.splice(hosts.indexOf(first), 1);
    expect(readHostRecord(dir)).toBeNull();
    expect(await runningHost(dir)).toBeNull();
  });

  it('ignores the record of a host that is gone and takes the folder over', async () => {
    const gone = await answerHealthz({ ok: true, app: 'telacanvas', version: 'test', instance: INSTANCE });
    writeHostRecord(dir, record({ port: gone.port }));
    await closeServer(gone.server);
    expect(await runningHost(dir)).toBeNull();

    const next = await startHost(parseArgs(['--port=0', `--data=${dir}`]), { announce: false });
    hosts.push(next);
    expect(readHostRecord(dir)).toEqual({ ...readHostRecord(dir), port: next.port, token: next.token, pid: process.pid });
    expect(readHostRecord(dir)?.instance).not.toBe(INSTANCE);
    expect(await runningHost(dir)).toMatchObject({ port: next.port, token: next.token });
  });
});
