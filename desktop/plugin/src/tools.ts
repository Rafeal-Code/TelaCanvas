// The tools the agent uses to work the canvas: read it, edit nodes, wire them, run them.
// Everything goes through the host's own RPC, so the page sees each change the moment it lands.

import { z } from 'zod';
import { compileNode } from '../../core/recipes';
import { recipeById, recipesFor, STUDIO_RECIPES } from '../../core/studio-recipes';
import type { CanvasDocument, CanvasNode, NodeData } from '../../core/graph';
import type { RunPlan } from '../../core/contract';
import type { ProjectSummary, RunRecord } from '../../core/contract';
import { defaultDataDir } from './host';
import { CanvasRefused, callRpc, currentProjectDir, editProject, freeRefHandle, liveHost, nodeByRef, preflight, readProject, waitRun } from './canvas';

export interface ToolDeps {
  /** test seam: the data folder the host record lives in */
  dataDir?: string;
  /** test seam: the host lookup + every RPC */
  fetchImpl?: typeof fetch;
  /** test seam: which project the host process was started on */
  projectDirOf?: (pid: number) => Promise<string | null>;
}

const dataDirOf = (deps: ToolDeps) => deps.dataDir ?? defaultDataDir();
const callOpts = (deps: ToolDeps) => ({ fetchImpl: deps.fetchImpl, projectDirOf: deps.projectDirOf });

