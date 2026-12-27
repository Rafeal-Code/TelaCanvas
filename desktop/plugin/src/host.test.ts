import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { writeHostRecord, type HostRecord } from '../../server/instance';
import { removeDir, tempDir } from '../../server/testing';
import { defaultDataDir, ensureHost, findAppDir, HostUnavailable, hostLogPath, type HostOptions } from './host';

const INSTANCE = 'feedfacefeedface';

const record = (over: Partial<HostRecord> = {}): HostRecord => ({
  port: 17880,
  token: 'a'.repeat(32),
  pid: 4242,
  startedAt: '2026-12-26T00:00:00.000Z',
  instance: INSTANCE,
  ...over,
});

/** A loopback server whose /healthz answers `body()`; resolves with the port it took. */
async function answerHealthz(body: () => unknown): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body()));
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

describe('plugin host lookup', () => {
  let dir: string;
  const dirs: string[] = [];
  const tmp = () => {
    dir = tempDir('telacanvas-plugin');
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) removeDir(d);
  });

  it('uses the same data folder as the app itself, unless TELACANVAS_DATA_DIR moves it', () => {
    expect(defaultDataDir({ APPDATA: ' C:\\Users\\me\\AppData\\Roaming ' })).toBe(join('C:\\Users\\me\\AppData\\Roaming', 'TelaCanvas'));
    expect(defaultDataDir({ APPDATA: '' })).toBe(join(homedir(), '.telacanvas'));
    expect(defaultDataDir({ APPDATA: undefined })).toBe(join(homedir(), '.telacanvas'));
    expect(defaultDataDir({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming', TELACANVAS_DATA_DIR: ' D:\\portable ' })).toBe('D:\\portable');
  });

  it('finds the built app inside the plugin, or the desktop folder next door, or nothing', () => {
    const root = tmp();
    expect(findAppDir(root)).toBeNull();
    // The desktop folder next door (the layout while developing): dist + dist-server.
    mkdirSync(join(root, 'dist-server'), { recursive: true });
    mkdirSync(join(root, 'dist'), { recursive: true });
    writeFileSync(join(root, 'dist-server', 'server.mjs'), '');
    writeFileSync(join(root, 'dist', 'index.html'), '');
    const plugin = join(root, 'plugin');
    expect(findAppDir(plugin)).toBe(root);
    // A bundled app inside the plugin wins (the layout ZCode installs).
    const app = join(plugin, 'app');
    mkdirSync(join(app, 'dist-server'), { recursive: true });
    mkdirSync(join(app, 'dist'), { recursive: true });
    writeFileSync(join(app, 'dist-server', 'server.mjs'), '');
    writeFileSync(join(app, 'dist', 'index.html'), '');
    expect(findAppDir(plugin)).toBe(app);
  });

  it('puts the host log under the data folder, and goes without one when that fails', () => {
    const dataDir = tmp();
    expect(hostLogPath(dataDir)).toBe(join(dataDir, 'logs', 'host.log'));
    // A file where the data folder should be: no log, and no crash.
    writeFileSync(join(dataDir, 'file.txt'), '');
    expect(hostLogPath(join(dataDir, 'file.txt'))).toBeNull();
  });

  it('returns the host that is already running and starts nothing', async () => {
    const dataDir = tmp();
    const { server, port } = await answerHealthz(() => ({ ok: true, app: 'telacanvas', instance: INSTANCE }));
    try {
      writeHostRecord(dataDir, record({ port }));
      const startHost = vi.fn();
      const host = await ensureHost('/nowhere', { dataDir, startHost });
      expect(host).toMatchObject({ started: false, record: { port } });
      expect(host.url).toBe(`http://127.0.0.1:${port}/#k=${'a'.repeat(32)}`);
      expect(startHost).not.toHaveBeenCalled();
    } finally {
      await closeServer(server);
    }
  });

  it('starts a host when the record names one that is gone, and waits for the newcomer', async () => {
    const dataDir = tmp();
    writeHostRecord(dataDir, record({ port: 1, instance: 'gone' }));
    const { server, port } = await answerHealthz(() => ({ ok: true, app: 'telacanvas', instance: INSTANCE }));
    try {
      const startHost = vi.fn((appDir: string, forDataDir: string, logFile: string | null) => {
        expect(appDir).toBe('/app');
        expect(forDataDir).toBe(dataDir);
        expect(logFile).toBe(join(dataDir, 'logs', 'host.log'));
        // The newcomer takes the data folder over a moment after it starts.
        setTimeout(() => writeHostRecord(dataDir, record({ port })), 30);
      });
      const host = await ensureHost('/app', { dataDir, startHost, timeoutMs: 5000 });
      expect(host).toMatchObject({ started: true, record: { port, instance: INSTANCE } });
      expect(startHost).toHaveBeenCalledTimes(1);
    } finally {
      await closeServer(server);
    }
  });

  it('reports a host that cannot be launched, naming the log', async () => {
    const dataDir = tmp();
    const startHost: NonNullable<HostOptions['startHost']> = (_appDir, _dataDir, _log, onLaunchError) => {
      setTimeout(() => onLaunchError(new Error('spawn node ENOENT')), 10);
    };
    await expect(ensureHost('/app', { dataDir, startHost, timeoutMs: 5000 })).rejects.toThrow(/画布服务没能启动：spawn node ENOENT.*host\.log/);
  });

  it('gives up after the timeout, polling every quarter second', async () => {
    const dataDir = tmp();
    let clock = 0;
    const sleeps: number[] = [];
    const outcome = ensureHost('/app', {
      dataDir,
      startHost: () => undefined,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      timeoutMs: 1000,
    });
    await expect(outcome).rejects.toBeInstanceOf(HostUnavailable);
    await expect(outcome).rejects.toThrow(/等了 1 秒.*host\.log/);
    expect(sleeps).toEqual([250, 250, 250, 250]);
  });
});
