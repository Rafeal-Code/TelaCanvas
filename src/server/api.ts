// The single RPC dispatcher shared by the MCP transport and the web transport.
// Every method returns the same envelope: { ok:true, ...data } on success, or throws ApiError
// (transports turn that into { ok:false, error:{ code, message, detail? } }).
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fountainOps, parseFountain, toFountain } from '../core/fountain';
import { createSampleProject } from '../core/sample';
import { runLint } from '../core/lint';
import { newId } from '../core/ids';
import { toPipeline } from '../core/pipeline';
import { toScriptMarkdown } from '../core/markdown';
import { toStoryboardCsv } from '../core/csv';
import { toStoryboardXlsx } from '../core/xlsx';
import { SKILLS, skillById } from '../core/skills';
import { castOf, estimateSceneSeconds, episodeTotals, locationName, sceneNumber, shotsOf, totals } from '../core/selectors';
import type { Asset, Custom, Project, Scene } from '../core/types';
import type { ProviderCfg } from './config';
import { chatCompletion, testProvider } from './ai';
import { readAssetBase64, storeFile, trashAssetFile, UploadManager } from './assets';
import { applyConfigPatch, loadConfig, loadCustom, publicConfig, providerById, saveConfig, saveCustom } from './config';
import type { Config, PublicConfig } from './config';
import { ApiError, asciiSlug, displayPath, resolvePaths, VERSION } from './env';
import type { Paths } from './env';
import { buildSkillPrompt, parseSkillOutput, skillKnowledge, validateSkillOps } from './skills';
import { isAbsolutePath, normalizeProject, ProjectStore } from './store';

export { ApiError };

export type Envelope = { ok: true } & Record<string, unknown>;

const ok = (data: object = {}): Envelope => ({ ok: true, ...data } as Envelope);

/** Straight-through failure envelope (used where the contract wants data alongside ok:false). */
export type FailEnvelope = { ok: false; error: { code: string; message: string; detail?: string } } & Record<string, unknown>;
const fail = (code: string, message: string, extra: Record<string, unknown> = {}): FailEnvelope => ({ ok: false, error: { code, message }, ...extra });

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface OverviewScene {
  id: string;
  no: number;
  heading: string;
  title: string;
  setting: string;
  location: string;
  time: string;
  seconds: number;
  /** every shot of the scene in order — id + number + duration, so the agent can update_shot */
  shots: { id: string; no: number; duration: number }[];
  cast: string[];
}

export interface OverviewEpisode {
  id: string;
  index: number;
  title: string;
  synopsis: string;
  hook: string;
  totals: ReturnType<typeof totals>;
  scenes: OverviewScene[];
}

export interface Overview {
  title: string;
  logline: string;
  genre: string;
  format: string;
  revision: number;
  settings: Project['settings'];
  totals: ReturnType<typeof totals>;
  episodes: OverviewEpisode[];
  characters: { id: string; name: string; aliases: string[]; look: string; wardrobe: string; voice: string; refs: { id: string; label: string; path: string }[] }[];
  locations: { id: string; name: string; look: string; mood: string; refs: { id: string; label: string; path: string }[] }[];
  assets: { id: string; kind: Asset['kind']; label: string; name: string; tags: string[]; path: string; text?: string }[];
  missing: { scenesWithoutLocation: string[]; unknownSpeakers: string[]; charactersWithoutRefs: string[]; scenesWithCastButNoShotRefs: string[] };
}

export interface ExportFile {
  format: string;
  path: string;
  bytes: number;
  name: string;
}

/** Wires the stores together and answers every RPC method. One instance per server process. */
export class StoryDeskApp {
  readonly paths: Paths;
  readonly store: ProjectStore;
  readonly uploads = new UploadManager();
  private configValue: Config;
  private customValue: Custom;
  private webUrlValue: string | null = null;

  constructor(paths?: Paths) {
    this.paths = paths ?? resolvePaths();
    this.configValue = loadConfig(this.paths);
    this.customValue = loadCustom(this.paths);
    this.store = new ProjectStore(
      this.paths,
      () => this.projectsRoot(),
      () => this.customValue,
      (path) => {
        this.configValue.lastProject = path ?? undefined;
        saveConfig(this.paths, this.configValue);
      },
    );
  }

  get config(): Config {
    return this.configValue;
  }

  get custom(): Custom {
    return this.customValue;
  }

  projectsRoot(): string {
    return this.configValue.projectsRoot?.trim() || join(this.paths.workspace, 'storydesk');
  }