export interface ToolOut {
  [x: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

const ok = (structured: Record<string, unknown>, text: string): ToolOut => ({ content: [{ type: 'text', text }], structuredContent: structured });
const fail = (message: string): ToolOut => ({ content: [{ type: 'text', text: message }], isError: true, structuredContent: { ok: false, error: message } });

/** Every tool's failure path: one message the model can relay as-is. */
export async function guard(fn: () => Promise<ToolOut>): Promise<ToolOut> {
  try {
    return await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return fail(`画布操作没成：${message}`);
  }
}

// -- read -------------------------------------------------------------------------------

export const Ref = z.string().min(1).describe('节点 id 或标题（标题精确匹配，不分大小写）');

/** What a node looks like to the model: the fields it can reason about, none of the runtime bookkeeping. */
export function describeNode(doc: CanvasDocument, node: CanvasNode): Record<string, unknown> {
  const d = node.data as NodeData & Record<string, unknown>;
  const skip = new Set(['versions', 'runId', 'inputSig', 'activeVersionId', 'type']);
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (!skip.has(k) && v !== undefined && v !== null && v !== '') fields[k] = v;
  const incoming = doc.edges.filter((e) => e.target === node.id);
  const outgoing = doc.edges.filter((e) => e.source === node.id);
  return {
    id: node.id,
    type: node.type,
    title: node.data.title || null,
    fields,
    inputs: incoming.map((e) => ({ handle: e.targetHandle, from: nodeById(doc, e.source)?.data.title || e.source, fromType: nodeById(doc, e.source)?.type, fromId: e.source })),
    outputs: outgoing.map((e) => ({ to: nodeById(doc, e.target)?.data.title || e.target, toId: e.target, handle: e.targetHandle })),
    versions: (d.versions as unknown[] | undefined)?.length ?? 0,
    lastResult: lastResultOf(node),
  };
}

const nodeById = (doc: CanvasDocument, id: string) => doc.nodes.find((n) => n.id === id);

function lastResultOf(node: CanvasNode): Record<string, unknown> | null {
  const d = node.data as NodeData & { versions?: Array<{ media?: Record<string, unknown>; createdAt?: string }> };
  const v = d.versions?.[d.versions.length - 1];
  if (!v?.media) return null;
  const m = v.media;
  return { path: m.path ?? null, width: m.width ?? null, height: m.height ?? null, durationSec: m.durationSec ?? null, at: v.createdAt ?? null };
}

export const listNodes = (deps: ToolDeps = {}) =>
  (_args: Record<string, never>) =>
  guard(async () => {
    const opened = await readProject(dataDirOf(deps), callOpts(deps));
    const lines = opened.doc.nodes.map((n) => {
      const t = n.data.title ? `「${n.data.title}」` : '(无标题)';
      return `${n.id}  ${n.type.padEnd(10)} ${t}`;
    });
    return ok(
      { ok: true, dir: opened.dir, title: opened.title, revision: opened.revision, nodes: opened.doc.nodes.map((n) => describeNode(opened.doc, n)) },
      [`工程：${opened.title}（${opened.dir}，第 ${opened.revision} 版）`, `${opened.doc.nodes.length} 个节点：`, ...lines, '用 get_node 看某个节点的提示词、参数和连线。'].join('\n'),
    );
  });

export const getNode = (deps: ToolDeps = {}) => ({ ref }: { ref: string }) =>
  guard(async () => {
    const opened = await readProject(dataDirOf(deps), callOpts(deps));
    const node = nodeByRef(opened.doc, ref);
    if (!node) return fail(`没有叫「${ref}」的节点。用 list_nodes 看有哪些。`);
    return ok({ ok: true, node: describeNode(opened.doc, node) }, JSON.stringify(describeNode(opened.doc, node), null, 2));
  });

// -- edit ------------------------------------------------------------------------------

/** The fields the model may set on a node. Anything else (ids, versions, run state) is refused. */
const EDITABLE = new Set(['title', 'prompt', 'negative', 'aspect', 'megapixels', 'mp', 'seconds', 'count', 'seed', 'mode', 'audio', 'recipe', 'steps', 'sampler', 'cfg', 'lora', 'loraMode', 'denoise', 'start', 'end', 'cropTop', 'cropBottom', 'scale', 'upscaler', 'blur', 'durationMode', 'position', 'at', 'frames', 'normalizeAudio', 'customPrompt']);

/** One line the model can read off: which recipe ids exist for which node, so it never has to guess. */
export const RECIPE_HELP = STUDIO_RECIPES.map((r) => `${r.id}（${r.name}，${r.nodeTypes.join('/')}）`).join('、');

export const updateNodeSchema = z.object({
  ref: Ref,
  set: z.record(z.string(), z.unknown()).describe('要改的字段，例如 {"prompt": "...", "seconds": 5}。采样方案用 recipe 选现成的（Studio 配置中心同款），不用手填步数/采样器；recipe 设了就覆盖 steps/sampler/cfg/loraMode，设 "" 回到自动。'),
});

export const updateNode = (deps: ToolDeps = {}) => (input: z.infer<typeof updateNodeSchema>) =>
  guard(async () => {
    const bad = Object.keys(input.set).filter((k) => !EDITABLE.has(k));
    if (bad.length) return fail(`这些字段不能改：${bad.join('、')}（只改参数和文案，不碰版本/任务状态）`);
    const { result, changed } = await editProject(
      dataDirOf(deps),
      (doc) => {
        const node = nodeByRef(doc, input.ref);
        if (!node) throw new CanvasRefused('not_found', `没有叫「${input.ref}」的节点`);
        // A recipe id is checked here, not left for compile to ignore silently.
        if (typeof input.set.recipe === 'string' && input.set.recipe) {
          const id = input.set.recipe;
          const allowed = recipesFor(node.type);
          if (!allowed.some((r) => r.id === id)) {
            throw new CanvasRefused('bad_request', recipeById(id) ? `方案 ${id} 不能用在「${node.type}」节点上` : `没有叫「${id}」的采样方案。可选：${allowed.map((r) => r.id).join('、')}（或 "" 回到自动）`);
          }
        }
        for (const [k, v] of Object.entries(input.set)) {
          if (k === 'title') node.data.title = String(v);
          else (node.data as Record<string, unknown>)[k] = v;
        }
        const picked = typeof input.set.recipe === 'string' && input.set.recipe ? recipeById(input.set.recipe)?.name : undefined;
        return { id: node.id, title: node.data.title, type: node.type, recipe: picked };
      },
      callOpts(deps),
    );
    const recipeNote = result.recipe ? `，采样方案：${result.recipe}` : '';
    if (!changed) return ok({ ok: true, ...result, changed: false }, `「${result.title}」本来就是这些值，没改动。`);
    return ok({ ok: true, ...result, changed: true }, `已改「${result.title}」（${Object.keys(input.set).join('、')}${recipeNote}），画布已刷新。`);
  });

// -- wires -----------------------------------------------------------------------------

export const connectSchema = z.object({
  from: Ref.describe('上游节点（提供图片/视频/文字的一方）'),
  to: Ref.describe('下游节点（接收的一方）'),
  slot: z
    .string()
    .optional()
    .describe('接哪个口：first（首帧）、last（尾帧）、ref（第一个空着的参考槽）或 ref:N（指定第 N 个参考槽）。不给就按上游类型自动挑一个空口。'),
});

export const connect = (deps: ToolDeps = {}) => (input: z.infer<typeof connectSchema>) =>
  guard(async () => {
    const { result } = await editProject(
      dataDirOf(deps),
      (doc) => {
        const src = nodeByRef(doc, input.from);
        const dst = nodeByRef(doc, input.to);
        if (!src) throw new CanvasRefused('not_found', `没有叫「${input.from}」的节点`);
        if (!dst) throw new CanvasRefused('not_found', `没有叫「${input.to}」的节点`);
        const slot = input.slot ?? 'ref';
        // For an unspecified slot, "already wired" means any wire between these two nodes; asking
        // for a free slot first would find the next one and double the connection.
        const between = doc.edges.filter((e) => e.source === src.id && e.target === dst.id);
        if (slot === 'ref' && between.length) return { from: src.data.title, to: dst.data.title, handle: between[0].targetHandle ?? 'in:ref:0', already: true };
        let handle: string | null;
        if (slot === 'first' || slot === 'last') handle = `in:${slot}`;
        else if (slot === 'ref' || /^ref:\d+$/.test(slot)) handle = slot === 'ref' ? freeRefHandle(doc, dst.id) : `in:${slot}`;
        else throw new CanvasRefused('bad_request', `不认识这个口：${slot}`);
        const exists = between.some((e) => e.targetHandle === handle);
        if (exists) return { from: src.data.title, to: dst.data.title, handle, already: true };
        // Single-input ports hold one wire: a new one replaces the old one, like dragging in the page.
        if (handle === 'in:first' || handle === 'in:last') doc.edges = doc.edges.filter((e) => !(e.target === dst.id && e.targetHandle === handle));
        doc.edges.push({ id: `e_${Math.random().toString(36).slice(2, 10)}`, source: src.id, sourceHandle: 'out', target: dst.id, targetHandle: handle });
        return { from: src.data.title, to: dst.data.title, handle, already: false };
      },
      callOpts(deps),
    );
    return ok({ ok: true, ...result }, result.already ? '这根线本来就在。' : `已连：「${result.from}」→「${result.to}」的 ${result.handle.replace('in:', '')} 口。`);
  });

export const disconnectSchema = z.object({
  from: Ref,
  to: Ref,
  slot: z.string().optional().describe('只断这个口；不给就把两个节点之间的线全断掉'),
});

export const disconnect = (deps: ToolDeps = {}) => (input: z.infer<typeof disconnectSchema>) =>
  guard(async () => {
    const { result } = await editProject(
      dataDirOf(deps),
      (doc) => {
        const src = nodeByRef(doc, input.from);
        const dst = nodeByRef(doc, input.to);
        if (!src || !dst) throw new CanvasRefused('not_found', '找不到其中一个节点');
        const before = doc.edges.length;
        doc.edges = doc.edges.filter((e) => !(e.source === src.id && e.target === dst.id && (!input.slot || e.targetHandle === `in:${input.slot}`)));
        return { removed: before - doc.edges.length };
      },
      callOpts(deps),
    );
    return ok({ ok: true, ...result }, result.removed ? `已断 ${result.removed} 根线。` : '这两个节点之间本来就没有线。');
  });

// -- projects ---------------------------------------------------------------------------

export const listProjects = (deps: ToolDeps = {}) => (_args: Record<string, never>) =>
  guard(async () => {
    const record = await liveHost(dataDirOf(deps), callOpts(deps));
    const { items } = await callRpc(record, 'project.list', {}, callOpts(deps));
    const current = await currentProjectDir(record.pid);
    const list = items as ProjectSummary[];
    return ok(
      { ok: true, current, projects: list },
      [`当前工程：${current ?? '（读不到）'}`, ...list.map((p) => `${p.dir === current ? '→ ' : '  '}${p.title}  ${p.dir}`)].join('\n'),
    );
  });

export const openProject = (deps: ToolDeps = {}) => (dir: string) =>
  guard(async () => {
    const record = await liveHost(dataDirOf(deps), callOpts(deps));
    const opened = await callRpc(record, 'project.open', { dir }, callOpts(deps));
    return ok({ ok: true, dir: opened.dir, title: opened.title, nodes: opened.doc.nodes.length }, `已打开工程「${opened.title}」（${opened.doc.nodes.length} 个节点）。`);
  });

// -- run ---------------------------------------------------------------------------------

/** The node's plan as the page would build it, or the reasons it cannot run yet. */
export function planOf(doc: CanvasDocument, ref: string): { plan: RunPlan; warnings: string[] } | { issues: string[] } {
  const node = nodeByRef(doc, ref);
  if (!node) return { issues: [`没有叫「${ref}」的节点`] };
  const compiled = compileNode(doc, node.id);
  if (!compiled.ok) return { issues: compiled.issues.map((i) => i.message) };
  return { plan: compiled.plan, warnings: compiled.warnings.map((w) => w.message) };
}

export const preflightNode = (deps: ToolDeps = {}) => ({ ref }: { ref: string }) =>
  guard(async () => {
    const record = await liveHost(dataDirOf(deps), callOpts(deps));
    const opened = await readProject(dataDirOf(deps), callOpts(deps));
    const planned = planOf(opened.doc, ref);
    if ('issues' in planned) return fail(`「${ref}」还不能生成：${planned.issues.join('；')}`);
    const pre = await preflight(record, planned.plan, callOpts(deps));
    const text = [
      pre.ready ? '✅ 可以生成' : '❌ 还不能生成',
      ...pre.blockers.map((b) => `阻塞：${b}`),
      ...pre.warnings.map((w) => `提醒：${w}`),
      ...pre.summary.map((s) => s),
    ].join('\n');
    return ok({ ok: true, ready: pre.ready, blockers: pre.blockers, warnings: [...planned.warnings, ...pre.warnings], summary: pre.summary, command: pre.command }, text);
  });

export const generateSchema = z.object({
  ref: Ref.describe('要生成的节点'),
  wait: z.boolean().optional().describe('等它跑完再回（默认 true，视频一两分钟）；false 就只提交立刻返回'),
});

/**
 * Submit a node for generation. The caller (the model) must only invoke this when the user
 * explicitly asked to generate; the tool itself cannot know that.
 */
export const generate = (deps: ToolDeps = {}) => (input: z.infer<typeof generateSchema>) =>
  guard(async () => {
    const record = await liveHost(dataDirOf(deps), callOpts(deps));
    const opened = await readProject(dataDirOf(deps), callOpts(deps));
    const planned = planOf(opened.doc, refOrTitle(opened.doc, input.ref));
    if ('issues' in planned) return fail(`「${input.ref}」还不能生成：${planned.issues.join('；')}`);
    const pre = await preflight(record, planned.plan, callOpts(deps));
    if (!pre.ready) return fail(`「${input.ref}」还不能生成：${pre.blockers.join('；') || '环境没就绪'}`);
    const { run } = await callRpc(record, 'run.submit', { plan: planned.plan }, callOpts(deps));
    const head = `已提交「${run.title}」${planned.warnings.length ? `（提醒：${planned.warnings.join('；')}）` : ''}`;
    if (input.wait === false) return ok({ ok: true, runId: run.id, state: run.state, title: run.title }, `${head}，任务 ${run.id}。用 run_status 查进度。`);
    const done = await waitRun(record, run.id, { ...callOpts(deps), timeoutMs: 25 * 60_000 });
    return ok({ ok: true, run: done }, describeRun(done, head));
  });

const refOrTitle = (doc: CanvasDocument, ref: string) => nodeByRef(doc, ref)?.id ?? ref;

export function describeRun(run: RunRecord, head = ''): string {
  const lines = [head || `任务「${run.title}」`];
  lines.push(`状态：${run.state}${run.message ? ` · ${run.message}` : ''}`);
  for (const v of run.versions) {
    const m = v.media;
    lines.push(`结果：${m.path}${m.durationSec ? `（${m.durationSec.toFixed(1)} 秒` + (m.width ? `，${m.width}×${m.height}` : '') + '）' : m.width ? `（${m.width}×${m.height}）` : ''}`);
  }
  if (run.error) lines.push(`错误：${run.error}`);
  return lines.join('\n');
}

export const runStatus = (deps: ToolDeps = {}) => ({ runId }: { runId?: string }) =>
  guard(async () => {
    const record = await liveHost(dataDirOf(deps), callOpts(deps));
    const { runs } = await callRpc(record, 'run.list', {}, callOpts(deps));
    if (runId) {
      const run = runs.find((r) => r.id === runId);
      if (!run) return fail(`找不到任务 ${runId}`);
      const active = !['done', 'failed', 'unknown', 'archive_failed'].includes(run.state);
      const last = active ? await waitRun(record, run.id, { ...callOpts(deps), timeoutMs: 25 * 60_000 }) : run;
      return ok({ ok: true, run: last }, describeRun(last));
    }
    const active = runs.filter((r) => !['done', 'failed', 'unknown', 'archive_failed'].includes(r.state));
    const recent = [...runs].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 10);
    return ok(
      { ok: true, active, recent },
      [active.length ? `进行中 ${active.length} 个：` : '没有进行中的任务。', ...active.map((r) => `  ${r.id}  ${r.title}  ${r.stage ?? r.state}`), '最近：', ...recent.map((r) => `  ${r.state.padEnd(6)} ${r.title}  ${r.id}`)].join('\n'),
    );
  });

export const activeRuns = (deps: ToolDeps = {}) => async (): Promise<RunRecord[]> => {
  const record = await liveHost(dataDirOf(deps), callOpts(deps));
  const { runs } = await callRpc(record, 'run.list', {}, callOpts(deps));
  return runs.filter((r) => !['done', 'failed', 'unknown', 'archive_failed'].includes(r.state));
};
