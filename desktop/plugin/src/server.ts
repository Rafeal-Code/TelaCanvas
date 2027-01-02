// The plugin's MCP server: one resource (the panel) and the tools that drive the canvas. The
// canvas itself runs in the host process that host.ts finds or starts; this server talks to it
// over the host's own RPC, so every edit shows up in the page the moment it is saved.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Host } from './host';
import { openBrowserUrl } from './browser';
import { ensureHost, findAppDir, HostUnavailable } from './host';
import { PANEL_URI, panelHtml } from './panel';
import * as t from './tools';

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
  /** test seam: the canvas tools' data folder and transport */
  tools?: t.ToolDeps;
  /** test seam: opens the system default browser when open_canvas is called with openInBrowser: true */
  openBrowser?: (url: string) => void;
}

function done(structured: Record<string, unknown>, lines: string[]) {
  return { content: [{ type: 'text' as const, text: lines.join('\n') }], structuredContent: structured };
}

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: 'text' as const, text: `没能打开画布：${message}` }], isError: true, structuredContent: { ok: false, error: message } };
}

const INSTRUCTIONS = [
  'TelaCanvas 画布：本机的节点画布（生图、生视频、多参考），后台接 Tela Studio 引擎；它既能独立在浏览器打开，也能通过 MCP 接进不同的 AI 工具（harness）。',
  '用户说「打开画布」时调用 open_canvas（只在服务没开时把它拉起来；是否同时拉起 Studio 由画布里的「自动启动引擎」设置决定）。它声明了 MCP Apps 面板资源（ui://telacanvas/panel.html）：支持内嵌面板的客户端会直接显示；不支持时用返回的画布地址在浏览器打开，或在右侧面板标签里找「TelaCanvas 画布」（如 ZCode）。',
  '用户明确想在系统浏览器里看画布，或当前客户端不支持内嵌面板时，调 open_canvas 并传 openInBrowser: true（会自动打开默认浏览器并返回地址）。',
  '操作画布用 canvas_* 工具：先 canvas_list_nodes / canvas_get_node 看现状，再 canvas_update_node 改提示词和参数、canvas_connect / canvas_disconnect 连线断线。',
  '生成要烧显卡：只在用户明确说「生成」「跑吧」「直接跑」之类时才调 canvas_generate；用户只说「优化提示词」「改一下」就只改不生成。',
  '用户说「直接跑」时，先 canvas_preflight 确认提示词和参考图没问题、参考槽接对了，再 canvas_generate。',
  '节点可以用 id 或标题指代；标题重复时用 id。',
].join('\n');

