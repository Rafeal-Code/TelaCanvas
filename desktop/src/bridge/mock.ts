// A demo client that behaves like the host without any server behind it.
// Enabled with `#mock=1` (or `?mock=1`): lets the interface be tried and tested
// with a sample project and instant fake results. Nothing here touches the disk
// or Tela Studio.

import type {
  AppSettings,
  EngineStatus,
  HostEvent,
  PreflightResult,
  ProjectSummary,
  RpcName,
  RpcParams,
  RpcResult,
  RunPlan,
  RunRecord,
  RunStage,
  SetupPlan,
  SetupRequest,
  SetupRun,
  SetupStatus,
  SetupStep,
} from '../../core/contract';
import { RPC } from '../../core/contract';
import type { CanvasDocument, CanvasNode, NodeType, Version } from '../../core/graph';
import type { MediaRef } from '../../core/media';
import { createDocument, createNode } from '../../core/graph';
import type { NodeDataOf } from '../../core/graph';
import { RpcFailure, type RpcClient } from './types';
import { MOCK_VIDEO_DATA_URL } from './mockAssets';

const now = () => new Date().toISOString();

export const MOCK_SETTINGS: AppSettings = {
  projectsDir: 'E:\\small model\\TelaCanvas-projects',
  studioBaseUrl: 'http://127.0.0.1:17860',
  studioDir: 'E:\\small model\\Tela',
  ffmpegPath: null,
  libraryRoots: [],
  recentProjects: [],
  lastProjectDir: null,
  pollSeconds: 3,
  theme: 'dark',
  autoStartStudio: false,
  githubMirror: 'auto',
};

const ENGINE: EngineStatus = {
  state: 'connected',
  baseUrl: MOCK_SETTINGS.studioBaseUrl,
  studioVersion: '0.5.9（演示）',
  engineVersion: '0.5.26（演示）',
  compatible: true,
  systemBusy: false,
  pending: 0,
  active: false,
  progressText: null,
  gpu: { name: 'RTX 4060 Laptop（演示）', vramTotalGb: 8, vramFreeGb: 6.4 },
  modelsDir: null,
  canLaunch: true,
  message: '演示模式：不会真的调用引擎',
  detail: null,
  checkedAt: now(),
};

/** No install has been asked for in this demo session. */
const MOCK_SETUP_IDLE: SetupRun = { state: 'done', request: null, step: 'done', done: [], percent: 100, message: '', error: null, detail: null, dir: null, engineVersion: null, studioVersion: null, startedAt: null, updatedAt: null };
const MOCK_SETUP_STEPS: Array<{ step: SetupStep; percent: number; message: string }> = [
  { step: 'precheck', percent: 3, message: '查 GitHub 上最新的引擎和 Studio 版本…' },
  { step: 'engine', percent: 12, message: '从 github.com 下载 tela-windows-x86_64-cu134.zip：23% · 8.4 MB/s' },
  { step: 'engine', percent: 34, message: '引擎 v0.6.3 已就位' },
  { step: 'studio', percent: 38, message: 'Studio v0.5.9 已就位' },
  { step: 'python', percent: 45, message: '安装 Studio 需要的几个 Python 包（清华源）…' },
  { step: 'launch', percent: 52, message: '启动 Studio（第一次启动要加载模型，最多等 2 分钟）…' },
  { step: 'envfix', percent: 57, message: '让 Studio 补齐 CUDA 运行库和 FFmpeg…' },
  { step: 'models', percent: 72, message: 'INT4 · dit_image_int4 38% （0/2 项）' },
  { step: 'models', percent: 96, message: 'INT4 · 总耗时 1 秒 （2/2 项）' },
  { step: 'verify', percent: 98, message: '验收：Studio、引擎、FFmpeg、模型都就绪了吗…' },
];