  setWebUrl(url: string | null): void {
    this.webUrlValue = url;
  }

  get webUrl(): string | null {
    return this.webUrlValue;
  }

  publicConfig(): PublicConfig {
    // these go to the panel for display only (projects dialog, settings 存储) — expand Windows
    // 8.3 short names so they read with long folder names, like the per-project rows already do
    const shown = { ...this.paths, dataDir: displayPath(this.paths.dataDir) };
    return publicConfig(shown, this.configValue, displayPath(this.projectsRoot()));
  }

  // -------------------------------------------------------------------------
  // Dispatch
  // -------------------------------------------------------------------------

  async handle(method: string, params: unknown): Promise<unknown> {
    const p = objOf(params);
    switch (method) {
      case 'bootstrap': {
        const active = this.ensureLastProjectOpen();
        return ok({
          config: this.publicConfig(),
          custom: this.customValue,
          projects: this.store.list(),
          active: active ? { path: active } : null,
          webUrl: this.webUrlValue,
          version: VERSION,
        });
      }
      case 'projects.list':
        return ok({ projects: this.store.list() });
      case 'projects.create': {
        const name = str(p.name).trim();
        if (!name) throw new ApiError('params', '缺少项目名（name）');
        return ok(this.store.create(name, str(p.title) || undefined));
      }
      case 'projects.open': {
        const path = this.requirePath(p.path, '工程路径（path）');
        return ok(this.store.open(path));
      }
      case 'projects.delete': {
        if (p.confirm !== true) throw new ApiError('params', '删除是危险操作：需要 confirm: true 才会执行');
        const dir = this.requireProjectFolder(p.path);
        const root = resolve(displayPath(this.projectsRoot()));
        const dirReal = resolve(displayPath(dir));
        const lower = (p: string) => p.toLowerCase();
        if (lower(dirReal) !== lower(root) && !lower(dirReal).startsWith(lower(root + sep()))) throw new ApiError('params', '只能删除项目根目录（projectsRoot）里的工程');
        if (!existsSync(dir)) throw new ApiError('not_found', `找不到工程目录：${dir}`);
        const trash = join(root, '.trash');
        mkdirSync(trash, { recursive: true });
        const target = join(trash, `${Date.now()}-${basename(dir)}`);
        renameSync(dir, target);
        if (this.store.activePath && resolve(this.store.activePath).startsWith(dirReal + sep())) this.store.forgetActive();
        return ok({ deleted: displayPath(target) });
      }
      case 'project.load':
        return ok(this.store.load());
      case 'project.check':
        // the panel polls this: surface edits made by another process as a new revision
        this.store.refreshIfStale();
        return ok({ revision: this.store.activeProject?.revision ?? null, path: this.store.activePath });
      case 'project.commit': {
        const ops = Array.isArray(p.ops) ? p.ops : null;
        if (!ops) throw new ApiError('params', '缺少操作列表（ops 必须是数组）');
        return ok(this.store.commit(ops, { remap: p.remap === true }));
      }
      case 'project.replace': {
        if (!p.project || typeof p.project !== 'object') throw new ApiError('params', '缺少完整的工程对象（project）');
        const expected = p.expectedRevision === undefined ? undefined : Number(p.expectedRevision);
        return ok(this.store.replace(p.project, Number.isFinite(expected) ? expected : undefined));
      }
      case 'project.importFile': {
        const path = this.requirePath(p.path, '工程路径（path）');
        return ok(this.store.importFile(path));
      }
      case 'projects.close': {
        this.store.forgetActive();
        return ok({});
      }
      case 'assets.importPaths': {
        const paths = Array.isArray(p.paths) ? p.paths.map((x) => str(x)).filter(Boolean) : [];
        if (!paths.length) throw new ApiError('params', '缺少文件路径（paths）');
        const result = this.importAssetPaths(paths);
        return ok({ ...result, project: this.store.activeProject, path: this.store.activePath });
      }
      case 'assets.upload.begin': {
        const name = str(p.name);
        if (!name) throw new ApiError('params', '缺少文件名（name）');
        try {
          return ok({ uploadId: this.uploads.begin(this.requireProjectDir(), name, Number(p.size) || 0) });
        } catch (error) {
          throw new ApiError('params', errorMessage(error));
        }
      }
      case 'assets.upload.chunk': {
        const uploadId = str(p.uploadId);
        const dataBase64 = str(p.dataBase64);
        if (!uploadId || !dataBase64) throw new ApiError('params', '缺少 uploadId 或 dataBase64');
        try {
          return ok({ received: this.uploads.chunk(uploadId, Number(p.offset) || 0, dataBase64) });
        } catch (error) {
          throw new ApiError('params', errorMessage(error));
        }
      }
      case 'assets.upload.finish': {
        const uploadId = str(p.uploadId);
        if (!uploadId) throw new ApiError('params', '缺少 uploadId');
        try {
          const { asset } = this.uploads.finish(uploadId);
          const saved = this.store.addAsset(asset);
          return ok({ asset, project: saved.project, path: saved.path });
        } catch (error) {
          throw new ApiError('params', errorMessage(error));
        }
      }
      case 'assets.read': {
        const id = str(p.id);
        const asset = this.requireActive().assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        try {
          const result = readAssetBase64(this.requireProjectDir(), asset);
          return 'tooLarge' in result ? ok({ asset, tooLarge: true as const }) : ok({ asset, dataBase64: result.dataBase64 });
        } catch (error) {
          throw new ApiError('io', errorMessage(error));
        }
      }
      case 'assets.remove': {
        const id = str(p.id);
        const asset = this.requireActive().assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        trashAssetFile(this.requireProjectDir(), asset);
        const saved = this.store.commit([{ op: 'remove_asset', id }]);
        return ok({ project: saved.project, path: saved.path, changes: saved.changes });
      }
      case 'custom.get':
        return ok({ custom: this.customValue });
      case 'custom.save': {
        if (!p.custom || typeof p.custom !== 'object') throw new ApiError('params', '缺少 custom 对象');
        try {
          this.customValue = saveCustom(this.paths, p.custom);
          return ok({ custom: this.customValue });
        } catch (error) {
          throw new ApiError('params', `自定义数据无效：${errorMessage(error)}`);
        }
      }
      case 'config.save': {
        this.configValue = applyConfigPatch(this.configValue, p.patch);
        const patch = objOf(p.patch);
        if ('projectsRoot' in patch) mkdirSync(this.projectsRoot(), { recursive: true });
        saveConfig(this.paths, this.configValue);
        return ok({ config: this.publicConfig() });
      }
      case 'ai.test':
        return this.aiTest(str(p.providerId));
      case 'ai.run':
        return this.aiRun(p);
      case 'lint.run': {
        const project = this.requireActive();
        return ok({ issues: runLint(project, { blockTypes: this.customValue.blockTypes, episodeId: str(p.episodeId) || undefined }) });
      }
      case 'overview.get':
        return ok({ overview: this.overview() });
      case 'export.run':
        return this.exportRun(p);
      case 'snapshot.create':
        return ok({ snapshot: this.store.createSnapshot(str(p.note) || undefined) });
      case 'snapshot.list':
        return ok({ snapshots: this.store.listSnapshots() });
      case 'snapshot.restore': {
        const id = str(p.id);
        if (!id) throw new ApiError('params', '缺少快照 id');
        return ok(this.store.restoreSnapshot(id));
      }
      case 'sample.load':
        return ok(this.sampleLoad(str(p.name) || 'storydesk-sample'));
      case 'fountain.import': {
        const project = this.requireActive();
        const episodeId = str(p.episodeId);
        const episode = project.episodes.find((e) => e.id === episodeId);
        if (!episode) throw new ApiError('params', `找不到集 ${episodeId || '(空)'}`);
        const text = str(p.text);
        if (!text.trim()) throw new ApiError('params', '缺少 Fountain 文本（text）');
        const scenes = parseFountain(text);
        const afterSceneId = p.afterSceneId === undefined ? undefined : p.afterSceneId === null ? null : str(p.afterSceneId) || null;
        const ops = fountainOps(episodeId, scenes, afterSceneId);
        if (p.apply === true) {
          const saved = this.store.commit(ops, { remap: true });
          return ok({ ops, project: saved.project, path: saved.path, changes: saved.changes });
        }
        return ok({ ops });
      }
      case 'web.url':
        return ok({ url: this.webUrlValue });
      case 'skills.list':
        return ok({ skills: SKILLS });
      default:
        throw new ApiError('params', `未知方法：${method}`);
    }
  }