/** Register the panel resource and every tool on a fresh McpServer; connecting is up to the caller. */
export async function startServer(deps: ServerDependencies = {}): Promise<McpServer> {
  const server = new McpServer({ name: 'telacanvas', version: pluginVersion() }, {
    capabilities: { resources: {}, tools: { listChanged: false } },
    instructions: INSTRUCTIONS,
  });

  const canvas = async (): Promise<Host> => {
    const appDir = deps.appDir === undefined ? findAppDir(pluginRoot) : deps.appDir;
    if (!appDir) {
      throw new HostUnavailable('插件里没有找到画布程序（dist 和 dist-server）。请在 desktop 里先 npm run build，再重新构建插件。');
    }
    return (deps.host ?? ensureHost)(appDir);
  };
  const td = deps.tools ?? {};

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
        '打开 TelaCanvas 画布：画布服务没在运行就把它拉起来（后台运行、没有窗口；是否同时启动 Studio 引擎取决于画布里的自动启动设置）。返回画布地址；支持 MCP Apps 的客户端会内嵌显示画布面板。传 openInBrowser: true 则同时直接在默认浏览器里打开。',
      inputSchema: {
        openInBrowser: z
          .boolean()
          .optional()
          .describe('true 时直接用系统默认浏览器打开画布（适合不支持内嵌面板的工具，或用户明确要求用浏览器打开）；默认 false'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: PANEL_URI, surface: 'telacanvas' }, 'openai/outputTemplate': PANEL_URI },
    },
    async ({ openInBrowser }) => {
      try {
        const host = await canvas();
        const lines = [host.started ? '画布服务刚被启动，现在在后台运行（没有窗口）。' : '画布服务本来就在运行。'];
        if (openInBrowser) {
          (deps.openBrowser ?? openBrowserUrl)(host.url);
          lines.push(`已在默认浏览器里打开画布：${host.url}`);
        } else {
          lines.push(
            `画布地址：${host.url}`,
            '打开方式：支持 MCP Apps 面板的客户端会直接内嵌显示；有右侧面板标签的工具（如 ZCode）点「TelaCanvas 画布」标签；其余情况用上面的地址在浏览器打开。',
          );
        }
        return done({ ok: true, url: host.url, started: host.started }, lines);
      } catch (err) {
        return fail(err);
      }
    },
  );

  // -- canvas tools (tier A: read, edit, wire, preflight, generate, status) ------------------

  server.registerTool(
    'canvas_list_nodes',
    {
      description: '列出当前画布上的全部节点（id、类型、标题、输入输出去向、最近一次结果），以及当前工程名和路径。',
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    t.listNodes(td),
  );

  server.registerTool(
    'canvas_get_node',
    {
      description: '看一个节点的详情：完整提示词、负面词、参数、每个输入口接的是谁、结果文件。参数 ref 是节点 id 或标题。',
      inputSchema: { ref: t.Ref },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    t.getNode(td),
  );

  server.registerTool(
    'canvas_update_node',
    {
      description: `改一个节点的字段：提示词、负面词、标题、时长、画幅、张数、种子、模式等。采样用 recipe 选现成方案（Studio 配置中心同款，不手填步数；"" 回到自动）：${t.RECIPE_HELP}。改完立刻保存，画布页面自动刷新。不能改版本/任务状态。`,
      inputSchema: t.updateNodeSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    t.updateNode(td),
  );

  server.registerTool(
    'canvas_connect',
    {
      description: '把一个节点连到另一个节点：from 是上游（图/视频/文字），to 是下游。slot 选口：prompt（提示词，文本节点用这个）、first / last（首尾帧）、ref 或 ref:N（参考图槽）、clip（视频）、canvas / mask（局部重绘）等；不给就按上游类型自动挑第一个合适的空口。单输入口已有线时替换；参考槽被别的节点占着会拒绝并说出空槽。',
      inputSchema: t.connectSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    t.connect(td),
  );

  server.registerTool(
    'canvas_disconnect',
    {
      description: '断开两个节点之间的线；给 slot 只断那一个口，不给就全断。',
      inputSchema: t.disconnectSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    t.disconnect(td),
  );

  server.registerTool(
    'canvas_preflight',
    {
      description: '检查一个节点现在能不能生成：编译出要发的内容，核对提示词、参考图是否在位、引擎是否就绪，并列出阻塞项和提醒。不生成。',
      inputSchema: { ref: t.Ref },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    t.preflightNode(td),
  );

  server.registerTool(
    'canvas_generate',
    {
      description: '提交一个节点去生成（会占显卡、跑一两分钟）。只在用户明确要求生成时调用。默认等它跑完并返回结果文件路径；wait=false 则提交后立刻返回任务 id。',
      inputSchema: t.generateSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    t.generate(td),
  );

  server.registerTool(
    'canvas_run_status',
    {
      description: '看生成任务：不给 runId 就列出进行中和最近的任务；给了就等那个任务结束并返回结果。generate 用 wait=false 提交后用它拿结果。',
      inputSchema: { runId: z.string().optional().describe('任务 id（generate 返回的 runId）') },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    t.runStatus(td),
  );

  server.registerTool(
    'canvas_list_projects',
    {
      description: '列出画布里的工程（标题和路径），并标出当前打开的是哪个。',
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    t.listProjects(td),
  );

  server.registerTool(
    'canvas_open_project',
    {
      description: '切换到另一个工程（会换掉用户正在看的画布；有任务在跑时会被拒绝）。',
      inputSchema: { dir: z.string().min(1).describe('工程文件夹的完整路径，从 canvas_list_projects 拿') },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    (input) => t.openProject(td)(input.dir),
  );

  return server;
}
