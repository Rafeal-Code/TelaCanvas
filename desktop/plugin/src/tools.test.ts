import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { defaultData, DOCUMENT_SCHEMA, type CanvasDocument, type CanvasNode } from '../../core/graph';
import type { HostRecord } from '../../server/instance';
import { callRpc, CanvasRefused, CanvasUnavailable, editProject, nodeByRef, readProject } from './canvas';
import { connect, describeNode, disconnect, getNode, listNodes, updateNode } from './tools';
import { startServer } from './server';

// -- a fake canvas host: enough of /healthz and /rpc to prove the client's behaviour -------------

const RECORD: HostRecord = { port: 17880, token: 'c'.repeat(32), pid: 4242, startedAt: '', instance: 'feedfacefeedface' };

/** runningHost() reads host.json from a real folder; give each test its own. */
const dataDirs: string[] = [];
function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'telacanvas-tools-'));
  dataDirs.push(dir);
  writeFileSync(join(dir, 'host.json'), JSON.stringify(RECORD));
  return dir;
}
afterEach(() => {
  for (const dir of dataDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const node = (id: string, type: CanvasNode['type'], title: string, extra: Record<string, unknown> = {}): CanvasNode => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data: { ...(defaultData(type) as CanvasNode['data']), title, ...extra } as CanvasNode['data'],
});

const baseDoc = (): CanvasDocument => ({
  schema: DOCUMENT_SCHEMA,
  id: 'p1',
  title: '测试画布',
  createdAt: '2027-01-02T00:00:00.000Z',
  updatedAt: '2027-01-02T00:00:00.000Z',
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [
    node('n_img', 'image', '龙泡泡三视图', { source: { path: 'F:/lib/dragon.png', kind: 'image', width: 1, height: 1, bytes: 1 } }),
    node('n_gen', 'image.gen', '生图 1', { prompt: '旧提示词', negative: '' }),
    node('n_vid', 'video.gen', '进门', { mode: 'refs', seconds: 3 }),
  ],
  edges: [],
});

interface FakeState {
  doc: CanvasDocument;
  revision: number;
  saves: Array<{ doc: CanvasDocument; expectedRevision: number; dir?: string }>;
  /** every RPC the plugin sent, in order */
  methods: string[];
  /** set to make the next save hit a revision the fake has moved past */
  bumpBeforeNextSave?: number;
  /** the host has no project open (just started, or the user closed it) */
  noProject?: boolean;
  /** the host moved on to another project: saves are refused with project_mismatch */
  switchedTo?: string;
}

/** fetch that answers /healthz and /rpc for one in-memory document. */
function fakeFetch(state: FakeState) {
  const impl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/healthz') return new Response(JSON.stringify({ ok: true, app: 'telacanvas', instance: RECORD.instance }), { status: 200 });
    if (url.pathname !== '/rpc' || !init?.method || String(init.method) !== 'POST') return new Response('', { status: 404 });
    const auth = new Headers(init.headers).get('authorization');
    if (auth !== `Bearer ${RECORD.token}`) return new Response(JSON.stringify({ ok: false, error: { code: 'unavailable', message: '访问钥匙不对' } }), { status: 401 });
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: Record<string, unknown> };
    state.methods.push(method);
    const reply = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
    const refuse = (code: string, message: string) => new Response(JSON.stringify({ ok: false, error: { code, message } }), { status: 200 });
    switch (method) {
      case 'project.current': {
        if (state.noProject) return refuse('bad_request', '还没有打开工程，先新建或打开一个');
        // The read answers with what was read; if a bump is pending the "disk" moves on right after,
        // so the save that follows is stale — exactly what an edit in the page between read and write does.
        const seen = state.revision;
        if (state.bumpBeforeNextSave !== undefined) {
          state.revision = state.bumpBeforeNextSave;
          state.bumpBeforeNextSave = undefined;
        }
        return reply({ dir: state.switchedTo ?? 'E:/p', title: state.doc.title, doc: state.doc, revision: seen, runs: [] });
      }
      case 'project.open':
        throw new Error('the plugin must not call project.open just to read');
      case 'project.save': {
        const p = params as { doc: CanvasDocument; expectedRevision: number; dir?: string };
        state.saves.push(p);
        if (p.dir && p.dir !== 'E:/p') return refuse('project_mismatch', `画布服务现在打开的是另一个工程，这份画布属于「${p.dir}」，没有保存`);
        if (p.expectedRevision !== state.revision) return refuse('revision_conflict', `画布文件已经被别处改过了（文件里是第 ${state.revision} 版，这里是第 ${p.expectedRevision} 版）`);
        state.doc = p.doc;
        state.revision += 1;
        return reply({ revision: state.revision, savedAt: 'now', dir: 'E:/p', docId: p.doc.id });
      }
      case 'project.list':
        return reply({ items: [{ dir: 'E:/p', title: state.doc.title, updatedAt: 'now', revision: state.revision }] });
      default:
        return refuse('bad_request', `未知的请求：${method}`);
    }
  };
  return impl;
}

