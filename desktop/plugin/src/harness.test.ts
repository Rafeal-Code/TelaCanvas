import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { applyHarnessPlan, buildHarnessPlans, parseJsonc, tomlBlock, type HarnessId } from './harnesses';
import { findStandaloneAppDir, parseStandaloneArgs, runStandalone, type StandaloneOptions } from './standalone';
import { startServer } from './server';
import type { HostRecord } from '../../server/instance';

const dirs: string[] = [];
const tempDir = (tag: string) => {
  const d = join(tmpdir(), `tc-harness-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  mkdirSync(d, { recursive: true });
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function plansFor(dir: string, projectDir?: string) {
  return buildHarnessPlans({
    serverEntry: join(dir, 'dist', 'server.mjs'),
    nodeBin: 'C:\\node\\node.exe',
    homeDir: join(dir, 'home'),
    appData: join(dir, 'appdata'),
    platform: 'win32',
    env: {},
    projectDir,
  });
}

describe('multi-harness MCP configuration', () => {
  it('parseJsonc strips comments and trailing commas without touching URLs inside strings', () => {
    const parsed = parseJsonc(`{
      // top comment
      "mcpServers": {
        "web": { "url": "http://127.0.0.1:8080//x", /* inline */ },
      },
    }`) as Record<string, Record<string, Record<string, string>>>;
    expect(parsed.mcpServers.web.url).toBe('http://127.0.0.1:8080//x');
  });

  it('writes JSON configs with absolute node path, preserving unrelated servers and backing up existing files', () => {
    const dir = tempDir('json');
    const cursor = plansFor(dir).find((p) => p.id === 'cursor')!;
    const file = cursor.configPath!;
    mkdirSync(join(dir, 'home', '.cursor'), { recursive: true });
    writeFileSync(file, JSON.stringify({ mcpServers: { other: { command: 'keep-me' } }, userSetting: 7 }));

    const res = applyHarnessPlan(cursor, true);
    expect(res.status).toBe('written');
    expect(existsSync(`${file}.bak-telacanvas`)).toBe(true);
    const next = JSON.parse(readFileSync(file, 'utf8'));
    expect(next.mcpServers.other).toEqual({ command: 'keep-me' });
    expect(next.userSetting).toBe(7);
    expect(next.mcpServers.telacanvas).toEqual({ type: 'stdio', command: 'C:\\node\\node.exe', args: [join(dir, 'dist', 'server.mjs')] });

    // Second apply is a no-op (no redundant rewrite).
    expect(applyHarnessPlan(cursor, true).status).toBe('unchanged');
    // Dry run never touches disk.
    rmSync(file);
    expect(applyHarnessPlan(cursor, false).status).toBe('dry-run');
    expect(existsSync(file)).toBe(false);
  });

  it('never overwrites a config file it cannot parse', () => {
    const dir = tempDir('badjson');
    const gemini = plansFor(dir).find((p) => p.id === 'gemini')!;
    mkdirSync(join(dir, 'home', '.gemini'), { recursive: true });
    writeFileSync(gemini.configPath!, '{ broken json !!!');
    const res = applyHarnessPlan(gemini, true);
    expect(res.status).toBe('failed');
    expect(readFileSync(gemini.configPath!, 'utf8')).toBe('{ broken json !!!');
  });

  it('uses the right top-level keys and paths for WorkBuddy and VS Code, and safe Codex TOML merging', () => {
    const dir = tempDir('keys');
    const list = plansFor(dir);
    const wb = list.find((p) => p.id === 'workbuddy')!;
    const vs = list.find((p) => p.id === 'vscode')!;
    expect(wb.configPath).toContain('.workbuddy-ai');
    expect(wb.topKey).toBe('mcpServers');
    expect(vs.topKey).toBe('servers');
    expect(wb.notes.join(' ')).toContain('信任');

    const codex = list.find((p) => p.id === 'codex')!;
    expect(applyHarnessPlan(codex, true).status).toBe('written');
    expect(readFileSync(codex.configPath!, 'utf8')).toContain('[mcp_servers.telacanvas]');
    expect(applyHarnessPlan(codex, true).status).toBe('unchanged');

    // An existing different telacanvas block is reported, never blindly duplicated.
    writeFileSync(codex.configPath!, '[mcp_servers.telacanvas]\ncommand = "other"\n');
    expect(applyHarnessPlan(codex, true).status).toBe('failed');
    expect(readFileSync(codex.configPath!, 'utf8')).toContain('command = "other"');
    expect(tomlBlock(codex.entry)).toContain("command = 'C:\\node\\node.exe'");
  });

  it('Claude Code without --project never writes a config file and gives the claude mcp add command', () => {
    const dir = tempDir('cc');
    const cc = plansFor(dir).find((p) => p.id === 'claude-code')!;
    expect(applyHarnessPlan(cc, true).status).toBe('manual-only');
    expect(cc.manualText).toContain('claude mcp add telacanvas');
    // With --project it writes .mcp.json in that folder.
    const proj = join(dir, 'myproj');
    const ccProj = plansFor(dir, proj).find((p) => p.id === 'claude-code')!;
    expect(applyHarnessPlan(ccProj, true).status).toBe('written');
    expect(existsSync(join(proj, '.mcp.json'))).toBe(true);
  });

  it('covers the expected harness set and ZCode is never file-written', () => {
    const dir = tempDir('ids');
    const ids = plansFor(dir).map((p) => p.id);
    for (const id of ['zcode', 'claude-code', 'claude-desktop', 'codex', 'cursor', 'workbuddy', 'gemini', 'vscode'] as HarnessId[]) {
      expect(ids).toContain(id);
    }
    expect(applyHarnessPlan(plansFor(dir).find((p) => p.id === 'zcode')!, true).status).toBe('manual-only');
  });
});

describe('open_canvas MCP Apps metadata and browser option', () => {
  it('declares ui.resourceUri on open_canvas and opens the default browser only when openInBrowser is true', async () => {
    const record: HostRecord = { port: 17880, token: 'b'.repeat(32), pid: 1234, startedAt: '', instance: 'abcd' };
    const url = `http://127.0.0.1:17880/#k=${record.token}`;
    const opened: string[] = [];
    const server = await startServer({
      appDir: '/app',
      host: async () => ({ record, url, started: false }),
      openBrowser: (u) => opened.push(u),
    });
    const [cSide, sSide] = InMemoryTransport.createLinkedPair();
    await server.connect(sSide);
    const client = new Client({ name: 't', version: '0' });
    await client.connect(cSide);

    const tools = await client.listTools();
    const openTool = tools.tools.find((t) => t.name === 'open_canvas')!;
    expect(openTool._meta?.ui).toMatchObject({ resourceUri: 'ui://telacanvas/panel.html' });

    await client.callTool({ name: 'open_canvas', arguments: {} });
    expect(opened).toEqual([]);

    const out = (await client.callTool({ name: 'open_canvas', arguments: { openInBrowser: true } })) as { content: Array<{ text: string }> };
    expect(opened).toEqual([url]);
    expect(out.content[0].text).toContain('已在默认浏览器里打开画布');
  });
});