  // -------------------------------------------------------------------------
  // Shared helpers
  // -------------------------------------------------------------------------

  /** Relative paths are interpreted against the workspace; absolute paths pass through. */
  resolvePath(value: string): string | null {
    const path = value.trim();
    if (!path) return null;
    return isAbsolutePath(path) ? resolve(path) : resolve(this.paths.workspace, path);
  }

  requirePath(value: unknown, what: string): string {
    const path = this.resolvePath(str(value));
    if (!path) throw new ApiError('params', `缺少${what}`);
    return path;
  }

  /** Folder of a user-picked path (accepts a folder or a project.json path). */
  requireProjectFolder(value: unknown): string {
    const path = this.requirePath(value, '工程路径（path）');
    return basename(path).toLowerCase() === 'project.json' ? dirname(path) : path;
  }

  requireActive(): Project {
    const project = this.store.activeProject;
    if (!project) throw new ApiError('no-project', '请先打开一个项目');
    return project;
  }

  requireProjectDir(): string {
    const dir = this.store.projectDir();
    if (!dir) throw new ApiError('no-project', '请先打开一个项目');
    return dir;
  }

  /** bootstrap.active: lastProject counts as active while its project.json is still readable. */
  private ensureLastProjectOpen(): string | null {
    if (this.store.activePath) return this.store.activePath;
    const last = this.configValue.lastProject?.trim();
    if (!last) return null;
    try {
      return this.store.open(last).path;
    } catch {
      return null;
    }
  }

