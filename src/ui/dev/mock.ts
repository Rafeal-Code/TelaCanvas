// In-memory fake server for development and screenshot tests (?mock=1). Mirrors the RPC contract of
// src/server/api.ts closely enough to exercise the UI without Node running. Not shipped behaviour.
import { createProject, defaultCustom } from '../../core/defaults';
import { applyOps } from '../../core/ops';
import { createSampleProject } from '../../core/sample';
import type { Asset, AssetKind, Custom, Project } from '../../core/types';
import type { Envelope, Transport } from '../lib/transport';
import type { Bootstrap, ProjectListItem } from '../lib/types';

const KIND_BY_EXT: Record<string, AssetKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', mp4: 'video', mov: 'video', webm: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', md: 'text', txt: 'text', json: 'text', csv: 'text',
};

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (data: Record<string, unknown> = {}): Envelope => ({ ok: true, ...data });
const bad = (code: string, message: string): Envelope => ({ ok: false, error: { code, message } });

export function createMockTransport(opts: { noAi?: boolean } = {}): Transport {
  let project: Project = createSampleProject();
  let path = 'E:\\small model\\storydesk\\sample';
  let custom: Custom = defaultCustom();
  const blobs = new Map<string, string>();
  const uploads = new Map<string, { name: string; chunks: string[] }>();
  let snapshots: { id: string; note: string; savedAt: string; project: Project }[] = [];
  // the same four seeds the server starts from (src/server/config.ts), so the 「AI 服务」 list looks real
  let providers: { id: string; label: string; baseUrl: string; model: string; apiKey: string; kind: 'openai-compatible' }[] = [
    { id: 'glm', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6', apiKey: opts.noAi ? '' : 'mock-key', kind: 'openai-compatible' },
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '', kind: 'openai-compatible' },
    { id: 'ollama', label: 'Ollama（本机）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3', apiKey: '', kind: 'openai-compatible' },
    { id: 'custom', label: '自定义', baseUrl: '', model: '', apiKey: '', kind: 'openai-compatible' },
  ];
  let activeProviderId: string | null = opts.noAi ? null : 'glm';
  let projectsRoot = 'E:\\small model\\storydesk';
  const projects = (): ProjectListItem[] => [
    { name: 'sample', path, title: project.title, updatedAt: project.updatedAt, revision: project.revision, episodes: project.episodes.length, scenes: Object.keys(project.scenes).length },
  ];
  /** the config the panel may see: no keys, only hasKey flags */
  const config = () => ({
    dataDir: 'C:\\Users\\LEGION\\.zcode\\storydesk',
    projectsRoot,
    workspace: 'E:\\small model',
    ai: {
      providers: providers.map(({ apiKey, ...rest }) => ({ ...rest, hasKey: !!apiKey })),
      activeProviderId,
    },
    lastProject: path,
  });
  const touch = () => {
    project.updatedAt = new Date().toISOString();
    project.revision++;
  };

  const handle = async (method: string, p: Record<string, any> = {}): Promise<Envelope> => {
    switch (method) {
      case 'bootstrap':
        return ok({ config: config(), custom, projects: projects(), active: { path }, webUrl: null, version: 'mock' } satisfies Bootstrap);
      case 'projects.list':
        return ok({ projects: projects() });
      case 'projects.create':
        project = createProject(p.title || p.name);
        path = `E:\\small model\\storydesk\\${p.name}`;
        return ok({ project, path });
      case 'projects.open':
      case 'project.load':
        return ok({ project, path });
      case 'project.check':
        return ok({ revision: project.revision, path });
      case 'project.commit':
      case 'edit': {
        try {
          const r = applyOps(project, p.ops, { blockTypes: custom.blockTypes, presets: custom.presets });
          project = r.project;
          return ok({ project, path, changes: r.changes });
        } catch (e) {
          return bad('op', (e as Error).message);
        }
      }
      case 'project.replace':
        project = p.project;
        project.revision++;
        return ok({ project, path });
      case 'sample.load':
        project = createSampleProject();
        return ok({ project, path });
      case 'assets.upload.begin': {
        const uploadId = `u${uploads.size + 1}`;
        uploads.set(uploadId, { name: p.name, chunks: [] });
        return ok({ uploadId });
      }
      case 'assets.upload.chunk':
        uploads.get(p.uploadId)?.chunks.push(p.dataBase64);
        return ok({ received: p.offset });
      case 'assets.upload.finish': {
        const up = uploads.get(p.uploadId);
        if (!up) return bad('upload', '上传不存在');
        const ext = (up.name.split('.').pop() ?? '').toLowerCase();
        const kind = KIND_BY_EXT[ext] ?? 'image';
        const id = `a_${Math.random().toString(36).slice(2, 10)}`;
        const asset: Asset = { id, file: `assets/${id}-${up.name.replace(/[^\w.-]+/g, '-')}`, name: up.name, kind, label: up.name.replace(/\.[^.]+$/, ''), tags: [], bytes: p.size ?? 0 };
        const data = up.chunks.join('');
        blobs.set(id, `data:${kind === 'image' ? `image/${ext === 'jpg' ? 'jpeg' : ext}` : 'application/octet-stream'};base64,${data}`);
        uploads.delete(p.uploadId);
        project.assets[id] = asset;
        touch();
        return ok({ asset, project, path });
      }
      case 'assets.read': {
        const asset = project.assets[p.id];
        if (!asset) return bad('asset', '素材不存在');
        return ok({ asset, dataBase64: (blobs.get(p.id) ?? '').split(',')[1] ?? '' });
      }
      case 'assets.importPaths':
        return ok({ assets: [] });
      case 'custom.get':
        return ok({ custom });
      case 'custom.save':
        custom = p.custom;
        return ok({ custom });
      case 'config.save': {
        // mirrors the server: an empty key keeps the stored one, null clears it, a null entry deletes
        // the provider (refused while it is the one in use)
        const patch = (p.patch ?? {}) as { ai?: { activeProviderId?: string | null; providers?: Record<string, Record<string, unknown> | null> | Record<string, unknown>[] }; projectsRoot?: string };
        const ai = patch.ai ?? {};
        const entries = Object.entries(ai.providers ?? {});
        const updates = Array.isArray(ai.providers) ? ai.providers.map((v, i) => [String(v.id ?? `p${i}`), v] as [string, Record<string, unknown>]) : (entries as [string, Record<string, unknown> | null][]);
        for (const [id, value] of updates) {
          if (value === null) {
            if (id === activeProviderId) return bad('invalid', `供应商「${id}」正在使用中——先把可用供应商切换到别的再删除`);
            providers = providers.filter((x) => x.id !== id);
            continue;
          }
          const at = providers.findIndex((x) => x.id === id);
          const next: Record<string, unknown> = { ...(at >= 0 ? providers[at] : { id, label: id, baseUrl: '', model: '', apiKey: '', kind: 'openai-compatible' }) };
          for (const k of ['label', 'baseUrl', 'model'] as const) if (typeof value[k] === 'string') next[k] = value[k];
          if (value.apiKey === null) next.apiKey = '';
          else if (typeof value.apiKey === 'string' && value.apiKey !== '') next.apiKey = value.apiKey;
          if (at >= 0) providers[at] = next as (typeof providers)[number];
          else providers.push(next as (typeof providers)[number]);
        }
        if (ai.activeProviderId != null) activeProviderId = ai.activeProviderId;
        if (typeof patch.projectsRoot === 'string' && patch.projectsRoot.trim()) projectsRoot = patch.projectsRoot;
        return ok({ config: config() });
      }
      case 'ai.test':
        await delay(300);
        return ok({ ok: true, message: '模拟连接成功', latencyMs: 180, model: 'glm-4.6' });
      case 'ai.run': {
        await delay(900);
        if (p.skill === 'breakdown' || p.skill === 'normalize') {
          const scene = p.sceneId ? project.scenes[p.sceneId] : Object.values(project.scenes)[0];
          return ok({
            result: {
              skill: p.skill,
              summary: '按「一镜一动作」拆出 2 个镜头',
              ops: [
                { op: 'add_shot', sceneId: scene.id, shot: { duration: 4, size: '近景', angle: '平拍', movement: '缓慢推近', visual: '雨夜里小满提灯走近，灯光照亮她湿透的刘海。', dialogue: scene.blocks.find((b) => b.type === 'dialogue')?.text ?? '', sfx: '雨声', music: '低沉弦乐', refs: scene.blocks.find((b) => b.speaker)?.speaker ? [scene.blocks.find((b) => b.speaker)!.speaker!] : [] } },
                { op: 'add_shot', sceneId: scene.id, shot: { duration: 5, size: '全景', angle: '仰拍', movement: '固定', visual: '灯塔在暴雨中亮起，光束扫过码头。', dialogue: '', sfx: '雷声', music: '' } },
              ],
            },
          });
        }
        return ok({
          result: {
            skill: p.skill,
            summary: '体检完成：1 个错误，2 个提醒',
            report: '## 剧本体检报告\n\n**整体**：结构清晰，钩子在第 3 场落地。\n\n### 需要处理\n- [E] 第 2 场「灯塔」镜头 3 时长 8 秒，超过上限 5 秒。\n- [W] 第 1 场对白「你还记得这盏灯吗？」没有写括注情绪。\n- [I] 连续两个镜头都是「近景 · 平拍」，景别略显单调。\n\n### 建议\n把镜头 3 拆成「灯塔亮起」和「光束扫过」两镜，各 4 秒。',
          },
        });
      }
      case 'lint.run':
        return ok({ issues: [] });
      case 'export.run':
        return ok({ files: [], inline: { markdown: `# ${project.title}\n\n（示例导出）` } });
      case 'snapshot.create':
        snapshots.unshift({ id: `s${Date.now()}`, note: p.note ?? '', savedAt: new Date().toISOString(), project: structuredClone(project) });
        return ok({ snapshot: snapshots[0] });
      case 'snapshot.list':
        return ok({ snapshots });
      case 'snapshot.restore': {
        const s = snapshots.find((x) => x.id === p.id);
        if (!s) return bad('snapshot', '快照不存在');
        project = structuredClone(s.project);
        project.revision++;
        return ok({ project, path });
      }
      case 'fountain.import':
        return ok({ ops: [] });
      case 'web.url':
        return ok({ url: null });
      default:
        return bad('unknown-method', `mock 未实现：${method}`);
    }
  };

  return {
    mode: 'mock',
    call: async <T>(method: string, params?: Record<string, unknown>) => {
      await delay(40);
      return (await handle(method, params)) as T;
    },
    onExternalChange: () => () => undefined,
    openLink: () => Promise.resolve(),
    requestFullscreen: () => Promise.resolve(),
    download: () => Promise.resolve(),
  };
}
