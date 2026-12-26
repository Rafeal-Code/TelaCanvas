// What happens when the user presses "generate": compile the node, check it against
// the engine, hand the plan to the host queue. A chain waits for each result before
// the next node is compiled, so it runs on the fresh output.

import type { PreflightResult, RunRecord } from '../../core/contract';
import { RPC } from '../../core/contract';
import type { CanvasNode, NodeType } from '../../core/graph';
import { compileNode } from '../../core/recipes';
import type { Issue } from '../../core/recipes';
import { getClient, isRpcFailure } from '../bridge';
import { useGraph } from './graph';
import { useHost } from './host';
import { useRuns } from './runs';
import { waitForRun } from './sync';

const SOURCE_TYPES = new Set<NodeType>(['text', 'image', 'video']);

function describe(e: unknown): string {
  return isRpcFailure(e) ? e.message : e instanceof Error ? e.message : String(e);
}

function firstError(issues: Issue[]): Issue | undefined {
  return issues.find((i) => i.level === 'error') ?? issues[0];
}

/** Compile a node for display (never throws). Returns null when the node does not exist. */
export function compileFor(nodeId: string) {
  const doc = useGraph.getState().doc;
  if (!doc) return null;
  return compileNode(doc, nodeId);
}

async function ensureEngine(): Promise<boolean> {
  const host = useHost.getState();
  // Not "fresh": the host confirms Studio cheaply and only runs its full self-check when needed.
  await host.refreshEngine();
  if (useHost.getState().engine?.state === 'connected') return true;
  if (useHost.getState().engine?.canLaunch) {
    host.toast('引擎没在运行，正在帮你启动…');
    await host.startEngine();
    return useHost.getState().engine?.state === 'connected';
  }
  host.toast(useHost.getState().engine?.message ?? '找不到 Tela Studio，请先在设置里填写它的安装目录', 'error');
  return false;
}

/** Queue one node and return its run, or null (with a message saying why) if it could not be queued. */
const submitting = new Set<string>();

async function startRun(node: CanvasNode): Promise<RunRecord | null> {
  const host = useHost.getState();
  const name = node.data.title.trim() ? `「${node.data.title.trim()}」` : '这个节点';
  const running = useRuns.getState().runs[useRuns.getState().nodeRun[node.id]];
  if (running && (running.state === 'queued' || running.state === 'running')) {
    host.toast(`${name}正在生成中，等它出结果再试`);
    return null;
  }
  if (submitting.has(node.id)) return null;
  const project = useGraph.getState().doc;
  if (!project) return null;
  const compiled = compileNode(project, node.id);
  if (!compiled.ok) {
    host.toast(`${name}还不能生成：${firstError(compiled.issues)?.message ?? ''}`, 'error');
    return null;
  }
  submitting.add(node.id);
  try {
    if (!(await ensureEngine())) return null;
    // The plan names files on disk; make sure the canvas on disk matches what is on screen.
    await useGraph.getState().saveNow();
    const saved = useGraph.getState();
    if (saved.doc?.id !== project.id || saved.dirty || saved.conflict) {
      host.toast(saved.lastError || '画布尚未保存或已切换，请确认后重试', 'error');
      return null;
    }
    const pre = await getClient().call(RPC.nodePreflight, { plan: compiled.plan });
    if (!pre.ready) {
      host.toast(`${name}还不能生成：${pre.blockers[0] ?? '环境没就绪'}`, 'error');
      return null;
    }
    for (const w of pre.warnings) host.toast(w);
    if (project.id !== useGraph.getState().doc?.id) return null;
    return await useRuns.getState().submit(compiled.plan);
  } catch (e) {
    host.toast(`提交失败：${describe(e)}`, 'error');
    return null;
  } finally {
    submitting.delete(node.id);
  }
}

/** Generate one node. Resolves when the run is queued (not when it finishes). */
export async function generate(nodeId: string): Promise<boolean> {
  const node = useGraph.getState().doc?.nodes.find((n) => n.id === nodeId);
  return node ? (await startRun(node)) !== null : false;
}

/**
 * Generate a node and, level by level, everything downstream of it. Each node waits for
 * the one before it to finish, and a branch stops at the first node that fails.
 */
export async function generateChain(nodeId: string, includeDownstream: boolean): Promise<number> {
  let queued = 0;
  let level = [nodeId];
  const seen = new Set<string>(level);
  while (level.length) {
    const doc = useGraph.getState().doc;
    if (!doc) break;
    const next: string[] = [];
    for (const id of level) {
      const node = doc.nodes.find((n) => n.id === id);
      let produced = true;
      if (node && !SOURCE_TYPES.has(node.type)) {
        const run = await startRun(node);
        if (!run) continue;
        queued += 1;
        produced = (await waitForRun(run.id))?.state === 'done';
      }
      if (!produced) continue;
      for (const e of doc.edges) {
        if (e.source === id && !seen.has(e.target)) {
          seen.add(e.target);
          next.push(e.target);
        }
      }
    }
    level = includeDownstream ? next : [];
  }
  return queued;
}

/** Check a node against the engine without starting anything. */
export async function preflight(nodeId: string): Promise<PreflightResult | Issue[]> {
  const compiled = compileFor(nodeId);
  if (!compiled) return [{ level: 'error', message: '节点不存在' }];
  if (!compiled.ok) return compiled.issues;
  try {
    return await getClient().call(RPC.nodePreflight, { plan: compiled.plan });
  } catch (e) {
    return [{ level: 'error', message: describe(e) }];
  }
}