  private importAssetPaths(paths: string[]): { assets: Asset[]; errors: { path: string; message: string }[] } {
    const dir = this.requireProjectDir();
    const assets: Asset[] = [];
    const errors: { path: string; message: string }[] = [];
    for (const path of paths) {
      const abs = this.resolvePath(path);
      if (!abs || !existsSync(abs)) {
        errors.push({ path, message: '文件不存在' });
        continue;
      }
      try {
        assets.push(storeFile(dir, abs, newId('asset')).asset);
      } catch (error) {
        errors.push({ path, message: errorMessage(error) });
      }
    }
    if (assets.length) this.store.addAssets(assets);
    return { assets, errors };
  }

  private providerFor(providerId: string): ProviderCfg {
    const provider = providerById(this.configValue, providerId || undefined);
    if (!provider) throw new ApiError('config', `找不到 AI 供应商「${providerId || this.configValue.ai.activeProviderId}」——先在设置里配置`);
    const local = provider.baseUrl.includes('127.0.0.1') || provider.baseUrl.includes('localhost');
    if (!provider.apiKey && !local) throw new ApiError('config', `供应商「${provider.label}」还没有填 API Key`);
    return provider;
  }

  /** ai.test keeps the contract's literal `{ ok, message, latencyMs, model }`: success is the normal
   *  envelope; failure carries the fields on the error envelope so both readers work. */
  private async aiTest(providerId: string): Promise<unknown> {
    const provider = this.providerFor(providerId);
    const result = await testProvider(provider);
    if (result.ok) return ok({ message: result.message, latencyMs: result.latencyMs, model: result.model });
    return fail('ai', result.message, { message: result.message, latencyMs: result.latencyMs, model: result.model });
  }

  private async aiRun(p: Record<string, unknown>): Promise<unknown> {
    const skill = skillById(str(p.skill));
    if (!skill) throw new ApiError('params', `未知技能「${str(p.skill)}」——可选：${SKILLS.map((s) => s.id).join('、')}`);
    const instruction = str(p.instruction);
    if (skill.needsInstruction && !instruction.trim()) {
      throw new ApiError('params', `技能「${skill.label}」需要在输入框里给出要求（instruction）`);
    }
    const project = this.requireActive();
    const target: { episodeId?: string; sceneId?: string } = {};
    if (str(p.sceneId)) target.sceneId = str(p.sceneId);
    else if (str(p.episodeId)) target.episodeId = str(p.episodeId);
    const provider = this.providerFor(str(p.providerId));
    const knowledge = skillKnowledge(this.paths.pluginRoot, skill.id);
    const { system, user } = buildSkillPrompt({ skill, project, custom: this.customValue, target, instruction, knowledge });
    let text: string;
    try {
      text = await chatCompletion(provider, [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ], { timeoutMs: 230_000 });
    } catch (error) {
      throw new ApiError('ai', errorMessage(error));
    }
    if (skill.output === 'report') {
      return ok({ result: { skill: skill.id, summary: firstContentLine(text), report: text, raw: text } });
    }
    const parsed = parseSkillOutput(text);
    if (!parsed) {
      if (skill.output === 'mixed') {
        // 场景医生 style: prose critique without JSON — surface it as a report so nothing is lost
        return ok({ result: { skill: skill.id, summary: firstContentLine(text), report: text, raw: text } });
      }
      throw new ApiError('ai', '模型没有返回可解析的操作 JSON（需要 {"summary":…,"ops":[…]}）', text);
    }
    const validation = validateSkillOps(project, parsed.ops, this.customValue);
    if (!validation.ok) throw new ApiError('ai', `模型输出的操作无法应用：${validation.error}`, text);
    return ok({ result: { skill: skill.id, summary: parsed.summary || skill.label, ops: parsed.ops, raw: text } });
  }

