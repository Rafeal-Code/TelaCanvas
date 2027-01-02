// CLI entry bundled to setup-harness.mjs: configure TelaCanvas MCP into mainstream harnesses.
// Default is a dry run that prints every path and snippet; pass --write to write them safely.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_HARNESS_IDS, applyHarnessPlan, buildHarnessPlans, type HarnessId } from './harnesses';

interface CliOptions {
  ids: HarnessId[] | 'all';
  write: boolean;
  projectDir?: string;
  help: boolean;
}

export function parseHarnessCliArgs(argv: string[]): CliOptions {
  const out: CliOptions = { ids: 'all', write: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf('=');
    const name = eq >= 0 ? a.slice(0, eq) : a;
    const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
    const val = (label: string): string => {
      const v = inline ?? argv[i + 1];
      if (!v) throw new Error(`${label} 后面要跟一个值`);
      if (inline === undefined) i++;
      return v;
    };
    switch (name) {
      case '--harness': {
        const raw = val('--harness');
        if (raw.trim().toLowerCase() === 'all') {
          out.ids = 'all';
          break;
        }
        const parts = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        const bad = parts.filter((p) => !(ALL_HARNESS_IDS as string[]).includes(p));
        if (bad.length) throw new Error(`不认识这些 harness：${bad.join(', ')}（可选：${ALL_HARNESS_IDS.join(', ')}）`);
        out.ids = parts as HarnessId[];
        break;
      }
      case '--project':
        out.projectDir = resolve(val('--project'));
        break;
      case '--write':
        out.write = true;
        break;
      case '--help':
      case '-h':
        out.help = true;
        break;
      default:
        throw new Error(`不认识的参数：${a}`);
    }
  }
  return out;
}

const HELP = `TelaCanvas 多 harness MCP 配置助手
用法：node setup-harness.mjs [选项]
  --harness=名称[,名称...]   可选：${ALL_HARNESS_IDS.join(', ')} 或 all（默认 all）
  --project=<目录>           给 Claude Code 指定写入项目级 .mcp.json 的目录
  --write                    真正写入配置（会先备份原文件）；不加只预览，不动任何文件
  --help                     显示帮助

说明：
- 脚本位置即插件发布目录：默认找旁边的 dist/server.mjs 作为 MCP 服务入口。
- 也可直接用各 harness 自带的 MCP 添加命令（见预览输出里的 manual 片段）。`;

export function main(argv: string[] = process.argv.slice(2)): number {
  let opts: CliOptions;
  try {
    opts = parseHarnessCliArgs(argv);
  } catch (err) {
    process.stderr.write(`参数不对：${err instanceof Error ? err.message : String(err)}\n\n${HELP}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }

  const here = dirname(fileURLToPath(import.meta.url));
  // Bundled to <release>/setup-harness.mjs → <release>/dist/server.mjs; during dev fallback to plugin/dist/server.mjs.
  const candidates = [join(here, 'dist', 'server.mjs'), join(here, 'server.mjs')];
  const serverEntry = candidates.find((p) => existsSync(p)) ?? candidates[0];

  const plans = buildHarnessPlans({ serverEntry, projectDir: opts.projectDir }).filter((p) =>
    opts.ids === 'all' ? true : (opts.ids as string[]).includes(p.id),
  );

  const lines: string[] = [];
  lines.push(`MCP 服务入口：${serverEntry}`);
  lines.push(opts.write ? '模式：写入（已开启）' : '模式：仅预览（未改任何文件；确认无误后加 --write 写入）', '');

  let failed = 0;
  for (const plan of plans) {
    const res = applyHarnessPlan(plan, opts.write);
    if (res.status === 'failed') failed++;
    lines.push(`■ ${plan.label} [${plan.id}]`);
    if (plan.configPath) lines.push(`  配置文件：${plan.configPath}`);
    lines.push(`  结果：${res.message}`);
    if (res.status === 'dry-run' || res.status === 'manual-only' || res.status === 'failed') {
      lines.push('  手工写法参考：', ...plan.manualText.split('\n').map((l) => `    ${l}`));
    }
    for (const n of plan.notes) lines.push(`  提示：${n}`);
    lines.push('');
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  return failed ? 1 : 0;
}

const entry = process.argv[1] ? resolve(process.argv[1]) : '';
if (entry && entry === resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main();
}