/** A soft charcoal-to-indigo placeholder with a label, drawn on a canvas. */
function placeholder(label: string, w = 640, h = 360, seed = 0): string {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const hues = [222, 262, 200, 330, 40, 180];
  const hue = hues[seed % hues.length];
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${hue} 26% 16%)`);
  g.addColorStop(1, `hsl(${(hue + 40) % 360} 30% 8%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 0.08;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1;
  for (let i = 0; i < w; i += 40) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, h);
    ctx.stroke();
  }
  for (let j = 0; j < h; j += 40) {
    ctx.beginPath();
    ctx.moveTo(0, j + 0.5);
    ctx.lineTo(w, j + 0.5);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.font = `600 ${Math.round(h / 11)}px system-ui, "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2, w * 0.86);
  return canvas.toDataURL('image/jpeg', 0.86);
}

/** `mock://img/<label>|<w>|<h>|<seed>` resolves to a drawn placeholder. */
function img(path: string, label: string, w = 1280, h = 720, seed = 0): MediaRef {
  return { path, kind: 'image', width: w, height: h, poster: `mock://img/${encodeURIComponent(`${label}|${w}|${h}|${seed}`)}` };
}

function vid(path: string, label: string): MediaRef {
  return { path, kind: 'video', width: 928, height: 544, durationSec: 5.17, fps: 24, hasAudio: true, poster: `mock://img/${encodeURIComponent(`${label}|928|544|1`)}` };
}

function node<T extends NodeType>(type: T, x: number, y: number, data: Partial<NodeDataOf<T>>, counter = 1): CanvasNode {
  const base = createNode(type, { x, y }, counter);
  return { ...base, data: { ...base.data, ...data } } as CanvasNode;
}

function version(id: string, media: MediaRef, index: number, seed = 1000 + index): Version {
  return { id, runId: `r_${id}`, index, createdAt: now(), media, source: 'generated', seed, taskId: `demo_${id}` };
}

/** A small finished scene so the demo opens on something real. */
export function buildSampleProject(title: string): CanvasDocument {
  const doc = createDocument(title, 'p_demo01');
  const ref = node('image', 80, 140, { title: '角色三视图', source: img('mock://disk/character_3view.png', '角色三视图', 896, 1152, 5) });
  const scene = node('image', 80, 660, { title: '夜港栈桥', source: img('mock://disk/harbor_night.png', '夜港栈桥 · 场景', 1280, 720, 0) });
  const note = node('text', 80, 920, { title: '台词', text: '(S1) 雨停了，灯塔还亮着。' });

  const v1 = version('v_s1a', vid('mock://vid/shot1_v1.mp4', '镜头 1 · V1'), 0);
  const v2 = version('v_s1b', vid('mock://vid/shot1_v2.mp4', '镜头 1 · V2'), 1);
  const shot1 = node('video.gen', 560, 140, {
    title: '镜头 1',
    prompt: '雨后的夜港栈桥，暖黄路灯倒映在积水里。白毛少女拎着一盏灯从画面右侧缓缓走来，停下抬头望向灯塔。镜头缓慢推进。',
    seconds: 5,
    inputSig: '',
    versions: [v1, v2],
    activeVersionId: v2.id,
  });
  const tail = node('frame', 1080, 150, {
    title: '尾帧',
    position: 'last',
    inputSig: '',
    versions: [version('v_tail', img('mock://img/shot1_tail.png', '镜头 1 · 尾帧', 928, 544, 1), 0)],
    activeVersionId: 'v_tail',
  });
  const shot2 = node('video.gen', 1600, 140, {
    title: '镜头 2',
    prompt: '灯塔顶部的光束缓缓扫过海面，照亮她发梢的雨珠。她轻声说话。',
    seconds: 3,
    inputSig: '',
    versions: [version('v_s2a', vid('mock://vid/shot2_v1.mp4', '镜头 2 · V1'), 0)],
    activeVersionId: 'v_s2a',
  });
  const edit = node('edit', 1080, 760, { title: '成片' });

  doc.nodes = [ref, scene, note, shot1, tail, shot2, edit];
  let n = 0;
  const edge = (source: string, target: string, handle: string) => ({ id: `e_demo_${n++}`, source, sourceHandle: 'out', target, targetHandle: handle });
  doc.edges = [
    edge(scene.id, shot1.id, 'in:first'),
    edge(shot1.id, tail.id, 'in:clip'),
    edge(tail.id, shot2.id, 'in:first'),
    edge(note.id, shot2.id, 'in:prompt'),
    edge(shot1.id, edit.id, 'in:clip:0'),
    edge(shot2.id, edit.id, 'in:clip:1'),
  ];
  doc.viewport = { x: 0, y: 0, zoom: 1 };
  return doc;
}

const OUTPUT_KIND: Partial<Record<NodeType, 'image' | 'video'>> = {
  'image.gen': 'image',
  inpaint: 'image',
  frame: 'image',
};

export class MockRpcClient implements RpcClient {
  readonly kind = 'mock' as const;
  onReconnect: (() => void) | null = null;

  private handlers = new Set<(event: HostEvent) => void>();
  private mediaCache = new Map<string, string>();
  private settings: AppSettings = { ...MOCK_SETTINGS };
  private docs = new Map<string, { doc: CanvasDocument; revision: number }>();
  private runs = new Map<string, RunRecord>();
  private open: string | null = null;
  private seq = 0;
  private setup: { run: SetupRun; timer: ReturnType<typeof setInterval> | null } = { run: MOCK_SETUP_IDLE, timer: null };

  async call<M extends RpcName>(method: M, params: RpcParams[M]): Promise<RpcResult[M]> {
    return (await this.dispatch(method, params)) as RpcResult[M];
  }

  subscribe(handler: (event: HostEvent) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  mediaUrl(path: string): string {
    // The page asks for the same picture many times a second while deciding what to redraw.
    let url = this.mediaCache.get(path);
    if (!url) {
      url = this.render(path);
      this.mediaCache.set(path, url);
    }
    return url;
  }

  private render(path: string): string {
    if (path.startsWith('mock://img/')) {
      const [label, w, h, seed] = decodeURIComponent(path.slice('mock://img/'.length)).split('|');
      return placeholder(label ?? '', Number(w) || 640, Number(h) || 360, Number(seed) || 0);
    }
    if (path.startsWith('mock://vid/')) return MOCK_VIDEO_DATA_URL;
    if (/^(data:|blob:)/.test(path)) return path;
    return placeholder(path.split(/[\\/]/).pop() ?? path);
  }

  dispose(): void {
    if (this.setup.timer) clearInterval(this.setup.timer);
    this.handlers.clear();
  }

  private emit(event: HostEvent): void {
    for (const h of this.handlers) h(event);
  }

  /** Walk the demo install one line further; the last line is "engine ready". */
  private advanceSetup(): void {
    const run = this.setup.run;
    const done = MOCK_SETUP_STEPS.filter((s) => s.percent <= run.percent).length;
    const next = MOCK_SETUP_STEPS[done];
    if (!next) {
      if (this.setup.timer) clearInterval(this.setup.timer);
      this.setup.timer = null;
      this.setup.run = { ...run, state: 'done', step: 'done', percent: 100, message: '引擎就绪，可以回画布生成了', error: null, detail: null, updatedAt: now() };
      this.emit({ event: 'setup.progress', data: { run: { ...this.setup.run, done: [...this.setup.run.done] } } });
      return;
    }
    // Every line before the current one is a finished step.
    const finished = MOCK_SETUP_STEPS.slice(0, done).map((s) => s.step);
    this.setup.run = { ...run, step: next.step, done: [...new Set(finished)], percent: next.percent, message: next.message, updatedAt: now() };
    this.emit({ event: 'setup.progress', data: { run: { ...this.setup.run, done: [...this.setup.run.done] } } });
  }

  private status(): EngineStatus {
    return { ...ENGINE, checkedAt: now() };
  }

  private refFor(path: string): MediaRef {
    const name = path.split(/[\\/]/).pop() ?? path;
    const stem = name.replace(/\.[a-z]+$/i, '');
    if (path.endsWith('.mp4')) return vid(path, stem);
    const portrait = /3view/.test(path);
    return img(path, stem, portrait ? 896 : 1280, portrait ? 1152 : 720, name.length);
  }

  private runsFor(dir: string | null): RunRecord[] {
    return [...this.runs.values()].filter(() => dir !== null).slice(-40).reverse();
  }

  // Every branch resolves synchronously today; the signature stays async for parity with the HTTP client.
  private async dispatch<M extends RpcName>(method: M, params: RpcParams[M]): Promise<unknown> {
    const p = params as never;
    switch (method) {
      case RPC.appBootstrap:
        return { appVersion: '0.1.0-demo', settings: this.settings, engine: this.status(), ffmpeg: { ok: true, version: '9.0.2' }, pickers: false };
      case RPC.settingsSet:
        this.settings = { ...this.settings, ...(p as { patch: Partial<AppSettings> }).patch };
        this.emit({ event: 'settings.changed', data: { settings: this.settings } });
        return { settings: this.settings };
      case RPC.projectList: {
        const items: ProjectSummary[] = [
          { dir: 'mock://projects/night-harbor', title: '夜港栈桥 · 示例', updatedAt: now(), revision: 3 },
          { dir: 'mock://projects/lighthouse', title: '雨夜灯塔', updatedAt: now(), revision: 1 },
        ];
        return { items };
      }
      case RPC.projectCreate: {
        const { title } = p as { title: string };
        const dir = `mock://projects/p${++this.seq}`;
        const doc = createDocument(title);
        doc.nodes = [node('video.gen', 120, 120, { title: '镜头 1' })];
        doc.viewport = { x: 0, y: 0, zoom: 0.9 };
        this.docs.set(dir, { doc, revision: 1 });
        this.settings.lastProjectDir = dir;
        this.open = dir;
        return { dir, title, doc, revision: 1, runs: [] };
      }
      case RPC.projectOpen: {
        const { dir } = p as { dir: string };
        if (!this.docs.has(dir)) {
          const title = dir.endsWith('lighthouse') ? '雨夜灯塔' : dir.endsWith('night-harbor') ? '夜港栈桥 · 示例' : (dir.split(/[\\/]/).pop() ?? '未命名画布');
          this.docs.set(dir, { doc: buildSampleProject(title), revision: 1 });
        }
        const entry = this.docs.get(dir);
        if (!entry) throw new Error('找不到这个工程');
        this.open = dir;
        this.settings.lastProjectDir = dir;
        return { dir, title: entry.doc.title, doc: structuredClone(entry.doc), revision: entry.revision, runs: this.runsFor(dir) };
      }
      case RPC.projectCurrent: {
        const dir = this.open;
        const entry = dir ? this.docs.get(dir) : undefined;
        if (!dir || !entry) throw new Error('还没有打开工程，先新建或打开一个');
        return { dir, title: entry.doc.title, doc: structuredClone(entry.doc), revision: entry.revision, runs: this.runsFor(dir) };
      }
      case RPC.projectSave: {
        const { doc } = p as { doc: CanvasDocument };
        const dir = this.open;
        if (!dir) throw new Error('没有打开的工程');
        const revision = (this.docs.get(dir)?.revision ?? 0) + 1;
        this.docs.set(dir, { doc: structuredClone(doc), revision });
        return { revision, savedAt: now(), dir, docId: doc.id };
      }
      case RPC.projectClose:
        this.open = null;
        return {};
      case RPC.projectReveal:
      case RPC.mediaReveal:
      case RPC.mediaOpen:
        return {};
      case RPC.engineOpen:
        return { status: this.status(), opened: true, reason: null };
      case RPC.engineReveal:
        return { dir: null };
      case RPC.setupStatus:
        return {
          status: {
            hardware: { gpu: ENGINE.gpu, driver: '591.44（演示）', arch: 89, archSupported: true, cudaPackage: 'cu134', ramGb: 32 },
            studio: { state: 'running', dir: MOCK_SETTINGS.studioDir, source: 'settings', launch: 'venv', others: [], settingsInvalid: false, version: '0.5.9（演示）', compatible: true },
            engine: { present: true, path: MOCK_SETTINGS.studioDir + '\\bin\\tela.exe', version: '0.6.3（演示）', state: 'connected' },
            models: { image: true, video: true, dir: null },
            disk: { dir: MOCK_SETTINGS.studioDir, freeGb: 320.5, warnBelowGb: 40, minGb: 8 },
            canInstall: true,
            blockers: [],
            warnings: [],
            checkedAt: now(),
          } satisfies SetupStatus,
        };
      case RPC.setupPlan: {
        const dir = (p as { dir: string }).dir;
        return { plan: { kind: 'fresh', dir: dir + '\\Tela', message: `装到「${dir}\\Tela」。` } satisfies SetupPlan, freeGb: 320.5 };
      }
      case RPC.setupRun:
        return { run: { ...this.setup.run, done: [...this.setup.run.done] } };
      case RPC.setupStart: {
        if (this.setup.run.state === 'running') throw new RpcFailure('conflict', '安装正在进行中');
        const request = (p as { request: SetupRequest }).request;
        this.setup.run = { ...MOCK_SETUP_IDLE, state: 'running', request, step: 'precheck', done: [], percent: 0, message: '准备开始…', dir: request.dir + '\\Tela', engineVersion: '0.6.3（演示）', studioVersion: '0.5.9（演示）', startedAt: now(), updatedAt: now() };
        this.emit({ event: 'setup.progress', data: { run: { ...this.setup.run } } });
        this.setup.timer = setInterval(() => this.advanceSetup(), 900);
        return { run: { ...this.setup.run } };
      }
      case RPC.setupRetry: {
        if (this.setup.run.state === 'running') throw new RpcFailure('conflict', '安装正在进行中');
        if (!this.setup.run.request) throw new RpcFailure('bad_request', '没有可以继续的安装');
        this.setup.run = { ...this.setup.run, state: 'running', error: null, detail: null, message: '准备开始…' };
        this.emit({ event: 'setup.progress', data: { run: { ...this.setup.run, done: [...this.setup.run.done] } } });
        this.setup.timer = setInterval(() => this.advanceSetup(), 900);
        return { run: { ...this.setup.run, done: [...this.setup.run.done] } };
      }
      case RPC.setupCancel:
        if (this.setup.timer) clearInterval(this.setup.timer);
        this.setup.timer = null;
        if (this.setup.run.state === 'running') this.setup.run = { ...this.setup.run, state: 'cancelled', error: '已取消。已经下载的部分留着，下次继续时接着下。', message: '已取消' };
        this.emit({ event: 'setup.progress', data: { run: { ...this.setup.run, done: [...this.setup.run.done] } } });
        return { run: { ...this.setup.run, done: [...this.setup.run.done] } };
      case RPC.setupDismiss:
        if (this.setup.run.state === 'running') throw new RpcFailure('conflict', '安装正在进行中');
        this.setup.run = MOCK_SETUP_IDLE;
        this.emit({ event: 'setup.progress', data: { run: { ...MOCK_SETUP_IDLE } } });
        return { run: { ...MOCK_SETUP_IDLE } };
      case RPC.dialogPickFiles: {
        const kinds = (p as { kinds?: Array<'image' | 'video' | 'audio'> }).kinds;
        const all = ['mock://disk/character_3view.png', 'mock://disk/harbor_night.png', 'mock://disk/lighthouse_top.png', 'mock://disk/pier_walk.mp4'];
        return { paths: all.filter((x) => !kinds || kinds.includes(x.endsWith('.mp4') ? 'video' : 'image')) };
      }
      case RPC.dialogPickFolder:
        return { path: 'mock://disk/library' };
      case RPC.mediaImport:
        return { items: ((p as { paths: string[] }).paths ?? []).map((path) => this.refFor(path)) };
      case RPC.mediaPoster:
        return { ref: this.refFor((p as { path: string }).path) };
      case RPC.mediaExport:
        return { savedAs: null };
      case RPC.libraryList: {
        const refs = [
          'mock://disk/library/character_3view.png',
          'mock://disk/library/harbor_night.png',
          'mock://disk/library/lighthouse_top.png',
          'mock://disk/library/pier_walk.mp4',
        ].map((path) => this.refFor(path));
        return {
          folders: [
            { name: '角色', path: 'mock://disk/library/角色' },
            { name: '场景', path: 'mock://disk/library/场景' },
          ],
          items: refs.map((ref) => ({ path: ref.path, name: ref.path.split('/').pop() ?? ref.path, kind: ref.kind, bytes: 0 })),
          truncated: false,
        };
      }
      case RPC.systemReport:
        return {cpu:'演示处理器',threads:16,ram:32,free:20,os:'演示模式',gpu:this.status().gpu,driver:'—',cuda:'—',ffmpeg:true,blas:null,studio:'演示模式',dir:'',source:'auto',catalog:[],recommended:'',available:null};
      case RPC.systemStats: {
        const wave = (base: number, amp: number) => Array.from({length:36}, (_,i) => Math.round(base + Math.sin(i/4 + Date.now()/2000) * amp));
        return {cpu:{percent:28,cores:16,model:'演示处理器',history:wave(28,12)},ram:{percent:64,usedGb:20.4,totalGb:32,history:wave(64,2)},gpu:{percent:46,vramUsedGb:11.2,vramTotalGb:24,tempC:58,name:'演示显卡 RTX',history:wave(46,20)},at:Date.now()};
      }
      case RPC.engineStatus:
      case RPC.engineStart:
        return { status: this.status() };
      case RPC.nodePreflight:
        return { ready: true, blockers: [], warnings: ['演示模式：这里不会真的调用引擎'], summary: [], command: null } satisfies PreflightResult;
      case RPC.runSubmit:
        return { run: this.startRun((p as { plan: RunPlan }).plan) };
      case RPC.runList:
        return { runs: this.runsFor(this.open) };
      case RPC.runRetryArchive:
      case RPC.runLinkTask: {
        const run = this.runs.get((p as { runId: string }).runId);
        if (!run) throw new Error('找不到这个任务');
        return { run };
      }
      case RPC.runDiscard:
        this.runs.delete((p as { runId: string }).runId);
        return {};
      case RPC.runAssetDelete: {
        const { runId, versionId } = p as { runId: string; versionId: string };
        const run = this.runs.get(runId);
        if (!run) throw new Error('找不到这条生成记录');
        const next: RunRecord = { ...run, versions: run.versions.filter((v) => v.id !== versionId), updatedAt: new Date().toISOString() };
        this.runs.set(runId, next);
        this.emit({ event: 'run.updated', data: { run: next } });
        return { run: next, fileDeleted: true, fileKeptReason: null, removedFavorite: false };
      }
      default:
        throw new Error(`演示模式不支持：${String(method)}`);
    }
  }

  private startRun(plan: RunPlan): RunRecord {
    const id = `r${Date.now().toString(36)}${++this.seq}`;
    const run: RunRecord = {
      id,
      nodeId: plan.nodeId,
      nodeType: plan.nodeType,
      title: plan.title,
      state: 'queued',
      stage: 'waiting',
      createdAt: now(),
      updatedAt: now(),
      startedAt: null,
      finishedAt: null,
      plan,
      message: '排队中',
      progressText: null,
      taskIds: [],
      versions: [],
      error: null,
      dispatchedAt: null,
      elapsedSec: null,
      pendingOutputs: [],
    };
    this.runs.set(id, run);
    this.emit({ event: 'run.updated', data: { run: { ...run } } });
    const steps: Array<[RunStage, string, number]> = [
      ['checking', '正在检查环境…', 450],
      ['uploading', '正在上传素材…', 450],
      ['submitting', '正在提交给引擎…', 450],
      ['generating', '正在生成…', 2600],
      ['saving', '正在保存结果…', 500],
    ];
    const started = Date.now();
    let t = 150;
    for (const [stage, message, delay] of steps) {
      t += delay;
      const at = t;
      setTimeout(() => {
        const cur = this.runs.get(id);
        if (!cur || (cur.state !== 'queued' && cur.state !== 'running')) return;
        const next: RunRecord = {
          ...cur,
          state: 'running',
          stage,
          message,
          startedAt: new Date(started).toISOString(),
          updatedAt: now(),
          progressText: stage === 'generating' ? '采样中 12/28' : null,
        };
        this.runs.set(id, next);
        this.emit({ event: 'run.updated', data: { run: { ...next } } });
      }, at);
    }
    setTimeout(() => {
      const cur = this.runs.get(id);
      if (!cur) return;
      const count = plan.kind === 'tela' ? plan.versions : 1;
      const kind = OUTPUT_KIND[plan.nodeType] ?? 'video';
      const versions = Array.from({ length: count }, (_, i) => {
        const label = `${plan.title} · V${i + 1}`;
        const media = kind === 'video' ? vid(`mock://vid/${id}_${i}.mp4`, label) : img(`mock://img/${id}_${i}.png`, label, 896, 1152, i + this.seq);
        return version(`v${id}_${i}`, media, i);
      });
      const done: RunRecord = {
        ...cur,
        state: 'done',
        stage: 'finished',
        versions,
        finishedAt: now(),
        updatedAt: now(),
        elapsedSec: Math.round((Date.now() - started) / 1000),
        message: `完成 · ${count} 个结果`,
        progressText: null,
      };
      this.runs.set(id, done);
      this.emit({ event: 'run.updated', data: { run: { ...done } } });
    }, t + 100);
    return { ...run };
  }
}
