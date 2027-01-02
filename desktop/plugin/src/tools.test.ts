import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { defaultData, DOCUMENT_SCHEMA, type CanvasDocument, type CanvasNode } from '../../core/graph';
import type { HostRecord } from '../../server/instance';
import { callRpc, CanvasRefused, CanvasUnavailable, editProject, freeRefHandle, nodeByRef, parseProjectDir } from './canvas';
import { connect, disconnect, getNode, listNodes, updateNode } from './tools';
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
  saves: Array<{ doc: CanvasDocument; expectedRevision: number }>;
  /** set to make the next save hit a revision the fake has moved past */
  bumpBeforeNextSave?: number;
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
    const reply = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
    const refuse = (code: string, message: string) => new Response(JSON.stringify({ ok: false, error: { code, message } }), { status: 200 });
    switch (method) {
      case 'project.open': {
        // The first read answers with what was read; if a bump is pending the "disk" moves on right after,
        // so the save that follows is stale — exactly what an edit in the page between read and write does.
        const seen = state.revision;
        if (state.bumpBeforeNextSave !== undefined) {
          state.revision = state.bumpBeforeNextSave;
          state.bumpBeforeNextSave = undefined;
        }
        return reply({ dir: 'E:/p', title: state.doc.title, doc: state.doc, revision: seen, runs: [] });
      }
      case 'project.save': {
        const p = params as { doc: CanvasDocument; expectedRevision: number };
        state.saves.push(p);
        if (p.expectedRevision !== state.revision) return refuse('revision_conflict', `画布文件已经被别处改过了（文件里是第 ${state.revision} 版，这里是第 ${p.expectedRevision} 版）`);
        state.doc = p.doc;
        state.revision += 1;
        return reply({ revision: state.revision, savedAt: 'now' });
      }
      case 'project.list':
        return reply({ items: [{ dir: 'E:/p', title: state.doc.title, updatedAt: 'now', revision: state.revision }] });
      default:
        return refuse('bad_request', `未知的请求：${method}`);
    }
  };
  return impl;
}

const PROJECT_DIR = 'E:\\small model\\proj';
const optsFor = (state: FakeState) => ({ fetchImpl: fakeFetch(state), projectDirOf: async () => PROJECT_DIR });
const depsFor = (state: FakeState) => ({
  dataDir: tempDataDir(),
  fetchImpl: fakeFetch(state),
  projectDirOf: async () => PROJECT_DIR,
});

describe('callRpc', () => {
  it('carries the token as a Bearer header and unwraps ok', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 3, saves: [] };
    const res = await callRpc(RECORD, 'project.list', {}, { fetchImpl: fakeFetch(state) });
    expect(res.items[0].revision).toBe(3);
  });

  it('turns a refused RPC into CanvasRefused with its code', async () => {
    // An unknown method: the generic has no params for it, so both args are cast.
    const refused = callRpc(RECORD, 'nope' as never, {} as never, { fetchImpl: fakeFetch({ doc: baseDoc(), revision: 0, saves: [] }) });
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
    const state: FakeState = { doc: baseDoc(), revision: 5, saves: [] };
    const out = await editProject(tempDataDir(), (doc) => nodeByRef(doc, '生图 1')?.data.title ?? '', optsFor(state));
    expect(out).toEqual({ result: '生图 1', revision: 5, changed: false });
    expect(state.saves).toHaveLength(0);
  });

  it('saves with the revision it read, so the host can refuse a stale write', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 5, saves: [] };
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
    const state: FakeState = { doc: baseDoc(), revision: 5, saves: [] };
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
});

describe('parseProjectDir', () => {
  it('reads the quoted, double-slashed argument the ZCode launcher writes (path with a space)', () => {
    const line = String.raw`D:\nodejs\node.exe D:\zcode_data\...\server.mjs --no-open --data=C://Users//LEGION//AppData//Roaming//TelaCanvas --static=D:\zcode_data\...\dist "--project=E://small model\TelaCanvas-desktop\desktop\.preview\project"`;
    expect(parseProjectDir(line)).toBe(String.raw`E:\small model\TelaCanvas-desktop\desktop\.preview\project`);
  });

  it('reads a bare unquoted argument and a single-quoted one', () => {
    expect(parseProjectDir(String.raw`node server.mjs --project=D:\proj\ny325`)).toBe(String.raw`D:\proj\ny325`);
    expect(parseProjectDir(String.raw`node server.mjs '--project=E://x y/z'`)).toBe(String.raw`E:\x y\z`);
  });

  it('does not mistake --data or --static for the project, and returns null without one', () => {
    expect(parseProjectDir(String.raw`node server.mjs --no-open --data=C://Users//me//TelaCanvas --static=D:\app\dist`)).toBeNull();
  });
});