describe('standalone launcher', () => {
  function baseOpts(dir: string): StandaloneOptions {
    return { appDir: dir, dataDir: join(dir, 'data'), port: 17880, projectDir: null, open: true, stop: false, force: false, foreground: false, timeoutMs: 3000 };
  }

  it('parses flags in both --k=v and --k v forms and validates port', () => {
    const o = parseStandaloneArgs(['--port', '17999', '--no-open', '--project=C:\\p']);
    expect(o.port).toBe(17999);
    expect(o.open).toBe(false);
    expect(o.projectDir).toBe('C:\\p');
    expect(() => parseStandaloneArgs(['--port=99999'])).toThrow('端口不对');
  });

  it('finds the staged app/ folder relative to the launcher location', () => {
    const dir = tempDir('layout');
    mkdirSync(join(dir, 'app', 'dist'), { recursive: true });
    mkdirSync(join(dir, 'app', 'dist-server'), { recursive: true });
    writeFileSync(join(dir, 'app', 'dist', 'index.html'), '<html></html>');
    writeFileSync(join(dir, 'app', 'dist-server', 'server.mjs'), '// stub');
    expect(findStandaloneAppDir(dir)).toBe(join(dir, 'app'));
  });

  it('passes requested project open before reporting success on a fresh start', async () => {
    const dir = tempDir('proj-open');
    mkdirSync(join(dir, 'dist'), { recursive: true });
    mkdirSync(join(dir, 'dist-server'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), '');
    writeFileSync(join(dir, 'dist-server', 'server.mjs'), '');
    const rec: HostRecord = { port: 17882, token: 'abc', pid: 888, startedAt: '', instance: 'inst' };
    let openedDir: string | null = null;
    let spawnedArgs: string[] = [];
    const code = await runStandalone(
      { ...baseOpts(dir), projectDir: 'C:\\projX', open: false },
      {
        findRunning: async () => (openedDir || spawnedArgs.length ? rec : null),
        startProcess: (_appDir, args) => { spawnedArgs = args; },
        openProject: async (_rec, d) => { openedDir = d; },
        out: () => undefined,
      },
    );
    expect(code).toBe(0);
    expect(spawnedArgs.length).toBeGreaterThan(0);
    expect(openedDir).toBe('C:\\projX');
  });

  it('reuses a running host without spawning another process and opens the browser', async () => {
    const dir = tempDir('reuse');
    mkdirSync(join(dir, 'dist'), { recursive: true });
    mkdirSync(join(dir, 'dist-server'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), '');
    writeFileSync(join(dir, 'dist-server', 'server.mjs'), '');
    const rec: HostRecord = { port: 17881, token: 'abc', pid: 999, startedAt: '', instance: 'inst' };
    let started = 0;
    const opened: string[] = [];
    const lines: string[] = [];
    const code = await runStandalone(baseOpts(dir), {
      findRunning: async () => rec,
      startProcess: () => { started++; },
      openBrowser: (u) => opened.push(u),
      out: (l) => lines.push(l),
    });
    expect(code).toBe(0);
    expect(started).toBe(0);
    expect(opened).toEqual(['http://127.0.0.1:17881/#k=abc']);
    expect(lines.some((l) => l.startsWith('TELACANVAS_URL='))).toBe(true);
  });

  it('refuses --stop while generation tasks are active, stops cleanly with --force', async () => {
    const dir = tempDir('stop');
    const rec: HostRecord = { port: 17881, token: 'abc', pid: 4321, startedAt: '', instance: 'inst' };
    let killed: number | null = null;
    let alive = true;
    const opts = { ...baseOpts(dir), stop: true };
    const code = await runStandalone(opts, {
      findRunning: async () => (alive ? rec : null),
      countActiveRuns: async () => 2,
      stopProcess: (pid) => { killed = pid; },
      errOut: () => undefined,
    });
    expect(code).toBe(3);
    expect(killed).toBeNull();

    const code2 = await runStandalone(
      { ...opts, force: true },
      {
        findRunning: async () => {
          const was = alive;
          alive = false;
          return was ? rec : null;
        },
        countActiveRuns: async () => 2,
        stopProcess: (pid) => { killed = pid; },
        sleep: async () => undefined,
        out: () => undefined,
      },
    );
    expect(code2).toBe(0);
    expect(killed).toBe(4321);
  });
});