const fresh = (doc = baseDoc(), revision = 0): FakeState => ({ doc, revision, saves: [], methods: [] });
const optsFor = (state: FakeState) => ({ fetchImpl: fakeFetch(state) });
const depsFor = (state: FakeState) => ({ dataDir: tempDataDir(), fetchImpl: fakeFetch(state) });

describe('callRpc', () => {
  it('carries the token as a Bearer header and unwraps ok', async () => {
    const state: FakeState = fresh(baseDoc(), 3);
    const res = await callRpc(RECORD, 'project.list', {}, { fetchImpl: fakeFetch(state) });
    expect(res.items[0].revision).toBe(3);
  });

  it('turns a refused RPC into CanvasRefused with its code', async () => {
    // An unknown method: the generic has no params for it, so both args are cast.
    const refused = callRpc(RECORD, 'nope' as never, {} as never, { fetchImpl: fakeFetch(fresh(baseDoc(), 0)) });
    await expect(refused).rejects.toBeInstanceOf(CanvasRefused);
  });

  it('turns a dead port into CanvasUnavailable', async () => {
    const dead: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(callRpc(RECORD, 'project.list', {}, { fetchImpl: dead })).rejects.toBeInstanceOf(CanvasUnavailable);
  });
});

describe('editProject', () => {
  it('does not save when the edit changes nothing', async () => {
    const state: FakeState = fresh(baseDoc(), 5);
    const out = await editProject(tempDataDir(), (doc) => nodeByRef(doc, '生图 1')?.data.title ?? '', optsFor(state));
    expect(out).toEqual({ result: '生图 1', revision: 5, changed: false });
    expect(state.saves).toHaveLength(0);
  });

  it('saves with the revision it read, so the host can refuse a stale write', async () => {
    const state: FakeState = fresh(baseDoc(), 5);
    await editProject(
      tempDataDir(),
      (doc) => {
        const g = nodeByRef(doc, '生图 1')!;
        (g.data as { prompt: string }).prompt = '新提示词';
        return 'ok';
      },
      optsFor(state),
    );
    expect(state.saves).toEqual([expect.objectContaining({ expectedRevision: 5 })]);
    expect((state.doc.nodes[1].data as { prompt: string }).prompt).toBe('新提示词');
    expect(state.revision).toBe(6);
  });

  it('retries once after a revision conflict and lands on the newer revision', async () => {
    const state: FakeState = fresh(baseDoc(), 5);
    // The first read sees 5; before the save the fake jumps to 7 (someone edited in the page).
    state.bumpBeforeNextSave = 7;
    const out = await editProject(
      tempDataDir(),
      (doc) => {
        const g = nodeByRef(doc, '生图 1')!;
        (g.data as { prompt: string }).prompt = '改后';
        return g.id;
      },
      optsFor(state),
    );
    expect(out.changed).toBe(true);
    // first attempt refused, second attempt read 7 and saved on it
    expect(state.saves.map((s) => s.expectedRevision)).toEqual([5, 7]);
    expect((state.doc.nodes[1].data as { prompt: string }).prompt).toBe('改后');
  });

  it('reads through project.current only: no reload, no side effects, whatever the host process was started on', async () => {
    const state = fresh(baseDoc(), 5);
    const opened = await readProject(tempDataDir(), optsFor(state));
    expect(opened.dir).toBe('E:/p');
    expect(opened.revision).toBe(5);
    expect(state.methods).toEqual(['project.current']);
  });

  it('says plainly when the host has no project open, instead of guessing from a command line', async () => {
    const state = fresh();
    state.noProject = true;
    await expect(readProject(tempDataDir(), optsFor(state))).rejects.toThrow(/还没有打开工程/);
    await expect(editProject(tempDataDir(), () => 'x', optsFor(state))).rejects.toThrow(/还没有打开工程/);
    expect(state.saves).toHaveLength(0);
  });

  it('names the project on every save, and does not retry when the host has moved on to another one', async () => {
    const state = fresh(baseDoc(), 5);
    await editProject(
      tempDataDir(),
      (doc) => {
        (nodeByRef(doc, '生图 1')!.data as { prompt: string }).prompt = '新词';
        return 'ok';
      },
      optsFor(state),
    );
    expect(state.saves).toEqual([expect.objectContaining({ dir: 'E:/p', expectedRevision: 5 })]);
    // Now the host shows another project: the read comes back from there, the save is refused, nothing is retried.
    state.switchedTo = 'E:/other';
    state.revision = 9;
    await expect(
      editProject(
        tempDataDir(),
        (doc, dir) => {
          expect(dir).toBe('E:/other');
          (nodeByRef(doc, '生图 1')!.data as { prompt: string }).prompt = '迟到的改动';
          return 'ok';
        },
        optsFor(state),
      ),
    ).rejects.toThrow(/project_mismatch|另一个工程/);
    expect(state.saves).toHaveLength(2);
    expect((state.doc.nodes[1].data as { prompt: string }).prompt).toBe('新词');
  });
});