describe('node lookups', () => {
  it('finds by id or by title, case-insensitively, and refuses to guess', () => {
    const doc = baseDoc();
    expect(nodeByRef(doc, 'n_gen')?.id).toBe('n_gen');
    expect(nodeByRef(doc, '生图 1')?.id).toBe('n_gen');
    expect(nodeByRef(doc, ' 生图1 ')).toBeUndefined();
  });

  it('hands out the first free ref slot', () => {
    const doc = baseDoc();
    doc.edges.push({ id: 'e1', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:ref:0' });
    doc.edges.push({ id: 'e2', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:ref:2' });
    expect(freeRefHandle(doc, 'n_vid')).toBe('in:ref:1');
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
    const { client } = await wire({ doc: baseDoc(), revision: 0, saves: [] });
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
    const { call } = await wire({ doc: baseDoc(), revision: 0, saves: [] });
    const out = await call('open_canvas', {});
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('http://127.0.0.1:17880/#k=x');
  });

  it('list_nodes names every node with id, type and title', async () => {
    const { call } = await wire({ doc: baseDoc(), revision: 2, saves: [] });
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
    const { call } = await wire({ doc, revision: 0, saves: [] });
    const out = await call('canvas_get_node', { ref: '进门' });
    expect(out.isError).toBeUndefined();
    const n = out.structuredContent as { node: { fields: { seconds: number }; inputs: { from: string; handle: string }[] } };
    expect(n.node.fields.seconds).toBe(3);
    expect(n.node.inputs).toEqual([expect.objectContaining({ from: '龙泡泡三视图', handle: 'in:ref:0' })]);
  });

  it('get_node on an unknown title is an error that names the ref', async () => {
    const { call } = await wire({ doc: baseDoc(), revision: 0, saves: [] });
    const out = await call('canvas_get_node', { ref: '没有的' });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('没有的');
  });

  it('update_node writes prompt, seconds and title, and the host saved once', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 4, saves: [] };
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
    const state: FakeState = { doc: baseDoc(), revision: 4, saves: [] };
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: 'n_gen', set: { versions: [], runId: 'x' } });
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('不能改');
    expect(state.saves).toHaveLength(0);
  });

  it('update_node reports when the values were already those', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 4, saves: [] };
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: 'n_gen', set: { prompt: '旧提示词' } });
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('没改动');
    expect(state.saves).toHaveLength(0);
  });

  it('update_node picks a named Studio recipe by id and names it in the reply', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 4, saves: [] };
    const { call } = await wire(state);
    const out = await call('canvas_update_node', { ref: '进门', set: { recipe: 'czx15' } });
    expect(out.isError).toBeUndefined();
    expect(out.content[0].text).toContain('CZX 15 步电影渐进流');
    expect((state.doc.nodes[2].data as { recipe?: string }).recipe).toBe('czx15');
    expect(state.saves).toHaveLength(1);
  });

  it('update_node refuses a recipe the node cannot use, or one that does not exist, and saves nothing', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 4, saves: [] };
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
    const state: FakeState = { doc: baseDoc(), revision: 0, saves: [] };
    const { call } = await wire(state);
    const a = await call('canvas_connect', { from: '龙泡泡三视图', to: '生图 1' });
    expect(a.isError).toBeUndefined();
    expect(state.doc.edges).toEqual([expect.objectContaining({ source: 'n_img', target: 'n_gen', targetHandle: 'in:ref:0' })]);
    const b = await call('canvas_connect', { from: '龙泡泡三视图', to: '生图 1' });
    expect(b.content[0].text).toContain('本来就在');
    expect(state.doc.edges).toHaveLength(1);
  });

  it('connect to first replaces the wire that was there, like dragging in the page', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 0, saves: [] };
    state.doc.edges.push({ id: 'old', source: 'n_img', sourceHandle: 'out', target: 'n_vid', targetHandle: 'in:first' });
    const { call } = await wire(state);
    await call('canvas_connect', { from: '生图 1', to: '进门', slot: 'first' });
    expect(state.doc.edges.filter((e) => e.targetHandle === 'in:first')).toEqual([expect.objectContaining({ source: 'n_gen' })]);
  });

  it('connect with an unknown slot is refused before anything is saved', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 0, saves: [] };
    const { call } = await wire(state);
    const out = await call('canvas_connect', { from: 'n_img', to: 'n_vid', slot: 'middle' });
    expect(out.isError).toBe(true);
    expect(state.saves).toHaveLength(0);
  });

  it('disconnect removes only the named slot, or all wires between the two', async () => {
    const state: FakeState = { doc: baseDoc(), revision: 0, saves: [] };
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
    const state: FakeState = { doc: baseDoc(), revision: 0, saves: [] };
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
