// Multi-harness MCP configuration plans and safe file merging.
// Never overwrites a config file it cannot parse, always backs up before editing an existing file,
// and leaves unrelated keys (other MCP servers, user settings) untouched.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type HarnessId =
  | 'claude-code'
  | 'claude-desktop'
  | 'codex'
  | 'cursor'
  | 'workbuddy'
  | 'gemini'
  | 'vscode'
  | 'zcode';

export const ALL_HARNESS_IDS: HarnessId[] = [
  'zcode',
  'claude-code',
  'claude-desktop',
  'codex',
  'cursor',
  'workbuddy',
  'gemini',
  'vscode',
];

export interface StdioMcpEntry {
  type: 'stdio';
  command: string;
  args: string[];
}

export interface HarnessPlan {
  id: HarnessId;
  label: string;
  kind: 'json' | 'codex-toml' | 'claude-code' | 'zcode';
  configPath: string | null;
  topKey: 'mcpServers' | 'servers' | null;
  entry: StdioMcpEntry;
  manualText: string;
  notes: string[];
}

export interface HarnessContext {
  serverEntry: string;
  nodeBin?: string;
  homeDir?: string;
  appData?: string;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  projectDir?: string;
}

function quoteCliArg(s: string): string {
  return /\s/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
}

export function buildHarnessPlans(ctx: HarnessContext): HarnessPlan[] {
  const env = ctx.env ?? process.env;
  const platform = ctx.platform ?? process.platform;
  const home = ctx.homeDir ?? homedir();
  const appData = ctx.appData ?? env.APPDATA ?? (platform === 'win32' ? join(home, 'AppData', 'Roaming') : '');
  const nodeBin = ctx.nodeBin ?? process.execPath;
  const entry: StdioMcpEntry = { type: 'stdio', command: nodeBin, args: [ctx.serverEntry] };

  const appDataDir = (macPart: string, linuxPart: string): string =>
    platform === 'win32' ? appData : platform === 'darwin' ? join(home, macPart) : join(home, linuxPart);

  const jsonSnippet = (topKey: string): string => `${JSON.stringify({ [topKey]: { telacanvas: entry } }, null, 2)}`;

  const codexToml = tomlBlock(entry);
  const claudeAddCmd = `claude mcp add telacanvas -- ${quoteCliArg(nodeBin)} ${quoteCliArg(ctx.serverEntry)}`;

  return [
    {
      id: 'zcode',
      label: 'ZCode（插件市场原生右侧面板）',
      kind: 'zcode',
      configPath: null,
      topKey: null,
      entry,
      manualText: '通过 ZCode 插件市场安装 / 更新 telacanvas@storydesk-dev（本机已在用这套，无需手写配置）。',
      notes: ['ZCode 原生支持 ui.surfaces 右侧栏标签与 MCP 工具，不要手工改 ZCode 内部配置。'],
    },
    {
      id: 'claude-code',
      label: 'Claude Code（CLI / IDE 插件）',
      kind: 'claude-code',
      configPath: ctx.projectDir ? join(ctx.projectDir, '.mcp.json') : null,
      topKey: 'mcpServers',
      entry,
      manualText: ctx.projectDir ? jsonSnippet('mcpServers') : claudeAddCmd,
      notes: [
        ctx.projectDir
          ? `将合并写入工程级 ${join(ctx.projectDir, '.mcp.json')}。`
          : '默认推荐运行上面的 claude mcp add 命令（用户级全局生效）；若加 --project=<目录> 则只写该项目的 .mcp.json。',
        '若把发布包当 Claude Code 插件安装（含 .claude-plugin/plugin.json），MCP 与 skill 会一起自动加载。',
      ],
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop（桌面版）',
      kind: 'json',
      configPath: env.CLAUDE_DESKTOP_CONFIG_DIR
        ? join(env.CLAUDE_DESKTOP_CONFIG_DIR, 'claude_desktop_config.json')
        : join(appDataDir('Library/Application Support/Claude', '.config/Claude'), 'claude_desktop_config.json'),
      topKey: 'mcpServers',
      entry,
      manualText: jsonSnippet('mcpServers'),
      notes: ['改完 claude_desktop_config.json 后完全退出并重新打开 Claude Desktop。'],
    },
    {
      id: 'codex',
      label: 'OpenAI Codex CLI（config.toml）',
      kind: 'codex-toml',
      configPath: join(env.CODEX_HOME || join(home, '.codex'), 'config.toml'),
      topKey: null,
      entry,
      manualText: codexToml,
      notes: ['写入 ~/.codex/config.toml 的 [mcp_servers.telacanvas] 段；改完重启 Codex 会话生效。'],
    },
    {
      id: 'cursor',
      label: 'Cursor',
      kind: 'json',
      configPath: join(home, '.cursor', 'mcp.json'),
      topKey: 'mcpServers',
      entry,
      manualText: jsonSnippet('mcpServers'),
      notes: ['也可只放进某个项目的 .cursor/mcp.json；在 Cursor Settings → MCP 里可查看连接状态。'],
    },
    {
      id: 'workbuddy',
      label: 'WorkBuddy',
      kind: 'json',
      configPath: join(home, '.workbuddy-ai', 'mcp.json'),
      topKey: 'mcpServers',
      entry,
      manualText: jsonSnippet('mcpServers'),
      notes: [
        '写入后不会自动启用：打开 WorkBuddy 连接器管理页，点右上角「自定义连接器」，在 telacanvas 上点「信任（Trust）」启用。',
      ],
    },
    {
      id: 'gemini',
      label: 'Gemini CLI',
      kind: 'json',
      configPath: join(home, '.gemini', 'settings.json'),
      topKey: 'mcpServers',
      entry,
      manualText: jsonSnippet('mcpServers'),
      notes: ['改完重开 Gemini CLI，或在会话里输入 /mcp reload（版本支持时）。'],
    },
    {
      id: 'vscode',
      label: 'VS Code（GitHub Copilot MCP）',
      kind: 'json',
      configPath: join(appDataDir('Library/Application Support/Code/User', '.config/Code/User'), 'mcp.json'),
      topKey: 'servers',
      entry,
      manualText: jsonSnippet('servers'),
      notes: ['写入 VS Code 用户级 mcp.json（注意顶层键是 servers，不是 mcpServers）；重启 Copilot Chat 会话生效。'],
    },
  ];
}