describe('node lookups', () => {
  it('finds by id or by title, case-insensitively, and refuses to guess', () => {
    const doc = baseDoc();
    expect(nodeByRef(doc, 'n_gen')?.id).toBe('n_gen');
    expect(nodeByRef(doc, '生图 1')?.id).toBe('n_gen');
    expect(nodeByRef(doc, ' 生图1 ')).toBeUndefined();
  });

});

// -- the tools, through a real McpServer over an in-memory transport ------------------------------

type ToolOut = { content: { type: string; text?: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };

async function wire(state: FakeState) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = await startServer({ appDir: '/app', host: async () => ({ record: RECORD, url: 'http://127.0.0.1:17880/#k=x', started: false }), tools: depsFor(state) });
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as ToolOut;
  return { client, call };
}

describe('canvas tools', () => {
  it('lists the tier-A tools next to open_canvas', async () => {
    const { client } = await wire(fresh(baseDoc(), 0));
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        'canvas_connect',
        'canvas_disconnect',
        'canvas_generate',
        'canvas_get_node',
        'canvas_list_nodes',
        'canvas_list_projects',
        'canvas_open_project',
        'canvas_preflight',
        'canvas_run_status',
        'canvas_update_node',
        'open_canvas',
      ].sort(),
    );
  });

  it('open_canvas hands back the address instead of telling the model to point at a tab', async () => {
    const { call } = await wire(fresh(baseDoc(), 0));
    const out = await call('open_canvas', {});
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('http://127.0.0.1:17880/#k=x');
  });

  it('list_nodes names every node with id, type and title', async () => {
    const { call } = await wire(fresh(baseDoc(), 2));
    const out = await call('canvas_list_nodes', {});
    expect(out.isError).toBeUndefined();
    const text = out.content[0].text!;
    expect(text).toContain('n_gen');
    expect(text).toContain('生图 1');
    expect(text).toContain('第 2 版');
    expect((out.structuredContent as { nodes: unknown[] }).nodes).toHaveLength(3);
  });

  it('get_node shows the prompt, the fields and what is wired in', async () => {
    const doc = baseDoc();
    doc.edges.push({ id: 'e1', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:ref:0' });
    const { call } = await wire(fresh(doc, 0));
    const out = await call('canvas_get_node', { ref: '进门' });
    expect(out.isError).toBeUndefined();
    const n = out.structuredContent as { node: { fields: { seconds: number }; inputs: { from: string; handle: string }[] } };
    expect(n.node.fields.seconds).toBe(3);
    expect(n.node.inputs).toEqual([expect.objectContaining({ from: '龙泡泡三视图', handle: 'in:ref:0' })]);
  });

  it('get_node on an unknown title is an error that names the ref', async () => {
    const { call } = await wire(fresh(baseDoc(), 0));
    const out = await call('canvas_get_node', { ref: '没有的' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('没有的');
  });

  it('update_node writes prompt, seconds and title, and the host saved once', async () => {
    const state: FakeState = fresh(baseDoc(), 4);
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: '生图 1', set: { prompt: '新词', seconds: 5, title: '柜台' } });
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('已改');
    expect(state.saves).toHaveLength(1);
    const g = state.doc.nodes[1].data as { prompt: string; title: string; seconds?: number };
    expect(g.prompt).toBe('新词');
    expect(g.title).toBe('柜台');
    expect(g.seconds).toBe(5);
  });

  it('update_node refuses to touch run state and saves nothing', async () => {
    const state: FakeState = fresh(baseDoc(), 4);
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: 'n_gen', set: { versions: [], runId: 'x' } });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('不能改');
    expect(state.saves).toHaveLength(0);
  });

  it('update_node reports when the values were already those', async () => {
    const state: FakeState = fresh(baseDoc(), 4);
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: 'n_gen', set: { prompt: '旧提示词' } });
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('没改动');
    expect(state.saves).toHaveLength(0);
  });

  it('update_node picks a named Studio recipe by id and names it in the reply', async () => {
    const state: FakeState = fresh(baseDoc(), 4);
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: '进门', set: { recipe: 'czx15' } });
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('CZX 15 步电影渐进流');
    expect((state.doc.nodes[2].data as { recipe?: string }).recipe).toBe('czx15');
    expect(state.saves).toHaveLength(1);
  });

  it('update_node refuses a recipe the node cannot use, or one that does not exist, and saves nothing', async () => {
    const state: FakeState = fresh(baseDoc(), 4);
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: '生图 1', set: { recipe: 'native25' } });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('不能用在');
    const out2 = await call('canvas_update_node', { ref: '生图 1', set: { recipe: 'nope' } });
    expect(out2.isError).toBe(true);
    expect(out2.content[0].text).toContain('没有叫');
    expect(state.saves).toHaveLength(0);
  });

  it('connect wires a reference into the first free slot and is idempotent', async () => {
    const state: FakeState = fresh(baseDoc(), 0);
    const { call } = await wire(state);
    const a = await call('canvas_connect', { from: '龙泡泡三视图', to: '生图 1' });
    expect(a.isError).toBeUndefined();
    expect(state.doc.edges).toEqual([expect.objectContaining({ source: 'n_img', target: 'n_gen', targetHandle: 'in:ref:0' })]);
    const b = await call('canvas_connect', { from: '龙泡泡三视图', to: '生图 1' });
    expect(b.content[0].text).toContain('本来就在');
    expect(state.doc.edges).toHaveLength(1);
  });

  it('connect to first replaces the wire that was there, like dragging in the page', async () => {
    const state: FakeState = fresh(baseDoc(), 0);
    // The node is on its first-frame workflow here; on multi-reference that port is refused (next test).
    const vid = state.doc.nodes.find((n) => n.id === 'n_vid')!;
    vid.data = { ...vid.data, mode: 'first' } as typeof vid.data;
    state.doc.edges.push({ id: 'old', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:first' });
    const { call } = await wire(state);
    await call('canvas_connect', { from: '生图 1', to: '进门', slot: 'first' });
    expect(state.doc.edges.filter((e) => e.targetHandle === 'in:first')).toEqual([expect.objectContaining({ source: 'n_gen' })]);
  });

  it('connect naming a port the chosen workflow will not read is refused, names the mode, and saves nothing', async () => {
    const state = fresh(baseDoc(), 0);
    const { call } = await wire(state);
    const out = await call('canvas_connect', { from: '生图 1', to: '进门', slot: 'first' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('多参考');
    expect(state.doc.edges.some((e) => e.targetHandle === 'in:first')).toBe(false);
    expect(state.saves).toHaveLength(0);
  });

  it('connect with an unknown slot is refused before anything is saved', async () => {
    const state = fresh();
    const { call } = await wire(state);
    const out = await call('canvas_connect', { from: 'n_img', to: 'n_vid', slot: 'middle' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('没有「middle」这个口');
    expect(out.content[0].text).toContain('prompt（提示词）');
    expect(state.saves).toHaveLength(0);
  });

  it('a text node lands on the prompt ring by itself, and a wrong ring is refused with the right one named', async () => {
    const doc = baseDoc();
    doc.nodes.push(node('n_txt', 'text', '台词', { text: '走过去' }));
    const state = fresh(doc);
    const { call } = await wire(state);
    const a = await call('canvas_connect', { from: '台词', to: '生图 1' });
    expect(a.isError).toBeUndefined();
    expect(a.content[0].text).toContain('prompt 口');
    expect(state.doc.edges).toEqual([expect.objectContaining({ source: 'n_txt', target: 'n_gen', targetHandle: 'in:prompt' })]);
    const b = await call('canvas_connect', { from: '台词', to: '生图 1', slot: 'ref' });
    expect(b.isError).toBe(true);
    expect(b.content[0].text).toContain('slot: "prompt"');
    expect(state.doc.edges).toHaveLength(1);
    // another text into the same ring replaces the first, like the page
    const edgesSoFar = state.doc.edges;
    doc.nodes.push(node('n_txt2', 'text', '台词二'));
    state.doc = { ...structuredClone(doc), edges: edgesSoFar };
    const c = await call('canvas_connect', { from: '台词二', to: '生图 1', slot: 'prompt' });
    expect(c.isError).toBeUndefined();
    expect(state.doc.edges.filter((e) => e.targetHandle === 'in:prompt').map((e) => e.source)).toEqual(['n_txt2']);
  });

  it('a named reference slot held by another node is not stolen: the free ones are named instead', async () => {
    const doc = baseDoc();
    doc.nodes.push(node('n_img2', 'image', '另一张图', { source: { path: 'F:/lib/two.png', kind: 'image', width: 1, height: 1, bytes: 1 } }));
    doc.edges.push({ id: 'e0', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:ref:0' });
    const state = fresh(doc);
    const { call } = await wire(state);
    const taken = await call('canvas_connect', { from: '另一张图', to: '进门', slot: 'ref:0' });
    expect(taken.isError).toBe(true);
    expect(taken.content[0].text).toContain('ref:0 已经接着「龙泡泡三视图」');
    expect(taken.content[0].text).toContain('空着的槽：ref:1');
    expect(state.doc.edges).toHaveLength(1);
    const same = await call('canvas_connect', { from: '龙泡泡三视图', to: '进门', slot: 'ref:0' });
    expect(same.content[0].text).toContain('本来就在');
    const free = await call('canvas_connect', { from: '另一张图', to: '进门', slot: 'ref' });
    expect(free.isError).toBeUndefined();
    expect(state.doc.edges.map((e) => e.targetHandle)).toEqual(['in:ref:0', 'in:ref:1']);
  });

  it('a number on a single-wire ring is refused with the plain form to use', async () => {
    const state = fresh();
    const { call } = await wire(state);
    const out = await call('canvas_connect', { from: 'n_img', to: 'n_vid', slot: 'first:0' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('slot 用 "first"');
    expect(state.saves).toHaveLength(0);
  });

  it('the result shown for a node is the version it is displaying, not merely the newest', async () => {
    const doc = baseDoc();
    const v = (id: string, path: string) => ({ id, runId: 'r', index: 0, createdAt: '2027-01-02T00:00:00.000Z', media: { path, kind: 'image' as const }, source: 'generated' as const });
    const gen = doc.nodes[1];
    gen.data = { ...gen.data, versions: [v('v1', 'out/a.png'), v('v2', 'out/b.png')], activeVersionId: 'v1' } as CanvasNode['data'];
    const node1 = describeNode(doc, gen);
    expect((node1.lastResult as { path: string }).path).toBe('out/a.png');
    gen.data = { ...gen.data, activeVersionId: null } as CanvasNode['data'];
    const node2 = describeNode(doc, gen);
    expect((node2.lastResult as { path: string }).path).toBe('out/b.png');
  });

  it('list_projects says when the host has no project open', async () => {
    const state = fresh();
    state.noProject = true;
    const { call } = await wire(state);
    const out = await call('canvas_list_projects', {});
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('还没打开任何工程');
    expect((out.structuredContent as { current: string | null }).current).toBeNull();
    const nodes = await call('canvas_list_nodes', {});
    expect(nodes.isError).toBe(true);
    expect(nodes.content[0].text).toContain('还没有打开工程');
  });

  it('disconnect removes only the named slot, or all wires between the two', async () => {
    const state: FakeState = fresh(baseDoc(), 0);
    state.doc.edges.push(
      { id: 'e1', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:ref:0' },
      { id: 'e2', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:ref:1' },
    );
    const { call } = await wire(state);
    const one = await call('canvas_disconnect', { from: 'n_img', to: 'n_vid', slot: 'ref:0' });
    expect(one.content[0].text).toContain('已断 1 根');
    expect(state.doc.edges.map((e) => e.targetHandle)).toEqual(['in:ref:1']);
    const all = await call('canvas_disconnect', { from: 'n_img', to: 'n_vid' });
    expect(all.content[0].text).toContain('已断 1 根');
    expect(state.doc.edges).toHaveLength(0);
    const none = await call('canvas_disconnect', { from: 'n_img', to: 'n_vid' });
    expect(none.content[0].text).toContain('本来就没有');
  });

  it('every tool reports a dead host as one relayable message', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const dead: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const server = await startServer({ appDir: '/app', tools: { dataDir: tempDataDir(), fetchImpl: dead } });
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    const out = (await client.callTool({ name: 'canvas_list_nodes', arguments: {} })) as ToolOut;
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('画布服务没有在运行');
  });
});

// direct calls too, so the module is usable without a transport (the dev scripts do this)
describe('tool modules directly', () => {
  it('updateNode and connect share the same data path', async () => {
    const state: FakeState = fresh(baseDoc(), 0);
    const deps = depsFor(state);
    const u = await updateNode(deps)({ ref: 'n_vid', set: { prompt: '走过去' } });
    expect(u.isError).toBeUndefined();
    const c = await connect(deps)({ from: 'n_img', to: 'n_vid' });
    expect(c.isError).toBeUndefined();
    const g = await getNode(deps)({ ref: '进门' });
    expect((g.structuredContent as { node: { fields: { prompt: string } } }).node.fields.prompt).toBe('走过去');
    const d = await disconnect(deps)({ from: 'n_img', to: 'n_vid' });
    expect(d.isError).toBeUndefined();
    const l = await listNodes(deps)({});
    expect(l.isError).toBeUndefined();
  });
});
