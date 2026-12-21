// MCP transport: the panel resource + the model-visible tools, all thin wrappers over api.ts.
// stdout carries JSON-RPC only — everything human-readable goes to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { OpError } from '../core/ops';
import { SKILLS } from '../core/skills';
import type { Episode, Project, Scene } from '../core/types';
import { durationLabel } from '../core/selectors';
import { ApiError, StoryDeskApp } from './api';
import type { SelectedShotAssetSummary, SelectionSnapshot } from './api';
import { toScriptMarkdownWithIds } from '../core/markdown';
import { readPanel, VERSION } from './env';
import { errorEnvelope } from './web';

const PANEL_URI = 'ui://storydesk/panel.html';

const UI_META = { ui: { resourceUri: PANEL_URI, surface: 'storydesk', visibility: ['model'] } };
const APP_ONLY_META = { ui: { resourceUri: PANEL_URI, surface: 'storydesk', visibility: ['app'] } };

type ToolResult = CallToolResult;

function done(structured: Record<string, unknown>, text: string): ToolResult {
  return { content: [{ type: 'text', text }], structuredContent: structured };
}

function toolError(error: unknown): ToolResult {
  if (error instanceof ApiError) {
    const structured: Record<string, unknown> = { ok: false, error: { code: error.code, message: error.message, ...(error.detail ? { detail: error.detail } : {}) } };
    return { content: [{ type: 'text', text: `${error.message}${error.detail ? `\n\n模型原始输出：\n${error.detail.slice(0, 1200)}` : ''}` }], structuredContent: structured, isError: true };
  }
  if (error instanceof OpError) {
    return { content: [{ type: 'text', text: error.message }], structuredContent: { ok: false, error: { code: 'ops', message: error.message } }, isError: true };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text', text: `出错了：${message}` }], structuredContent: { ok: false, error: { code: 'internal', message } }, isError: true };
}

function requireProject(app: StoryDeskApp): Project {
  // another session may have written since we last touched the file: always read the newest copy
  app.store.refreshIfStale();
  const project = app.store.activeProject;
  if (!project) throw new ApiError('no-project', '请先打开一个项目（open_board）；还没有工程时，请让用户在面板里点「新建工程」');
  return project;
}

function episodeAt(app: StoryDeskApp, index: unknown): Episode | undefined {
  if (index === undefined || index === null) return undefined;
  const project = requireProject(app);
  const episode = project.episodes[Number(index) - 1];
  if (!episode) throw new ApiError('params', `第 ${index} 集不存在（当前共 ${project.episodes.length} 集）`);
  return episode;
}

function sceneAt(app: StoryDeskApp, episode: Episode | undefined, sceneNo: unknown): Scene | undefined {
  if (sceneNo === undefined || sceneNo === null) return undefined;
  const project = requireProject(app);
  const ep = episode ?? project.episodes[0];
  if (!ep) throw new ApiError('params', '项目里没有任何集');
  const scene = project.scenes[ep.scenes[Number(sceneNo) - 1]];
  if (!scene) throw new ApiError('params', `「${ep.title}」第 ${sceneNo} 场不存在（当前共 ${ep.scenes.length} 场）`);
  return scene;
}

function selectedShotText(s: SelectionSnapshot): string {
  if (s.selected && s.project && s.episode && s.scene && s.shot) {
    const frameText = (f: SelectedShotAssetSummary | null) => {
      if (!f) return '没有';
      return `${f.label ?? '未命名'}${f.available === false ? '（素材文件缺失）' : ''}`;
    };
    const shot = s.shot;
    const rev = s.changedSinceSelected ? `；选中时是第 ${s.selection?.selectedRevision} 版，之后工程有改动` : '';
    return [
      `当前选中的是《${s.project.title}》第 ${s.episode.index} 集「${s.episode.title}」第 ${s.scene.no} 场${s.scene.title ? `「${s.scene.title}」` : ''}的镜头 ${shot.displayNo}（shotId: ${shot.id}；第 ${s.project.revision} 版${rev}）。`,
      `首帧：${frameText(shot.firstFrame)}；尾帧：${frameText(shot.lastFrame)}；状态：${shot.statusLabel}；时长 ${shot.duration} 秒；景别 ${shot.size || '—'}；运镜 ${shot.movement || '—'}；机位 ${shot.angle || '—'}。`,
      `画面：${shot.visual || '（空）'}`,
      `台词：${shot.dialogue || '（空）'}`,
      `已选版本摘要：${s.selectedVersion?.note ?? '以镜头字段为准'}（状态 ${s.selectedVersion?.statusLabel ?? shot.statusLabel}，首帧 ${frameText(shot.firstFrame)}，可用选版 0 个）`,
      `（只读读取；没有修改剧本或工程。镜号会随重排变化，后续操作请用 shotId ${shot.id}。）`,
    ].join('\n');
  }
  if (s.ambiguous && s.candidates?.length) {
    return `${s.message}\n候选：${s.candidates.map((c) => `${c.displayNo}（${c.sceneTitle || '未命名场'}，视图 ${c.viewId}，shotId ${c.shotId}）`).join('；')}`;
  }
  return s.message;
}

/** Register the panel resource and every tool on a fresh McpServer; then connect stdio. */
export async function startMcp(app: StoryDeskApp): Promise<void> {
  const server = new McpServer({ name: 'storydesk', version: VERSION }, {
    capabilities: { resources: {}, tools: { listChanged: false } },
    instructions: 'StoryDesk 剧本分镜台：用 open_board 打开分镜工作台（不能新建工程），用 read_script / edit_script 读写剧本，用户问「我选的哪镜」「这一镜」等当前选中镜头时先用只读工具 get_selected_shot（不要从剧本猜，也不要把它当修改工具），用 run_skill 调用 AI 技能，大改动前先 snapshot。',
  });

  server.registerResource(
    'panel',
    PANEL_URI,
    { description: '剧本分镜台面板（自包含 HTML）', mimeType: 'text/html;profile=mcp-app', title: '剧本分镜台' },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/html;profile=mcp-app', text: readPanel(app.paths.pluginRoot) }],
    }),
  );

  const commitTool = (name: string, description: string) =>
    server.registerTool(name, {
      description,
      inputSchema: { ops: z.array(z.record(z.string(), z.unknown())).describe('操作列表（op 对象数组），词汇表见 storydesk 技能 SKILL.md 的「操作（op）词汇表」一节') },
      _meta: UI_META,
    }, async ({ ops }) => {
      try {
        const saved = app.store.commit(ops, { remap: true });
        const renamed = Object.entries(saved.ids ?? {});
        const split = Object.entries(saved.splits ?? {});
        return done(
          {
            ok: true,
            changes: saved.changes,
            revision: saved.project.revision,
            path: saved.path,
            ...(saved.warnings.length ? { warnings: saved.warnings } : {}),
            ...(renamed.length || split.length ? { ids: { ...saved.ids, ...saved.splits } } : {}),
          },
          `已应用 ${saved.changes.length} 个操作：${saved.changes.slice(0, 4).join('；')}${saved.changes.length > 4 ? '…' : ''}（第 ${saved.project.revision} 版，分镜台面板已自动刷新）` +
            (renamed.length ? `。你起的 id 已规范化：${renamed.slice(0, 8).map(([invented, real]) => `${invented} → ${real}`).join('，')}${renamed.length > 8 ? '…' : ''}（两种写法之后都能用）` : '') +
            (split.length ? `。后半段镜头 id：${split.slice(0, 8).map(([, second]) => second).join('、')}（ids 映射里也有）` : '') +
            (saved.warnings.length ? `。${saved.warnings.join('；')}` : ''),
        );
      } catch (error) {
        return toolError(error);
      }
    });

  server.registerTool('open_board', {
    description: '打开剧本分镜台画板并返回项目总览；只能打开已存在的工程，不能新建。',
    inputSchema: {
      path: z.string().optional().describe('project.json 或其文件夹的路径；缺省时沿用当前打开的工程'),
      episodeIndex: z.number().int().min(1).optional().describe('要聚焦的集（1 起）'),
    },
    _meta: { ...UI_META, 'openai/ui': { preferredDisplayMode: 'fullscreen' } },
  }, async ({ path, episodeIndex }) => {
    try {
      if (path) app.store.open(path);
      else if (!app.store.activePath) {
        const last = app.config.lastProject;
        if (last) app.store.open(last);
      }
      const project = requireProject(app);
      const overview = app.overview();
      return done(
        { ok: true, path: app.store.activePath, revision: project.revision, overview, episodeIndex: episodeIndex ?? 1 },
        `已打开《${project.title}》：${overview.episodes.length} 集 / ${overview.totals.scenes} 场 / ${overview.totals.shots} 镜，约 ${durationLabel(overview.totals.seconds)}。分镜台面板已打开。`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('get_overview', {
    description: '获取当前工程总览：集/场/镜头、人物、地点、素材与缺失项清单。',
    inputSchema: {},
    _meta: UI_META,
  }, async () => {
    try {
      const overview = app.overview();
      const missing = overview.missing;
      const problems = [
        ...missing.scenesWithoutLocation.slice(0, 3),
        ...missing.charactersWithoutRefs.slice(0, 3),
        ...missing.unknownSpeakers.slice(0, 3),
      ];
      return done(
        { ok: true, overview, path: app.store.activePath },
        `《${overview.title}》：${overview.episodes.length} 集 / ${overview.totals.scenes} 场 / ${overview.totals.shots} 镜，约 ${durationLabel(overview.totals.seconds)}；人物 ${overview.characters.length}，地点 ${overview.locations.length}，素材 ${overview.assets.length}。${problems.length ? `待补：${problems.join('、')}` : '没有明显缺口。'}`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('get_selected_shot', {
    description:
      '只读读取用户在剧本分镜台画布上当前选中的那一个镜头（「这一镜」）：返回工程、集、场、镜头 ID、显示镜号（如 1-2）、当前工程修订号、必要字段、首帧/尾帧摘要和已选版本摘要。用户问「我选的哪镜」「这一镜有首帧吗」等指代画布当前选择的问题时，先调用本工具；不要从剧本、最近改动或镜号猜测，也不要把「能读剧本」当成「能读到选中镜头」。本工具不修改剧本和工程。返回 selected:false 时请提醒用户先在分镜卡里点选一镜；ambiguous:true 时请让用户明确要哪一个。',
    inputSchema: {
      viewId: z.string().optional().describe('仅当上次返回 ambiguous:true 且用户已明确指定某个视图时才传；平时不要传，默认读取唯一的选中镜头'),
    },
    _meta: UI_META,
  }, async ({ viewId }) => {
    try {
      const snapshot = app.selectionSnapshot(viewId ? { viewId } : {});
      return done(snapshot as unknown as Record<string, unknown>, selectedShotText(snapshot));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('read_script', {
    description: '读取剧本（可读 Markdown，块与场景带 id 注释，便于后续编辑定位）。',
    inputSchema: {
      episodeIndex: z.number().int().min(1).optional().describe('只读这一集（1 起）；缺省读全部'),
      sceneNo: z.number().int().min(1).optional().describe('只读该集的第几场；需配合 episodeIndex'),
    },
    _meta: UI_META,
  }, async ({ episodeIndex, sceneNo }) => {
    try {
      const project = requireProject(app);
      const episode = episodeAt(app, episodeIndex);
      const scene = sceneAt(app, episode, sceneNo);
      const episodes = scene && episode
        ? [{ ...episode, scenes: [scene.id] }]
        : episode
          ? [episode]
          : project.episodes;
      const markdown = toScriptMarkdownWithIds(project, episodes as Episode[], app.custom.blockTypes);
      return done(
        { ok: true, markdown, path: app.store.activePath },
        markdown.length > 1500 ? `${markdown.slice(0, 1500)}…（完整内容在 structuredContent.markdown）` : markdown,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  commitTool('edit_script', '对剧本执行一组操作（积木块/场景/集的增删改移），操作会被校验并立即保存。');
  commitTool('edit_storyboard', '对分镜执行一组操作（镜头增删改移、拆分、改状态），操作会被校验并立即保存。');
  commitTool('edit_bible', '维护设定库（人物/地点增改删），操作会被校验并立即保存。');

  server.registerTool('import_assets', {
    description: '把本机文件（图片/视频/音频/文本）导入当前工程的素材库。',
    inputSchema: { paths: z.array(z.string().min(1)).min(1).describe('文件的绝对路径（或相对工作区）') },
    _meta: UI_META,
  }, async ({ paths }) => {
    try {
      const result = (await app.handle('assets.importPaths', { paths })) as { ok: true; assets: unknown[]; errors: { path: string; message: string }[] };
      const lines = [`已导入 ${result.assets.length} 个素材。`];
      if (result.errors.length) lines.push(`失败 ${result.errors.length} 个：${result.errors.map((e) => `${e.path}（${e.message}）`).join('、')}`);
      return done(result as unknown as Record<string, unknown>, lines.join(' '));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('run_skill', {
    description: '运行内置 AI 技能（normalize/architect/short_drama/scene_doctor/breakdown/prompt_writer/bible/budget/mv_mapper/audit/clip_review/pack）。',
    inputSchema: {
      skill: z.string().min(1).describe(`技能 id：${SKILLS.map((s) => s.id).join(' / ')}`),
      instruction: z.string().optional().describe('给技能的要求/素材文本（normalize、mv_mapper、clip_review 必填）'),
      episodeIndex: z.number().int().min(1).optional().describe('目标集（1 起），缺省第一集'),
      sceneNo: z.number().int().min(1).optional().describe('目标场（集内序号，1 起）；场景级技能（scene_doctor / breakdown / prompt_writer / clip_review）必须带上，不带会退回整集'),
      apply: z.boolean().optional().describe('把返回的操作应用到工程（默认只生成不应用）'),
    },
    _meta: UI_META,
  }, async ({ skill, instruction, episodeIndex, sceneNo, apply }) => {
    try {
      const episode = episodeAt(app, episodeIndex);
      const scene = sceneAt(app, episode, sceneNo);
      const envelope = (await app.handle('ai.run', {
        skill,
        instruction,
        episodeId: episode?.id,
        sceneId: scene?.id,
      })) as { ok: true; result: { skill: string; summary: string; ops?: unknown[]; report?: string; raw?: string } };
      const result = envelope.result;
      let applied: { changes: string[]; revision: number; warnings?: string[]; splits?: Record<string, string> } | undefined;
      if (apply === true && result.ops?.length) {
        const saved = app.store.commit(result.ops, { remap: true });
        applied = { changes: saved.changes, revision: saved.project.revision, ...(saved.warnings.length ? { warnings: saved.warnings } : {}), ...(saved.splits ? { splits: saved.splits } : {}) };
      }
      const parts: string[] = [result.summary || `技能 ${result.skill} 完成`];
      if (applied) {
        parts.push(`已应用 ${applied.changes.length} 个操作（第 ${applied.revision} 版，面板已刷新）`);
        if (applied.splits) parts.push(`后半段镜头 id：${Object.values(applied.splits).join('、')}`);
        if (applied.warnings?.length) parts.push(applied.warnings.join('；'));
      } else if (result.ops?.length) parts.push(`生成了 ${result.ops.length} 个操作（未应用；用 apply: true 或在面板里确认）`);
      if (result.report) parts.push(`报告已生成（${result.report.length} 字，全文在 structuredContent.report）`);
      return done({ ...envelope, applied }, parts.join('。'));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('check_script', {
    description: '检查剧本（lint）：缺钩子、超时长镜头、未入库人物/地点等问题清单。',
    inputSchema: { episodeIndex: z.number().int().min(1).optional().describe('只检查这一集（1 起）') },
    _meta: UI_META,
  }, async ({ episodeIndex }) => {
    try {
      requireProject(app); // keeps the no-open-project guard; lint below needs an open project
      const episode = episodeAt(app, episodeIndex);
      const envelope = (await app.handle('lint.run', { episodeId: episode?.id })) as { ok: true; issues: { severity: string; message: string }[] };
      const errors = envelope.issues.filter((i) => i.severity === 'error').length;
      const warnings = envelope.issues.filter((i) => i.severity === 'warning').length;
      const head = envelope.issues.slice(0, 5).map((i) => `· ${i.message}`);
      return done(
        envelope as unknown as Record<string, unknown>,
        `发现 ${envelope.issues.length} 个问题（错误 ${errors} / 警告 ${warnings}）。${head.length ? `\n${head.join('\n')}` : '剧本很干净。'}`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('export_project', {
    description: '导出 markdown / fountain / csv / xlsx / pipeline 到工程 exports/ 目录。',
    inputSchema: {
      formats: z.array(z.enum(['markdown', 'fountain', 'csv', 'xlsx', 'pipeline'])).min(1).describe('导出格式列表'),
      episodeIndex: z.number().int().min(1).optional().describe('只导出这一集（1 起）'),
    },
    _meta: UI_META,
  }, async ({ formats, episodeIndex }) => {
    try {
      const episode = episodeAt(app, episodeIndex);
      const envelope = (await app.handle('export.run', { formats, episodeId: episode?.id })) as {
        ok: true;
        files: { name: string; bytes: number; path: string }[];
      };
      const lines = envelope.files.map((f) => `· ${f.name}（${(f.bytes / 1024).toFixed(1)} KB）→ ${f.path}`);
      return done(envelope as unknown as Record<string, unknown>, `已导出 ${envelope.files.length} 个文件：\n${lines.join('\n')}`);
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('snapshot', {
    description: '给当前工程拍一个快照（可回滚）。',
    inputSchema: { note: z.string().optional().describe('快照备注') },
    _meta: UI_META,
  }, async ({ note }) => {
    try {
      const envelope = (await app.handle('snapshot.create', { note })) as { ok: true; snapshot: { id: string; note: string } };
      return done(envelope as unknown as Record<string, unknown>, `已创建快照 ${envelope.snapshot.id}${envelope.snapshot.note ? `（${envelope.snapshot.note}）` : ''}。`);
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('restore_snapshot', {
    description: '回滚到某个快照。',
    inputSchema: { id: z.string().min(1).describe('快照 id（来自 list_snapshots）') },
    _meta: UI_META,
  }, async ({ id }) => {
    try {
      const envelope = (await app.handle('snapshot.restore', { id })) as { ok: true; project: Project; path: string };
      return done(
        { ok: true, project: envelope.project, path: envelope.path },
        `已回滚到快照 ${id}，当前第 ${envelope.project.revision} 版，面板已刷新。`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('list_snapshots', {
    description: '列出当前工程的快照（新的在前）。',
    inputSchema: {},
    _meta: UI_META,
  }, async () => {
    try {
      const envelope = (await app.handle('snapshot.list', {})) as { ok: true; snapshots: { id: string; note: string; savedAt: string }[] };
      const lines = envelope.snapshots.slice(0, 10).map((s) => `· ${s.id}${s.note ? `（${s.note}）` : ''} ${s.savedAt}`);
      return done(envelope as unknown as Record<string, unknown>, `共 ${envelope.snapshots.length} 个快照${lines.length ? `：\n${lines.join('\n')}` : ''}`);
    } catch (error) {
      return toolError(error);
    }
  });

  // The panel's private RPC channel — hidden from the model.
  server.registerTool('storydesk_app', {
    description: 'StoryDesk 面板专用 RPC 通道（模型请勿直接调用）。',
    inputSchema: {
      method: z.string().min(1).describe('RPC 方法名，如 bootstrap / project.commit / assets.read'),
      params: z.record(z.string(), z.unknown()).optional().describe('RPC 参数'),
    },
    _meta: APP_ONLY_META,
  }, async ({ method, params }) => {
    let envelope: unknown;
    try {
      envelope = await app.handle(method, params ?? {});
    } catch (error) {
      envelope = errorEnvelope(error);
    }
    const text = JSON.stringify(envelope);
    return { content: [{ type: 'text', text }], structuredContent: envelope as Record<string, unknown> };
  });

  await server.connect(new StdioServerTransport());
  log(`storydesk server ${VERSION} ready (mcp)`);
}

export function log(message: string): void {
  process.stderr.write(`[storydesk] ${message}\n`);
}
