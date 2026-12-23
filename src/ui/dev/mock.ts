// In-memory fake server for development and screenshot tests (?mock=1). Mirrors the RPC contract of
// src/server/api.ts closely enough to exercise the UI without Node running. Not shipped behaviour.
import { createProject, defaultCustom } from '../../core/defaults';
import { applyOps } from '../../core/ops';
import { createSampleProject } from '../../core/sample';
import { composeShotPrompt } from '../../core/prompts';
import { applyProposalChanges, formatProposalValue, proposalPreview, proposalValueEquals, proposalValueOf } from '../../core/proposals';
import type { ProposalChange, ProposalDraftView, ProposalFrameSummary, ProposalView } from '../../core/proposals';
import { deriveLabel, deriveModelLabel, deriveSummary, diffRenderInputs, diffRenderInputsBetween, ENHANCE_KIND_LABEL, isActiveRenderStage, renderDeriveView, renderElapsedMs, renderInputView, RENDER_VERSION_COUNT, upscalerOption } from '../../core/render';
import { buildReviewPlan } from '../../core/review';
import type { RoughcutClipView, RoughcutExportResult, RoughcutIssue, RoughcutMissingView, RoughcutPlanView } from '../../core/roughcut';
import type { FrameCandidateView, FrameJobView } from '../../core/frameGen';
import { adjacentShots, episodeShotSequence, takeVersionOf, type TailFrameApplyResult, type TailFrameCandidateView } from '../../core/continuity';
import type { EnhanceKind, EnhancePrepareView, RenderDeriveStored, RenderDiffCurrent, RenderInputStored, RenderJobView, RenderPrepareView, RenderStage, RenderTakeView, UpscalerChoice } from '../../core/render';
import {
  buildShotPreflight,
  describeEffectiveModel,
  mergeLocalPrefs,
  normalizeLocalPrefs,
  preflightPurposeFor,
  resolvedAudioMode,
  simulateShotPreview,
  simulateSuggestedMp,
  VIDEO_MP_TIERS,
} from '../../core/shotPreflight';
import { buildRefPlan, refItemsOf, renderModeOf } from '../../core/refs';
import type { LocalPrefs, ShotPreflight, StudioShotPreview } from '../../core/shotPreflight';
import { buildStudioEnvReport, emptyEnvFacts } from '../../core/studioEnv';
import type { StudioEnvReport, StudioEnvState } from '../../core/studioEnv';
import { buildStudioInstallPlan, UPSTREAM_STUDIO } from '../../core/studioInstall';
import type { StudioInstallPlan, StudioInstallTargetCheck } from '../../core/studioInstall';
import { createMockModelSnapshot } from './mockModels';
import { MOCK_POSTER_BASE64, MOCK_POSTER_BYTES, MOCK_VIDEO_BASE64, MOCK_VIDEO_BYTES } from './mockMedia';
import type { MockModelPreset } from './mockModels';
import { buildDownloadChangeList, parseDownloadRequest } from '../../core/modelDownload';
import type { DownloadJob, DownloadPreview, DownloadSource } from '../../core/modelDownload';
import { buildModelPlan } from '../../core/modelPlan';
import type { StudioSettings } from '../lib/types';
import type { Asset, AssetKind, Custom, Project } from '../../core/types';
import { unwrap } from '../lib/transport';
import type { Envelope, Transport } from '../lib/transport';
import type { Bootstrap, ProjectListItem } from '../lib/types';

const KIND_BY_EXT: Record<string, AssetKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', svg: 'image', mp4: 'video', mov: 'video', webm: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', md: 'text', txt: 'text', json: 'text', csv: 'text',
};

// A demo first-frame picture for the mock sample only (never written to a project on disk), so
// 「选已有首帧」 can be tried in the browser preview without importing a file first.
const DEMO_FRAME_ID = 'a_mock_frame';
const DEMO_CLIP_ID = 'a_mock_clip';
const DEMO_FRAME_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">' +
  '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1626"/><stop offset="1" stop-color="#1e3a5c"/></linearGradient>' +
  '<linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#10243d"/><stop offset="1" stop-color="#07111d"/></linearGradient>' +
  '<linearGradient id="beam" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".55"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></linearGradient></defs>' +
  '<rect width="1280" height="720" fill="url(#sky)"/>' +
  '<rect y="512" width="1280" height="208" fill="url(#sea)"/>' +
  '<polygon points="940,150 0,60 0,320 940,180" fill="url(#beam)"/>' +
  '<g fill="#0a111c" opacity=".85"><path d="M340 516l34-30 30 30z"/><rect x="338" y="512" width="74" height="14" rx="4"/></g>' +
  '<circle cx="390" cy="486" r="5" fill="#ffd166"/>' +
  '<g><rect x="894" y="212" width="92" height="300" fill="#e9edf2"/>' +
  '<path d="M894 252h92v42h-92zM894 336h92v42h-92zM894 420h92v42h-92z" fill="#c9484f"/>' +
  '<rect x="918" y="168" width="44" height="46" fill="#1d2735"/><rect x="924" y="176" width="32" height="28" fill="#ffd166"/>' +
  '<path d="M884 168h112l-56-46z" fill="#2b3849"/>' +
  '<rect x="878" y="508" width="124" height="16" rx="5" fill="#1c2836"/>' +
  '<rect x="938" y="284" width="9" height="9" fill="#ffe9a8"/></g>' +
  '<g stroke="#9fc3ee" stroke-width="2" opacity=".35"><path d="M120 40l-34 110M280 20l-34 110M480 70l-34 110M640 30l-34 110M820 60l-34 110M1040 20l-34 110M1180 80l-34 110M200 360l-34 110M560 380l-34 110M760 340l-34 110M1120 360l-34 110M420 540l-34 110M700 560l-34 110M1020 540l-34 110"/></g>' +
  '<g fill="#2f4d70" opacity=".6"><rect y="540" width="1280" height="3"/><rect y="590" width="1280" height="2"/><rect y="650" width="1280" height="3"/></g>' +
  '</svg>';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (data: Record<string, unknown> = {}): Envelope => ({ ok: true, ...data });
const bad = (code: string, message: string): Envelope => ({ ok: false, error: { code, message } });

/** Dev-only mirror of the server's in-memory selection, read by browser e2e checks. */
export interface MockSelectionStore {
  current: { viewId: string; kind: string; episodeId: string; sceneId: string; shotId: string; seq: number; selectedAt: string } | null;
  sets: number;
  clears: number;
  pings: number;
  rejected: number;
}

/** Dev-only mirror of the mock's in-memory proposals, read by browser e2e checks. */
export interface MockProposalStore {
  pending: number;
  drafts: number;
  dismissed: number;
  acceptedOnce: number;
  acceptedWrite: number;
  lastProposalId: string | null;
  lastAcceptedScope: 'once' | 'write' | null;
}

interface MockProposalRec {
  id: string;
  shotId: string;
  episodeId: string;
  sceneId: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  createdAt: string;
}

interface MockDraftRec {
  id: string;
  proposalId: string;
  viewId: string;
  shotId: string;
  episodeId: string;
  sceneId: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  acceptedAt: string;
}

/** Dev-only mirror of the mock's simulated install/connection state, read by browser e2e checks. */
export interface MockInstallStore {
  installedDirs: string[];
  studio: StudioSettings;
  installCalls: number;
  failedCalls: number;
}

/** Dev-only mirror of the round 07/08 model plan + download preview state, read by browser e2e checks. */
export interface MockModelStore {
  installedPreset: MockModelPreset;
  presetCalls: number;
  /** confirmed downloads handed to the simulated Studio (only after 确认) */
  downloadCalls: number;
  /** simulated Studio preference writes (only when the chosen source differs and was confirmed) */
  settingsWrites: number;
  previewCalls: number;
  /** stays 0: the page has no global stop button and never calls Studio's cancel endpoint */
  cancelCalls: number;
  lastDownloadRequest: { modelIds: string[]; source: string } | null;
  jobStatus: string | null;
  downloadSource: string;
}

/** Dev-only mirror of the round 09 local prefs + preflight state, read by browser e2e checks. */
export interface MockPrefsStore {
  preflightCalls: number;
  prefsSaves: number;
  /** stays 0: preflight never submits generation */
  generateCalls: number;
  lastPrefs: LocalPrefs;
  lastPreflightShot: string | null;
}

const MOCK_PREFS_KEY = 'storydesk:mock-prefs:v1';

const MOCK_MODEL_MODEL_DIR = 'D:\\Tela\\models';

const MOCK_ENV_STATES: StudioEnvState[] = ['connected', 'installed-not-running', 'not-found', 'port-conflict', 'incompatible'];

const MOCK_DATA_DIR = 'C:\\Users\\LEGION\\.zcode\\storydesk';
const MOCK_DEFAULT_TARGET = `${MOCK_DATA_DIR}\\studio\\TelaStudio-${UPSTREAM_STUDIO.version}`;

/** Simulated environment reports for the 环境与模型 page preview (?mock=1). Same shape as the server. */
function mockEnvReport(
  state: StudioEnvState,
  studio: StudioSettings,
  modelPreset: MockModelPreset = 'fresh',
  downloadedIds: string[] = [],
  downloadSource: DownloadSource = 'auto',
): StudioEnvReport {
  const baseUrl = studio.baseUrl;
  const installedDir = studio.installDir || 'D:\\Apps\\TelaStudio';
  const local = {
    ...emptyEnvFacts(),
    gpu: 'NVIDIA GeForce RTX 4070 SUPER（示例）',
    vramTotalGb: 12,
    vramFreeGb: 10.4,
    ramTotalGb: 32,
    driver: '566.36',
    cuda: '12.8',
    cudaOk: true,
    ffmpeg: 'v7.1',
    ffmpegOk: true,
  };
  const log = ['模拟环境：不读取本机、不联网、不启动任何程序'];
  switch (state) {
    case 'connected':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        version: '0.5.0',
        compatible: true,
        facts: { ...local, studioVersion: '0.5.0', engineVersion: '0.5.21', modelDir: 'D:\\Tela\\models', diskFreeGb: 48, diskPath: 'D:\\Tela\\models' },
        models: createMockModelSnapshot({ installedPreset: modelPreset, modelsDir: studio.modelDir || MOCK_MODEL_MODEL_DIR, downloadedIds, downloadSource }),
        log: [
          ...log,
          `GET ${baseUrl}/api/status → 200 JSON（模拟）`,
          'Studio 响应正常：version=0.5.0',
          '已核对版本范围：0.5.x',
          '模型目录：共 40 项（模拟），模型方案只读估算',
        ],
      });
    case 'installed-not-running':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        installDir: installedDir,
        facts: { ...local, modelDir: 'D:\\Tela\\models', diskFreeGb: 48, diskPath: 'D:\\Tela\\models' },
        log: [...log, `GET ${baseUrl}/api/status → 连接被拒绝（端口没有服务在监听）`, `发现 Studio 安装目录：${installedDir}`],
      });
    case 'port-conflict':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        facts: { ...local, ffmpeg: null, ffmpegOk: false },
        log: [...log, `GET ${baseUrl}/api/status → HTTP 200，但不是 Tela Studio（可能是其他程序占用了这个端口）`, '没有结束、重启或改动任何进程'],
      });
    case 'incompatible':
      return buildStudioEnvReport({
        state,
        baseUrl,
        simulated: true,
        version: '0.4.9',
        compatible: false,
        facts: { ...local, studioVersion: '0.4.9', engineVersion: '0.4.2', modelDir: 'D:\\Tela\\models', diskFreeGb: 48, diskPath: 'D:\\Tela\\models' },
        log: [...log, `GET ${baseUrl}/api/status → 200 JSON（模拟）`, 'Studio 响应正常：version=0.4.9', '版本 0.4.9 不在已核对范围 0.5.x 内；只展示诊断，不继续使用其接口'],
      });
    default:
      return buildStudioEnvReport({
        state: 'not-found',
        baseUrl,
        simulated: true,
        facts: { ...local, ffmpeg: null, ffmpegOk: false },
        log: [...log, `GET ${baseUrl}/api/status → 连接被拒绝（端口没有服务在监听）`, '没有找到 Tela Studio 安装目录（已检查配置路径与常见位置）'],
      });
  }
}

