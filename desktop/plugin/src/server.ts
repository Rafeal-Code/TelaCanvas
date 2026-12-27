// The plugin's MCP server: one resource (the panel) and one tool (open_canvas). The canvas itself
// runs in the host process that host.ts finds or starts; this server only hands out its address.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ensureHost, findAppDir, HostUnavailable, type Host } from './host';
import { PANEL_URI, panelHtml } from './panel';

/** dist/server.mjs → the plugin root (the installed copy, or this folder while developing). */
export const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));

/** The version ZCode installed; "0" when the manifest cannot be read. */
export function pluginVersion(): string {
  try {
    const manifest = JSON.parse(readFileSync(join(pluginRoot, '.zcode-plugin', 'plugin.json'), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : '0';
  } catch {
    return '0';
  }
}

export interface ServerDependencies {
  /** test seam: where the built app is (default: looked up next to the server) */
  appDir?: string | null;
  /** test seam: the host lookup, replaced wholesale */
  host?: (appDir: string) => Promise<Host>;
}

function done(structured: Record<string, unknown>, lines: string[]) {
  return { content: [{ type: 'text' as const, text: lines.join('\n') }], structuredContent: structured };
}

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: 'text' as const, text: `没能打开画布：${message}` }], isError: true, structuredContent: { ok: false, error: message } };
}

/** Register the panel resource and the tool on a fresh McpServer; connecting is up to the caller. */
export async function startServer(deps: ServerDependencies = {}): Promise<McpServer> {
  const server = new McpServer({ name: 'telacanvas', version: pluginVersion() }, {
    capabilities: { resources: {}, tools: { listChanged: false } },
    instructions:
      'TelaCanvas 画布：本机的节点画布（生图、生视频、多参考），后台接 Tela Studio 引擎。用户说「打开画布」「在 ZCode 里打开画布」时调用 open_canvas：它只在画布服务没开时把服务拉起来（不启动 Tela Studio 引擎、不占显卡），然后告诉用户点 ZCode 右侧栏的「TelaCanvas 画布」标签。',
  });

  const canvas = async (): Promise<Host> => {
    const appDir = deps.appDir === undefined ? findAppDir(pluginRoot) : deps.appDir;
    if (!appDir) {
      throw new HostUnavailable('插件里没有找到画布程序（dist 和 dist-server）。请在 desktop 里先 npm run build，再重新构建插件。');
    }
    return (deps.host ?? ensureHost)(appDir);
  };

  server.registerResource(
    'panel',
    PANEL_URI,
    { description: 'TelaCanvas 画布面板（自包含 HTML）', mimeType: 'text/html;profile=mcp-app', title: 'TelaCanvas 画布' },
    async (uri) => {
      const { url } = await canvas();
      // The one door ZCode opens for this panel: the nested canvas page, and nothing else.
      const origin = new URL(url).origin;
      return {
        contents: [{ uri: uri.href, mimeType: 'text/html;profile=mcp-app', text: panelHtml(url) }],
        _meta: { ui: { resourceUri: PANEL_URI, csp: { frameDomains: [origin] } } },
      };
    },
  );

  server.registerTool(
    'open_canvas',
    {
      description:
        '打开 TelaCanvas 画布：画布服务没在运行就把它拉起来（后台运行、没有窗口；不启动 Tela Studio 引擎、不占显卡）。返回画布地址；面板在 ZCode 右侧栏的「TelaCanvas 画布」标签里。',
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const host = await canvas();
        return done({ ok: true, url: host.url, started: host.started }, [
          host.started ? '画布服务刚被启动，现在在后台运行（没有窗口）。' : '画布服务本来就在运行。',
          '请告诉用户：点 ZCode 右侧栏的「TelaCanvas 画布」标签，就能在 ZCode 里用画布；想用浏览器看也可以打开这个地址。',
        ]);
      } catch (err) {
        return fail(err);
      }
    },
  );

  return server;
}