function tomlString(s: string): string {
  return s.includes("'") ? JSON.stringify(s) : `'${s}'`;
}

export function tomlBlock(entry: StdioMcpEntry): string {
  const args = entry.args.map(tomlString).join(', ');
  return `[mcp_servers.telacanvas]\ncommand = ${tomlString(entry.command)}\nargs = [${args}]`;
}

/**
 * Parse JSON or JSONC (comments and trailing commas). Comment characters inside strings
 * (e.g. "http://...") are left untouched. Throws on malformed input — callers never write after that.
 */
export function parseJsonc(text: string): unknown {
  let noComments = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      const start = i;
      i++;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      noComments += text.slice(start, i);
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    noComments += ch;
    i++;
  }

  // Second pass: strip trailing commas outside strings.
  let out = '';
  i = 0;
  while (i < noComments.length) {
    const ch = noComments[i];
    if (ch === '"') {
      const start = i;
      i++;
      while (i < noComments.length) {
        if (noComments[i] === '\\') {
          i += 2;
          continue;
        }
        if (noComments[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      out += noComments.slice(start, i);
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < noComments.length && /\s/.test(noComments[j])) j++;
      if (noComments[j] === '}' || noComments[j] === ']') {
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return JSON.parse(out);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export type ApplyStatus = 'dry-run' | 'written' | 'unchanged' | 'manual-only' | 'failed';

export interface ApplyResult {
  id: HarnessId;
  label: string;
  status: ApplyStatus;
  configPath: string | null;
  message: string;
}

function atomicWrite(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, file);
}

function applyJsonMerge(plan: HarnessPlan): ApplyResult {
  const file = plan.configPath!;
  const topKey = plan.topKey!;
  const base: ApplyResult = { id: plan.id, label: plan.label, status: 'failed', configPath: file, message: '' };

  let existing: Record<string, unknown> = {};
  if (existsSync(file)) {
    const raw = readFileSync(file, 'utf8');
    try {
      const parsed = parseJsonc(raw);
      if (!isPlainObject(parsed)) throw new Error('顶层不是 JSON 对象');
      existing = parsed;
    } catch (err) {
      base.message = `原配置解析失败（${err instanceof Error ? err.message : String(err)}），为保护原文件未做任何改动。请手工合并片段：\n${plan.manualText}`;
      return base;
    }
    const group = existing[topKey];
    if (isPlainObject(group) && JSON.stringify(group.telacanvas) === JSON.stringify(plan.entry)) {
      base.status = 'unchanged';
      base.message = '已经配置好了，且路径与当前一致，无需改动。';
      return base;
    }
    try {
      copyFileSync(file, `${file}.bak-telacanvas`);
    } catch (err) {
      base.message = `写备份失败，未改动原文件：${err instanceof Error ? err.message : String(err)}`;
      return base;
    }
  }

  const prevGroup = isPlainObject(existing[topKey]) ? (existing[topKey] as Record<string, unknown>) : {};
  existing[topKey] = { ...prevGroup, telacanvas: plan.entry };
  try {
    atomicWrite(file, `${JSON.stringify(existing, null, 2)}\n`);
  } catch (err) {
    base.message = `写入失败：${err instanceof Error ? err.message : String(err)}`;
    return base;
  }
  base.status = 'written';
  base.message = `已写入 ${file}（原有配置已保留，旧文件备份为 ${file}.bak-telacanvas）。`;
  return base;
}

function applyCodexToml(plan: HarnessPlan): ApplyResult {
  const file = plan.configPath!;
  const base: ApplyResult = { id: plan.id, label: plan.label, status: 'failed', configPath: file, message: '' };
  const block = tomlBlock(plan.entry);
  let raw = '';
  if (existsSync(file)) {
    raw = readFileSync(file, 'utf8');
    if (/^[ \t]*\[mcp_servers\.telacanvas\][ \t]*$/m.test(raw)) {
      if (raw.includes(plan.entry.args[0])) {
        base.status = 'unchanged';
        base.message = 'config.toml 里已经有指向当前 server.mjs 的 [mcp_servers.telacanvas]。';
        return base;
      }
      base.message = `config.toml 已有 [mcp_servers.telacanvas] 段但路径不同。请把该段替换为：\n${block}`;
      return base;
    }
    try {
      copyFileSync(file, `${file}.bak-telacanvas`);
    } catch (err) {
      base.message = `写备份失败，未改动原文件：${err instanceof Error ? err.message : String(err)}`;
      return base;
    }
  }
  const next = raw ? `${raw.trimEnd()}\n\n${block}\n` : `${block}\n`;
  try {
    atomicWrite(file, next);
  } catch (err) {
    base.message = `写入失败：${err instanceof Error ? err.message : String(err)}`;
    return base;
  }
  base.status = 'written';
  base.message = `已追加 [mcp_servers.telacanvas] 到 ${file}${raw ? '（已备份原文件为 .bak-telacanvas）' : ''}。`;
  return base;
}

export function applyHarnessPlan(plan: HarnessPlan, write: boolean): ApplyResult {
  const base = (status: ApplyStatus, message: string): ApplyResult => ({
    id: plan.id,
    label: plan.label,
    status,
    configPath: plan.configPath,
    message,
  });
  if (!write) {
    return base(plan.kind === 'zcode' || (plan.kind === 'claude-code' && !plan.configPath) ? 'manual-only' : 'dry-run', '未写入文件（加 --write 才会落盘）');
  }
  if (plan.kind === 'zcode') return base('manual-only', plan.manualText);
  if (plan.kind === 'claude-code') {
    if (!plan.configPath) return base('manual-only', `请在终端执行这条命令（或加 --project=<目录> 写项目级 .mcp.json）：\n  ${plan.manualText}`);
    return applyJsonMerge(plan);
  }
  if (plan.kind === 'codex-toml') return applyCodexToml(plan);
  return applyJsonMerge(plan);
}