  private exportRun(p: Record<string, unknown>): unknown {
    const project = this.requireActive();
    const dir = this.requireProjectDir();
    const wanted = (Array.isArray(p.formats) ? p.formats : []).map((f) => str(f)).filter((f) => ['markdown', 'fountain', 'csv', 'xlsx', 'pipeline'].includes(f));
    if (!wanted.length) throw new ApiError('params', 'formats 至少要有一个：markdown、fountain、csv、xlsx、pipeline');
    const episodeId = str(p.episodeId) || undefined;
    const episode = episodeId ? project.episodes.find((e) => e.id === episodeId) : undefined;
    if (episodeId && !episode) throw new ApiError('params', `找不到集 ${episodeId}`);
    const episodes = episode ? [episode] : project.episodes;
    const scope = episode ? `ep${project.episodes.indexOf(episode) + 1}` : 'all';

    const outDir = join(dir, 'exports');
    mkdirSync(outDir, { recursive: true });
    const base = asciiSlug(project.title, 'storydesk');
    const epSuffix = episode ? `-ep${project.episodes.indexOf(episode) + 1}` : '';
    const assetPath = (assetId: string): string => {
      const asset = project.assets[assetId];
      return asset ? join(dir, asset.file) : '';
    };
    const files: ExportFile[] = [];
    const inline: { markdown?: string; csv?: string; fountain?: string } = {};

    const emit = (format: string, plainName: string, ext: string, content: string | Uint8Array): void => {
      const file = join(outDir, `${fileStamp()}_${base}-${scope}_${plainName}.${ext}`);
      if (typeof content === 'string') writeFileSync(file, content, 'utf8');
      else writeFileSync(file, content);
      files.push({ format, path: displayPath(file), bytes: statSync(file).size, name: plainName });
    };

    for (const format of wanted) {
      if (format === 'markdown') {
        const md = toScriptMarkdown(project, episodes, this.customValue.blockTypes);
        emit('markdown', `script${epSuffix}`, 'md', md);
        inline.markdown = md;
      } else if (format === 'fountain') {
        const text = episodes.map((e) => toFountain(project, e, this.customValue.blockTypes)).join('\n\n');
        emit('fountain', `script${epSuffix}`, 'fountain', text);
        inline.fountain = text;
      } else if (format === 'csv') {
        const csv = toStoryboardCsv(project, episodes);
        emit('csv', `storyboard${epSuffix}`, 'csv', csv);
        inline.csv = csv;
      } else if (format === 'xlsx') {
        emit('xlsx', `storyboard${epSuffix}`, 'xlsx', toStoryboardXlsx(project, episodes, this.customValue.columns, this.customValue.blockTypes));
      } else if (format === 'pipeline') {
        const pipeline = toPipeline(project, episodes, this.customValue.blockTypes, assetPath, { promptTemplates: this.customValue.promptTemplates });
        emit('pipeline', `pipeline${epSuffix}`, 'json', JSON.stringify(pipeline, null, 2));
      }
    }
    return ok({ files, inline });
  }

  /** Load the built-in sample project into its own folder (overwriting an old copy in place). */
  private sampleLoad(name: string): { project: Project; path: string } {
    const root = this.projectsRoot();
    mkdirSync(root, { recursive: true });
    const folder = join(root, asciiSlug(name, 'storydesk-sample'));
    const file = join(folder, 'project.json');
    const sample = createSampleProject();
    if (existsSync(file)) {
      let previousRevision = 0;
      if (this.store.activePath && resolve(this.store.activePath) === resolve(file) && this.store.activeProject) {
        previousRevision = this.store.activeProject.revision;
      } else {
        try {
          const previous = JSON.parse(readFileSync(file, 'utf8')) as Project;
          if (typeof previous?.revision === 'number') previousRevision = previous.revision;
        } catch {
          previousRevision = 0;
        }
      }
      sample.revision = previousRevision + 1;
      sample.updatedAt = new Date().toISOString();
    }
    mkdirSync(folder, { recursive: true });
    this.store.setActive(normalizeProject(sample), file);
    return { project: this.store.activeProject!, path: this.store.activePath! };
  }

