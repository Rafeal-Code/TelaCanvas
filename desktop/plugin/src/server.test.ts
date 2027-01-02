import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { HostRecord } from '../../server/instance';
import { PANEL_URI, panelHtml } from './panel';
import { startServer } from './server';

const RECORD: HostRecord = { port: 17880, token: 'b'.repeat(32), pid: 4242, startedAt: '', instance: 'feedfacefeedface' };
const CANVAS_URL = `http://127.0.0.1:17880/#k=${'b'.repeat(32)}`;

type ToolOut = { content: { type: string; text?: string }[]; isError?: boolean; structuredContent?: unknown };
const callOpen = async (client: Client): Promise<ToolOut> =>
  (await client.callTool({ name: 'open_canvas', arguments: {} })) as ToolOut;

/** The text of the one thing the resource hands out. */
const pageText = (res: Awaited<ReturnType<Client['readResource']>>): string => {
  const first = res.contents[0];
  return first && 'text' in first ? first.text : '';
};

describe('plugin panel page', () => {
  it('is a self-contained page that frames the canvas and nothing else', () => {
    const html = panelHtml(CANVAS_URL);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain(`src="${CANVAS_URL}"`);
    expect(html).not.toContain('<script');
    // The canvas address is the only origin the page mentions at all.
    expect(html.replace(CANVAS_URL, '')).not.toContain('http');
  });
});

describe('plugin MCP server', () => {
  async function connect(host: () => Promise<{ record: HostRecord; url: string; started: boolean }>) {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = await startServer({ appDir: '/app', host });
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    return client;
  }

  it('hands out the panel with the canvas address and that origin as the only nested frame allowed', async () => {
    const client = await connect(async () => ({ record: RECORD, url: CANVAS_URL, started: false }));
    const res = await client.readResource({ uri: PANEL_URI });
    expect(res.contents).toHaveLength(1);
    expect(res.contents[0].mimeType).toBe('text/html;profile=mcp-app');
    expect(pageText(res)).toContain(`src="${CANVAS_URL}"`);
    // Exactly what ZCode reads (_meta.ui.csp.frameDomains): the canvas origin, not a wildcard.
    expect(res._meta).toEqual({ ui: { resourceUri: PANEL_URI, csp: { frameDomains: ['http://127.0.0.1:17880'] } } });
  });

  it('names the port the host actually took', async () => {
    const client = await connect(async () => ({ record: { ...RECORD, port: 17893 }, url: 'http://127.0.0.1:17893/#k=x', started: true }));
    const res = await client.readResource({ uri: PANEL_URI });
    expect(res._meta).toEqual({ ui: { resourceUri: PANEL_URI, csp: { frameDomains: ['http://127.0.0.1:17893'] } } });
    expect(pageText(res)).toContain('http://127.0.0.1:17893/#k=x');
  });

  it('opens the canvas through the tool and says whether it had to start it', async () => {
    const client = await connect(async () => ({ record: RECORD, url: CANVAS_URL, started: true }));
    const tools = await client.listTools();
    // open_canvas stays first-class; the canvas_* tools are covered in tools.test.ts.
    expect(tools.tools.map((t) => t.name)).toContain('open_canvas');
    expect(tools.tools.every((t) => t.name === 'open_canvas' || t.name.startsWith('canvas_'))).toBe(true);
    const out = await callOpen(client);
    expect(out.isError).toBeUndefined();
    expect(out.structuredContent).toEqual({ ok: true, url: CANVAS_URL, started: true });
    // The tool hands back the address itself; it no longer tells the model to point at a side tab that does not open on its own.
    expect(out.content).toEqual([{ type: 'text', text: expect.stringContaining(CANVAS_URL) }]);
  });

  it('turns a host that will not start into a tool error the model can relay', async () => {
    const client = await connect(async () => {
      throw new Error('画布服务没能及时启动（等了 20 秒）。');
    });
    const out = await callOpen(client);
    expect(out.isError).toBe(true);
    expect(out.structuredContent).toEqual({ ok: false, error: '画布服务没能及时启动（等了 20 秒）。' });
    expect(out.content[0].text).toContain('没能打开画布：画布服务没能及时启动');
  });

  it('explains when the plugin copy has no built app in it', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = await startServer({ appDir: null });
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    const out = await callOpen(client);
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('没有找到画布程序');
  });
});