export function createMockTransport(opts: { noAi?: boolean; envState?: string; models?: string; mediaFail?: boolean } = {}): Transport {
  const blobs = new Map<string, string>();
  const withDemoFrame = (p: Project): Project => {
    p.assets[DEMO_FRAME_ID] = {
      id: DEMO_FRAME_ID,
      file: 'assets/a_mock_frame-demo-frame.svg',
      name: 'storydesk_frame_1280x720.svg',
      kind: 'image',
      label: '雨夜灯塔 · 示例首帧',
      tags: ['示例'],
      bytes: DEMO_FRAME_SVG.length,
      width: 1280,
      height: 720,
    };
    blobs.set(DEMO_FRAME_ID, `data:image/svg+xml;base64,${btoa(DEMO_FRAME_SVG)}`);
    // round 10: a real tiny MP4 so click-to-play / seek / poster states can be tried without a server
    p.assets[DEMO_CLIP_ID] = {
      id: DEMO_CLIP_ID,
      file: 'assets/a_mock_clip-demo.mp4',
      name: 'demo_clip.mp4',
      kind: 'video',
      label: '示例短片（可试播）',
      tags: ['示例'],
      bytes: MOCK_VIDEO_BYTES,
      duration: 1.5,
    };
    blobs.set(DEMO_CLIP_ID, `data:video/mp4;base64,${MOCK_VIDEO_BASE64}`);
    // 1-1 already has a first frame; 1-2 stays empty so 「选已有首帧」 can be tried on it
    const ep = p.episodes[0];
    const firstScene = ep ? p.scenes[ep.scenes[0]] : undefined;
    const firstShot = firstScene ? p.shots[firstScene.shots[0]] : undefined;
    if (firstShot) firstShot.firstFrame = DEMO_FRAME_ID;
    return p;
  };
  let project: Project = withDemoFrame(createSampleProject());
  let path = 'E:\\small model\\storydesk\\sample';
  let custom: Custom = defaultCustom();
  const uploads = new Map<string, { name: string; chunks: string[] }>();
  let snapshots: { id: string; note: string; savedAt: string; project: Project; takes?: unknown[] }[] = [];
  // the same four seeds the server starts from (src/server/config.ts), so the 「AI 服务」 list looks real
  let providers: { id: string; label: string; baseUrl: string; model: string; apiKey: string; kind: 'openai-compatible' }[] = [
    { id: 'glm', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6', apiKey: opts.noAi ? '' : 'mock-key', kind: 'openai-compatible' },
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '', kind: 'openai-compatible' },
    { id: 'ollama', label: 'Ollama（本机）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3', apiKey: '', kind: 'openai-compatible' },
    { id: 'custom', label: '自定义', baseUrl: '', model: '', apiKey: '', kind: 'openai-compatible' },
  ];
  let activeProviderId: string | null = opts.noAi ? null : 'glm';
  let envState: StudioEnvState = MOCK_ENV_STATES.includes(opts.envState as StudioEnvState) ? (opts.envState as StudioEnvState) : 'connected';
  let studioCfg: StudioSettings = { baseUrl: 'http://127.0.0.1:17860', installDir: '', modelDir: 'D:\\Tela\\models' };
  let modelPreset: MockModelPreset = opts.models === 'video' || opts.models === 'core-vaes' ? opts.models : 'fresh';
  let mockDownloadSource: DownloadSource = 'auto';
  // round 09: local prefs live on "this machine" (mock: localStorage) — never inside the project
  const readMockPrefs = (): LocalPrefs => {
    try {
      return normalizeLocalPrefs(JSON.parse(localStorage.getItem(MOCK_PREFS_KEY) ?? 'null'));
    } catch {
      return normalizeLocalPrefs(null);
    }
  };
  let mockPrefs: LocalPrefs = readMockPrefs();
  const prefsMirror: MockPrefsStore = {
    preflightCalls: 0,
    prefsSaves: 0,
    generateCalls: 0,
    lastPrefs: { ...mockPrefs },
    lastPreflightShot: null,
  };
  (globalThis as unknown as { __storydeskMockPrefs?: MockPrefsStore }).__storydeskMockPrefs = prefsMirror;
  const persistMockPrefs = (): void => {
    try {
      localStorage.setItem(MOCK_PREFS_KEY, JSON.stringify(mockPrefs));
    } catch {
      /* storage unavailable in some frames */
    }
    prefsMirror.lastPrefs = { ...mockPrefs };
  };
  // round 10: dev mirror + in-memory preview/grant bookkeeping for ?mock=1 media playback
  const mockPrepared = new Map<string, Set<string>>();
  const mockGrants = new Map<string, { assetId: string; variant: string }>();
  let mockGrantSeq = 0;
  const mediaMirror = {
    fail: opts.mediaFail === true,
    prepareCalls: 0,
    rebuildCalls: 0,
    grantCalls: 0,
    chunkReads: 0,
    lastPrepare: null as { assetId: string; kinds: string[]; rebuild: boolean } | null,
    lastGrant: null as { assetId: string; variant: string } | null,
  };
  (globalThis as unknown as { __storydeskMockMedia?: typeof mediaMirror }).__storydeskMockMedia = mediaMirror;
  const mockDownloadedIds = new Set<string>();
  let mockJob: DownloadJob | null = null;
  let mockDownloadTimer: ReturnType<typeof setInterval> | null = null;
  const modelMirror: MockModelStore = {
    installedPreset: modelPreset,
    presetCalls: 0,
    downloadCalls: 0,
    settingsWrites: 0,
    previewCalls: 0,
    cancelCalls: 0,
    lastDownloadRequest: null,
    jobStatus: null,
    downloadSource: mockDownloadSource,
  };
  (globalThis as unknown as { __storydeskMockModels?: MockModelStore }).__storydeskMockModels = modelMirror;

  const resetMockDownload = (resetCounts: boolean): void => {
    if (mockDownloadTimer) {
      clearInterval(mockDownloadTimer);
      mockDownloadTimer = null;
    }
    mockDownloadedIds.clear();
    mockDownloadSource = 'auto';
    mockJob = null;
    modelMirror.jobStatus = null;
    modelMirror.downloadSource = mockDownloadSource;
    modelMirror.lastDownloadRequest = null;
    if (resetCounts) {
      modelMirror.downloadCalls = 0;
      modelMirror.settingsWrites = 0;
      modelMirror.previewCalls = 0;
      modelMirror.cancelCalls = 0;
    }
  };
  const mockSnapshotNow = () =>
    createMockModelSnapshot({
      installedPreset: modelPreset,
      modelsDir: studioCfg.modelDir || MOCK_MODEL_MODEL_DIR,
      downloadedIds: [...mockDownloadedIds],
      downloadSource: mockDownloadSource,
    });
  const mockEnvNow = () => mockEnvReport(envState, studioCfg, modelPreset, [...mockDownloadedIds], mockDownloadSource);
  const finishMockJob = (job: DownloadJob, lastError: string | null): void => {
    if (mockDownloadTimer) {
      clearInterval(mockDownloadTimer);
      mockDownloadTimer = null;
    }
    const installed = job.items.filter((i) => i.state === 'installed').length;
    const all = job.items.length > 0 && installed === job.items.length;
    if (all) {
      job.status = 'done';
      job.error = null;
      job.progressText = `全部 ${job.items.length} 个文件已下载并校验通过`;
    } else {
      const missing = job.items.length - installed;
      job.status = installed > 0 ? 'partial' : 'failed';
      job.error = lastError ? `${lastError}（还缺 ${missing} 项）` : `还缺 ${missing} 项没有完成；可重新核对后只重试缺失项。`;
    }
    job.finishedAt = new Date().toISOString();
    job.lastSeenAt = job.finishedAt;
    modelMirror.jobStatus = job.status;
  };
  const buildMockPreview = (p: Record<string, unknown>): { preview?: DownloadPreview; error?: string } => {
    const parsed = parseDownloadRequest(p);
    if (!parsed.ok) return { error: parsed.error };
    if (envState !== 'connected') return { error: '连接不到可用的 Tela Studio（模拟）' };
    const snap = mockSnapshotNow();
    const plan = buildModelPlan({
      snapshot: snap,
      purposes: parsed.request.purposes,
      precision: parsed.request.precision,
      gpuIndex: parsed.request.gpuIndex,
      overrides: parsed.request.overrides,
    });
    const preview = buildDownloadChangeList({
      plan,
      snapshot: snap,
      facts: { cudaOk: true, ffmpegOk: true },
      source: parsed.request.source,
      baseUrl: studioCfg.baseUrl,
      simulated: true,
    });
    return { preview };
  };
  /** simulated folders created by the mock installer; the existing demo Studio stays separate */
  const mockInstalledDirs = new Map<string, string>();
  const installMirror: MockInstallStore = { installedDirs: [], studio: { ...studioCfg }, installCalls: 0, failedCalls: 0 };
  (globalThis as unknown as { __storydeskMockInstall?: MockInstallStore }).__storydeskMockInstall = installMirror;
  const syncInstallMirror = () => {
    installMirror.installedDirs = [...mockInstalledDirs.values()];
    installMirror.studio = { ...studioCfg };
  };
  let projectsRoot = 'E:\\small model\\storydesk';
  const projects = (): ProjectListItem[] => [
    { name: 'sample', path, title: project.title, updatedAt: project.updatedAt, revision: project.revision, episodes: project.episodes.length, scenes: Object.keys(project.scenes).length },
  ];
  /** the config the panel may see: no keys, only hasKey flags */
  const config = () => ({
    dataDir: MOCK_DATA_DIR,
    projectsRoot,
    workspace: 'E:\\small model',
    ai: {
      providers: providers.map(({ apiKey, ...rest }) => ({ ...rest, hasKey: !!apiKey })),
      activeProviderId,
    },
    studio: { ...studioCfg },
    lastProject: path,
  });

  const mockTargetCheck = (targetPath: string): StudioInstallTargetCheck => {
    const raw = targetPath.trim();
    if (!raw) return { path: '', status: 'invalid', message: '缺少目标目录。' };
    const norm = raw.replace(/\//g, '\\').replace(/\\+$/, '');
    if (!/^[a-zA-Z]:\\/.test(norm) || norm.split('\\').includes('..')) {
      return { path: norm, status: 'invalid', message: '请输入完整的目标目录路径（例如 D:\\Apps\\TelaStudio-0.5.7）。' };
    }
    const existingStudio = new Map<string, string>([['d:\\apps\\telastudio', 'D:\\Apps\\TelaStudio']]);
    for (const [k, v] of mockInstalledDirs) existingStudio.set(k, v);
    const key = norm.toLowerCase();
    for (const [k, v] of existingStudio) {
      if (key === k) {
        return { path: norm, status: 'existing-studio', message: '已有 Tela Studio 安装：不会覆盖，可以直接连接它并重新检测。', existingVersion: '0.5.0' };
      }
      if (key.startsWith(`${k}\\`)) {
        return { path: norm, status: 'inside-studio', message: `目标在已有 Studio 目录里面（${v}）：不会改动它，请换一个独立的新目录。` };
      }
    }
    if (new Set(['d:\\apps', 'c:\\windows', 'c:\\users']).has(key)) {
      return { path: norm, status: 'existing-nonempty', message: '目录已存在且不是空的（示例：3 项）：不会写入或覆盖，请换一个新的独立目录。' };
    }
    return { path: norm, status: 'new', message: '新目录：将创建为独立安装目录。' };
  };

  const mockInstallPlan = (targetDir?: string): StudioInstallPlan => {
    const raw = (targetDir ?? '').trim() || studioCfg.installDir.trim() || MOCK_DEFAULT_TARGET;
    const target = /^[a-zA-Z]:[\\/]/.test(raw) ? raw.replace(/\//g, '\\') : raw;
    const check = mockTargetCheck(target);
    const port = (() => {
      try {
        return Number(new URL(studioCfg.baseUrl).port) || 17860;
      } catch {
        return 17860;
      }
    })();
    return buildStudioInstallPlan({
      targetPath: check.path || target,
      targetCheck: check,
      port,
      diskFreeGb: 48,
      diskPath: 'D:\\',
      source: UPSTREAM_STUDIO,
      simulated: true,
    });
  };
  const touch = () => {
    project.updatedAt = new Date().toISOString();
    project.revision++;
  };
  const selection: MockSelectionStore = { current: null, sets: 0, clears: 0, pings: 0, rejected: 0 };
  (globalThis as unknown as { __storydeskMockSelection?: MockSelectionStore }).__storydeskMockSelection = selection;
  const proposals = new Map<string, MockProposalRec>();
  const drafts = new Map<string, MockDraftRec>();
  const proposalMirror: MockProposalStore = { pending: 0, drafts: 0, dismissed: 0, acceptedOnce: 0, acceptedWrite: 0, lastProposalId: null, lastAcceptedScope: null };
  (globalThis as unknown as { __storydeskMockProposals?: MockProposalStore }).__storydeskMockProposals = proposalMirror;
  const syncProposalMirror = () => {
    proposalMirror.pending = proposals.size;
    proposalMirror.drafts = drafts.size;
  };
  const shotTarget = (shotId: string) => {
    const shot = project.shots[shotId];
    if (!shot) return null;
    const scene = project.scenes[shot.sceneId];
    if (!scene) return null;
    const ep = project.episodes.find((e) => e.scenes.includes(scene.id));
    if (!ep) return null;
    return { shot, scene, ep };
  };
  const frameSummary = (id: string | null): ProposalFrameSummary | null => {
    if (!id) return null;
    const a = project.assets[id];
    return { id, label: a?.label || a?.name, name: a?.name, available: !!a };
  };
  const proposalStale = (rec: { shotId: string; changes: ProposalChange[] }): 'target-missing' | 'stale' | null => {
    const t = shotTarget(rec.shotId);
    if (!t) return 'target-missing';
    for (const c of rec.changes) {
      if (!proposalValueEquals(proposalValueOf(t.shot, c.field), c.oldValue)) return 'stale';
    }
    return null;
  };
  const proposalViewOf = (rec: MockProposalRec): ProposalView | null => {
    const t = shotTarget(rec.shotId);
    if (!t) return null;
    const preview = proposalPreview(project, t.shot, rec.changes, custom);
    const sceneNo = t.ep.scenes.indexOf(t.scene.id) + 1;
    const shotNo = t.scene.shots.indexOf(rec.shotId) + 1;
    return {
      id: rec.id,
      shotId: rec.shotId,
      episodeId: rec.episodeId,
      sceneId: rec.sceneId,
      displayNo: `${sceneNo}-${shotNo}`,
      baseRevision: rec.baseRevision,
      summary: rec.summary,
      createdAt: rec.createdAt,
      changes: rec.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: frameSummary(preview.firstFrameId),
      changedSinceProposed: rec.baseRevision !== project.revision,
    };
  };
  const draftViewOf = (rec: MockDraftRec): ProposalDraftView | null => {
    const t = shotTarget(rec.shotId);
    if (!t) return null;
    const preview = proposalPreview(project, t.shot, rec.changes, custom);
    const sceneNo = t.ep.scenes.indexOf(t.scene.id) + 1;
    const shotNo = t.scene.shots.indexOf(rec.shotId) + 1;
    return {
      id: rec.id,
      proposalId: rec.proposalId,
      shotId: rec.shotId,
      episodeId: rec.episodeId,
      sceneId: rec.sceneId,
      displayNo: `${sceneNo}-${shotNo}`,
      acceptedAt: rec.acceptedAt,
      summary: rec.summary,
      changes: rec.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: frameSummary(preview.firstFrameId),
      scope: 'once',
      changedSinceAccepted: rec.baseRevision !== project.revision,
    };
  };
  const clearProposals = () => {
    proposals.clear();
    drafts.clear();
    syncProposalMirror();
  };

  // -------------------------------------------------------------------------
  // Round 11: simulated fake-Studio render flow for ?mock=1
  // -------------------------------------------------------------------------
  interface MockRenderJob {
    id: string;
    projectId: string;
    episodeId: string;
    sceneId: string;
    shotId: string;
    displayNo: string;
    prepareId: string;
    stage: RenderStage;
    taskId: string | null;
    takeId: string | null;
    input: RenderInputStored;
    error: string | null;
    createdAtMs: number;
    createdAt: string;
    submittedAt: string | null;
    finishedAt: string | null;
    archivedAt: string | null;
    updatedAt: string;
    seed: number | null;
    taskKind?: 'video' | 'upscale';
    derive?: RenderDeriveStored;
  }
  interface MockRenderTake {
    id: string;
    jobId: string;
    taskId: string | null;
    shotId: string;
    file: string;
    bytes: number;
    width: number;
    height: number;
    duration: number;
    seed: number | null;
    modelLabel: string;
    input: RenderInputStored;
    derive?: RenderDeriveStored;
    createdAt: string;
    archivedAt: string;
  }
  interface MockEnhancePrepare {
    id: string;
    shotId: string;
    displayNo: string;
    kind: EnhanceKind;
    takeId: string;
    prompt?: string;
    upscaler?: UpscalerChoice;
    scale?: number;
    sourceVersion: number | null;
    label: string;
    summary: string;
    createdAtMs: number;
    expiresAtMs: number;
    consumedBy?: string;
  }
  const mockEnhancePrepares = new Map<string, MockEnhancePrepare>();
  let mockEnhanceSeq = 0;
  interface MockRenderPrepare {
    id: string;
    shotId: string;
    viewId: string;
    digest: string;
    input: RenderInputStored;
    reuseTakeId?: string | null;
    createdAtMs: number;
    expiresAtMs: number;
    consumedBy?: string;
  }
  // generous windows so every stage is visible to a human and to browser tests polling at 500 ms
  const MOCK_RENDER_STAGE_MS = { queued: 1500, generating: 3000, saving: 5200, ready: 7200 };
  const mockRenderJobs: MockRenderJob[] = [];
  const mockRenderTakes: MockRenderTake[] = [];
  const mockPrepares = new Map<string, MockRenderPrepare>();
  let mockPrepareSeq = 0;
  let mockJobSeq = 0;
  const renderMirror = {
    prepareCalls: 0,
    submitCalls: 0,
    submitRpcCalls: 0,
    archiveCalls: 0,
    duplicateDoneCalls: 0,
    lastPrepareId: null as string | null,
    lastJobId: null as string | null,
    speed: 1,
    history: [] as { jobId: string; stage: string }[],
    stagesFor(jobId?: string): string[] {
      const id = jobId ?? renderMirror.lastJobId;
      return renderMirror.history.filter((h) => h.jobId === id).map((h) => h.stage);
    },
    duplicateDone(jobId?: string): number {
      const job = mockRenderJobs.find((j) => (jobId ? j.id === jobId : j.stage === 'ready'));
      if (!job) return mockRenderTakes.length;
      renderMirror.duplicateDoneCalls++;
      return archiveMockTake(job, Date.now());
    },
  };
  (globalThis as unknown as { __storydeskMockRender?: typeof renderMirror }).__storydeskMockRender = renderMirror;

  const recordMockStage = (job: MockRenderJob, stage: RenderStage): void => {
    renderMirror.history.push({ jobId: job.id, stage });
  };

  function archiveMockTake(job: MockRenderJob, nowMs: number): number {
    if (mockRenderTakes.some((t) => t.jobId === job.id)) return mockRenderTakes.length;
    const takeId = `tk_${job.id.replace(/^job_/, '')}`;
    const archivedAt = new Date(nowMs).toISOString();
    const take: MockRenderTake = {
      id: takeId,
      jobId: job.id,
      taskId: job.taskId,
      shotId: job.shotId,
      file: `takes/${takeId}.mp4`,
      bytes: MOCK_VIDEO_BYTES,
      width: 160,
      height: 90,
      duration: 1.5,
      seed: job.seed,
      modelLabel: job.derive ? deriveModelLabel(job.derive) : job.input.model?.label ?? '首帧视频 FL2VA',
      input: job.input,
      ...(job.derive ? { derive: job.derive } : {}),
      createdAt: job.createdAt,
      archivedAt,
    };
    mockRenderTakes.push(take);
    renderMirror.archiveCalls++;
    job.takeId = takeId;
    job.stage = 'ready';
    job.error = null;
    job.archivedAt = archivedAt;
    job.finishedAt = job.finishedAt || archivedAt;
    job.updatedAt = archivedAt;
    recordMockStage(job, 'ready');
    return mockRenderTakes.length;
  }

  function advanceMockRenderJobs(nowMs: number): void {
    const k = renderMirror.speed > 0 ? renderMirror.speed : 1;
    const at = (v: number) => v / k;
    for (const job of mockRenderJobs) {
      if (!isActiveRenderStage(job.stage)) continue;
      const t = nowMs - job.createdAtMs;
      if (t >= at(MOCK_RENDER_STAGE_MS.queued) && job.stage === 'checking') {
        job.stage = 'queued';
        job.updatedAt = new Date(job.createdAtMs + at(MOCK_RENDER_STAGE_MS.queued)).toISOString();
        recordMockStage(job, 'queued');
      }
      if (t >= at(MOCK_RENDER_STAGE_MS.generating) && job.stage === 'queued') {
        job.stage = 'generating';
        job.updatedAt = new Date(job.createdAtMs + at(MOCK_RENDER_STAGE_MS.generating)).toISOString();
        recordMockStage(job, 'generating');
      }
      if (t >= at(MOCK_RENDER_STAGE_MS.saving) && job.stage === 'generating') {
        job.stage = 'saving';
        job.finishedAt = new Date(job.createdAtMs + at(MOCK_RENDER_STAGE_MS.saving)).toISOString();
        job.updatedAt = job.finishedAt;
        recordMockStage(job, 'saving');
      }
      if (t >= at(MOCK_RENDER_STAGE_MS.ready) && job.stage === 'saving') {
        archiveMockTake(job, job.createdAtMs + at(MOCK_RENDER_STAGE_MS.ready));
      }
    }
  }

  const mockRenderJobView = (job: MockRenderJob, now = Date.now()): RenderJobView => {
    const active = isActiveRenderStage(job.stage);
    const base = {
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      archivedAt: job.archivedAt,
      updatedAt: job.updatedAt,
      active,
    };
    return {
      id: job.id,
      submissionId: job.id,
      shotId: job.shotId,
      sceneId: job.sceneId,
      episodeId: job.episodeId,
      displayNo: job.displayNo,
      stage: job.stage,
      active,
      taskId: job.taskId,
      takeId: job.takeId,
      seed: job.seed,
      studioVersion: '0.5.0',
      input: renderInputView(job.input),
      error: job.error,
      problem: job.stage === 'unknown' ? 'submission_unknown' : null,
      problemNote: job.stage === 'unknown' ? job.error : null,
      inputStale: false,
      inputDiff: [],
      orphan: false,
      needsReview: false,
      reviewNote: null,
      archiveAttempts: 0,
      createdAt: job.createdAt,
      submittedAt: job.submittedAt,
      updatedAt: job.updatedAt,
      finishedAt: job.finishedAt,
      archivedAt: job.archivedAt,
      elapsedMs: renderElapsedMs(base, now),
      ...(job.derive ? { derive: renderDeriveView(job.derive) } : {}),
    };
  };

  const mockTakeView = (take: MockRenderTake): RenderTakeView => ({
    id: take.id,
    shotId: take.shotId,
    jobId: take.jobId,
    taskId: take.taskId,
    createdAt: take.createdAt,
    archivedAt: take.archivedAt,
    bytes: take.bytes,
    width: take.width,
    height: take.height,
    duration: take.duration,
    seed: take.seed,
    modelLabel: take.modelLabel,
    studioVersion: '0.5.0',
    input: renderInputView(take.input),
    file: take.file,
    available: true,
    inputStale: false,
    inputDiff: [],
    orphan: false,
    needsReview: false,
    reviewNote: null,
    ...(take.derive ? { derive: renderDeriveView(take.derive) } : {}),
  });

  /** Round 12 mock: current-shot diff + orphan flag (mirrors server annotations). */
  const mockCurrentDiff = (shotId: string, input: RenderJobView['input']): RenderDiffCurrent | null => {
    const shot = project.shots[shotId];
    if (!shot) return null;
    const mode = renderModeOf(shot);
    let prompt = shot.prompt.trim();
    if (!prompt) {
      const hasImageRef = shot.refs.some((id) => !!project.assets[id]) || !!shot.firstFrame || !!shot.lastFrame || refItemsOf(shot).length > 0;
      prompt = composeShotPrompt(project, shot, custom.promptTemplates[hasImageRef ? 'i2v' : 't2v'], custom.blockTypes);
    }
    const diffFrame = (id: string | undefined) => {
      const a = id ? project.assets[id] : undefined;
      return a && a.kind === 'image' ? { assetId: a.id, name: a.name || a.label || a.id, sha256: `mock-${a.id}` } : null;
    };
    const refs =
      mode === 'multiref'
        ? buildRefPlan(project, shot, null).sent.map((item) => {
            const a = project.assets[item.assetId];
            return { assetId: item.assetId, name: a?.name || item.label, slot: item.slot, sha256: `mock-${item.assetId}` };
          })
        : [];
    return {
      prompt,
      promptNeg: shot.negative ?? '',
      duration: shot.duration,
      aspect: project.settings.aspect,
      audioMode: resolvedAudioMode(shot, mockPrefs),
      mp: mockPrefs.videoMp,
      size: input.size,
      model: input.model ? { checkpoint: input.model.checkpoint, lora: input.model.lora, label: input.model.label } : null,
      renderMode: mode,
      refs,
      firstFrame: mode === 'fl2va' ? diffFrame(shot.firstFrame) : null,
      lastFrame: mode === 'fl2va' ? diffFrame(shot.lastFrame) : null,
    };
  };
  const mockAnnotatedJobs = (): RenderJobView[] =>
    mockRenderJobs.map((j) => {
      const view = mockRenderJobView(j);
      const orphan = !project.shots[j.shotId];
      const diff = orphan || j.derive ? [] : diffRenderInputs(j.input, mockCurrentDiff(j.shotId, view.input));
      return {
        ...view,
        ...(j.derive ? { derive: renderDeriveView(j.derive, takeVersionOf(mockRenderTakes, j.derive.sourceTakeId) ?? j.derive.sourceVersion ?? null, true) } : {}),
        orphan,
        inputStale: diff.length > 0,
        inputDiff: diff,
      };
    });
  const mockAnnotatedTakes = (): RenderTakeView[] =>
    mockRenderTakes.map((t) => {
      const view = mockTakeView(t);
      const orphan = !project.shots[t.shotId];
      const diff = orphan || t.derive ? [] : diffRenderInputs(t.input, mockCurrentDiff(t.shotId, view.input));
      return {
        ...view,
        ...(t.derive ? { derive: renderDeriveView(t.derive, takeVersionOf(mockRenderTakes, t.derive.sourceTakeId) ?? t.derive.sourceVersion ?? null, true) } : {}),
        orphan,
        inputStale: diff.length > 0,
        inputDiff: diff,
      };
    });

  // Round 18 mock: tail-frame candidates extracted from selected mock takes
  interface MockTailFrame {
    id: string;
    shotId: string;
    takeId: string;
    takeVersion: number | null;
    takeDuration: number | null;
    createdAt: string;
  }
  const mockTailFrames = new Map<string, MockTailFrame>();
  const continuityMirror = { extractCalls: 0, applyCalls: 0, lastShotId: null as string | null };
  (globalThis as unknown as { __storydeskMockContinuity?: typeof continuityMirror }).__storydeskMockContinuity = continuityMirror;
  const mockTailView = (stored: MockTailFrame): TailFrameCandidateView | null => {
    const shot = project.shots[stored.shotId];
    if (!shot) return null;
    const ep = project.episodes.find((e) => e.scenes.some((sid) => project.scenes[sid]?.shots.includes(stored.shotId)));
    if (!ep) return null;
    const source = episodeShotSequence(project, ep.id).find((s) => s.shotId === stored.shotId);
    const next = adjacentShots(project, ep.id, stored.shotId).next;
    if (!source || !next) return null;
    const targetFirst = next.shot.firstFrame ? project.assets[next.shot.firstFrame] : undefined;
    return {
      id: stored.id,
      shotId: stored.shotId,
      sceneId: shot.sceneId,
      episodeId: ep.id,
      displayNo: source.displayNo,
      takeId: stored.takeId,
      takeVersion: stored.takeVersion,
      takeDuration: stored.takeDuration,
      width: 160,
      height: 90,
      bytes: MOCK_POSTER_BYTES,
      file: `frames/${stored.id}.jpg`,
      available: true,
      createdAt: stored.createdAt,
      targetShotId: next.shotId,
      targetSceneId: next.sceneId,
      targetDisplayNo: next.displayNo,
      targetTitle: next.title,
      targetVisual: next.shot.visual,
      targetHasFirstFrame: !!next.shot.firstFrame,
      targetFirstFrameLabel: targetFirst ? targetFirst.label || targetFirst.name || targetFirst.id : null,
    };
  };

  const resetMockRender = (): void => {
    mockRenderJobs.length = 0;
    mockRenderTakes.length = 0;
    mockTailFrames.clear();
    mockPrepares.clear();
    renderMirror.prepareCalls = 0;
    renderMirror.submitCalls = 0;
    renderMirror.submitRpcCalls = 0;
    renderMirror.archiveCalls = 0;
    renderMirror.duplicateDoneCalls = 0;
    renderMirror.lastPrepareId = null;
    renderMirror.lastJobId = null;
    renderMirror.history.length = 0;
  };

  // -------------------------------------------------------------------------
  // Round 17 mock: simulated first-frame image candidates (frames + separate bind)
  // -------------------------------------------------------------------------
  interface MockFrameJob {
    id: string;
    shotId: string;
    sceneId: string;
    episodeId: string;
    displayNo: string;
    prompt: string;
    promptNeg: string;
    aspect: string;
    megapixels: string;
    size: string;
    modelLabel: string;
    taskId: string;
    seed: number;
    stage: 'queued' | 'generating' | 'saving' | 'ready' | 'failed' | 'unknown';
    createdAtMs: number;
    createdAt: string;
    updatedAt: string;
    finishedAt: string;
    archivedAt: string;
    candidateId: string | null;
    error: string | null;
  }
  interface MockFrameCandidate {
    id: string;
    jobId: string;
    taskId: string;
    shotId: string;
    sceneId: string;
    episodeId: string;
    displayNo: string;
    prompt: string;
    promptNeg: string;
    aspect: string;
    megapixels: string;
    size: string;
    modelLabel: string;
    seed: number;
    width: number;
    height: number;
    bytes: number;
    file: string;
    createdAt: string;
    archivedAt: string;
  }
  const mockFrameJobs: MockFrameJob[] = [];
  const mockFrameCandidates: MockFrameCandidate[] = [];
  let mockFrameSeq = 0;
  const frameMirror = { generateCalls: 0, lastGenerate: null as Record<string, unknown> | null };
  (globalThis as unknown as { __storydeskMockFrame?: typeof frameMirror }).__storydeskMockFrame = frameMirror;
  const mockFrameStageMs = { generating: 700, saving: 1400, ready: 1700 };
  const mockFrameJobView = (job: MockFrameJob): FrameJobView => ({
    id: job.id,
    shotId: job.shotId,
    sceneId: job.sceneId,
    episodeId: job.episodeId,
    displayNo: job.displayNo,
    stage: job.stage,
    active: job.stage === 'queued' || job.stage === 'generating' || job.stage === 'saving',
    input: { prompt: job.prompt, promptNeg: job.promptNeg, aspect: job.aspect, megapixels: job.megapixels, size: job.size || null },
    modelLabel: job.modelLabel,
    studioVersion: '0.5.0',
    taskId: job.taskId,
    candidateId: job.candidateId,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt || null,
    archivedAt: job.archivedAt || null,
  });
  const mockFrameCandidateView = (c: MockFrameCandidate): FrameCandidateView => ({
    id: c.id,
    shotId: c.shotId,
    sceneId: c.sceneId,
    episodeId: c.episodeId,
    displayNo: c.displayNo,
    prompt: c.prompt,
    promptNeg: c.promptNeg,
    aspect: c.aspect,
    megapixels: c.megapixels,
    size: c.size || null,
    modelLabel: c.modelLabel,
    checkpoint: 'minimax-h3-image-int4.safetensors',
    lora: 'none',
    studioVersion: '0.5.0',
    taskId: c.taskId,
    seed: c.seed,
    width: c.width,
    height: c.height,
    bytes: c.bytes,
    file: c.file,
    available: true,
    createdAt: c.createdAt,
    archivedAt: c.archivedAt,
  });
  const mockFrameResult = () => ({
    jobs: mockFrameJobs.map(mockFrameJobView),
    candidates: mockFrameCandidates.map(mockFrameCandidateView),
  });
  const advanceMockFrameJobs = (): void => {
    const now = Date.now();
    for (const job of mockFrameJobs) {
      if (job.stage === 'ready' || job.stage === 'failed' || job.stage === 'unknown') continue;
      const t = now - job.createdAtMs;
      const stampIso = (ms: number) => new Date(job.createdAtMs + ms).toISOString();
      if (t >= mockFrameStageMs.generating && job.stage === 'queued') {
        job.stage = 'generating';
        job.updatedAt = stampIso(mockFrameStageMs.generating);
      }
      if (t >= mockFrameStageMs.saving && job.stage === 'generating') {
        job.stage = 'saving';
        job.updatedAt = stampIso(mockFrameStageMs.saving);
      }
      if (t >= mockFrameStageMs.ready && job.stage === 'saving') {
        const suffix = job.id.replace(/^fj_/, '');
        const candidateId = 'fc_' + suffix;
        if (!mockFrameCandidates.some((c) => c.id === candidateId)) {
          const archivedAt = stampIso(mockFrameStageMs.ready);
          mockFrameCandidates.push({
            id: candidateId,
            jobId: job.id,
            taskId: job.taskId,
            shotId: job.shotId,
            sceneId: job.sceneId,
            episodeId: job.episodeId,
            displayNo: job.displayNo,
            prompt: job.prompt,
            promptNeg: job.promptNeg,
            aspect: job.aspect,
            megapixels: job.megapixels,
            size: job.size,
            modelLabel: job.modelLabel,
            seed: job.seed,
            width: 160,
            height: 90,
            bytes: MOCK_POSTER_BYTES,
            file: 'frames/' + candidateId + '.jpg',
            createdAt: job.createdAt,
            archivedAt,
          });
        }
        job.candidateId = candidateId;
        job.stage = 'ready';
        job.error = null;
        job.archivedAt = stampIso(mockFrameStageMs.ready);
        job.finishedAt = job.archivedAt;
        job.updatedAt = job.archivedAt;
      }
    }
  };

  const buildMockRoughcutPlan = (episodeIdRaw: unknown): RoughcutPlanView | null => {
    const episodeId = String(episodeIdRaw ?? '').trim() || project.episodes[0]?.id || '';
    const ep = project.episodes.find((e) => e.id === episodeId);
    if (!ep) return null;
    const review = buildReviewPlan(project, ep.id, mockAnnotatedTakes());
    const byId = new Map(mockRenderTakes.map((t) => [t.id, t]));
    const clips: RoughcutClipView[] = [];
    const missing: RoughcutMissingView[] = [];
    for (const item of review.items) {
      if (item.kind === 'video' && item.take && byId.has(item.take.id)) {
        const t = byId.get(item.take.id)!;
        const width = t.width ?? null;
        const height = t.height ?? null;
        clips.push({
          shotId: item.shotId,
          sceneId: item.sceneId,
          sceneNo: item.sceneNo,
          sceneLabel: item.sceneLabel,
          shotNo: item.shotNo,
          displayNo: item.displayNo,
          title: item.title,
          takeId: t.id,
          takeLabel: item.takeLabel ?? 'V1',
          plannedSeconds: item.plannedSeconds,
          actualSeconds: t.duration,
          width,
          height,
          orientation: width && height ? (height > width ? 'portrait' : width > height ? 'landscape' : 'square') : null,
          fps: 24,
          hasAudio: true,
          videoCodec: 'h264',
          audioCodec: 'aac',
          probeOk: true,
          file: t.file,
        });
      } else {
        missing.push({
          shotId: item.shotId,
          sceneId: item.sceneId,
          sceneNo: item.sceneNo,
          sceneLabel: item.sceneLabel,
          shotNo: item.shotNo,
          displayNo: item.displayNo,
          title: item.title,
          plannedSeconds: item.plannedSeconds,
          reason: item.missingReason ?? 'no_take',
          message: item.missingMessage ?? '这一镜还没有可用的选用版本',
        });
      }
    }
    const issues: RoughcutIssue[] = [];
    if (!clips.length) issues.push({ code: 'empty', severity: 'warn', message: '没有可导出的已选版本：先在出片区为镜头选用已归档候选。', shotIds: [] });
    if (missing.length) {
      issues.push({ code: 'missing_shots', severity: 'warn', message: `缺 ${missing.length} 镜：导出时不会包含它们。`, shotIds: missing.map((m) => m.shotId) });
    }
    const plannedSeconds = Math.round(review.plannedSeconds * 100) / 100;
    const actualSeconds = Math.round(clips.reduce((n, c) => n + c.actualSeconds, 0) * 100) / 100;
    const missingSeconds = Math.round(missing.reduce((n, m) => n + m.plannedSeconds, 0) * 100) / 100;
    const first = clips[0] ?? null;
    return {
      episodeId: ep.id,
      episodeTitle: ep.title,
      clips,
      missing,
      plannedSeconds,
      actualSeconds,
      missingSeconds,
      targetWidth: first?.width ?? null,
      targetHeight: first?.height ?? null,
      targetFps: first?.fps ?? null,
      targetOrientation: first?.orientation ?? null,
      issues,
      hasWarnings: issues.some((i) => i.severity === 'warn'),
      canExport: clips.length > 0,
      singleClip: clips.length === 1,
    };
  };

  const mockShotPreflight = (shotId: string, viewId: string, simulateVram: boolean) => {
    const t = shotTarget(shotId);
    if (!t) return { error: `找不到镜头 ${shotId}` } as const;
    let shot = t.shot;
    if (viewId) {
      const key = `${viewId}::${shotId}`;
      const d = drafts.get(key);
      if (d) {
        const stale = proposalStale(d);
        if (stale) {
          drafts.delete(key);
          syncProposalMirror();
        } else {
          shot = applyProposalChanges(t.shot, d.changes);
        }
      }
    }
    const sceneNo = t.ep.scenes.indexOf(t.scene.id) + 1;
    const shotNo = t.scene.shots.indexOf(shotId) + 1;
    const displayNo = `${sceneNo}-${shotNo}`;
    const env = mockEnvNow();
    const snap = env.models;
    const mode = renderModeOf(shot);
    const modelPlan =
      env.state === 'connected' && snap
        ? buildModelPlan({ snapshot: snap, purposes: [preflightPurposeFor(mode)], precision: mockPrefs.precision, gpuIndex: mockPrefs.gpuIndex })
        : null;
    let preview: StudioShotPreview | null = null;
    if (env.state === 'connected' && env.compatible && env.ready && snap) {
      const device = snap.devices.find((d) => d.index === (mockPrefs.gpuIndex ?? snap.activeDevice)) ?? snap.devices[0] ?? null;
      const common = { device, modelPlan, aspect: project.settings.aspect, seconds: shot.duration, audioMode: resolvedAudioMode(shot, mockPrefs), renderMode: mode };
      preview = simulateShotPreview({ ...common, mp: mockPrefs.videoMp, simulateVram });
      const v = preview.vram;
      if (v && (v.level !== 'ok' || v.streamFloorTight || v.commitTight) && !v.commitTight) {
        const sug = simulateSuggestedMp({ ...common, currentMp: mockPrefs.videoMp, simulateVram });
        if (sug) {
          preview.suggestedMp = sug.mp;
          preview.suggestedSize = sug.size;
        }
      }
    }
    const preflight: ShotPreflight = buildShotPreflight({
      project,
      shot,
      scene: t.scene,
      displayNo,
      prefs: { ...mockPrefs },
      env,
      envError: null,
      modelPlan,
      preview,
      previewError: null,
      assetFileExists: null,
      simulated: true,
    });
    return { t, shot, scene: t.scene, ep: t.ep, displayNo, preflight };
  };

  const buildMockRenderInput = (
    ctx: { t: NonNullable<ReturnType<typeof shotTarget>>; shot: typeof project.shots[string]; scene: typeof project.scenes[string]; ep: typeof project.episodes[number]; displayNo: string; preflight: ShotPreflight },
  ): { input: RenderInputStored; digest: string } => {
    const shot = ctx.shot;
    const mode = renderModeOf(shot);
    const manual = shot.prompt.trim();
    const hasImageRef = shot.refs.some((id) => !!project.assets[id]) || !!shot.firstFrame || !!shot.lastFrame || refItemsOf(shot).length > 0;
    const promptMode: 't2v' | 'i2v' = hasImageRef ? 'i2v' : 't2v';
    const prompt = manual || composeShotPrompt(project, shot, custom.promptTemplates[promptMode], custom.blockTypes);
    if (!prompt.trim()) throw new Error('这一镜还没有最终提示词，请先补全文案');
    const aspect = project.settings.aspect;
    const mp = mockPrefs.videoMp;
    const size = ctx.preflight.params.actualSize ?? ctx.preflight.params.size ?? null;
    const frames = ctx.preflight.params.frames;
    const checkpoint = ctx.preflight.params.actualCheckpoint ?? '';
    const lora = ctx.preflight.params.actualLora ?? '';
    const modelLabel =
      checkpoint || lora
        ? describeEffectiveModel({ checkpoint: checkpoint || 'Studio 默认', lora, size: size ?? '', frames, gpuDevice: null })
        : null;
    const model = { checkpoint, lora, label: modelLabel ?? (checkpoint || lora || 'Studio 默认模型'), size, frames };
    const imageRecord = (asset: Asset) => ({
      assetId: asset.id,
      name: asset.name || asset.label || asset.id,
      bytes: asset.bytes || DEMO_FRAME_SVG.length,
      ...(asset.width != null ? { width: asset.width } : {}),
      ...(asset.height != null ? { height: asset.height } : {}),
      file: asset.file,
      sha256: `mock-${asset.id}`,
    });
    let firstFrame: RenderInputStored['firstFrame'] = null;
    let lastFrame: RenderInputStored['lastFrame'];
    let refs: RenderInputStored['refs'] = [];
    if (mode === 'multiref') {
      const plan = buildRefPlan(project, shot, null);
      if (!plan.sent.length) throw new Error('多参考生成还没有参考图');
      refs = plan.sent.map((item) => {
        const a = project.assets[item.assetId];
        if (!a || a.kind !== 'image') throw new Error(`第 ${item.order} 张参考图不可用`);
        return { ...imageRecord(a), slot: item.slot };
      });
    } else {
      const frameId = (shot.firstFrame ?? '').trim();
      const asset = frameId ? project.assets[frameId] : undefined;
      if (!asset || asset.kind !== 'image') throw new Error('这一镜还没有可用的图片首帧');
      firstFrame = imageRecord(asset);
      const lastId = (shot.lastFrame ?? '').trim();
      const lastAsset = lastId ? project.assets[lastId] : undefined;
      if (lastId && (!lastAsset || lastAsset.kind !== 'image')) throw new Error('这一镜的尾帧不是可用的图片素材');
      if (lastAsset) lastFrame = imageRecord(lastAsset);
    }
    const input: RenderInputStored = {
      shotId: shot.id,
      sceneId: ctx.scene.id,
      episodeId: ctx.ep.id,
      displayNo: ctx.displayNo,
      projectId: project.id,
      prompt,
      promptNeg: shot.negative ?? '',
      promptSource: manual ? 'manual' : 'template',
      duration: shot.duration,
      aspect,
      audioMode: resolvedAudioMode(shot, mockPrefs),
      mp,
      size,
      frames,
      model,
      renderMode: mode,
      firstFrame,
      ...(lastFrame ? { lastFrame } : {}),
      ...(refs && refs.length ? { refs } : {}),
      versionCount: RENDER_VERSION_COUNT,
    };
    return { input, digest: mockRenderDigest(input) };
  };

  const mockRenderDigest = (input: RenderInputStored): string =>
    JSON.stringify({
      projectId: input.projectId,
      shotId: input.shotId,
      prompt: input.prompt,
      promptNeg: input.promptNeg,
      duration: input.duration,
      aspect: input.aspect,
      audioMode: input.audioMode,
      mp: input.mp,
      size: input.size,
      frames: input.frames,
      model: { checkpoint: input.model?.checkpoint ?? '', lora: input.model?.lora ?? '' },
      renderMode: input.renderMode ?? 'fl2va',
      firstFrame: { assetId: input.firstFrame?.assetId ?? '', sha256: input.firstFrame?.sha256 ?? '' },
      lastFrame: { assetId: input.lastFrame?.assetId ?? '', sha256: input.lastFrame?.sha256 ?? '' },
      refs: (input.refs ?? []).map((r) => ({ assetId: r.assetId, slot: r.slot, sha256: r.sha256 })),
      versionCount: input.versionCount,
    });

  /** Round 14 mock: reuse an archived take's frozen input for "按这版参数再出一版". */
  const buildMockReusedInput = (
    ctx: { t: NonNullable<ReturnType<typeof shotTarget>>; shot: typeof project.shots[string]; scene: typeof project.scenes[string]; ep: typeof project.episodes[number]; displayNo: string; preflight: ShotPreflight },
    takeId: string,
  ): { input: RenderInputStored; digest: string; reuseDiff: ReturnType<typeof diffRenderInputsBetween> } => {
    const take = mockRenderTakes.find((t) => t.id === takeId);
    if (!take) throw new Error(`找不到要复用的候选 ${takeId}`);
    if (take.shotId !== ctx.shot.id) throw new Error('只能复用当前镜头自己的候选参数');
    if (take.derive) throw new Error('增强候选（配音 / 放大）是从原片派生的，不能按原参数再出一版；请选用原片或重新生成');
    const current = buildMockRenderInput(ctx).input;
    const reused: RenderInputStored = {
      ...structuredClone(take.input),
      shotId: ctx.shot.id,
      sceneId: ctx.scene.id,
      episodeId: ctx.ep.id,
      displayNo: ctx.displayNo,
      projectId: project.id,
      versionCount: RENDER_VERSION_COUNT,
    };
    return { input: reused, digest: mockRenderDigest(reused), reuseDiff: diffRenderInputsBetween(reused, current) };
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
        selection.current = null;
        clearProposals();
        return ok({ project, path });
      case 'projects.open':
        selection.current = null;
        clearProposals();
        return ok({ project, path });
      case 'project.load':
        return ok({ project, path });
      case 'project.check':
        return ok({ revision: project.revision, path });
      case 'selection.set': {
        const viewId = String(p.viewId ?? '').trim();
        const episodeId = String(p.episodeId ?? '');
        const sceneId = String(p.sceneId ?? '');
        const shotId = String(p.shotId ?? '');
        const episode = project.episodes.find((e) => e.id === episodeId);
        const scene = project.scenes[sceneId];
        const shot = project.shots[shotId];
        const seqRaw = Number(p.seq);
        const seq = Number.isFinite(seqRaw) ? Math.floor(seqRaw) : 0;
        if (!viewId || !episode || !scene || !episode.scenes.includes(sceneId) || !shot || shot.sceneId !== sceneId || !scene.shots.includes(shotId)) {
          selection.rejected++;
          return bad('params', 'mock selection.set 目标无效');
        }
        if (selection.current && selection.current.viewId === viewId && selection.current.seq > seq) {
          return ok({ stale: true, seq: selection.current.seq });
        }
        selection.current = { viewId, kind: String(p.kind ?? 'mock'), episodeId, sceneId, shotId, seq, selectedAt: new Date().toISOString() };
        selection.sets++;
        return ok({ selected: { viewId, episodeId, sceneId, shotId }, seq, revision: project.revision });
      }
      case 'selection.clear': {
        const viewId = String(p.viewId ?? '').trim();
        const seqRaw = Number(p.seq);
        if (selection.current && selection.current.viewId === viewId && (!Number.isFinite(seqRaw) || Math.floor(seqRaw) >= selection.current.seq)) {
          selection.current = null;
          selection.clears++;
          return ok({ cleared: true });
        }
        return ok({ cleared: false });
      }
      case 'selection.ping':
        selection.pings++;
        return ok({ alive: !!selection.current });
      case 'proposal.mockCreate': {
        const shotId = String(p.shotId ?? '').trim();
        const t = shotTarget(shotId);
        if (!t) return bad('not_found', 'mock 镜头不存在');
        const newMovement = t.shot.movement === '缓慢推近' ? '固定' : '缓慢推近';
        const field = 'movement' as const;
        const oldValue = proposalValueOf(t.shot, field);
        const changes: ProposalChange[] = [
          {
            field,
            label: '运镜',
            oldValue,
            newValue: newMovement,
            oldText: formatProposalValue(project, field, oldValue),
            newText: formatProposalValue(project, field, newMovement),
          },
        ];
        const now = Date.now();
        const rec: MockProposalRec = {
          id: `prop_mock_${now.toString(36)}`,
          shotId,
          episodeId: t.ep.id,
          sceneId: t.scene.id,
          baseRevision: project.revision,
          summary: `镜头改为${newMovement === '固定' ? '固定机位' : '缓慢推近'}，其他内容不动。`,
          changes,
          createdAt: new Date(now).toISOString(),
        };
        proposals.set(shotId, rec);
        proposalMirror.lastProposalId = rec.id;
        syncProposalMirror();
        return ok({ proposal: proposalViewOf(rec), defaultScope: 'once', projectUnchanged: true, tasksStarted: 0, generationStarted: false });
      }
      case 'proposal.poll': {
        const viewId = String(p.viewId ?? '').trim();
        const shotId = String(p.shotId ?? '').trim();
        let invalidated: string | undefined;
        let draftView: ProposalDraftView | null = null;
        const draftKey = `${viewId}::${shotId}`;
        const d = drafts.get(draftKey);
        if (d) {
          const stale = proposalStale(d);
          if (stale) {
            drafts.delete(draftKey);
            invalidated = stale;
            syncProposalMirror();
          } else {
            draftView = draftViewOf(d);
          }
        }
        let pendingView: ProposalView | null = null;
        const rec = proposals.get(shotId);
        if (rec) {
          const stale = proposalStale(rec);
          if (stale) {
            proposals.delete(shotId);
            invalidated = stale;
            syncProposalMirror();
          } else {
            pendingView = proposalViewOf(rec);
          }
        }
        return ok({ proposal: pendingView, draft: draftView, ...(invalidated ? { invalidated } : {}) });
      }
      case 'proposal.accept': {
        const viewId = String(p.viewId ?? '').trim();
        const proposalId = String(p.proposalId ?? '').trim();
        const shotId = String(p.shotId ?? '').trim();
        const scope = String(p.scope ?? 'once');
        let rec: MockProposalRec | undefined;
        let recKey = '';
        for (const [key, item] of proposals) {
          if (item.id === proposalId) {
            rec = item;
            recKey = key;
            break;
          }
        }
        if (!rec) return bad('not_found', '这份提案不存在或已经处理过了（忽略 / 已接受 / 已过期）。');
        if (rec.shotId !== shotId) return bad('stale', '这份提案属于别的镜头，旧提案不会套到新目标。');
        const stale = proposalStale(rec);
        if (stale) {
          proposals.delete(recKey);
          syncProposalMirror();
          return bad('stale', stale === 'target-missing' ? '提案对应的镜头已不存在。' : '这一镜的字段在你核对后已经改动，旧提案不能套用。');
        }
        if (scope === 'once') {
          const now = Date.now();
          const draft: MockDraftRec = {
            id: `draft_mock_${now.toString(36)}`,
            proposalId: rec.id,
            viewId,
            shotId: rec.shotId,
            episodeId: rec.episodeId,
            sceneId: rec.sceneId,
            baseRevision: rec.baseRevision,
            summary: rec.summary,
            changes: rec.changes,
            acceptedAt: new Date(now).toISOString(),
          };
          proposals.delete(recKey);
          drafts.set(`${viewId}::${rec.shotId}`, draft);
          proposalMirror.acceptedOnce++;
          proposalMirror.lastAcceptedScope = 'once';
          syncProposalMirror();
          return ok({ scope: 'once', draft: draftViewOf(draft), revision: project.revision, projectUnchanged: true, tasksStarted: 0, generationStarted: false });
        }
        const patch: Record<string, unknown> = {};
        for (const c of rec.changes) patch[c.field] = c.newValue;
        try {
          const r = applyOps(project, [{ op: 'update_shot', id: rec.shotId, patch }], { blockTypes: custom.blockTypes, presets: custom.presets });
          project = r.project;
          touch();
          proposals.delete(recKey);
          for (const [key, d] of [...drafts]) if (d.shotId === rec.shotId) drafts.delete(key);
          proposalMirror.acceptedWrite++;
          proposalMirror.lastAcceptedScope = 'write';
          syncProposalMirror();
          return ok({ scope: 'write', project, path, changes: r.changes, revision: project.revision, tasksStarted: 0, generationStarted: false });
        } catch (e) {
          return bad('op', (e as Error).message);
        }
      }
      case 'proposal.dismiss': {
        const proposalId = String(p.proposalId ?? '').trim();
        for (const [key, rec] of proposals) {
          if (rec.id === proposalId) {
            proposals.delete(key);
            proposalMirror.dismissed++;
            syncProposalMirror();
            return ok({ dismissed: true });
          }
        }
        return ok({ dismissed: false });
      }
      case 'proposal.clearDraft': {
        const viewId = String(p.viewId ?? '').trim();
        const shotId = String(p.shotId ?? '').trim();
        const cleared = drafts.delete(`${viewId}::${shotId}`);
        syncProposalMirror();
        return ok({ cleared });
      }
      case 'project.commit':
      case 'edit': {
        try {
          for (const raw of Array.isArray(p.ops) ? p.ops : []) {
            if (!raw || typeof raw !== 'object') continue;
            const op = raw as Record<string, unknown>;
            if (op.op === 'select_take') {
              const shotId = String(op.id ?? '');
              if (!project.shots[shotId]) continue;
              const takeId = op.takeId == null ? '' : String(op.takeId).trim();
              if (!takeId) continue;
              const take = mockRenderTakes.find((t) => t.id === takeId);
              if (!take) throw new Error(`选版失败：找不到候选 ${takeId}`);
              if (take.shotId !== shotId) throw new Error('选版失败：这个候选不属于当前镜头');
            }
            if (op.op === 'remove_asset') {
              const id = String(op.id ?? '');
              if (mockRenderTakes.some((t) => t.input.firstFrame?.assetId === id || t.input.lastFrame?.assetId === id || (t.input.refs ?? []).some((r) => r.assetId === id))) {
                throw new Error('删除前检查文件引用未通过：这个素材被已归档候选用作首帧、尾帧或参考图；删除会让这些版本无法按原参数再出一版。');
              }
            }
          }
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
        project = withDemoFrame(createSampleProject());
        selection.current = null;
        mockPrepared.clear();
        mockGrants.clear();
        clearProposals();
        resetMockRender();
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
        const mime = kind === 'image' ? `image/${ext === 'jpg' ? 'jpeg' : ext}` : kind === 'video' ? `video/${ext === 'mov' ? 'quicktime' : ext}` : 'application/octet-stream';
        blobs.set(id, `data:${mime};base64,${data}`);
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
      case 'media.prepare': {
        const takeId = String(p.takeId ?? '').trim();
        const take = takeId ? mockRenderTakes.find((t) => t.id === takeId) : null;
        if (takeId && !take) return bad('not_found', `找不到候选 ${takeId}`);
        const asset = take ? null : project.assets[String(p.assetId ?? '')];
        if (!take && !asset) return bad('not_found', `找不到素材 ${String(p.assetId ?? '')}`);
        const targetId = take ? take.id : asset!.id;
        const targetKind = take ? 'video' : asset!.kind;
        if (targetKind !== 'video') return bad('params', '只有视频素材需要播放预览');
        const kinds = (Array.isArray(p.kinds) ? p.kinds.map(String) : ['poster']).filter((k) => k === 'poster' || k === 'proxy');
        const unique = [...new Set(kinds)];
        if (!unique.length) return bad('params', 'kinds 只能是 poster 或 proxy');
        const rebuild = p.rebuild === true;
        mediaMirror.prepareCalls++;
        if (rebuild) mediaMirror.rebuildCalls++;
        mediaMirror.lastPrepare = { assetId: targetId, kinds: unique, rebuild };
        if (mediaMirror.fail) {
          const failed = { ok: false, cached: false, code: 'ffmpeg_failed', error: '视频解码失败，没能生成预览（原片没有改动）' };
          return ok({ preview: { assetId: targetId, ...(take ? { takeId: targetId } : {}), ...(unique.includes('poster') ? { poster: failed } : {}), ...(unique.includes('proxy') ? { proxy: failed } : {}) } });
        }
        const done = mockPrepared.get(targetId) ?? new Set<string>();
        const preview: Record<string, unknown> = { assetId: targetId, ...(take ? { takeId: targetId } : {}) };
        for (const kind of unique) {
          const cached = done.has(kind) && !rebuild;
          preview[kind] = kind === 'poster'
            ? { ok: true, cached, bytes: MOCK_POSTER_BYTES, width: 160, height: 90 }
            : { ok: true, cached, bytes: MOCK_VIDEO_BYTES };
          done.add(kind);
        }
        mockPrepared.set(targetId, done);
        return ok({ preview });
      }
      case 'media.grant': {
        const takeId = String(p.takeId ?? '').trim();
        const take = takeId ? mockRenderTakes.find((t) => t.id === takeId) : null;
        if (takeId && !take) return bad('not_found', `找不到候选 ${takeId}`);
        const asset = take ? null : project.assets[String(p.assetId ?? '')];
        if (!take && !asset) return bad('not_found', `找不到素材 ${String(p.assetId ?? '')}`);
        const targetId = take ? take.id : asset!.id;
        const variant = String(p.variant ?? '');
        if (variant !== 'poster' && variant !== 'proxy' && variant !== 'original') return bad('params', 'variant 只能是 poster、proxy 或 original');
        if (!take && asset!.kind !== 'video') return bad('params', '只有视频素材有媒体地址');
        if (mediaMirror.fail) return bad('preview_failed', '预览播放失败（原片已保存）');
        const payload =
          variant === 'poster'
            ? `data:image/jpeg;base64,${MOCK_POSTER_BASE64}`
            : variant === 'proxy'
              ? `data:video/mp4;base64,${MOCK_VIDEO_BASE64}`
              : take
                ? `data:video/mp4;base64,${MOCK_VIDEO_BASE64}`
                : blobs.get(targetId) ?? '';
        if (!payload) return bad('preview_missing', variant === 'original' ? '原片文件已不在工程目录里' : '预览还没生成，请先生成预览');
        const token = `mock-media-${++mockGrantSeq}`;
        mockGrants.set(token, { assetId: targetId, variant });
        mediaMirror.grantCalls++;
        mediaMirror.lastGrant = { assetId: targetId, variant };
        return ok({ url: payload, token, expiresAt: Date.now() + 600_000, variant, bytes: variant === 'poster' ? MOCK_POSTER_BYTES : MOCK_VIDEO_BYTES, ...(take ? { takeId: targetId } : {}) });
      }
      case 'media.readChunk': {
        const grant = mockGrants.get(String(p.token ?? ''));
        if (!grant) return bad('unauthorized', '媒体凭据无效或已过期，请重新打开播放器');
        if (grant.variant === 'original') return bad('forbidden', '原片不能整段传给面板，请改用媒体地址或打开原片');
        mediaMirror.chunkReads++;
        const take = mockRenderTakes.find((t) => t.id === grant.assetId);
        const asset = take ? null : project.assets[grant.assetId];
        if (!take && !asset) return bad('not_found', '找不到素材');
        const payload = grant.variant === 'poster' ? MOCK_POSTER_BASE64 : MOCK_VIDEO_BASE64;
        const raw = atob(payload);
        const start = Math.max(0, Number(p.offset) || 0);
        const want = Math.max(1, Math.min(Number(p.length) || 512 * 1024, 512 * 1024));
        const count = Math.max(0, Math.min(want, raw.length - start));
        const slice = raw.slice(start, start + count);
        const nextOffset = start + count;
        return ok({ dataBase64: btoa(slice), total: raw.length, nextOffset, eof: nextOffset >= raw.length });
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
        const patch = (p.patch ?? {}) as { ai?: { activeProviderId?: string | null; providers?: Record<string, Record<string, unknown> | null> | Record<string, unknown>[] }; projectsRoot?: string; studio?: Partial<StudioSettings> };
        if (patch.studio && typeof patch.studio === 'object') {
          studioCfg = {
            baseUrl: typeof patch.studio.baseUrl === 'string' && patch.studio.baseUrl.trim() ? patch.studio.baseUrl.trim().replace(/\/+$/, '') : studioCfg.baseUrl,
            installDir: typeof patch.studio.installDir === 'string' ? patch.studio.installDir.trim() : studioCfg.installDir,
            modelDir: typeof patch.studio.modelDir === 'string' ? patch.studio.modelDir.trim() : studioCfg.modelDir,
          };
          syncInstallMirror();
        }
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
      case 'roughcut.plan': {
        const plan = buildMockRoughcutPlan(p.episodeId);
        if (!plan) return bad('params', '找不到这一集');
        return ok({ plan });
      }
      case 'roughcut.export': {
        const plan = buildMockRoughcutPlan(p.episodeId);
        if (!plan) return bad('params', '找不到这一集');
        if (!plan.canExport) return bad('empty', '没有可导出的已选版本：先到审片或出片区为镜头选用已归档候选。');
        if (plan.hasWarnings && p.acknowledgeWarnings !== true) return bad('needs_confirm', '粗剪清单里有提醒（缺镜或画幅/帧率/音轨不一致），请先确认提醒再导出。');
        const epIndex = Math.max(0, project.episodes.findIndex((e) => e.id === plan.episodeId));
        const listName = `mock-ep${epIndex + 1}_roughcut-list.md`;
        const videoName = `mock-ep${epIndex + 1}_roughcut.mp4`;
        const result: RoughcutExportResult = {
          files: [
            { format: 'roughcut-list', path: `exports/${listName}`, bytes: 1024, name: listName },
            { format: 'roughcut', path: `exports/${videoName}`, bytes: 4096, name: videoName },
          ],
          plan,
          copied: plan.singleClip,
        };
        return ok(result as unknown as Record<string, unknown>);
      }
      case 'frame.generate': {
        const shotId = String(p.shotId ?? '').trim();
        const target = shotTarget(shotId);
        if (!target) return bad('not_found', `找不到镜头 ${shotId}`);
        const prompt = String(p.prompt ?? '').trim();
        if (!prompt) return bad('params', '先写一下这一镜的开场画面描述，再生成首帧');
        const aspect = String(p.aspect ?? '').trim() || project.settings.aspect || '16:9';
        if (!['16:9', '9:16', '1:1', '4:3', '3:4'].includes(aspect)) return bad('params', '首帧画幅只能是 16:9 / 9:16 / 1:1 / 4:3 / 3:4');
        const now = Date.now();
        const seq = ++mockFrameSeq;
        const id = 'fj_mock_' + seq;
        frameMirror.generateCalls++;
        frameMirror.lastGenerate = { shotId, prompt, promptNeg: String(p.promptNeg ?? '').trim(), aspect, megapixels: '4mp' };
        const sceneIdx = Math.max(0, target.ep.scenes.indexOf(target.scene.id));
        const shotIdx = Math.max(0, target.scene.shots.indexOf(target.shot.id));
        mockFrameJobs.push({
          id,
          shotId: target.shot.id,
          sceneId: target.scene.id,
          episodeId: target.ep.id,
          displayNo: `${sceneIdx + 1}-${shotIdx + 1}`,
          prompt,
          promptNeg: String(p.promptNeg ?? '').trim(),
          aspect,
          megapixels: '4mp',
          size: '160x90',
          modelLabel: 'H3-Image 原生生图 · INT4',
          taskId: 'task_mock_img_' + seq,
          seed: 910000 + seq,
          stage: 'queued',
          createdAtMs: now,
          createdAt: new Date(now).toISOString(),
          updatedAt: new Date(now).toISOString(),
          finishedAt: '',
          archivedAt: '',
          candidateId: null,
          error: null,
        });
        return ok(mockFrameResult());
      }
      case 'frame.jobs': {
        advanceMockFrameJobs();
        return ok(mockFrameResult());
      }
      case 'frame.materialize': {
        const id = String(p.id ?? '').trim();
        const shotId = String(p.shotId ?? '').trim();
        const cand = mockFrameCandidates.find((c) => c.id === id);
        if (!cand) return bad('not_found', `找不到首帧候选 ${id}`);
        if (!project.shots[shotId]) return bad('not_found', `找不到镜头 ${shotId}`);
        if (cand.shotId !== shotId) return bad('params', '这个首帧候选不属于当前镜头');
        const assetId = 'a_' + cand.id;
        const asset: Asset = {
          id: assetId,
          file: 'assets/' + cand.id + '.jpg',
          name: cand.id + '.jpg',
          kind: 'image',
          label: '首帧 ' + cand.displayNo + ' · ' + cand.id.replace(/^fc_/, '').slice(0, 6),
          tags: ['首帧候选'],
          bytes: cand.bytes,
          width: cand.width,
          height: cand.height,
        };
        blobs.set(assetId, 'data:image/jpeg;base64,' + MOCK_POSTER_BASE64);
        return ok({ asset });
      }
      case 'frame.read': {
        const id = String(p.id ?? '').trim();
        if (!mockFrameCandidates.some((c) => c.id === id)) return bad('not_found', `找不到首帧候选 ${id}`);
        return ok({ dataBase64: MOCK_POSTER_BASE64, mime: 'image/jpeg', bytes: MOCK_POSTER_BYTES });
      }
      case 'continuity.extract': {
        const shotId = String(p.shotId ?? '').trim();
        const target = shotTarget(shotId);
        if (!target) return bad('not_found', '找不到这个镜头');
        const next = adjacentShots(project, target.ep.id, shotId).next;
        if (!next) return bad('no_next_shot', '这已经是本集最后一镜，没有下一镜可以接。');
        const takeId = (target.shot.selectedTakeId ?? '').trim();
        if (!takeId) return bad('no_selection', '这一镜还没有选用版本；先在出片区选用一版，再取它的尾帧。');
        const take = mockRenderTakes.find((t) => t.id === takeId);
        if (!take) return bad('no_selection', '当前选用的版本不在候选记录里；请重新选用一版。');
        if (take.shotId !== shotId) return bad('params', '当前选用的版本不属于这一镜');
        const id = 'tc_' + take.id.replace(/^tk_/, '').replace(/[^A-Za-z0-9_-]/g, '');
        let stored = mockTailFrames.get(id);
        if (!stored) {
          stored = {
            id,
            shotId,
            takeId: take.id,
            takeVersion: takeVersionOf(mockRenderTakes, take.id),
            takeDuration: take.duration ?? null,
            createdAt: new Date().toISOString(),
          };
          mockTailFrames.set(id, stored);
        }
        continuityMirror.extractCalls++;
        continuityMirror.lastShotId = shotId;
        const view = mockTailView(stored);
        if (!view) return bad('not_found', '找不到下一镜');
        await delay(160);
        return ok({ candidate: view });
      }
      case 'continuity.read': {
        const id = String(p.id ?? '').trim();
        if (!mockTailFrames.has(id)) return bad('not_found', `找不到尾帧预览 ${id}`);
        return ok({ dataBase64: MOCK_POSTER_BASE64, mime: 'image/jpeg', bytes: MOCK_POSTER_BYTES });
      }
      case 'continuity.apply': {
        const id = String(p.id ?? '').trim();
        const stored = mockTailFrames.get(id);
        if (!stored) return bad('not_found', `找不到尾帧预览 ${id}`);
        const shot = project.shots[stored.shotId];
        if (!shot) return bad('not_found', '来源镜头已经不在工程里了');
        if ((shot.selectedTakeId ?? '') !== stored.takeId) return bad('stale', '上一镜已换版，请重新取当前选用版本的尾帧再给下一镜。');
        const ep = project.episodes.find((e) => e.scenes.some((sid) => project.scenes[sid]?.shots.includes(stored.shotId)));
        const next = ep ? adjacentShots(project, ep.id, stored.shotId).next : null;
        if (!ep || !next) return bad('no_next_shot', '现在没有下一镜可以接这个尾帧了。');
        const source = episodeShotSequence(project, ep.id).find((s) => s.shotId === stored.shotId);
        const assetId = 'a_' + id;
        const asset: Asset = {
          id: assetId,
          file: `assets/${id}.jpg`,
          name: `${id}.jpg`,
          kind: 'image',
          label: `尾帧 ${source?.displayNo || '上一镜'} · V${stored.takeVersion ?? '?'}`,
          tags: ['尾帧续接'],
          bytes: MOCK_POSTER_BYTES,
          width: 160,
          height: 90,
          sourceShotId: stored.shotId,
          sourceTakeId: stored.takeId,
        };
        blobs.set(assetId, 'data:image/jpeg;base64,' + MOCK_POSTER_BASE64);
        continuityMirror.applyCalls++;
        const result: TailFrameApplyResult = { asset, targetShotId: next.shotId, targetDisplayNo: next.displayNo };
        await delay(80);
        return ok(result as unknown as Record<string, unknown>);
      }
      case 'snapshot.create': {
        for (const [shotId, sh] of Object.entries(project.shots)) {
          const takeId = sh.selectedTakeId;
          if (!takeId) continue;
          const take = mockRenderTakes.find((t) => t.id === takeId);
          if (!take || take.shotId !== shotId) return bad('snapshot', `快照前检查文件引用未通过：镜头 ${shotId} 选用的候选找不到原片；没有创建快照`);
        }
        snapshots.unshift({ id: `s${Date.now()}`, note: p.note ?? '', savedAt: new Date().toISOString(), project: structuredClone(project), takes: structuredClone(mockRenderTakes) });
        return ok({ snapshot: snapshots[0] });
      }
      case 'snapshot.list':
        return ok({ snapshots });
      case 'snapshot.restore': {
        const s = snapshots.find((x) => x.id === p.id);
        if (!s) return bad('snapshot', '快照不存在');
        for (const [shotId, sh] of Object.entries(s.project.shots)) {
          const takeId = sh.selectedTakeId;
          if (!takeId) continue;
          const take = mockRenderTakes.find((t) => t.id === takeId);
          if (!take || take.shotId !== shotId) return bad('snapshot', `恢复前检查文件引用未通过：快照里镜头 ${shotId} 选用的候选找不到原片；当前工程没有改动`);
        }
        project = structuredClone(s.project);
        project.revision++;
        return ok({ project, path });
      }
      case 'fountain.import':
        return ok({ ops: [] });
      case 'web.url':
        return ok({ url: null });
      case 'prefs.get':
        return ok({ prefs: { ...mockPrefs } });
      case 'prefs.save': {
        const patch = p.patch && typeof p.patch === 'object' && !Array.isArray(p.patch) ? (p.patch as Record<string, unknown>) : p;
        const clean: Record<string, unknown> = {};
        if ('videoMp' in patch) {
          const mp = typeof patch.videoMp === 'string' ? patch.videoMp.trim() : '';
          if (!(VIDEO_MP_TIERS as readonly string[]).includes(mp)) return bad('params', '分辨率档位无效');
          clean.videoMp = mp;
        }
        if ('audioMode' in patch) {
          if (patch.audioMode !== 'generate' && patch.audioMode !== 'none') return bad('params', '声音偏好只能是 generate 或 none');
          clean.audioMode = patch.audioMode;
        }
        if ('precision' in patch) {
          if (patch.precision !== 'auto' && patch.precision !== 'int4' && patch.precision !== 'int8' && patch.precision !== 'nvfp4') return bad('params', '模型精度偏好无效');
          clean.precision = patch.precision;
        }
        if ('gpuIndex' in patch) {
          const gpu = patch.gpuIndex;
          if (gpu === null || gpu === '') clean.gpuIndex = null;
          else if (typeof gpu === 'number' && Number.isInteger(gpu) && gpu >= 0) clean.gpuIndex = gpu;
          else return bad('params', '显卡序号无效');
        }
        mockPrefs = mergeLocalPrefs(mockPrefs, clean);
        persistMockPrefs();
        prefsMirror.prefsSaves++;
        await delay(30);
        return ok({ prefs: { ...mockPrefs } });
      }
      case 'shot.preflight': {
        // round 09 单镜预检 (mock): same shape as the server, with a simulated Studio preview
        const shotId = String(p.shotId ?? '').trim();
        prefsMirror.preflightCalls++;
        prefsMirror.lastPreflightShot = shotId || null;
        const ctx = mockShotPreflight(shotId, String(p.viewId ?? '').trim(), p.simulateVram === true);
        if ('error' in ctx) return bad('not_found', String(ctx.error ?? '找不到镜头'));
        await delay(110);
        return ok({ preflight: ctx.preflight });
      }
      case 'render.prepare': {
        // round 11/14: freeze the exact input for review (mock fake Studio), optionally reusing a take
        const shotId = String(p.shotId ?? '').trim();
        const view = String(p.viewId ?? '').trim();
        const reuseTakeId = String(p.reuseTakeId ?? '').trim() || null;
        renderMirror.prepareCalls++;
        await delay(80);
        const ctx = mockShotPreflight(shotId, view, false);
        if ('error' in ctx) return bad('not_found', String(ctx.error ?? '找不到镜头'));
        if (!ctx.preflight.ready) return bad('not_ready', `这一镜还不能跑：${ctx.preflight.headline.replace(/^还不能跑：/, '')}`);
        let built: { input: RenderInputStored; digest: string; reuseDiff?: ReturnType<typeof diffRenderInputsBetween> };
        try {
          built = reuseTakeId ? buildMockReusedInput(ctx, reuseTakeId) : buildMockRenderInput(ctx);
        } catch (e) {
          return bad('not_ready', (e as Error).message);
        }
        const now = Date.now();
        const id = `prep_mock_${++mockPrepareSeq}_${Math.random().toString(36).slice(2, 6)}`;
        mockPrepares.set(id, { id, shotId: ctx.shot.id, viewId: view, digest: built.digest, input: built.input, reuseTakeId, createdAtMs: now, expiresAtMs: now + 10 * 60 * 1000 });
        renderMirror.lastPrepareId = id;
        const prepare: RenderPrepareView = {
          prepareId: id,
          shotId: ctx.shot.id,
          displayNo: ctx.displayNo,
          projectId: project.id,
          revision: project.revision,
          expiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
          digest: built.digest,
          input: renderInputView(built.input),
          studioVersion: '0.5.0',
          reuseTakeId,
          reuseDiff: built.reuseDiff ?? [],
        };
        return ok({ prepare });
      }
      case 'render.submit': {
        // round 11: single-use prepare; the same prepareId returns the same job (no duplicate task)
        renderMirror.submitRpcCalls++;
        const prepareId = String(p.prepareId ?? '').trim();
        const rec = mockPrepares.get(prepareId);
        if (!rec) return bad('stale', '这次核对已过期，请重新核对后再点生成');
        if (Date.now() > rec.expiresAtMs) {
          mockPrepares.delete(prepareId);
          return bad('stale', '这次核对已过期，请重新核对后再点生成');
        }
        if (rec.consumedBy) {
          advanceMockRenderJobs(Date.now());
          const existing = mockRenderJobs.find((j) => j.id === rec.consumedBy);
          if (existing) return ok({ job: mockRenderJobView(existing), takes: mockRenderTakes.map(mockTakeView) });
          return bad('stale', '这次核对已过期，请重新核对后再点生成');
        }
        const ctx = mockShotPreflight(rec.shotId, rec.viewId, false);
        if ('error' in ctx) return bad('stale', '这一镜已变化，请重新核对后再点生成');
        let built: { input: RenderInputStored; digest: string };
        try {
          built = rec.reuseTakeId ? buildMockReusedInput(ctx, rec.reuseTakeId) : buildMockRenderInput(ctx);
        } catch {
          return bad('stale', '首帧或文案已变化，请重新核对后再点生成');
        }
        if (built.digest !== rec.digest) return bad('stale', '输入有变化，请重新核对后再点生成');
        const now = Date.now();
        const nowIso = new Date(now).toISOString();
        const id = `job_mock_${++mockJobSeq}`;
        const seed = 400000 + Math.floor(Math.random() * 99999);
        const job: MockRenderJob = {
          id,
          projectId: project.id,
          episodeId: rec.input.episodeId,
          sceneId: rec.input.sceneId,
          shotId: rec.shotId,
          displayNo: rec.input.displayNo,
          prepareId,
          stage: 'checking',
          taskId: `task_mock_${mockJobSeq}`,
          takeId: null,
          input: rec.input,
          error: null,
          createdAtMs: now,
          createdAt: nowIso,
          submittedAt: nowIso,
          finishedAt: null,
          archivedAt: null,
          updatedAt: nowIso,
          seed,
        };
        rec.consumedBy = id;
        mockRenderJobs.push(job);
        renderMirror.submitCalls++;
        renderMirror.lastJobId = id;
        renderMirror.history.push({ jobId: id, stage: 'checking' });
        prefsMirror.generateCalls++;
        await delay(120);
        advanceMockRenderJobs(Date.now());
        return ok({ job: mockRenderJobView(job), takes: mockRenderTakes.map(mockTakeView) });
      }
      case 'legacy.status': {
        // round 22 mock: the preview has no persisted legacy ledger
        return ok({ pendingUnclaimed: [], claimedUnclaimed: [], imported: [], updatedAt: null });
      }
      case 'render.jobs': {
        advanceMockRenderJobs(Date.now());
        return ok({ jobs: mockAnnotatedJobs(), takes: mockAnnotatedTakes() });
      }
      case 'enhance.prepare': {
        // round 21 mock: read-only review for 配音 / 放大 on an archived take
        const shotId = String(p.shotId ?? '').trim();
        const takeId = String(p.takeId ?? '').trim();
        const kindRaw = String(p.kind ?? '').trim();
        if (kindRaw !== 'dub' && kindRaw !== 'upscale') return bad('params', '处理方式无效（只能是配音或放大）');
        const kind = kindRaw as EnhanceKind;
        const t = shotTarget(shotId);
        if (!t) return bad('not_found', '找不到这个镜头');
        const displayNo = `${t.ep.scenes.indexOf(t.scene.id) + 1}-${t.scene.shots.indexOf(shotId) + 1}`;
        const take = mockRenderTakes.find((x) => x.id === takeId && x.shotId === shotId);
        if (!take) return bad('not_found', `找不到候选 ${takeId}`);
        const sourceVersion = takeVersionOf(mockRenderTakes, takeId);
        let prompt: string | undefined;
        let opt: ReturnType<typeof upscalerOption> = null;
        if (kind === 'dub') {
          prompt = String(p.prompt ?? '').trim();
          if (!prompt) return bad('params', '配音需要先写要说的台词（配音文案不能为空）');
        } else {
          opt = upscalerOption(String(p.upscaler ?? '').trim());
          if (!opt) return bad('params', '请选择放大方式');
        }
        await delay(70);
        const id = `enh_mock_${++mockEnhanceSeq}`;
        const now = Date.now();
        const scale = opt?.scale;
        const label = deriveLabel(kind, sourceVersion, opt?.id, scale);
        const summary = deriveSummary(kind, opt?.id, scale);
        mockEnhancePrepares.set(id, {
          id,
          shotId,
          displayNo,
          kind,
          takeId,
          ...(kind === 'dub' ? { prompt } : { upscaler: opt!.id, scale }),
          sourceVersion,
          label,
          summary,
          createdAtMs: now,
          expiresAtMs: now + 10 * 60 * 1000,
        });
        const prepare: EnhancePrepareView = {
          prepareId: id,
          shotId,
          displayNo,
          kind,
          kindLabel: ENHANCE_KIND_LABEL[kind],
          sourceTakeId: takeId,
          sourceVersion,
          sourceAvailable: true,
          sourceDuration: take.duration,
          sourceWidth: take.width,
          sourceHeight: take.height,
          sourceBytes: take.bytes,
          ...(kind === 'dub' ? { prompt } : { upscaler: opt!.id, scale, upscalerLabel: opt!.short }),
          label,
          summary,
          studioVersion: '0.5.0',
          ready: true,
          reasons: [],
          warnings: [],
          expiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
        };
        return ok({ prepare });
      }
      case 'enhance.submit': {
        // round 21 mock: single-use prepare → derived job (archives a new candidate, never selects it)
        const prepareId = String(p.prepareId ?? '').trim();
        const rec = mockEnhancePrepares.get(prepareId);
        if (!rec) return bad('stale', '这次核对已过期，请重新核对后再开始');
        if (rec.consumedBy) {
          advanceMockRenderJobs(Date.now());
          const existing = mockRenderJobs.find((j) => j.id === rec.consumedBy);
          if (existing) return ok({ job: mockRenderJobView(existing), takes: mockRenderTakes.map(mockTakeView) });
          return bad('stale', '这次核对已过期，请重新核对后再开始');
        }
        const take = mockRenderTakes.find((t) => t.id === rec.takeId && t.shotId === rec.shotId);
        const t = shotTarget(rec.shotId);
        if (!take || !t) return bad('stale', '原片已不在，请重新选择要处理的候选');
        const displayNo = `${t.ep.scenes.indexOf(t.scene.id) + 1}-${t.scene.shots.indexOf(rec.shotId) + 1}`;
        const now = Date.now();
        const nowIso = new Date(now).toISOString();
        const id = `job_mock_${++mockJobSeq}`;
        const derive: RenderDeriveStored = {
          kind: rec.kind,
          sourceTakeId: take.id,
          sourceFile: take.file,
          sourceSha256: `mock-${take.id}`,
          sourceBytes: take.bytes,
          sourceWidth: take.width,
          sourceHeight: take.height,
          sourceDuration: take.duration,
          ...(rec.sourceVersion != null ? { sourceVersion: rec.sourceVersion } : {}),
          ...(rec.kind === 'dub' ? { prompt: rec.prompt } : { upscaler: rec.upscaler, scale: rec.scale }),
        };
        const input: RenderInputStored = {
          ...structuredClone(take.input),
          shotId: rec.shotId,
          sceneId: t.scene.id,
          episodeId: t.ep.id,
          displayNo,
          projectId: project.id,
        };
        const job: MockRenderJob = {
          id,
          projectId: project.id,
          episodeId: input.episodeId,
          sceneId: input.sceneId,
          shotId: rec.shotId,
          displayNo,
          prepareId,
          stage: 'checking',
          taskId: `task_mock_${mockJobSeq}`,
          takeId: null,
          input,
          error: null,
          createdAtMs: now,
          createdAt: nowIso,
          submittedAt: nowIso,
          finishedAt: null,
          archivedAt: null,
          updatedAt: nowIso,
          seed: 430000 + mockJobSeq,
          ...(rec.kind === 'upscale' ? { taskKind: 'upscale' as const } : {}),
          derive,
        };
        rec.consumedBy = id;
        mockRenderJobs.push(job);
        prefsMirror.generateCalls++;
        await delay(120);
        advanceMockRenderJobs(Date.now());
        return ok({ job: mockRenderJobView(job), takes: mockRenderTakes.map(mockTakeView) });
      }
      case 'render.queue': {
        // round 12 mock: read-only Studio queue (no real Studio in ?mock=1)
        return ok({
          queue: {
            reachable: true,
            message: null,
            activeId: null,
            pendingCount: 0,
            tasks: mockRenderJobs
              .filter((j) => j.taskId)
              .map((j) => ({
                id: j.taskId!,
                status: j.stage === 'queued' ? 'queued' : j.stage === 'generating' ? 'running' : 'done',
                kind: 'video',
                title: `fake ${j.taskId}`,
                promptExcerpt: j.input.prompt.slice(0, 64),
                createdAt: j.createdAt,
              })),
          },
        });
      }
      case 'render.link':
      case 'render.retryArchive':
        return bad('params', '模拟模式没有可关联或可重试的任务');
      case 'env.probe':
        await delay(160);
        return ok({ report: mockEnvNow() });
      case 'env.setMockState': {
        const next = String(p.state ?? '');
        if (!MOCK_ENV_STATES.includes(next as StudioEnvState)) return bad('params', `未知模拟状态：${next}`);
        envState = next as StudioEnvState;
        studioCfg = { baseUrl: 'http://127.0.0.1:17860', installDir: '', modelDir: studioCfg.modelDir };
        mockInstalledDirs.clear();
        installMirror.installCalls = 0;
        installMirror.failedCalls = 0;
        syncInstallMirror();
        modelPreset = 'fresh';
        modelMirror.installedPreset = modelPreset;
        modelMirror.presetCalls = 0;
        resetMockDownload(true);
        await delay(120);
        return ok({ report: mockEnvNow() });
      }
      case 'env.setMockModelPreset': {
        const next = String(p.preset ?? '');
        if (!['fresh', 'core-vaes', 'video'].includes(next)) return bad('params', `未知模拟已装预设：${next}`);
        modelPreset = next as MockModelPreset;
        modelMirror.installedPreset = modelPreset;
        modelMirror.presetCalls++;
        resetMockDownload(true);
        await delay(80);
        return ok({ report: mockEnvNow() });
      }
      case 'env.download.preview': {
        await delay(90);
        const built = buildMockPreview(p);
        if (built.error || !built.preview) return bad('params', built.error ?? '无法生成变化清单');
        modelMirror.previewCalls++;
        return ok({ preview: built.preview });
      }
      case 'env.download.start': {
        if (p.confirm !== true) return bad('params', '下载前需要单独确认（confirm: true）');
        const built = buildMockPreview(p);
        if (built.error || !built.preview) return bad('params', built.error ?? '无法生成变化清单');
        const preview = built.preview;
        if (String(p.planId ?? '') !== preview.planId) {
          return bad('stale', '模型文件或下载源在核对后有变化，请重新核对后再确认');
        }
        if (preview.blockedReason) return bad('blocked', preview.blockedReason);
        if (preview.allInstalled) return ok({ started: false, allInstalled: true, preview, job: mockJob ? structuredClone(mockJob) : null });
        if (mockJob && mockJob.status === 'running') {
          return bad('busy', '已有一个模型下载任务在进行中；等它结束或在 Tela Studio 里查看后再试');
        }
        modelMirror.downloadCalls++;
        const sourceChanged = preview.sourceChanged;
        if (sourceChanged) {
          mockDownloadSource = preview.source;
          modelMirror.settingsWrites++;
        }
        modelMirror.downloadSource = mockDownloadSource;
        modelMirror.lastDownloadRequest = { modelIds: [...preview.modelIds], source: preview.source };
        const nowIso = new Date().toISOString();
        const simFail = preview.simulated === true && p.simulateFailure === true;
        const job: DownloadJob = {
          id: `mock_dl_${Date.now().toString(36)}`,
          baseUrl: studioCfg.baseUrl,
          modelsDir: preview.modelsDir,
          source: preview.source,
          existingSource: preview.existingSource,
          sourceChanged,
          planId: preview.planId,
          modelIds: [...preview.modelIds],
          items: preview.newItems.map((i) => ({
            id: i.id,
            name: i.name,
            filename: i.filename,
            category: i.category,
            sizeGb: i.sizeGb,
            state: 'pending' as const,
          })),
          status: 'running',
          error: null,
          progressText: '已交给 Tela Studio，正在准备下载…',
          elapsedSec: 0,
          startedAt: nowIso,
          finishedAt: null,
          lastSeenAt: nowIso,
          simulated: true,
        };
        mockJob = job;
        modelMirror.jobStatus = job.status;
        const startedAtMs = Date.now();
        const failAt = job.items.length > 1 ? 1 : 0;
        let idx = 0;
        if (mockDownloadTimer) clearInterval(mockDownloadTimer);
        mockDownloadTimer = setInterval(() => {
          if (!mockJob || mockJob.status !== 'running') {
            if (mockDownloadTimer) {
              clearInterval(mockDownloadTimer);
              mockDownloadTimer = null;
            }
            return;
          }
          const curJob = mockJob;
          curJob.elapsedSec = Math.round((Date.now() - startedAtMs) / 100) / 10;
          const cur = curJob.items[idx];
          if (!cur) {
            finishMockJob(curJob, null);
            return;
          }
          if (cur.state === 'pending') {
            cur.state = 'downloading';
            curJob.progressText = `正在下载：${cur.name}`;
          } else if (cur.state === 'downloading') {
            if (simFail && idx === failAt) {
              cur.state = 'failed';
              finishMockJob(curJob, `模拟一项中断：第 ${idx + 1} 项「${cur.name}」下载失败`);
              return;
            }
            cur.state = 'verifying';
            curJob.progressText = `正在校验：${cur.name}`;
          } else if (cur.state === 'verifying') {
            cur.state = 'installed';
            mockDownloadedIds.add(cur.id);
            idx++;
            curJob.progressText = `已下好 ${idx}/${curJob.items.length} 项`;
            if (idx >= curJob.items.length) finishMockJob(curJob, null);
          }
          modelMirror.jobStatus = curJob.status;
        }, 220);
        return ok({ started: true, allInstalled: false, preview, job: structuredClone(job) });
      }
      case 'env.download.status': {
        await delay(30);
        return ok({ job: mockJob ? structuredClone(mockJob) : null, studio: { reachable: true } });
      }
      case 'env.studio.save': {
        // mirrors src/server/api.ts env.studio.save: loopback address + user-chosen folder only
        const rawUrl = String(p.baseUrl ?? '').trim() || 'http://127.0.0.1:17860';
        const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
        let parsed: URL | null = null;
        try {
          parsed = new URL(withScheme);
        } catch {
          parsed = null;
        }
        const host = parsed?.hostname.toLowerCase() ?? '';
        const loopback = !!parsed && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host) && !parsed.username && !parsed.password;
        if (!parsed || !loopback || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
          return bad('params', 'Studio 地址必须是本机回环地址，例如 http://127.0.0.1:17860（不会连接外网）');
        }
        const installDir = String(p.installDir ?? '').trim();
        // the preview cannot read the disk; any absolute-looking folder is accepted and treated as found
        if (installDir && !/^[a-zA-Z]:[\\/]|^\//.test(installDir)) {
          return bad('params', '请输入完整的安装目录路径（例如 D:\\Apps\\TelaStudio），或留空自动查找常见位置');
        }
        studioCfg = { ...studioCfg, baseUrl: `${parsed.protocol}//${parsed.host}`, installDir: installDir.replace(/\//g, '\\').replace(/\\+$/, '') };
        if (studioCfg.installDir && envState === 'not-found') envState = 'installed-not-running';
        syncInstallMirror();
        await delay(120);
        return ok({ studio: { ...studioCfg } });
      }
      case 'env.install.plan': {
        const targetDir = typeof p.targetDir === 'string' ? p.targetDir : undefined;
        await delay(120);
        return ok({ plan: mockInstallPlan(targetDir) });
      }
      case 'env.install': {
        if (p.confirm !== true) return bad('params', '安装前需要单独确认（confirm: true）');
        const targetDir = String(p.targetDir ?? '').trim();
        if (!targetDir) return bad('params', '缺少安装目标目录（targetDir）');
        const plan = mockInstallPlan(targetDir);
        if (String(p.planId ?? '') !== plan.planId) return bad('stale', '目标目录或安装计划已经变化，请重新核对安装计划后再确认');
        if (!plan.installable) return bad('blocked', plan.blockReason ?? '当前目标目录不能安装');
        installMirror.installCalls++;
        await delay(650);
        if (p.simulateFailure === true) {
          installMirror.failedCalls++;
          return bad('install', '模拟下载中断：校验没有通过，临时文件已清理，目标目录没有改动；可以重试。');
        }
        const key = plan.targetPath.toLowerCase().replace(/\\+$/, '');
        mockInstalledDirs.set(key, plan.targetPath);
        studioCfg = { ...studioCfg, installDir: plan.targetPath };
        envState = 'installed-not-running';
        syncInstallMirror();
        return ok({
          installDir: plan.targetPath,
          targetPath: plan.targetPath,
          version: plan.version,
          bytes: plan.source.zipBytes,
          log: [
            '（模拟）校验文件与 SHA-256 通过',
            `（模拟）已写入独立安装目录：${plan.targetPath}`,
            '（模拟）没有启动、结束或重启任何 Studio 进程',
          ],
          studio: { ...studioCfg },
        });
      }
      default:
        return bad('unknown-method', `mock 未实现：${method}`);
    }
  };

  return {
    mode: 'mock',
    call: async <T>(method: string, params?: Record<string, unknown>) => {
      await delay(40);
      return unwrap<T>(await handle(method, params));
    },
    onExternalChange: () => () => undefined,
    openLink: () => Promise.resolve(),
    requestFullscreen: () => Promise.resolve(),
    download: () => Promise.resolve(),
  };
}