  // -------------------------------------------------------------------------
  // Overview (get_overview tool + overview.get RPC)
  // -------------------------------------------------------------------------

  overview(): Overview {
    const project = this.requireActive();
    const dir = this.requireProjectDir();
    const blockTypes = this.customValue.blockTypes;
    const refsWithPath = (ids: string[]): { id: string; label: string; path: string }[] =>
      ids
        .map((id) => project.assets[id])
        .filter((a): a is Asset => !!a)
        .map((a) => ({ id: a.id, label: a.label || a.name, path: join(dir, a.file) }));

    const scenesWithoutLocation: string[] = [];
    const unknownSpeakers: string[] = [];
    const scenesWithCastButNoShotRefs: string[] = [];
    const allScenes = project.episodes.flatMap((e) => e.scenes.map((id) => project.scenes[id]).filter((s): s is Scene => !!s));

    const episodes: OverviewEpisode[] = project.episodes.map((episode, index) => ({
      id: episode.id,
      index: index + 1,
      title: episode.title,
      synopsis: episode.synopsis,
      hook: episode.hook,
      totals: episodeTotals(project, episode, blockTypes),
      scenes: episode.scenes
        .map((sceneId) => project.scenes[sceneId])
        .filter((s): s is Scene => !!s)
        .map((scene) => {
          const no = sceneNumber(project, scene);
          const where = `${episode.title || `第 ${index + 1} 集`} 第 ${no} 场${scene.title ? `「${scene.title}」` : ''}`;
          const loc = locationName(project, scene);
          if (!scene.locationId) scenesWithoutLocation.push(`${where}${loc ? `（地点未入库：${loc}）` : '（无地点）'}`);
          for (const block of scene.blocks) {
            if (!block.speaker && block.speakerLabel && !unknownSpeakers.some((s) => s.startsWith(`${block.speakerLabel}（`))) {
              unknownSpeakers.push(`${block.speakerLabel}（${where}）`);
            }
          }
          const shots = shotsOf(project, scene);
          if (castOf(project, scene).length && shots.some((shot) => shot.refs.length === 0)) {
            scenesWithCastButNoShotRefs.push(`${where}（${shots.filter((shot) => shot.refs.length === 0).length} 镜缺参考）`);
          }
          return {
            id: scene.id,
            no,
            heading: [no ? `第 ${no} 场` : '', scene.setting, loc, scene.time].filter(Boolean).join(' · '),
            title: scene.title,
            setting: scene.setting,
            location: loc,
            time: scene.time,
            seconds: estimateSceneSeconds(project, scene, blockTypes),
            shots: shots.map((shot, i) => ({ id: shot.id, no: i + 1, duration: shot.duration })),
            cast: castOf(project, scene).map((id) => project.characters[id]?.name ?? id),
          };
        }),
    }));

    return {
      title: project.title,
      logline: project.logline,
      genre: project.genre,
      format: project.format,
      revision: project.revision,
      settings: project.settings,
      totals: totals(project, allScenes, blockTypes),
      episodes,
      characters: Object.values(project.characters).map((c) => ({
        id: c.id,
        name: c.name,
        aliases: c.aliases,
        look: c.look,
        wardrobe: c.wardrobe,
        voice: c.voice,
        refs: refsWithPath(c.refs),
      })),
      locations: Object.values(project.locations).map((l) => ({ id: l.id, name: l.name, look: l.look, mood: l.mood, refs: refsWithPath(l.refs) })),
      assets: Object.values(project.assets).map((a) => ({
        id: a.id,
        kind: a.kind,
        label: a.label || a.name,
        name: a.name,
        tags: a.tags,
        path: join(dir, a.file),
        text: a.text?.slice(0, 160),
      })),
      missing: {
        scenesWithoutLocation,
        unknownSpeakers,
        charactersWithoutRefs: Object.values(project.characters)
          .filter((c) => !c.refs.length)
          .map((c) => `${c.name}（${c.id}）`),
        scenesWithCastButNoShotRefs,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function sep(): string {
  return process.platform === 'win32' ? '\\' : '/';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function firstContentLine(text: string): string {
  return (
    text
      .split('\n')
      .map((l) => l.replace(/^[#>\-*`\s]+/, '').trim())
      .find((l) => l.length > 0)
      ?.slice(0, 80) ?? ''
  );
}

function fileStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
