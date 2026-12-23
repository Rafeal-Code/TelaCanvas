// The single RPC dispatcher shared by the MCP transport and the web transport.
// Every method returns the same envelope: { ok:true, ...data } on success, or throws ApiError
// (transports turn that into { ok:false, error:{ code, message, detail? } }).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fountainOps, parseFountain, toFountain } from '../core/fountain';
import { createSampleProject } from '../core/sample';
import { runLint } from '../core/lint';
import { newId } from '../core/ids';
import { toPipeline } from '../core/pipeline';
import { toScriptMarkdown } from '../core/markdown';
import { toStoryboardCsv } from '../core/csv';
import { toStoryboardXlsx } from '../core/xlsx';
import { SKILLS, skillById } from '../core/skills';
import { castOf, estimateSceneSeconds, episodeTotals, locationName, sceneHeading, sceneNumber, shotSummary as shotSummaryOf, shotsOf, totals } from '../core/selectors';
import { MAX_SHOT_SECONDS, MIN_SHOT_SECONDS, SHOT_STATUS_LABEL } from '../core/types';
import type { Asset, Custom, Episode, Project, Scene, Shot, ShotStatus } from '../core/types';
import {
  applyProposalChanges,
  clipProposalText,
  formatProposalValue,
  isProposalField,
  PROPOSAL_FIELD_LABEL,
  PROPOSAL_FIELDS,
  PROPOSAL_TEXT_FIELDS,
  proposalPreview,
  proposalValueEquals,
  proposalValueOf,
} from '../core/proposals';
import type { ProposalChange, ProposalDraftView, ProposalField, ProposalValue, ProposalView } from '../core/proposals';
import type { ProviderCfg } from './config';
import { chatCompletion, testProvider } from './ai';
import {
  assetFileAvailable,
  assetSourcePath,
  copyAssetIntoProject,
  kindOf,
  linkFile,
  pickNativePaths,
  readAssetBase64,
  resolveFrozenSourcePath,
  storeFile,
  trashAssetFile,
  UploadManager,
} from './assets';
import { clearAssetPreviews, MediaGrants, prepareAssetMedia, readMediaChunk, resolveAssetSource, resolveMediaFile } from './media';
import type { MediaFileInfo, MediaPrepareKind, MediaRun, MediaTargetKind, MediaVariant } from './media';
import { mimeOfExt } from '../core/mime';
import { applyConfigPatch, loadConfig, loadCustom, publicConfig, providerById, saveConfig, saveCustom } from './config';
import type { Config, PublicConfig } from './config';
import { ApiError, asciiSlug, displayPath, resolvePaths, VERSION } from './env';
import type { Paths } from './env';
import { buildSkillPrompt, parseSkillOutput, skillKnowledge, validateSkillOps } from './skills';
import { looksLikeStudioInstall, normalizeBaseUrl, parseLoopbackUrl, probeStudioEnv, probeStudioIdentity } from './studioEnv';
import type { StudioEnvReport } from '../core/studioEnv';
import { composeShotPrompt } from '../core/prompts';
import { buildShotPreflight as composeShotPreflight, describeEffectiveModel, mergeLocalPrefs, preflightPurposeFor, resolvedAudioMode, videoSizeFor, VIDEO_MP_TIERS } from '../core/shotPreflight';
import type { LocalPrefs, ShotPreflight, StudioShotPreview } from '../core/shotPreflight';
import { buildRefPlan, refItemsOf, renderModeOf } from '../core/refs';
import { buildRenderStudioParams, deriveLabel, deriveSummary, diffRenderInputs, diffRenderInputsBetween, ENHANCE_KIND_LABEL, RENDER_STAGE_LABEL, RENDER_VERSION_COUNT, renderDeriveView, renderInputView, upscalerOption } from '../core/render';
import type {
  EnhanceKind,
  EnhancePrepareView,
  RenderDeriveStored,
  RenderDeriveView,
  RenderDiffCurrent,
  RenderInputStored,
  RenderJobView,
  RenderPrepareView,
  RenderQueueView,
  RenderRefStored,
  RenderTakeView,
  UpscalerChoice,
} from '../core/render';
import { takeVersionOf } from '../core/continuity';
import type { BatchItemStored, BatchPlan, BatchPlanShot, BatchSkippedStored, BatchView, StoredBatch } from '../core/batch';
import { batchView, loadStoredBatches, newBatchId, shotDuration, updateStoredBatches } from './batch';
import { loadLocalPrefs, saveLocalPrefs } from './prefs';
import { importLegacyScan, legacyClaimUnclaimed, legacyDismissUnclaimed, legacyLedgerView, pickLegacyBackupFile, scanLegacySource } from './legacy';
import type { LegacyScanRecord } from './legacy';
import { previewShotOnStudio, requestStudioPreviewParams } from './shotPreview';
import {
  fetchStudioQueue,
  findRenderTake,
  linkRenderJobToTask,
  loadRenderJobs,
  loadRenderTakes,
  markRenderSplitReview,
  newRenderJobId,
  newRenderPrepareId,
  newSubmissionId,
  RENDER_PREPARE_TTL_MS,
  reconcileRenderJobs,
  renderJobView,
  renderTakeView,
  requestStudioGenerate,
  resolveTakeSource,
  retryRenderArchive,
  safeStudioMessage,
  takeAsAsset,
  takesUsingAsset,
  updateRenderLedger,
  uploadFrame,
  uploadFirstFrame,
} from './render';
import type { RenderSubmissionState, RenderWriteFile, StoredRenderJob } from './render';
import { buildRoughcutPlan, exportRoughcut, RoughcutError } from './roughcut';
import { FrameGenError, materializeFrameCandidate, readFrameCandidateImage, reconcileFrameJobs, startFrameJob } from './frameGen';
import { buildFrameStudioParams, FRAME_ASPECTS, FRAME_MEGAPIXELS } from '../core/frameGen';
import type { FrameInputView } from '../core/frameGen';
import { ContinuityError, extractTailFrameCandidate, materializeTailFrameCandidate, readTailFrameImage } from './continuity';
import { executeStudioInstall, planStudioInstall } from './studioInstall';
import type { StudioInstallSource } from '../core/studioInstall';
import { buildDownloadChangeList, parseDownloadRequest } from '../core/modelDownload';
import type { DownloadJob, DownloadPreview } from '../core/modelDownload';
import { buildModelPlan } from '../core/modelPlan';
import {
  fetchStudioTask,
  loadDownloadJob,
  newDownloadJobId,
  reconcileDownloadJob,
  saveDownloadJob,
  startStudioModelDownload,
} from './studioDownload';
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

// ---------------------------------------------------------------------------
// 选中的镜头（会话内，不写进 project.json）
// ---------------------------------------------------------------------------

/** A view keeps its selection alive with pings; a view that stops pinging (closed panel/tab) is dropped. */
export const SELECTION_TTL_MS = 60_000;

// ---------------------------------------------------------------------------
// 镜头修改提案（会话内，不写进 project.json；用户核对前不改工程）
// ---------------------------------------------------------------------------

/** A proposal waits in memory for the user to accept/dismiss it; older ones expire. */
export const PROPOSAL_TTL_MS = 30 * 60_000;
/** "仅本次" drafts live only in this server session. */
export const PROPOSAL_DRAFT_TTL_MS = 4 * 60 * 60_000;

/** One structured proposal for a shot (in memory only). */
export interface ShotProposalRecord {
  id: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  displayNo: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  createdAt: string;
  expiresAt: number;
}

/** "仅本次" draft accepted by one panel view for one shot; never written to project.json. */
export interface ShotDraftRecord {
  id: string;
  proposalId: string;
  viewId: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  displayNo: string;
  baseRevision: number;
  summary: string;
  changes: ProposalChange[];
  acceptedAt: string;
  expiresAt: number;
}

/** Round 11: one-time prepared submission bound to project + shot + frozen input + Studio origin. */
interface RenderPrepareRecord {
  id: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  viewId: string;
  shotId: string;
  digest: string;
  input: RenderInputStored;
  studioBaseUrl: string;
  studioVersion: string | null;
  /** Round 14: frozen take whose input is reused for "按这版参数再出一版" (null = current shot) */
  reuseTakeId: string | null;
  createdAt: number;
  expiresAt: number;
  consumedBy?: string;
}

/** Round 21: one-time prepared dub/upscale operation bound to a source take + frozen prompt/preset. */
interface EnhancePrepareRecord {
  id: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  shotId: string;
  displayNo: string;
  kind: EnhanceKind;
  derive: RenderDeriveStored;
  input: RenderInputStored;
  studioBaseUrl: string;
  studioVersion: string | null;
  prompt?: string;
  upscaler?: UpscalerChoice;
  scale?: number;
  label: string;
  summary: string;
  ready: boolean;
  reasons: string[];
  warnings: string[];
  view: EnhancePrepareView;
  createdAt: number;
  expiresAt: number;
  consumedBy?: string;
}

/** One panel view's pick. Only in memory for the life of this server process. */
export interface PanelSelectionRecord {
  viewId: string;
  viewKind: string;
  projectPath: string;
  projectKey: string;
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  /** per-view monotonic counter: an older set/clear arriving late never overwrites a newer pick */
  seq: number;
  selectedAt: string;
  selectedRevision: number;
  lastSeenAt: number;
}

export interface SelectedShotAssetSummary {
  id: string;
  missing?: boolean;
  available?: boolean;
  label?: string;
  name?: string;
  kind?: Asset['kind'];
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  bytes?: number;
}

export interface SelectionSnapshot {
  ok: true;
  selected: boolean;
  ambiguous?: boolean;
  reason?: 'no-project' | 'no-selection' | 'target-missing' | 'stale' | 'ambiguous';
  message: string;
  project?: { id: string; key: string; title: string; revision: number };
  revision?: number;
  episode?: { id: string; index: number; title: string };
  scene?: { id: string; no: number; title: string; heading: string; setting: string; location: string; time: string };
  shot?: {
    id: string;
    displayNo: string;
    sceneId: string;
    duration: number;
    size: string;
    angle: string;
    movement: string;
    visual: string;
    dialogue: string;
    sfx: string;
    music: string;
    transition: string;
    prompt: string;
    negative: string;
    status: ShotStatus;
    statusLabel: string;
    notes: string;
    refs: { id: string; kind: 'character' | 'location' | 'asset' | 'unknown'; name: string }[];
    firstFrame: SelectedShotAssetSummary | null;
    lastFrame: SelectedShotAssetSummary | null;
  };
  selection?: { viewId: string; viewKind: string; seq: number; selectedAt: string; selectedRevision: number };
  changedSinceSelected?: boolean;
  selectedVersion?: {
    basis: 'shot-fields' | 'archived-take';
    status: ShotStatus;
    statusLabel: string;
    firstFrame: SelectedShotAssetSummary | null;
    lastFrame: SelectedShotAssetSummary | null;
    takeId: string | null;
    availableVersions: { id: string; label: string }[];
    note: string;
  };
  candidates?: {
    viewId: string;
    viewKind: string;
    episodeId: string;
    sceneId: string;
    shotId: string;
    displayNo: string;
    sceneTitle: string;
    selectedAt: string;
  }[];
  /** a proposal waiting for the user to review in the panel (in-memory, not applied) */
  pendingProposal?: { id: string; summary: string; createdAt: string };
  /** a "仅本次" draft the user already accepted for this shot */
  acceptedDraft?: { id: string; proposalId: string; summary: string; acceptedAt: string; viewId: string };
}

function resolveSelectionTarget(
  project: Project,
  episodeId: string,
  sceneId: string,
  shotId: string,
): { episode: Episode; scene: Scene; shot: Shot; sceneNo: number; shotNo: number; no: string } | null {
  const episode = project.episodes.find((e) => e.id === episodeId);
  if (!episode) return null;
  const scene = project.scenes[sceneId];
  if (!scene || !episode.scenes.includes(sceneId)) return null;
  const shot = project.shots[shotId];
  if (!shot || shot.sceneId !== sceneId) return null;
  const sceneIndex = episode.scenes.indexOf(sceneId);
  const shotIndex = scene.shots.indexOf(shotId);
  if (sceneIndex < 0 || shotIndex < 0) return null;
  return { episode, scene, shot, sceneNo: sceneIndex + 1, shotNo: shotIndex + 1, no: `${sceneIndex + 1}-${shotIndex + 1}` };
}

/** Test seams for the guided Studio install (the shipped server uses the pinned upstream release). */
export interface StoryDeskDeps {
  studioSource?: StudioInstallSource;
  studioFetch?: typeof fetch;
  studioNow?: () => Date;
  studioStatfs?: (path: string) => { freeGb: number; path: string } | null;
  /** round 10 media previews: test seams for the FFmpeg runner and grant clock */
  mediaRun?: MediaRun;
  mediaFfmpeg?: string;
  mediaNow?: () => number;
  /** round 12: test seam for simulating a full disk / interrupted archive write */
  renderWriteFile?: RenderWriteFile;
}

/** Wires the stores together and answers every RPC method. One instance per server process. */
export class StoryDeskApp {
  readonly paths: Paths;
  readonly store: ProjectStore;
  readonly uploads = new UploadManager();
  private readonly deps: StoryDeskDeps;
  private configValue: Config;
  private customValue: Custom;
  private webUrlValue: string | null = null;
  /** active user-session shot picks, keyed by panel viewId; never persisted */
  private readonly selections = new Map<string, PanelSelectionRecord>();
  /** latest pending proposal per shotId (in memory; the newest proposal replaces the old one) */
  private readonly proposals = new Map<string, ShotProposalRecord>();
  /** "仅本次" drafts keyed by `${viewId}::${shotId}` (in memory; project.json untouched) */
  private readonly drafts = new Map<string, ShotDraftRecord>();
  private lastActivePath: string | null = null;
  /** round 08: latest confirmed model download job (persisted in <dataDir>/studio-download.json) */
  private downloadJob: DownloadJob | null = null;
  /** round 09: this machine's device / workflow preferences (<dataDir>/prefs.json, never project.json) */
  private localPrefs: LocalPrefs;
  /** round 10: short-lived media grants for the controlled /media endpoint */
  private readonly mediaGrants: MediaGrants;
  /** round 11: one-time prepared submissions (in memory; the job ledger itself is persisted per project) */
  private readonly renderPrepares = new Map<string, RenderPrepareRecord>();
  /** round 21: one-time prepared dub/upscale derivations (in memory; the job/take ledger is persisted) */
  private readonly enhancePrepares = new Map<string, EnhancePrepareRecord>();
  /** round 22: recent read-only legacy scans (in memory; import + unclaimed ledger persist per project) */
  private readonly legacyScans = new Map<string, LegacyScanRecord>();
  /** round 20: serializes batch advancement so concurrent polls never double-dispatch a shot */
  private batchQueue: Promise<void> = Promise.resolve();

  constructor(paths?: Paths, deps: StoryDeskDeps = {}) {
    this.paths = paths ?? resolvePaths();
    this.deps = deps;
    this.configValue = loadConfig(this.paths);
    this.customValue = loadCustom(this.paths);
    this.downloadJob = loadDownloadJob(this.paths);
    this.localPrefs = loadLocalPrefs(this.paths);
    this.mediaGrants = new MediaGrants({ now: deps.mediaNow });
    this.store = new ProjectStore(
      this.paths,
      () => this.projectsRoot(),
      () => this.customValue,
      (path) => {
        // switching to another project (or closing one) drops picks, proposals and drafts: 切工程清空
        if (path !== this.lastActivePath) {
          this.lastActivePath = path;
          this.selections.clear();
          this.proposals.clear();
          this.drafts.clear();
          this.mediaGrants.clear();
          this.renderPrepares.clear();
          this.enhancePrepares.clear();
          this.legacyScans.clear();
        }
        this.configValue.lastProject = path ?? undefined;
        saveConfig(this.paths, this.configValue);
      },
      (project, ops, projectDir) => this.validateRenderOps(project, ops, projectDir),
    );
  }

  /** Round 14: validate render-related project ops against the take ledger and files before writing. */
  private validateRenderOps(project: Project, ops: unknown[], projectDir: string): void {
    for (const raw of ops) {
      if (!raw || typeof raw !== 'object') continue;
      const o = raw as Record<string, unknown>;
      if (o.op === 'select_take') {
        const shotId = str(o.id);
        if (!project.shots[shotId]) continue; // applyOps reports the missing shot
        const rawTake = o.takeId;
        if (rawTake === null || rawTake === undefined || rawTake === '') continue;
        const takeId = str(rawTake).trim();
        const take = findRenderTake(projectDir, takeId);
        if (!take) throw new ApiError('params', `选版失败：找不到候选 ${takeId}`);
        if (take.shotId !== shotId) throw new ApiError('params', '选版失败：这个候选不属于当前镜头');
        if (take.projectId && take.projectId !== project.id) throw new ApiError('params', '选版失败：这个候选不属于当前工程');
        const src = resolveTakeSource(projectDir, take);
        if (!src || !existsSync(src)) throw new ApiError('params', '选版失败：候选原片文件已不在工程目录里');
      }
      if (o.op === 'remove_asset') {
        const assetId = str(o.id);
        if (project.assets[assetId]) this.assertAssetDeleteSafe(projectDir, project, assetId);
      }
      if (o.op === 'add_asset') {
        const rawAsset = o.asset;
        if (!rawAsset || typeof rawAsset !== 'object' || Array.isArray(rawAsset)) throw new ApiError('params', '新增素材失败：缺少素材内容');
        const a = rawAsset as Record<string, unknown>;
        const id = str(a.id).trim();
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new ApiError('params', `新增素材失败：素材编号无效`);
        if (project.assets[id]) throw new ApiError('params', `新增素材失败：素材 ${id} 已存在`);
        const file = str(a.file).trim();
        if (!/^assets\/[A-Za-z0-9._-]+$/.test(file)) throw new ApiError('params', '新增素材失败：素材路径必须是 assets 目录里的英文文件名');
        const assetsRoot = resolve(projectDir, 'assets');
        const abs = resolve(projectDir, file);
        if (abs !== assetsRoot && !abs.startsWith(assetsRoot + sep())) throw new ApiError('params', '新增素材失败：素材路径越出了工程素材目录');
        if (!existsSync(abs)) throw new ApiError('params', '新增素材失败：素材文件不在工程素材目录里');
        const kind = str(a.kind);
        if (kind !== 'image' && kind !== 'video' && kind !== 'audio' && kind !== 'text') throw new ApiError('params', '新增素材失败：素材类型无效');
        // Round 18: tail-frame provenance must point at a real shot + its archived take
        if (a.sourceShotId !== undefined || a.sourceTakeId !== undefined) {
          const sourceShotId = str(a.sourceShotId).trim();
          const sourceTakeId = str(a.sourceTakeId).trim();
          if (!/^[A-Za-z0-9_-]{1,80}$/.test(sourceShotId) || !/^[A-Za-z0-9_-]{1,80}$/.test(sourceTakeId)) {
            throw new ApiError('params', '新增素材失败：尾帧来源信息无效');
          }
          if (!project.shots[sourceShotId]) throw new ApiError('params', '新增素材失败：尾帧来源镜头不存在');
          const sourceTake = findRenderTake(projectDir, sourceTakeId);
          if (!sourceTake || sourceTake.shotId !== sourceShotId) {
            throw new ApiError('params', '新增素材失败：尾帧来源候选不属于该镜头');
          }
        }
      }
    }
  }

  /** Round 14/18/19: deleting an asset must not break archived takes that froze it as a frame or reference. */
  private assertAssetDeleteSafe(projectDir: string, project: Project, assetId: string): void {
    const asset = project.assets[assetId];
    if (!asset) return;
    const used = takesUsingAsset(loadRenderTakes(projectDir), assetId);
    if (used.length) {
      const label = asset.label || asset.name || assetId;
      const roles = new Set<string>();
      for (const u of used) for (const r of u.roles) roles.add(r === 'firstFrame' ? '首帧' : r === 'lastFrame' ? '尾帧' : '参考图');
      const ordered = ['首帧', '尾帧', '参考图'].filter((r) => roles.has(r));
      const role = ordered.length > 1 ? ordered.join('或') : ordered[0];
      throw new ApiError(
        'params',
        `删除前检查文件引用未通过：素材「${label}」被 ${used.length} 个已归档候选用作${role}；删除会让这些版本无法按原参数再出一版。请保留这个素材。`,
      );
    }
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

  /** Round 10/11: resolve a short-lived media grant (asset or candidate take) for /media. */
  resolveMediaToken(token: string): { file: MediaFileInfo; variant: MediaVariant; assetId: string; kind: MediaTargetKind } | { code: 'unauthorized' | 'not_found' | 'missing' } {
    const grant = this.mediaGrants.resolve(token);
    if (!grant) return { code: 'unauthorized' };
    if (!this.store.activePath || this.store.activePath !== grant.projectPath) return { code: 'not_found' };
    const project = this.store.activeProject;
    const dir = this.store.projectDir();
    if (!project || !dir) return { code: 'not_found' };
    let asset;
    if (grant.kind === 'take') {
      const take = findRenderTake(dir, grant.assetId);
      if (!take) return { code: 'not_found' };
      if (!resolveTakeSource(dir, take)) return { code: 'missing' };
      asset = takeAsAsset(take);
    } else {
      asset = project.assets[grant.assetId];
    }
    if (!asset) return { code: 'not_found' };
    const file = resolveMediaFile(dir, asset, grant.variant);
    if (!file) return { code: 'missing' };
    return { file, variant: grant.variant, assetId: grant.assetId, kind: grant.kind };
  }

  publicConfig(): PublicConfig {
    // these go to the panel for display only (projects dialog, settings 存储) — expand Windows
    // 8.3 short names so they read with long folder names, like the per-project rows already do
    const shown = { ...this.paths, dataDir: displayPath(this.paths.dataDir) };
    return publicConfig(shown, this.configValue, displayPath(this.projectsRoot()));
  }

  /**
   * Round 08: probe Studio fresh and compute the change list for the panel's selection.
   * Read-only; throws when Studio is not connected.
   */
  private async buildDownloadPreview(p: Record<string, unknown>): Promise<DownloadPreview> {
    const parsed = parseDownloadRequest(p);
    if (!parsed.ok) throw new ApiError('params', parsed.error);
    const studio = this.configValue.studio;
    const report = await probeStudioEnv({
      baseUrl: studio.baseUrl,
      installDir: studio.installDir || undefined,
      modelDir: studio.modelDir || undefined,
      fetchImpl: this.deps.studioFetch,
      statfsImpl: this.deps.studioStatfs,
    });
    if (report.state !== 'connected' || !report.models || !report.models.available) {
      throw new ApiError('not_connected', `连接不到可用的 Tela Studio：${report.summary}`);
    }
    const plan = buildModelPlan({
      snapshot: report.models,
      purposes: parsed.request.purposes,
      precision: parsed.request.precision,
      gpuIndex: parsed.request.gpuIndex,
      overrides: parsed.request.overrides,
    });
    return buildDownloadChangeList({
      plan,
      snapshot: report.models,
      facts: report.facts,
      source: parsed.request.source,
      baseUrl: report.baseUrl,
      simulated: report.simulated,
    });
  }

  private persistDownloadJob(job: DownloadJob): void {
    this.downloadJob = job;
    try {
      saveDownloadJob(this.paths, job);
    } catch {
      /* keep the in-memory record even if the data dir is temporarily unwritable */
    }
  }

  /**
   * Round 09: validate and save this machine's device / workflow preferences to
   * <dataDir>/prefs.json. Never touches project.json; unknown or out-of-range values are refused.
   */
  private saveLocalPrefsFrom(p: Record<string, unknown>): LocalPrefs {
    const patch = p.patch && typeof p.patch === 'object' && !Array.isArray(p.patch) ? (p.patch as Record<string, unknown>) : p;
    const clean: Record<string, unknown> = {};
    if ('videoMp' in patch) {
      const mp = typeof patch.videoMp === 'string' ? patch.videoMp.trim() : '';
      if (!(VIDEO_MP_TIERS as readonly string[]).includes(mp)) throw new ApiError('params', '分辨率档位无效');
      clean.videoMp = mp;
    }
    if ('audioMode' in patch) {
      if (patch.audioMode !== 'generate' && patch.audioMode !== 'none') throw new ApiError('params', '声音偏好只能是 generate 或 none');
      clean.audioMode = patch.audioMode;
    }
    if ('precision' in patch) {
      const prec = patch.precision;
      if (prec !== 'auto' && prec !== 'int4' && prec !== 'int8' && prec !== 'nvfp4') throw new ApiError('params', '模型精度偏好无效');
      clean.precision = prec;
    }
    if ('gpuIndex' in patch) {
      const gpu = patch.gpuIndex;
      if (gpu === null || gpu === '') clean.gpuIndex = null;
      else if (typeof gpu === 'number' && Number.isInteger(gpu) && gpu >= 0) clean.gpuIndex = gpu;
      else throw new ApiError('params', '显卡序号无效');
    }
    const next = mergeLocalPrefs(this.localPrefs, clean);
    this.localPrefs = saveLocalPrefs(this.paths, next);
    return this.localPrefs;
  }

  /**
   * Round 09 单镜预检: read-only. Combines the project shot (with the accepted 「仅本次」 draft),
   * file checks, a fresh env probe, the model plan for first-frame video and Studio's preview-cmd.
   * Never writes the project, never changes prefs, never submits generation or downloads.
   */
  /** Resolve the shot (applying the accepting view's 仅本次 draft) shared by preflight and submit. */
  private resolveShotContext(p: Record<string, unknown>): {
    project: Project;
    activePath: string;
    shot: Shot;
    scene: Scene;
    episode: Episode;
    displayNo: string;
    viewId: string;
  } {
    const shotId = str(p.shotId).trim();
    if (!shotId) throw new ApiError('params', '缺少镜头（shotId）');
    this.store.refreshIfStale();
    const project = this.requireActive();
    const activePath = this.store.activePath!;
    let shot = project.shots[shotId];
    if (!shot) throw new ApiError('not_found', `找不到镜头 ${shotId}`);
    const scene = project.scenes[shot.sceneId];
    if (!scene) throw new ApiError('not_found', '镜头所属的场次已不存在');
    const episode = project.episodes.find((e) => e.scenes.includes(scene.id));
    if (!episode) throw new ApiError('not_found', '镜头所属的集已不存在');
    const sceneIndex = episode.scenes.indexOf(scene.id);
    const shotIndex = scene.shots.indexOf(shotId);
    if (sceneIndex < 0 || shotIndex < 0) throw new ApiError('not_found', '镜头不在场次的顺序里');
    const displayNo = `${sceneIndex + 1}-${shotIndex + 1}`;
    const viewId = str(p.viewId).trim();
    if (viewId) {
      const key = `${viewId}::${shotId}`;
      const draft = this.drafts.get(key);
      if (draft) {
        const projectKey = this.projectKey(activePath);
        const wrong = draft.projectPath !== activePath || draft.projectId !== project.id || draft.projectKey !== projectKey;
        const reason = wrong ? 'project-changed' : this.proposalStaleReason(project, draft);
        if (reason) this.drafts.delete(key);
        else shot = applyProposalChanges(shot, draft.changes);
      }
    }
    return { project, activePath, shot, scene, episode, displayNo, viewId };
  }

  private async computeShotPreflight(p: Record<string, unknown>): Promise<ShotPreflight> {
    const { project, shot, scene, displayNo } = this.resolveShotContext(p);
    const studio = this.configValue.studio;
    let env: StudioEnvReport | null = null;
    let envError: string | null = null;
    try {
      env = await probeStudioEnv({
        baseUrl: studio.baseUrl,
        installDir: studio.installDir || undefined,
        modelDir: studio.modelDir || undefined,
        fetchImpl: this.deps.studioFetch,
        statfsImpl: this.deps.studioStatfs,
      });
    } catch (error) {
      envError = errorMessage(error);
    }
    const mode = renderModeOf(shot);
    const modelPlan =
      env && env.state === 'connected' && env.compatible && env.models
        ? buildModelPlan({
            snapshot: env.models,
            purposes: [preflightPurposeFor(mode)],
            precision: this.localPrefs.precision,
            gpuIndex: this.localPrefs.gpuIndex,
          })
        : null;
    const dir = this.requireProjectDir();
    const assetFileExists: Record<string, boolean> = {};
    const ids = new Set<string>([
      ...shot.refs,
      ...refItemsOf(shot).map((r) => r.assetId),
      ...(shot.firstFrame ? [shot.firstFrame] : []),
      ...(shot.lastFrame ? [shot.lastFrame] : []),
    ]);
    for (const ch of Object.values(project.characters)) for (const ref of ch.refs) ids.add(ref);
    for (const id of ids) {
      const asset = project.assets[id];
      if (!asset) continue;
      try {
        assetFileExists[id] = assetFileAvailable(dir, asset);
      } catch {
        assetFileExists[id] = false;
      }
    }
    const manual = shot.prompt.trim();
    const hasImageRef = shot.refs.some((id) => !!project.assets[id]) || !!shot.firstFrame || !!shot.lastFrame || refItemsOf(shot).length > 0;
    const promptMode: 't2v' | 'i2v' = hasImageRef ? 'i2v' : 't2v';
    const finalPrompt = manual || composeShotPrompt(project, shot, this.customValue.promptTemplates[promptMode], this.customValue.blockTypes);
    let preview: StudioShotPreview | null = null;
    let previewError: string | null = null;
    if (env && env.state === 'connected' && env.compatible && env.ready) {
      const refPlan = buildRefPlan(project, shot, assetFileExists);
      const res = await previewShotOnStudio(
        studio.baseUrl,
        {
          prompt: finalPrompt,
          promptNeg: shot.negative ?? '',
          seconds: shot.duration,
          aspect: project.settings.aspect,
          mp: this.localPrefs.videoMp,
          audioMode: resolvedAudioMode(shot, this.localPrefs),
          renderMode: mode,
          refCount: refPlan.sent.length,
        },
        { fetchImpl: this.deps.studioFetch },
      );
      if (res.ok) preview = res.preview;
      else previewError = res.error;
    }
    return composeShotPreflight({
      project,
      shot,
      scene,
      displayNo,
      prefs: this.localPrefs,
      env,
      envError,
      modelPlan,
      preview,
      previewError,
      assetFileExists,
    });
  }

  // -------------------------------------------------------------------------
  // Round 11: 先用假 Studio 跑通一镜 — prepare → submit once → stages → candidate take
  // -------------------------------------------------------------------------

  /** Read one image frame asset into the frozen render input shape (null when not set). */
  private renderFrameRecord(project: Project, rawId: string | undefined, role: '首帧' | '尾帧'): NonNullable<RenderInputStored['firstFrame']> | null {
    const frameId = (rawId ?? '').trim();
    if (!frameId) {
      if (role === '首帧') throw new ApiError('not_ready', '这一镜还没有可用的图片首帧');
      return null;
    }
    const asset = project.assets[frameId];
    if (!asset || asset.kind !== 'image') {
      if (role === '首帧') throw new ApiError('not_ready', '这一镜还没有可用的图片首帧');
      if (!asset) throw new ApiError('not_ready', '尾帧素材已不在工程里，请重新选择尾帧');
      throw new ApiError('not_ready', `尾帧必须是图片素材（当前是「${asset.label || asset.name}」）`);
    }
    const dir = this.requireProjectDir();
    const source = assetSourcePath(dir, asset);
    if (!source || !existsSync(source)) throw new ApiError('not_ready', `${role}图片文件已不在（原文件可能被移动或删除）`);
    let bytes: Buffer;
    try {
      bytes = readFileSync(source);
    } catch {
      throw new ApiError('not_ready', `读不到${role}图片文件`);
    }
    if (!bytes.length) throw new ApiError('not_ready', `${role}图片文件是空的`);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return {
      assetId: asset.id,
      name: asset.name || asset.label || asset.id,
      bytes: bytes.length,
      ...(asset.width != null ? { width: asset.width } : {}),
      ...(asset.height != null ? { height: asset.height } : {}),
      file: asset.file,
      sha256,
    };
  }

  /** Round 19: resolve the ordered ordinary reference images (first 9 sent by Studio). */
  private renderRefRecords(project: Project, shot: Shot): RenderRefStored[] {
    const plan = buildRefPlan(project, shot, null);
    if (!plan.sent.length) throw new ApiError('not_ready', '多参考生成还没有参考图');
    const dir = this.requireProjectDir();
    const out: RenderRefStored[] = [];
    for (const item of plan.sent) {
      if (item.problem === 'missing') throw new ApiError('not_ready', `第 ${item.order} 张参考图素材已不在工程里，请重新选择参考`);
      if (item.problem === 'not-image') throw new ApiError('not_ready', `第 ${item.order} 张参考图「${item.label}」不是图片素材`);
      const asset = project.assets[item.assetId];
      if (!asset) throw new ApiError('not_ready', `第 ${item.order} 张参考图素材已不在工程里`);
      const source = assetSourcePath(dir, asset);
      if (!source || !existsSync(source)) {
        throw new ApiError('not_ready', `第 ${item.order} 张参考图「${item.label}」的图片文件已不在（原文件可能被移动或删除）`);
      }
      let bytes: Buffer;
      try {
        bytes = readFileSync(source);
      } catch {
        throw new ApiError('not_ready', `读不到第 ${item.order} 张参考图「${item.label}」的图片文件`);
      }
      if (!bytes.length) throw new ApiError('not_ready', `第 ${item.order} 张参考图「${item.label}」的图片文件是空的`);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      out.push({
        assetId: asset.id,
        name: asset.name || asset.label || asset.id,
        slot: item.slot,
        bytes: bytes.length,
        ...(asset.width != null ? { width: asset.width } : {}),
        ...(asset.height != null ? { height: asset.height } : {}),
        file: asset.file,
        sha256,
      });
    }
    return out;
  }

  private computeRenderBasics(ctx: {
    project: Project;
    activePath: string;
    shot: Shot;
    scene: Scene;
    episode: Episode;
    displayNo: string;
  }): {
    prompt: string;
    promptNeg: string;
    promptSource: 'manual' | 'template';
    renderMode: 'fl2va' | 'multiref';
    firstFrame: NonNullable<RenderInputStored['firstFrame']> | null;
    lastFrame: NonNullable<RenderInputStored['lastFrame']> | null;
    refs: RenderRefStored[];
  } {
    const { project, shot } = ctx;
    const mode = renderModeOf(shot);
    let firstFrame: NonNullable<RenderInputStored['firstFrame']> | null = null;
    let lastFrame: NonNullable<RenderInputStored['lastFrame']> | null = null;
    let refs: RenderRefStored[] = [];
    if (mode === 'multiref') {
      refs = this.renderRefRecords(project, shot);
    } else {
      firstFrame = this.renderFrameRecord(project, shot.firstFrame, '首帧');
      if (!firstFrame) throw new ApiError('not_ready', '这一镜还没有可用的图片首帧');
      lastFrame = this.renderFrameRecord(project, shot.lastFrame, '尾帧');
    }
    const manual = shot.prompt.trim();
    const hasImageRef = shot.refs.some((id) => !!project.assets[id]) || !!shot.firstFrame || !!shot.lastFrame || refs.length > 0;
    const promptMode: 't2v' | 'i2v' = hasImageRef ? 'i2v' : 't2v';
    const prompt = manual || composeShotPrompt(project, shot, this.customValue.promptTemplates[promptMode], this.customValue.blockTypes);
    if (!prompt.trim()) throw new ApiError('not_ready', '这一镜还没有最终提示词，请先补全文案');
    return {
      prompt,
      promptNeg: shot.negative ?? '',
      promptSource: manual ? 'manual' : 'template',
      renderMode: mode,
      firstFrame,
      lastFrame,
      refs,
    };
  }

  private buildRenderInput(
    ctx: { project: Project; activePath: string; shot: Shot; scene: Scene; episode: Episode; displayNo: string },
    preflight: ShotPreflight,
  ): { input: RenderInputStored; digest: string } {
    const basics = this.computeRenderBasics(ctx);
    const aspect = ctx.project.settings.aspect;
    const mp = this.localPrefs.videoMp;
    const size = preflight.params.actualSize ?? preflight.params.size ?? videoSizeFor(aspect, mp);
    const frames = preflight.params.frames;
    const checkpoint = preflight.params.actualCheckpoint ?? '';
    const lora = preflight.params.actualLora ?? '';
    const modelLabel = checkpoint || lora
      ? describeEffectiveModel({ checkpoint: checkpoint || 'Studio 默认', lora, size: size ?? '', frames, gpuDevice: null })
      : null;
    const label = modelLabel ?? (checkpoint || lora || 'Studio 默认模型');
    const model = { checkpoint, lora, label, size, frames };
    const input: RenderInputStored = {
      shotId: ctx.shot.id,
      sceneId: ctx.scene.id,
      episodeId: ctx.episode.id,
      displayNo: ctx.displayNo,
      projectId: ctx.project.id,
      prompt: basics.prompt,
      promptNeg: basics.promptNeg,
      promptSource: basics.promptSource,
      duration: ctx.shot.duration,
      aspect,
      audioMode: resolvedAudioMode(ctx.shot, this.localPrefs),
      mp,
      size,
      frames,
      model,
      renderMode: basics.renderMode,
      firstFrame: basics.firstFrame,
      ...(basics.lastFrame ? { lastFrame: basics.lastFrame } : {}),
      ...(basics.refs.length ? { refs: basics.refs } : {}),
      versionCount: RENDER_VERSION_COUNT,
    };
    return { input, digest: this.digestRenderInput(input) };
  }

  /** The exact frozen fields that make a prepared submission stale when anything changes. */
  private digestRenderInput(input: RenderInputStored): string {
    return createHash('sha256')
      .update(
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
        }),
      )
      .digest('hex');
  }

  private pruneRenderPrepares(now: number): void {
    for (const [id, rec] of this.renderPrepares) {
      if (rec.expiresAt <= now || (rec.consumedBy && now - rec.createdAt > RENDER_PREPARE_TTL_MS)) this.renderPrepares.delete(id);
    }
    while (this.renderPrepares.size > 120) {
      const first = this.renderPrepares.keys().next().value;
      if (!first) break;
      this.renderPrepares.delete(first);
    }
  }

  /** A prepared submission is only valid for the exact same input; anything changed → stale. */
  private assertPreparedInputCurrent(rec: RenderPrepareRecord): void {
    let ctx: ReturnType<StoryDeskApp['resolveShotContext']>;
    try {
      ctx = this.resolveShotContext({ shotId: rec.shotId, viewId: rec.viewId });
    } catch {
      throw new ApiError('stale', '这一镜已变化，请重新核对后再点生成');
    }
    if (ctx.project.id !== rec.projectId || ctx.activePath !== rec.projectPath) {
      throw new ApiError('stale', '工程已切换，请重新核对后再点生成');
    }
    if (rec.reuseTakeId) {
      // reusing a version's frozen params: the shot may change, but the source take, its original
      // and the frozen first-frame bytes must still be exactly what the review showed
      const dir = this.requireProjectDir();
      const take = findRenderTake(dir, rec.reuseTakeId);
      if (!take || take.shotId !== rec.shotId || (take.projectId && take.projectId !== rec.projectId)) {
        throw new ApiError('stale', '复用的候选已不在，请重新核对后再点生成');
      }
      const src = resolveTakeSource(dir, take);
      if (!src || !existsSync(src)) throw new ApiError('stale', '复用的候选原片文件已不在工程目录里，请重新核对后再点生成');
      const checkFrozenFile = (recAssetId: string, file: string, sha: string, label: string): void => {
        const asset = ctx.project.assets[recAssetId];
        const abs = asset ? assetSourcePath(dir, asset) : resolveFrozenSourcePath(dir, file);
        if (!abs) throw new ApiError('stale', `${label}已变化，请重新核对后再点生成`);
        let nowSha = '';
        try {
          nowSha = createHash('sha256').update(readFileSync(abs)).digest('hex');
        } catch {
          nowSha = '';
        }
        if (nowSha !== sha) throw new ApiError('stale', `${label}已变化，请重新核对后再点生成`);
      };
      if ((rec.input.renderMode ?? 'fl2va') === 'multiref') {
        const refs = rec.input.refs ?? [];
        if (!refs.length) throw new ApiError('stale', '参考图已变化，请重新核对后再点生成');
        for (const r of refs) {
          const asset = ctx.project.assets[r.assetId];
          if (!asset || asset.kind !== 'image') throw new ApiError('stale', '参考图已变化，请重新核对后再点生成');
          checkFrozenFile(r.assetId, asset.file, r.sha256, '参考图');
        }
      } else {
        const ff = rec.input.firstFrame;
        const asset = ff ? ctx.project.assets[ff.assetId] : undefined;
        if (!ff || !asset || asset.kind !== 'image') throw new ApiError('stale', '首帧已变化，请重新核对后再点生成');
        checkFrozenFile(ff.assetId, asset.file, ff.sha256, '首帧');
        const lf = rec.input.lastFrame;
        if (lf) {
          const lAsset = ctx.project.assets[lf.assetId];
          if (!lAsset || lAsset.kind !== 'image') throw new ApiError('stale', '尾帧已变化，请重新核对后再点生成');
          checkFrozenFile(lf.assetId, lAsset.file, lf.sha256, '尾帧');
        }
      }
      return;
    }
    let basics: ReturnType<StoryDeskApp['computeRenderBasics']>;
    try {
      basics = this.computeRenderBasics(ctx);
    } catch {
      throw new ApiError('stale', '首帧、尾帧、参考图或文案已变化，请重新核对后再点生成');
    }
    const inp = rec.input;
    const frameChanged = (before: { assetId: string; sha256: string } | null | undefined, now: { assetId: string; sha256: string } | null | undefined): boolean => {
      if (!before && !now) return false;
      if (!before || !now) return true;
      return before.assetId !== now.assetId || before.sha256 !== now.sha256;
    };
    const refsChanged = (
      before: { assetId: string; slot: string; sha256: string }[] | undefined,
      now: { assetId: string; slot: string; sha256: string }[] | undefined,
    ): boolean => {
      const a = before ?? [];
      const b = now ?? [];
      if (a.length !== b.length) return true;
      return a.some((r, i) => r.assetId !== b[i].assetId || r.slot !== b[i].slot || r.sha256 !== b[i].sha256);
    };
    const changed =
      basics.prompt !== inp.prompt ||
      basics.promptNeg !== inp.promptNeg ||
      ctx.shot.duration !== inp.duration ||
      ctx.project.settings.aspect !== inp.aspect ||
      resolvedAudioMode(ctx.shot, this.localPrefs) !== inp.audioMode ||
      this.localPrefs.videoMp !== inp.mp ||
      basics.renderMode !== (inp.renderMode ?? 'fl2va') ||
      frameChanged(basics.firstFrame, inp.firstFrame ?? null) ||
      frameChanged(basics.lastFrame, inp.lastFrame ?? null) ||
      refsChanged(basics.refs, inp.refs) ||
      inp.versionCount !== RENDER_VERSION_COUNT;
    if (changed) throw new ApiError('stale', '输入有变化，请重新核对后再点生成');
  }

  /**
   * Round 14: freeze a copy of an archived take's input for "按这版参数再出一版". The take must
   * belong to this shot/project, its original must still exist, and its first-frame asset bytes
   * must still match the frozen hash — parameters are reused verbatim, not re-derived.
   */
  private buildReusedRenderInput(
    ctx: { project: Project; activePath: string; shot: Shot; scene: Scene; episode: Episode; displayNo: string },
    preflight: ShotPreflight,
    takeId: string,
  ): { input: RenderInputStored; digest: string; reuseDiff: ReturnType<typeof diffRenderInputsBetween> } {
    const dir = this.requireProjectDir();
    const take = findRenderTake(dir, takeId);
    if (!take) throw new ApiError('not_found', `找不到要复用的候选 ${takeId}`);
    if (take.shotId !== ctx.shot.id) throw new ApiError('params', '只能复用当前镜头自己的候选参数');
    if (take.projectId && take.projectId !== ctx.project.id) throw new ApiError('params', '这个候选不属于当前工程');
    if (take.derive) {
      throw new ApiError('params', '增强候选（配音 / 放大）是从原片派生的，不能按原参数再出一版；请选用原片或重新生成');
    }
    const src = resolveTakeSource(dir, take);
    if (!src || !existsSync(src)) throw new ApiError('not_ready', '这版候选的原片文件已不在工程目录里，不能复用它的参数');
    const readFrozenImage = (
      frozen: { assetId: string; sha256: string; file: string },
      role: '首帧' | '尾帧' | '参考图',
      order?: number,
    ): NonNullable<RenderInputStored['firstFrame']> => {
      const label = role === '参考图' && order != null ? `第 ${order} 张参考图` : role;
      const asset = ctx.project.assets[frozen.assetId];
      if (!asset || asset.kind !== 'image') {
        throw new ApiError('not_ready', `这版用的${label}素材已不在工程里，不能按原参数再出一版`);
      }
      const abs = assetSourcePath(dir, asset);
      if (!abs) throw new ApiError('not_ready', `这版用的${label}路径无效`);
      let bytes: Buffer;
      try {
        bytes = readFileSync(abs);
      } catch {
        throw new ApiError('not_ready', `这版用的${label}图片文件已不在（原文件可能被移动或删除），不能按原参数再出一版`);
      }
      if (!bytes.length) throw new ApiError('not_ready', `这版用的${label}图片文件是空的，不能按原参数再出一版`);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sha256 !== frozen.sha256) throw new ApiError('not_ready', `这版用的${label}图片内容后来变过，不能原样复用；可以按当前内容重新出片`);
      return {
        ...frozen,
        assetId: asset.id,
        name: asset.name || asset.label || asset.id,
        bytes: bytes.length,
        ...(asset.width != null ? { width: asset.width } : {}),
        ...(asset.height != null ? { height: asset.height } : {}),
        file: asset.file,
        sha256,
      };
    };
    // current shot input is only used for the visible diff; the order uses the frozen take input
    const current = this.buildRenderInput(ctx, preflight).input;
    const frozenMode = take.input.renderMode === 'multiref' ? 'multiref' : 'fl2va';
    if (frozenMode === 'multiref') {
      const frozenRefs = take.input.refs ?? [];
      if (!frozenRefs.length) throw new ApiError('not_ready', '这版用的参考图记录不在候选里，不能按原参数再出一版');
      const refs: RenderRefStored[] = frozenRefs.map((r, i) => {
        const img = readFrozenImage(r, '参考图', i + 1);
        return { ...img, slot: r.slot };
      });
      const reused: RenderInputStored = {
        ...structuredClone(take.input),
        shotId: ctx.shot.id,
        sceneId: ctx.scene.id,
        episodeId: ctx.episode.id,
        displayNo: ctx.displayNo,
        projectId: ctx.project.id,
        renderMode: 'multiref',
        firstFrame: null,
        refs,
        versionCount: RENDER_VERSION_COUNT,
      };
      delete reused.lastFrame;
      return { input: reused, digest: this.digestRenderInput(reused), reuseDiff: diffRenderInputsBetween(reused, current) };
    }
    const ff = take.input.firstFrame;
    if (!ff) throw new ApiError('not_ready', '这版用的首帧记录不在候选里，不能按原参数再出一版');
    const reusedFirst = readFrozenImage(ff, '首帧');
    let reusedLastFrame: RenderInputStored['lastFrame'];
    if (take.input.lastFrame) reusedLastFrame = readFrozenImage(take.input.lastFrame, '尾帧');
    const reused: RenderInputStored = {
      ...structuredClone(take.input),
      shotId: ctx.shot.id,
      sceneId: ctx.scene.id,
      episodeId: ctx.episode.id,
      displayNo: ctx.displayNo,
      projectId: ctx.project.id,
      renderMode: take.input.renderMode === 'multiref' ? 'multiref' : 'fl2va',
      firstFrame: reusedFirst,
      ...(reusedLastFrame ? { lastFrame: reusedLastFrame } : {}),
      versionCount: RENDER_VERSION_COUNT,
    };
    delete reused.refs;
    if (!reusedLastFrame) delete reused.lastFrame;
    return { input: reused, digest: this.digestRenderInput(reused), reuseDiff: diffRenderInputsBetween(reused, current) };
  }

  private async prepareRender(p: Record<string, unknown>): Promise<Record<string, unknown>> {
    const ctx = this.resolveShotContext(p);
    const preflight = await this.computeShotPreflight(p);
    if (!preflight.ready) {
      throw new ApiError('not_ready', `这一镜还不能跑：${preflight.headline.replace(/^还不能跑：/, '')}`);
    }
    // Round 13: freeze the verified local Studio identity/version with this review; unknown or
    // incompatible versions never reach the order step.
    const identity = await probeStudioIdentity(this.configValue.studio.baseUrl, { fetchImpl: this.deps.studioFetch });
    if (!identity.ok) throw new ApiError('not_ready', `Studio 没有通过版本核对：${identity.error ?? '未知原因'}`);
    const reuseTakeId = str(p.reuseTakeId).trim() || null;
    let built: { input: RenderInputStored; digest: string; reuseDiff?: ReturnType<typeof diffRenderInputsBetween> };
    try {
      built = reuseTakeId ? this.buildReusedRenderInput(ctx, preflight, reuseTakeId) : this.buildRenderInput(ctx, preflight);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError('not_ready', errorMessage(error));
    }
    const { input, digest } = built;
    const reuseDiff = built.reuseDiff ?? [];
    const now = Date.now();
    this.pruneRenderPrepares(now);
    const id = newRenderPrepareId();
    const rec: RenderPrepareRecord = {
      id,
      projectPath: ctx.activePath,
      projectKey: this.projectKey(ctx.activePath),
      projectId: ctx.project.id,
      viewId: ctx.viewId,
      shotId: ctx.shot.id,
      digest,
      input,
      studioBaseUrl: this.configValue.studio.baseUrl,
      studioVersion: identity.version,
      reuseTakeId,
      createdAt: now,
      expiresAt: now + RENDER_PREPARE_TTL_MS,
    };
    this.renderPrepares.set(id, rec);
    const prepare: RenderPrepareView = {
      prepareId: id,
      shotId: ctx.shot.id,
      displayNo: ctx.displayNo,
      projectId: ctx.project.id,
      revision: ctx.project.revision,
      expiresAt: new Date(rec.expiresAt).toISOString(),
      digest,
      input: renderInputView(input),
      studioVersion: identity.version,
      reuseTakeId,
      reuseDiff,
    };
    return { prepare };
  }

  private async submitRender(p: Record<string, unknown>): Promise<Record<string, unknown>> {
    const prepareId = str(p.prepareId).trim();
    if (!prepareId) throw new ApiError('params', '缺少核对记录（prepareId）');
    const rec = this.renderPrepares.get(prepareId);
    if (!rec) throw new ApiError('stale', '这次核对已过期，请重新核对后再点生成');
    const activePath = this.store.activePath;
    const project = this.requireActive();
    if (!activePath || activePath !== rec.projectPath || project.id !== rec.projectId) {
      throw new ApiError('stale', '工程已切换，请重新核对后再点生成');
    }
    if (Date.now() > rec.expiresAt) {
      this.renderPrepares.delete(prepareId);
      throw new ApiError('stale', '这次核对已过期，请重新核对后再点生成');
    }
    const projectDir = this.requireProjectDir();
    const baseUrl = this.configValue.studio.baseUrl;

    // idempotent: the same prepared click (double click / retry) never creates a second task
    if (rec.consumedBy) {
      const existing = loadRenderJobs(projectDir).find((j) => j.id === rec.consumedBy);
      if (existing) {
        return { job: renderJobView(existing), takes: loadRenderTakes(projectDir).map((t) => renderTakeView(t, projectDir)) };
      }
      throw new ApiError('stale', '这次核对已过期，请重新核对后再点生成');
    }
    this.assertPreparedInputCurrent(rec);
    if (baseUrl !== rec.studioBaseUrl) throw new ApiError('stale', 'Studio 连接已变化，请重新核对后再点生成');
    // Round 13: re-verify Studio identity/version right before anything is uploaded or ordered.
    const identityNow = await probeStudioIdentity(baseUrl, { fetchImpl: this.deps.studioFetch });
    if (!identityNow.ok) throw new ApiError('not_ready', `Studio 没有通过版本核对：${identityNow.error ?? '未知原因'}`);
    if ((identityNow.version ?? '') !== (rec.studioVersion ?? '')) {
      throw new ApiError(
        'stale',
        `Studio 版本已变化（核对时 v${rec.studioVersion ?? '未知'}，现在 v${identityNow.version ?? '未知'}），请重新核对后再点生成`,
      );
    }

    const jobId = newRenderJobId();
    rec.consumedBy = jobId;
    const nowIso = new Date().toISOString();
    const intent: StoredRenderJob = {
      id: jobId,
      submissionId: newSubmissionId(),
      projectId: project.id,
      episodeId: rec.input.episodeId,
      sceneId: rec.input.sceneId,
      shotId: rec.shotId,
      displayNo: rec.input.displayNo,
      prepareId,
      stage: 'checking',
      submissionState: 'none',
      dispatchedAt: null,
      taskId: null,
      taskIds: [],
      seed: null,
      takeId: null,
      input: rec.input,
      error: null,
      lookupState: null,
      lookupNote: null,
      lookupAt: null,
      resultUrl: null,
      outputRel: null,
      archiveAttempts: 0,
      needsReview: false,
      reviewNote: null,
      studioBaseUrl: rec.studioBaseUrl,
      studioVersion: rec.studioVersion,
      createdAt: nowIso,
      updatedAt: nowIso,
      submittedAt: null,
      finishedAt: null,
      archivedAt: null,
    };
    // write the intent BEFORE calling Studio; a racing second submit returns this same job
    const { result: racedJobId } = await updateRenderLedger(projectDir, (jobs) => {
      const already = jobs.find((j) => j.prepareId === prepareId);
      if (already) return already.id;
      jobs.push(intent);
      return null as string | null;
    });
    if (racedJobId) {
      const existing = loadRenderJobs(projectDir).find((j) => j.id === racedJobId);
      if (existing) return { job: renderJobView(existing), takes: loadRenderTakes(projectDir).map((t) => renderTakeView(t, projectDir)) };
    }

    const finishFail = async (message: string, state: RenderSubmissionState = 'none'): Promise<Record<string, unknown>> => {
      const at = new Date().toISOString();
      const { jobs } = await updateRenderLedger(projectDir, (js) => {
        const j = js.find((x) => x.id === jobId);
        if (j) {
          j.stage = 'failed';
          j.error = message;
          j.finishedAt = j.finishedAt || at;
          j.updatedAt = at;
          if (state !== 'none') j.submissionState = state;
        }
      });
      return { job: renderJobView(jobs.find((x) => x.id === jobId)!), takes: loadRenderTakes(projectDir).map((t) => renderTakeView(t, projectDir)) };
    };

    // 1. upload the frozen inputs from the project's own asset bytes: frames for fl2va, or
    //    ordinary references in order for multiref (at most 9)
    const multiref = (rec.input.renderMode ?? 'fl2va') === 'multiref';
    let firstUploadPath = '';
    let lastUploadPath = '';
    const refUploadPaths: string[] = [];
    if (multiref) {
      const refs = rec.input.refs ?? [];
      if (!refs.length) return finishFail('参考图记录缺失，请重新核对后再点生成');
      for (let i = 0; i < refs.length; i++) {
        const r = refs[i];
        const abs = resolveFrozenSourcePath(projectDir, r.file);
        if (!abs) return finishFail(`第 ${i + 1} 张参考图路径无效`);
        const mime = mimeOfExt(extname(r.file).slice(1).toLowerCase()) ?? 'application/octet-stream';
        const up = await uploadFrame({
          baseUrl,
          filePath: abs,
          fileName: r.name || basename(r.file),
          mime,
          fetchImpl: this.deps.studioFetch,
          label: `参考图 ${i + 1}`,
        });
        if (!up.ok || !up.path) return finishFail(up.error || `上传第 ${i + 1} 张参考图失败`);
        refUploadPaths.push(up.path);
      }
    } else {
      const frame = rec.input.firstFrame;
      if (!frame) return finishFail('首帧记录缺失，请重新核对后再点生成');
      const frameAbs = resolveFrozenSourcePath(projectDir, frame.file);
      if (!frameAbs) return finishFail('首帧文件路径无效');
      const mime = mimeOfExt(extname(frame.file).slice(1).toLowerCase()) ?? 'application/octet-stream';
      const upload = await uploadFirstFrame({
        baseUrl,
        filePath: frameAbs,
        fileName: frame.name || basename(frame.file),
        mime,
        fetchImpl: this.deps.studioFetch,
      });
      if (!upload.ok || !upload.path) return finishFail(upload.error || '上传首帧失败');
      firstUploadPath = upload.path;
      if (rec.input.lastFrame) {
        const lf = rec.input.lastFrame;
        const lastAbs = resolveFrozenSourcePath(projectDir, lf.file);
        if (!lastAbs) return finishFail('尾帧文件路径无效');
        const lastMime = mimeOfExt(extname(lf.file).slice(1).toLowerCase()) ?? 'application/octet-stream';
        const lastUpload = await uploadFrame({
          baseUrl,
          filePath: lastAbs,
          fileName: lf.name || basename(lf.file),
          mime: lastMime,
          fetchImpl: this.deps.studioFetch,
          label: '尾帧',
        });
        if (!lastUpload.ok || !lastUpload.path) return finishFail(lastUpload.error || '上传尾帧失败');
        lastUploadPath = lastUpload.path;
      }
    }

    // 2. Round 13: one frozen params object for both the final read-only preview and the order,
    //    including the effective model/size from the review — Studio sees exactly the same plan.
    const studioParams: Record<string, unknown> = { ...buildRenderStudioParams(rec.input, firstUploadPath, lastUploadPath, refUploadPaths) };
    const previewRes = await requestStudioPreviewParams(baseUrl, studioParams, { fetchImpl: this.deps.studioFetch });
    if (!previewRes.ok) return finishFail(`Studio 预检失败：${previewRes.error}`);
    if (!previewRes.preview.ready || previewRes.preview.conflicts.some((c) => c.severity === 'error')) {
      const why =
        previewRes.preview.reasons[0] ?? previewRes.preview.conflicts.find((c) => c.severity === 'error')?.message ?? '预检未通过';
      return finishFail(`Studio 预检未通过：${safeStudioMessage(why)}`);
    }

    // 3. persist the dispatch receipt BEFORE calling Studio (so a crash/timeout is 发送结果未知, not lost)
    const dispatchedAt = new Date().toISOString();
    await updateRenderLedger(projectDir, (js) => {
      const j = js.find((x) => x.id === jobId);
      if (j) {
        j.submissionState = 'dispatching';
        j.dispatchedAt = dispatchedAt;
        j.updatedAt = dispatchedAt;
      }
    });

    // 4. order the video with the exact same frozen params (batch_count 1, seed -1 → Studio picks actual seed)
    const gen = await requestStudioGenerate(baseUrl, studioParams, { fetchImpl: this.deps.studioFetch });
    if (!gen.ok) {
      if (gen.kind === 'rejected') return finishFail(gen.error, 'rejected');
      // ambiguous: the request may have created a task — never auto-resend; mark 提交待核对
      const at = new Date().toISOString();
      const { jobs } = await updateRenderLedger(projectDir, (js) => {
        const j = js.find((x) => x.id === jobId);
        if (j) {
          j.stage = 'unknown';
          j.submissionState = 'unknown';
          j.error = `发送结果未知：${gen.error}。请求已经发出但没有拿到任务编号，不会自动重发；请查看 Studio 队列并人工关联任务编号。`;
          j.updatedAt = at;
        }
      });
      return { job: renderJobView(jobs.find((x) => x.id === jobId)!), takes: loadRenderTakes(projectDir).map((t) => renderTakeView(t, projectDir)) };
    }
    const primary = gen.tasks[0];
    const at = new Date().toISOString();
    const { jobs } = await updateRenderLedger(projectDir, (js) => {
      const j = js.find((x) => x.id === jobId);
      if (!j) return;
      j.taskId = primary.id;
      j.taskIds = gen.tasks.map((t) => t.id);
      if (primary.seed != null) j.seed = primary.seed;
      j.stage = primary.status === 'running' ? 'generating' : primary.status === 'done' ? 'saving' : 'queued';
      j.submissionState = 'accepted';
      j.dispatchedAt = j.dispatchedAt || dispatchedAt;
      j.submittedAt = at;
      j.lookupState = 'ok';
      j.lookupNote = null;
      j.lookupAt = at;
      j.updatedAt = at;
    });
    return { job: renderJobView(jobs.find((x) => x.id === jobId)!), takes: loadRenderTakes(projectDir).map((t) => renderTakeView(t, projectDir)) };
  }

  // -------------------------------------------------------------------------
  // Round 21: 声音与增强 — 配音 (dub) / 放大 (upscale) derive a NEW candidate from an archived take.
  // The source take is never modified; the new take is recorded in the normal job/take ledger with
  // its derivation provenance and never changes Shot.selectedTakeId.
  // -------------------------------------------------------------------------

  private pruneEnhancePrepares(now: number): void {
    for (const [id, rec] of this.enhancePrepares) {
      if (rec.expiresAt <= now || (rec.consumedBy && now - rec.createdAt > RENDER_PREPARE_TTL_MS)) this.enhancePrepares.delete(id);
    }
    while (this.enhancePrepares.size > 80) {
      const first = this.enhancePrepares.keys().next().value;
      if (!first) break;
      this.enhancePrepares.delete(first);
    }
  }

  /** Exact Studio request params for the frozen enhancement; shared by prepare preview and submit. */
  private enhanceStudioParams(
    kind: EnhanceKind,
    opts: { sourcePath: string; prompt?: string; upscaler?: UpscalerChoice; scale?: number; duration?: number },
  ): Record<string, unknown> {
    if (kind === 'dub') {
      return {
        video_submode: 'dub',
        dub_video: opts.sourcePath,
        prompt: opts.prompt ?? '',
        prompt_neg: '',
        seconds: opts.duration && opts.duration > 0 ? opts.duration : 5,
        aspect: '16:9',
        mp: '0.98',
        checkpoint: 'auto',
        lora: 'auto',
        audio_mode: 'generate',
        batch_count: 1,
        seed: -1,
      };
    }
    return {
      input_path: opts.sourcePath,
      upscaler: opts.upscaler,
      scale: opts.scale,
      quant: 'int8',
      detail: 1.0,
      interval: 15,
      color_fix: 'lab',
      batch_count: 1,
      seed: -1,
    };
  }

  /** Read-only Studio preview for a dub/upscale operation (never uploads, orders or starts anything). */
  private async previewEnhance(
    kind: EnhanceKind,
    params: Record<string, unknown>,
  ): Promise<{ ok: boolean; reasons: string[]; warnings: string[] }> {
    const res = await requestStudioPreviewParams(
      this.configValue.studio.baseUrl,
      params,
      { fetchImpl: this.deps.studioFetch },
      kind === 'upscale' ? 'upscale' : 'video',
    );
    if (!res.ok) return { ok: false, reasons: [`Studio 预检没有完成：${res.error}`], warnings: [] };
    const p = res.preview;
    const errors = p.conflicts.filter((c) => c.severity === 'error');
    const reasons = [...new Set([...p.reasons, ...errors.map((c) => c.message)].map((m) => safeStudioMessage(m)).filter(Boolean))];
    const warnings = [...new Set(p.conflicts.filter((c) => c.severity === 'warn').map((c) => safeStudioMessage(c.message)).filter(Boolean))];
    return { ok: p.ready && errors.length === 0, reasons, warnings };
  }

  private async prepareEnhance(p: Record<string, unknown>): Promise<{ prepare: EnhancePrepareView }> {
    const rawKind = str(p.kind).trim();
    if (rawKind !== 'dub' && rawKind !== 'upscale') throw new ApiError('params', '处理方式无效（只能是配音或放大）');
    const kind = rawKind as EnhanceKind;
    const ctx = this.resolveShotContext(p);
    const takeId = str(p.takeId).trim();
    if (!takeId) throw new ApiError('params', '缺少要处理的候选');
    const dir = this.requireProjectDir();
    const take = findRenderTake(dir, takeId);
    if (!take) throw new ApiError('not_found', `找不到候选 ${takeId}`);
    if (take.shotId !== ctx.shot.id) throw new ApiError('params', '只能处理当前镜头自己的候选');
    if (take.projectId && take.projectId !== ctx.project.id) throw new ApiError('params', '这个候选不属于当前工程');
    const srcAbs = resolveTakeSource(dir, take);
    if (!srcAbs || !existsSync(srcAbs)) throw new ApiError('not_ready', '这版候选的原片文件已不在工程目录里，无法配音或放大');
    let bytes: Buffer;
    try {
      bytes = readFileSync(srcAbs);
    } catch {
      throw new ApiError('not_ready', '读不到这版候选的原片文件');
    }
    if (!bytes.length) throw new ApiError('not_ready', '这版候选的原片文件是空的');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const sourceVersion = takeVersionOf(loadRenderTakes(dir), take.id);
    let prompt: string | undefined;
    let upscalerOpt: ReturnType<typeof upscalerOption> = null;
    let scale: number | undefined;
    if (kind === 'dub') {
      prompt = str(p.prompt).trim();
      if (!prompt) throw new ApiError('params', '配音需要先写要说的台词（配音文案不能为空）');
      if (prompt.length > 2000) throw new ApiError('params', '配音文案太长了（最多 2000 字）');
    } else {
      upscalerOpt = upscalerOption(str(p.upscaler).trim());
      if (!upscalerOpt) throw new ApiError('params', '请选择放大方式');
      scale = upscalerOpt.scale;
    }
    const derive: RenderDeriveStored = {
      kind,
      sourceTakeId: take.id,
      sourceFile: take.file,
      sourceSha256: sha256,
      sourceBytes: bytes.length,
      ...(take.width != null ? { sourceWidth: take.width } : {}),
      ...(take.height != null ? { sourceHeight: take.height } : {}),
      ...(take.duration != null ? { sourceDuration: take.duration } : {}),
      ...(sourceVersion != null ? { sourceVersion } : {}),
      ...(kind === 'dub' ? { prompt } : { upscaler: upscalerOpt!.id, scale }),
    };
    const studio = this.configValue.studio;
    const identity = await probeStudioIdentity(studio.baseUrl, { fetchImpl: this.deps.studioFetch });
    let studioVersion: string | null = null;
    let ready = false;
    let reasons: string[] = [];
    let warnings: string[] = [];
    if (!identity.ok) {
      reasons = [`Studio 没有通过版本核对：${identity.error ?? '未知原因'}`];
    } else {
      studioVersion = identity.version;
      const params = this.enhanceStudioParams(kind, {
        sourcePath: '<source_video>',
        prompt,
        upscaler: upscalerOpt?.id,
        scale,
        duration: take.duration,
      });
      const pv = await this.previewEnhance(kind, params);
      ready = pv.ok;
      reasons = pv.reasons;
      warnings = pv.warnings;
    }
    const label = deriveLabel(kind, sourceVersion, upscalerOpt?.id, scale);
    const summary = deriveSummary(kind, upscalerOpt?.id, scale);
    const input: RenderInputStored = {
      ...structuredClone(take.input),
      shotId: ctx.shot.id,
      sceneId: ctx.scene.id,
      episodeId: ctx.episode.id,
      displayNo: ctx.displayNo,
      projectId: ctx.project.id,
    };
    const now = Date.now();
    this.pruneEnhancePrepares(now);
    const id = newRenderPrepareId();
    const expiresAt = now + RENDER_PREPARE_TTL_MS;
    const view: EnhancePrepareView = {
      prepareId: id,
      shotId: ctx.shot.id,
      displayNo: ctx.displayNo,
      kind,
      kindLabel: ENHANCE_KIND_LABEL[kind],
      sourceTakeId: take.id,
      sourceVersion,
      sourceAvailable: true,
      ...(take.duration != null ? { sourceDuration: take.duration } : {}),
      ...(take.width != null ? { sourceWidth: take.width } : {}),
      ...(take.height != null ? { sourceHeight: take.height } : {}),
      sourceBytes: bytes.length,
      ...(kind === 'dub' ? { prompt } : { upscaler: upscalerOpt!.id, scale, upscalerLabel: upscalerOpt!.short }),
      label,
      summary,
      studioVersion,
      ready,
      reasons,
      warnings,
      expiresAt: new Date(expiresAt).toISOString(),
    };
    const rec: EnhancePrepareRecord = {
      id,
      projectPath: ctx.activePath,
      projectKey: this.projectKey(ctx.activePath),
      projectId: ctx.project.id,
      shotId: ctx.shot.id,
      displayNo: ctx.displayNo,
      kind,
      derive,
      input,
      studioBaseUrl: studio.baseUrl,
      studioVersion,
      ...(kind === 'dub' ? { prompt } : { upscaler: upscalerOpt!.id, scale }),
      label,
      summary,
      ready,
      reasons,
      warnings,
      view,
      createdAt: now,
      expiresAt,
    };
    this.enhancePrepares.set(id, rec);
    return { prepare: view };
  }

  private async submitEnhance(p: Record<string, unknown>): Promise<Record<string, unknown>> {
    const prepareId = str(p.prepareId).trim();
    if (!prepareId) throw new ApiError('params', '缺少核对记录（prepareId）');
    const rec = this.enhancePrepares.get(prepareId);
    if (!rec) throw new ApiError('stale', '这次核对已过期，请重新核对后再开始');
    const activePath = this.store.activePath;
    const project = this.requireActive();
    if (!activePath || activePath !== rec.projectPath || project.id !== rec.projectId) {
      throw new ApiError('stale', '工程已切换，请重新核对后再开始');
    }
    if (Date.now() > rec.expiresAt) {
      this.enhancePrepares.delete(prepareId);
      throw new ApiError('stale', '这次核对已过期，请重新核对后再开始');
    }
    const dir = this.requireProjectDir();
    const baseUrl = this.configValue.studio.baseUrl;

    // idempotent: the same prepared click (double click / retry) never creates a second task
    if (rec.consumedBy) {
      const existing = loadRenderJobs(dir).find((j) => j.id === rec.consumedBy);
      if (existing) {
        return { job: renderJobView(existing), takes: loadRenderTakes(dir).map((t) => renderTakeView(t, dir)) };
      }
      throw new ApiError('stale', '这次核对已过期，请重新核对后再开始');
    }
    if (!rec.ready) throw new ApiError('not_ready', `现在还不能开始：${rec.reasons[0] ?? 'Studio 预检未通过'}`);

    // the source take and its exact bytes must still match the frozen digest
    const sourceTake = findRenderTake(dir, rec.derive.sourceTakeId);
    const srcAbs = sourceTake ? resolveTakeSource(dir, sourceTake) : null;
    if (!sourceTake || !srcAbs || !existsSync(srcAbs)) throw new ApiError('stale', '原片文件已不在工程目录里，请重新选择要处理的候选');
    let srcBytes: Buffer;
    try {
      srcBytes = readFileSync(srcAbs);
    } catch {
      throw new ApiError('stale', '读不到原片文件，请重新选择要处理的候选');
    }
    const srcSha = createHash('sha256').update(srcBytes).digest('hex');
    if (srcSha !== rec.derive.sourceSha256) throw new ApiError('stale', '原片内容已变化，请重新核对后再开始');
    if (baseUrl !== rec.studioBaseUrl) throw new ApiError('stale', 'Studio 连接已变化，请重新核对后再开始');
    const identityNow = await probeStudioIdentity(baseUrl, { fetchImpl: this.deps.studioFetch });
    if (!identityNow.ok) throw new ApiError('not_ready', `Studio 没有通过版本核对：${identityNow.error ?? '未知原因'}`);
    if ((identityNow.version ?? '') !== (rec.studioVersion ?? '')) {
      throw new ApiError(
        'stale',
        `Studio 版本已变化（核对时 v${rec.studioVersion ?? '未知'}，现在 v${identityNow.version ?? '未知'}），请重新核对后再开始`,
      );
    }

    const jobId = newRenderJobId();
    rec.consumedBy = jobId;
    const nowIso = new Date().toISOString();
    const taskKind = rec.kind === 'upscale' ? ('upscale' as const) : ('video' as const);
    const intent: StoredRenderJob = {
      id: jobId,
      submissionId: newSubmissionId(),
      projectId: project.id,
      episodeId: rec.input.episodeId,
      sceneId: rec.input.sceneId,
      shotId: rec.shotId,
      displayNo: rec.input.displayNo,
      prepareId,
      stage: 'checking',
      submissionState: 'none',
      dispatchedAt: null,
      taskId: null,
      taskIds: [],
      seed: null,
      takeId: null,
      input: rec.input,
      error: null,
      lookupState: null,
      lookupNote: null,
      lookupAt: null,
      resultUrl: null,
      outputRel: null,
      archiveAttempts: 0,
      needsReview: false,
      reviewNote: null,
      studioBaseUrl: rec.studioBaseUrl,
      studioVersion: rec.studioVersion,
      ...(taskKind === 'upscale' ? { taskKind } : {}),
      derive: rec.derive,
      createdAt: nowIso,
      updatedAt: nowIso,
      submittedAt: null,
      finishedAt: null,
      archivedAt: null,
    };
    // write the intent BEFORE calling Studio; a racing second submit returns this same job
    const { result: racedJobId } = await updateRenderLedger(dir, (jobs) => {
      const already = jobs.find((j) => j.prepareId === prepareId && j.derive);
      if (already) return already.id;
      jobs.push(intent);
      return null as string | null;
    });
    if (racedJobId) {
      const existing = loadRenderJobs(dir).find((j) => j.id === racedJobId);
      if (existing) return { job: renderJobView(existing), takes: loadRenderTakes(dir).map((t) => renderTakeView(t, dir)) };
    }

    const finishFail = async (message: string, state: RenderSubmissionState = 'none'): Promise<Record<string, unknown>> => {
      const at = new Date().toISOString();
      const { jobs } = await updateRenderLedger(dir, (js) => {
        const j = js.find((x) => x.id === jobId);
        if (j) {
          j.stage = 'failed';
          j.error = message;
          j.finishedAt = j.finishedAt || at;
          j.updatedAt = at;
          if (state !== 'none') j.submissionState = state;
        }
      });
      return { job: renderJobView(jobs.find((x) => x.id === jobId)!), takes: loadRenderTakes(dir).map((t) => renderTakeView(t, dir)) };
    };

    // 1. upload the frozen source take bytes to Studio (video upload → dub_video / input_path)
    const up = await uploadFrame({
      baseUrl,
      filePath: srcAbs,
      fileName: `${sourceTake.id}.mp4`,
      mime: 'video/mp4',
      fetchImpl: this.deps.studioFetch,
      label: '原片',
    });
    if (!up.ok || !up.path) return finishFail(up.error || '上传原片失败');

    // 2. the exact frozen params for BOTH the preview and the order (Studio sees the same plan)
    const studioParams = this.enhanceStudioParams(rec.kind, {
      sourcePath: up.path,
      prompt: rec.prompt,
      upscaler: rec.upscaler,
      scale: rec.scale,
      duration: rec.derive.sourceDuration,
    });
    const previewRes = await requestStudioPreviewParams(baseUrl, studioParams, { fetchImpl: this.deps.studioFetch }, taskKind);
    if (!previewRes.ok) return finishFail(`Studio 预检失败：${previewRes.error}`);
    if (!previewRes.preview.ready || previewRes.preview.conflicts.some((c) => c.severity === 'error')) {
      const why = previewRes.preview.reasons[0] ?? previewRes.preview.conflicts.find((c) => c.severity === 'error')?.message ?? '预检未通过';
      return finishFail(`Studio 预检未通过：${safeStudioMessage(why)}`);
    }

    // 3. persist the dispatch receipt BEFORE calling Studio
    const dispatchedAt = new Date().toISOString();
    await updateRenderLedger(dir, (js) => {
      const j = js.find((x) => x.id === jobId);
      if (j) {
        j.submissionState = 'dispatching';
        j.dispatchedAt = dispatchedAt;
        j.updatedAt = dispatchedAt;
      }
    });

    // 4. order with the exact same frozen params (batch_count 1, seed -1 → Studio picks actual seed)
    const gen = await requestStudioGenerate(baseUrl, studioParams, { fetchImpl: this.deps.studioFetch, task: taskKind });
    if (!gen.ok) {
      if (gen.kind === 'rejected') return finishFail(gen.error, 'rejected');
      const at = new Date().toISOString();
      const { jobs } = await updateRenderLedger(dir, (js) => {
        const j = js.find((x) => x.id === jobId);
        if (j) {
          j.stage = 'unknown';
          j.submissionState = 'unknown';
          j.error = `发送结果未知：${gen.error}。请求已经发出但没有拿到任务编号，不会自动重发；请查看 Studio 队列并人工关联任务编号。`;
          j.updatedAt = at;
        }
      });
      return { job: renderJobView(jobs.find((x) => x.id === jobId)!), takes: loadRenderTakes(dir).map((t) => renderTakeView(t, dir)) };
    }
    const primary = gen.tasks[0];
    const at = new Date().toISOString();
    const { jobs } = await updateRenderLedger(dir, (js) => {
      const j = js.find((x) => x.id === jobId);
      if (!j) return;
      j.taskId = primary.id;
      j.taskIds = gen.tasks.map((t) => t.id);
      if (primary.seed != null) j.seed = primary.seed;
      j.stage = primary.status === 'running' ? 'generating' : primary.status === 'done' ? 'saving' : 'queued';
      j.submissionState = 'accepted';
      j.dispatchedAt = j.dispatchedAt || dispatchedAt;
      j.submittedAt = at;
      j.lookupState = 'ok';
      j.lookupNote = null;
      j.lookupAt = at;
      j.updatedAt = at;
    });
    return { job: renderJobView(jobs.find((x) => x.id === jobId)!), takes: loadRenderTakes(dir).map((t) => renderTakeView(t, dir)) };
  }

  /** Round 12: the shot's current input (for「按旧输入生成」diff, 旧输入 = the frozen job/take snapshot). */
  private currentShotDiffInput(project: Project, projectDir: string, shotId: string, template: RenderJobView['input']): RenderDiffCurrent | null {
    const shot = project.shots[shotId];
    if (!shot) return null;
    const mode = renderModeOf(shot);
    let prompt = shot.prompt.trim();
    if (!prompt) {
      const hasImageRef = shot.refs.some((id) => !!project.assets[id]) || !!shot.firstFrame || !!shot.lastFrame || refItemsOf(shot).length > 0;
      const pm: 't2v' | 'i2v' = hasImageRef ? 'i2v' : 't2v';
      prompt = composeShotPrompt(project, shot, this.customValue.promptTemplates[pm], this.customValue.blockTypes);
    }
    const assetSha = (asset: Project['assets'][string]): string | undefined => {
      const source = resolveAssetSource(projectDir, asset);
      if (source && existsSync(source)) {
        try {
          return createHash('sha256').update(readFileSync(source)).digest('hex');
        } catch {
          return undefined;
        }
      }
      return undefined;
    };
    const diffFrame = (rawId: string | undefined): { assetId: string; name: string; sha256?: string } | null => {
      const frameId = (rawId ?? '').trim();
      const asset = frameId ? project.assets[frameId] : undefined;
      if (!asset || asset.kind !== 'image') return null;
      const sha256 = assetSha(asset);
      return { assetId: asset.id, name: asset.name || asset.label || asset.id, ...(sha256 ? { sha256 } : {}) };
    };
    const firstFrame = mode === 'fl2va' ? diffFrame(shot.firstFrame) : null;
    const lastFrame = mode === 'fl2va' ? diffFrame(shot.lastFrame) : null;
    const refs =
      mode === 'multiref'
        ? buildRefPlan(project, shot, null).sent.map((item) => {
            const asset = project.assets[item.assetId];
            const sha256 = asset ? assetSha(asset) : undefined;
            return { assetId: item.assetId, name: asset?.name || item.label, slot: item.slot, ...(sha256 ? { sha256 } : {}) };
          })
        : [];
    const aspect = project.settings.aspect;
    const mp = this.localPrefs.videoMp;
    return {
      prompt,
      promptNeg: shot.negative ?? '',
      duration: shot.duration,
      aspect,
      audioMode: resolvedAudioMode(shot, this.localPrefs),
      mp,
      // size/model stay as the snapshot's (this poll does not re-probe Studio's effective values);
      // aspect/mp changes are already diffed on their own
      size: template.size,
      model: template.model ? { checkpoint: template.model.checkpoint, lora: template.model.lora, label: template.model.label } : null,
      renderMode: mode,
      refs,
      firstFrame,
      lastFrame,
    };
  }

  /** Add current-shot facts to views: orphan (shot deleted), moved display no, input diff, stale flag. */
  private annotateRenders(
    project: Project,
    projectDir: string,
    jobs: StoredRenderJob[],
    takes: ReturnType<typeof loadRenderTakes>,
    now = Date.now(),
  ): { jobs: RenderJobView[]; takes: RenderTakeView[] } {
    const shotNo = new Map<string, string>();
    for (const ep of project.episodes) {
      ep.scenes.forEach((sceneId, si) => {
        const scene = project.scenes[sceneId];
        if (!scene) return;
        scene.shots.forEach((id, ii) => shotNo.set(id, `${si + 1}-${ii + 1}`));
      });
    }
    const diffCache = new Map<string, RenderDiffCurrent | null>();
    const currentFor = (shotId: string, template: RenderJobView['input']): RenderDiffCurrent | null => {
      if (!diffCache.has(shotId)) diffCache.set(shotId, this.currentShotDiffInput(project, projectDir, shotId, template));
      return diffCache.get(shotId) ?? null;
    };
    // Round 21: derived jobs/takes recompute their source version + availability from the ledger.
    const deriveViewFor = (d: RenderDeriveStored): RenderDeriveView => {
      const source = takes.find((t) => t.id === d.sourceTakeId) ?? null;
      const srcAbs = source ? resolveTakeSource(projectDir, source) : null;
      const ver = takeVersionOf(takes, d.sourceTakeId) ?? d.sourceVersion ?? null;
      return renderDeriveView(d, ver, !!srcAbs && existsSync(srcAbs));
    };
    const jobsView = jobs.map((j) => {
      const view = renderJobView(j, now);
      const orphan = !project.shots[j.shotId];
      const diff = orphan || j.derive ? [] : diffRenderInputs(j.input, currentFor(j.shotId, view.input));
      return {
        ...view,
        ...(j.derive ? { derive: deriveViewFor(j.derive) } : {}),
        displayNo: orphan ? view.displayNo : shotNo.get(j.shotId) ?? view.displayNo,
        orphan,
        inputStale: diff.length > 0,
        inputDiff: diff,
      };
    });
    const takesView = takes.map((t) => {
      const view = renderTakeView(t, projectDir);
      const orphan = !project.shots[t.shotId];
      const diff = orphan || t.derive ? [] : diffRenderInputs(t.input, currentFor(t.shotId, view.input));
      return {
        ...view,
        ...(t.derive ? { derive: deriveViewFor(t.derive) } : {}),
        orphan,
        inputStale: diff.length > 0,
        inputDiff: diff,
      };
    });
    return { jobs: jobsView, takes: takesView };
  }

  private async renderJobs(): Promise<{ jobs: RenderJobView[]; takes: RenderTakeView[] }> {
    if (!this.store.activePath || !this.store.activeProject) return { jobs: [], takes: [] };
    this.store.refreshIfStale();
    this.requireActive();
    const projectDir = this.requireProjectDir();
    const res = await reconcileRenderJobs(projectDir, {
      baseUrl: this.configValue.studio.baseUrl,
      fetchImpl: this.deps.studioFetch,
      writeFile: this.deps.renderWriteFile,
    });
    this.store.refreshIfStale();
    const project = this.requireActive();
    return this.annotateRenders(project, projectDir, res.jobs, res.takes);
  }

  /** Round 12: read-only Studio queue snapshot for reconciling an unknown submission / cancel guidance. */
  private async renderQueue(p: Record<string, unknown>): Promise<{ queue: RenderQueueView }> {
    if (!this.store.activePath || !this.store.activeProject) throw new ApiError('no-project', '请先打开一个项目');
    const projectDir = this.requireProjectDir();
    const jobId = str(p.jobId).trim();
    let baseUrl = this.configValue.studio.baseUrl;
    if (jobId) {
      const job = loadRenderJobs(projectDir).find((j) => j.id === jobId);
      if (job?.studioBaseUrl) baseUrl = job.studioBaseUrl;
    }
    const queue = await fetchStudioQueue(baseUrl, { fetchImpl: this.deps.studioFetch });
    return { queue };
  }

  /** Round 12: manually link an unknown-submission job to a Studio task id (after reading the queue). */
  private async linkRender(p: Record<string, unknown>): Promise<{ jobs: RenderJobView[]; takes: RenderTakeView[] }> {
    if (!this.store.activePath || !this.store.activeProject) throw new ApiError('no-project', '请先打开一个项目');
    const projectDir = this.requireProjectDir();
    const jobId = str(p.jobId).trim();
    const taskId = str(p.taskId).trim();
    if (!jobId || !taskId) throw new ApiError('params', '缺少任务（jobId）或 Studio 任务编号（taskId）');
    const res = await linkRenderJobToTask(projectDir, jobId, taskId, {
      baseUrl: this.configValue.studio.baseUrl,
      fetchImpl: this.deps.studioFetch,
    });
    this.store.refreshIfStale();
    const project = this.requireActive();
    return this.annotateRenders(project, projectDir, res.jobs, res.takes);
  }

  /** Round 12: retry only the archive/save step of a 视频已生成但归档失败 job (never re-renders). */
  private async retryArchive(p: Record<string, unknown>): Promise<{ jobs: RenderJobView[]; takes: RenderTakeView[] }> {
    if (!this.store.activePath || !this.store.activeProject) throw new ApiError('no-project', '请先打开一个项目');
    const projectDir = this.requireProjectDir();
    const jobId = str(p.jobId).trim();
    if (!jobId) throw new ApiError('params', '缺少任务（jobId）');
    const res = await retryRenderArchive(projectDir, jobId, {
      baseUrl: this.configValue.studio.baseUrl,
      fetchImpl: this.deps.studioFetch,
      writeFile: this.deps.renderWriteFile,
    });
    this.store.refreshIfStale();
    const project = this.requireActive();
    return this.annotateRenders(project, projectDir, res.jobs, res.takes);
  }

  // -------------------------------------------------------------------------
  // Round 20 整场批量: sequential batch orders over one scene's shots. Every item goes through
  // the normal single-shot prepare/submit path; the batch ledger only records selection, progress
  // and job links. A failure is isolated to that item; pause stops scheduling the next item but
  // never cancels the in-flight Studio task or any other shot's job.
  // -------------------------------------------------------------------------

  private async withBatchQueue<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.batchQueue;
    let release!: () => void;
    const gate = new Promise<void>((resolveGate) => {
      release = resolveGate;
    });
    this.batchQueue = prev.then(() => gate);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private batchViewFor(projectDir: string, sceneId: string): BatchView | null {
    const project = this.store.activeProject;
    const batch = loadStoredBatches(projectDir)[sceneId];
    if (!project || !batch) return null;
    const jobs = loadRenderJobs(projectDir).map((j) => ({ id: j.id, stage: j.stage }));
    return batchView(batch, project, jobs);
  }

  private async planBatch(p: Record<string, unknown>): Promise<{ plan: BatchPlan; batch: BatchView | null }> {
    this.requireActive();
    const projectDir = this.requireProjectDir();
    const sceneId = str(p.sceneId).trim();
    if (!sceneId) throw new ApiError('params', '缺少场景（sceneId）');
    if (!this.requireActive().scenes[sceneId]) throw new ApiError('not_found', '找不到这一场');
    const rendered = await this.renderJobs();
    const project = this.requireActive();
    const scene = project.scenes[sceneId];
    if (!scene) throw new ApiError('not_found', '找不到这一场');
    const ep = project.episodes.find((e) => e.scenes.includes(sceneId));
    const sceneNo = ep ? ep.scenes.indexOf(sceneId) + 1 : 0;
    const shots: BatchPlanShot[] = [];
    for (let i = 0; i < scene.shots.length; i++) {
      const shotId = scene.shots[i];
      const shot = project.shots[shotId];
      if (!shot) continue;
      const displayNo = `${sceneNo || 1}-${i + 1}`;
      // Round 21: dub/upscale derived jobs do not regenerate the shot; never treat them as running/blocking
      const shotJobs = rendered.jobs.filter((j) => j.shotId === shotId && !j.derive);
      const activeJob = shotJobs.find((j) => j.active) ?? null;
      const latest = [...shotJobs].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0] ?? null;
      const hasSelectedTake = !!shot.selectedTakeId;
      let selectable = true;
      let skipReason: BatchPlanShot['skipReason'] = null;
      let skipLabel = '';
      let activeStage: BatchPlanShot['activeStage'] = activeJob?.stage ?? null;
      let preflightReady = false;
      let headline = '';
      let missing: BatchPlanShot['missing'] = [];
      let warnings: string[] = [];
      if (activeJob) {
        selectable = false;
        skipReason = 'running';
        skipLabel = `这一镜正在出片（${RENDER_STAGE_LABEL[activeJob.stage]}），默认跳过`;
        headline = skipLabel;
      } else if (latest && (latest.stage === 'unknown' || latest.stage === 'archive_failed')) {
        selectable = false;
        skipReason = 'needs_review';
        skipLabel =
          latest.stage === 'unknown'
            ? '这一镜有提交待核对的任务，先到这一镜处理'
            : '这一镜有归档失败的任务，先到这一镜重新保存';
        headline = skipLabel;
      } else {
        const pf = await this.computeShotPreflight({ shotId });
        preflightReady = pf.ready;
        headline = pf.headline;
        missing = pf.checks.filter((c) => c.state === 'fix').map((c) => ({ id: c.id, label: c.label, message: c.message }));
        warnings = pf.checks.filter((c) => c.state === 'warn').map((c) => `${c.label}：${c.message}`);
        if (hasSelectedTake) {
          skipReason = 'selected';
          skipLabel = '已选版本，默认跳过（仍可勾选再生成一版）';
        } else if (!pf.ready) {
          skipReason = 'missing';
          skipLabel = `还有 ${missing.length} 项缺项，默认未勾选`;
        }
      }
      shots.push({
        shotId,
        displayNo,
        summary: shotSummaryOf(shot),
        duration: shotDuration(shot),
        renderMode: renderModeOf(shot),
        selectable,
        defaultSelected: selectable && preflightReady && !hasSelectedTake,
        skipReason,
        skipLabel,
        activeStage,
        hasSelectedTake,
        selectedTakeId: shot.selectedTakeId ?? null,
        preflightReady,
        headline,
        missing,
        warnings,
      });
      activeStage = activeStage ?? null;
    }
    const plan: BatchPlan = {
      sceneId,
      sceneTitle: scene.title || project.locations[scene.locationId ?? '']?.name || '',
      shots,
      defaultSelectedIds: shots.filter((s) => s.defaultSelected).map((s) => s.shotId),
      counts: {
        total: shots.length,
        ready: shots.filter((s) => s.preflightReady).length,
        missing: shots.filter((s) => s.selectable && !s.preflightReady).length,
        skippedSelected: shots.filter((s) => s.hasSelectedTake).length,
        skippedRunning: shots.filter((s) => s.skipReason === 'running').length,
        skippedNeedsReview: shots.filter((s) => s.skipReason === 'needs_review').length,
      },
      totalDuration: Math.round(shots.reduce((n, s) => n + s.duration, 0) * 10) / 10,
    };
    const stored = loadStoredBatches(projectDir)[sceneId];
    const batch = stored ? batchView(stored, project, rendered.jobs) : null;
    return { plan, batch };
  }

  /** Update a stored batch item against the reconciled job ledger; returns true when anything changed. */
  private applyJobsToBatch(batch: StoredBatch, jobs: RenderJobView[], nowIso: string): boolean {
    let changed = false;
    const byId = new Map(jobs.map((j) => [j.id, j]));
    for (const item of batch.items) {
      if (item.status === 'dispatching' && !item.jobId) {
        const started = item.startedAt || '';
        const candidate = jobs
          .filter((j) => j.shotId === item.shotId && !j.derive && j.createdAt >= started && !batch.items.some((x) => x !== item && x.jobId === j.id))
          .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))[0];
        if (candidate) {
          item.jobId = candidate.id;
          item.status = 'running';
          changed = true;
        } else {
          item.status = 'failed';
          item.error = '上次提交中断，没有找到任务记录；可以只补这一镜';
          item.finishedAt = nowIso;
          changed = true;
        }
      }
      if (!item.jobId || (item.status !== 'running' && item.status !== 'dispatching')) continue;
      const job = byId.get(item.jobId);
      if (!job) {
        item.status = 'needs_attention';
        item.reason = '找不到对应的生成任务记录；请到这一镜查看任务状态';
        item.finishedAt = nowIso;
        changed = true;
        continue;
      }
      if (job.active) {
        if (item.status !== 'running') {
          item.status = 'running';
          changed = true;
        }
        continue;
      }
      if (job.stage === 'ready') {
        item.status = 'done';
        item.takeId = job.takeId;
        item.error = null;
        item.finishedAt = job.finishedAt || nowIso;
        changed = true;
      } else if (job.stage === 'failed') {
        item.status = 'failed';
        item.error = job.error || '生成失败';
        item.finishedAt = job.finishedAt || nowIso;
        changed = true;
      } else if (job.stage === 'unknown') {
        item.status = 'needs_attention';
        item.reason = '提交待核对：请到这一镜的任务卡核对 Studio 队列并人工关联，批量不会自动重发';
        item.finishedAt = nowIso;
        changed = true;
      } else if (job.stage === 'archive_failed') {
        item.status = 'needs_attention';
        item.reason = '视频已生成但归档失败：请到这一镜的任务卡重新保存，批量不会重新渲染';
        item.finishedAt = nowIso;
        changed = true;
      }
    }
    return changed;
  }

  /** Dispatch one pending item through the exact single-shot prepare→submit pipeline. */
  private async dispatchBatchItemLocked(
    projectDir: string,
    batch: StoredBatch,
    item: BatchItemStored,
    jobs: RenderJobView[],
  ): Promise<RenderJobView | null> {
    const activePath = this.store.activePath;
    if (!activePath || resolve(dirname(activePath)) !== resolve(projectDir)) return null;
    const project = this.requireActive();
    const now = new Date().toISOString();
    const persist = async (itemNow: BatchItemStored) => {
      await updateStoredBatches(projectDir, (m) => {
        const b = m[batch.sceneId];
        if (!b) return m;
        const it = b.items.find((x) => x.shotId === itemNow.shotId);
        if (it) Object.assign(it, itemNow);
        b.updatedAt = new Date().toISOString();
        return m;
      });
    };
    if (!project.shots[item.shotId]) {
      item.status = 'skipped';
      item.reason = '镜头已删除';
      item.finishedAt = now;
      await persist(item);
      return null;
    }
    const shotJobs = jobs.filter((j) => j.shotId === item.shotId && !j.derive);
    const activeOther = shotJobs.find((j) => j.active);
    if (activeOther) {
      item.status = 'skipped';
      item.reason = `这一镜已有运行中的任务（${RENDER_STAGE_LABEL[activeOther.stage]}），已跳过`;
      item.finishedAt = now;
      await persist(item);
      return null;
    }
    const latest = [...shotJobs].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
    if (latest && latest.stage === 'unknown') {
      item.status = 'skipped';
      item.reason = '这一镜有提交待核对的任务，已跳过；请先到该镜处理';
      item.finishedAt = now;
      await persist(item);
      return null;
    }
    if (latest && latest.stage === 'archive_failed') {
      item.status = 'skipped';
      item.reason = '这一镜有归档失败的任务，已跳过；请先到该镜重新保存';
      item.finishedAt = now;
      await persist(item);
      return null;
    }
    item.status = 'dispatching';
    item.startedAt = now;
    item.error = null;
    item.reason = null;
    item.finishedAt = null;
    await persist(item);
    try {
      const prepRes = await this.prepareRender({ shotId: item.shotId });
      const prep = prepRes.prepare as RenderPrepareView;
      const res = await this.submitRender({ prepareId: prep.prepareId });
      const job = res.job as RenderJobView;
      const at = new Date().toISOString();
      item.jobId = job.id;
      if (job.active) {
        item.status = 'running';
      } else if (job.stage === 'ready') {
        item.status = 'done';
        item.takeId = job.takeId;
        item.finishedAt = job.finishedAt || at;
      } else if (job.stage === 'failed') {
        item.status = 'failed';
        item.error = job.error || '生成失败';
        item.finishedAt = job.finishedAt || at;
      } else if (job.stage === 'unknown') {
        item.status = 'needs_attention';
        item.reason = '提交待核对：请到这一镜的任务卡核对 Studio 队列并人工关联，批量不会自动重发';
        item.finishedAt = at;
      } else if (job.stage === 'archive_failed') {
        item.status = 'needs_attention';
        item.reason = '视频已生成但归档失败：请到这一镜的任务卡重新保存，批量不会重新渲染';
        item.finishedAt = at;
      }
      await persist(item);
      return job;
    } catch (e) {
      item.status = 'failed';
      item.error = errorMessage(e);
      item.finishedAt = new Date().toISOString();
      await persist(item);
      return null;
    }
  }

  /** Reconcile one scene's batch and dispatch at most one next pending shot. Must run inside withBatchQueue. */
  private async advanceBatchLocked(projectDir: string, sceneId: string): Promise<void> {
    if (!this.store.activePath || !this.store.activeProject) return;
    if (resolve(dirname(this.store.activePath)) !== resolve(projectDir)) return;
    const first = loadStoredBatches(projectDir)[sceneId];
    if (!first || first.status === 'done') return;
    const rendered = await this.renderJobs();
    if (!this.store.activePath || !this.store.activeProject) return;
    if (resolve(dirname(this.store.activePath)) !== resolve(projectDir)) return;
    const map = loadStoredBatches(projectDir);
    const live = map[sceneId];
    if (!live) return;
    const before = JSON.stringify(live);
    const now = new Date().toISOString();
    const jobs: RenderJobView[] = [...rendered.jobs];
    this.applyJobsToBatch(live, jobs, now);
    if (live.status === 'running') {
      for (let guard = 0; guard < 500; guard++) {
        if (live.items.some((i) => i.status === 'dispatching' || i.status === 'running')) break;
        const next = live.items.find((i) => i.status === 'pending');
        if (!next) break;
        const job = await this.dispatchBatchItemLocked(projectDir, live, next, jobs);
        if (job) jobs.push(job);
        if (next.status === 'pending') break;
        if (next.status === 'dispatching' || next.status === 'running') break;
      }
    }
    if (live.status !== 'done' && !live.items.some((i) => i.status === 'pending' || i.status === 'dispatching' || i.status === 'running')) {
      live.status = 'done';
      live.finishedAt = now;
    }
    live.updatedAt = now;
    if (JSON.stringify(live) !== before) {
      await updateStoredBatches(projectDir, (m) => {
        m[sceneId] = live;
        return m;
      });
    }
  }

  private async listBatches(): Promise<{ batches: BatchView[] }> {
    return this.withBatchQueue(async () => {
      if (!this.store.activePath || !this.store.activeProject) return { batches: [] };
      const projectDir = this.requireProjectDir();
      const map = loadStoredBatches(projectDir);
      const needs = Object.values(map)
        .filter((b) => b.status === 'running' || b.items.some((i) => i.status === 'dispatching' || i.status === 'running'))
        .map((b) => b.sceneId);
      for (const sceneId of needs) await this.advanceBatchLocked(projectDir, sceneId);
      const project = this.requireActive();
      const fresh = loadStoredBatches(projectDir);
      const jobs = loadRenderJobs(projectDir).map((j) => ({ id: j.id, stage: j.stage }));
      return { batches: Object.values(fresh).map((b) => batchView(b, project, jobs)) };
    });
  }

  private async startBatch(p: Record<string, unknown>): Promise<{ batch: BatchView }> {
    return this.withBatchQueue(async () => {
      const activePath = this.store.activePath;
      if (!activePath) throw new ApiError('no-project', '请先打开一个项目');
      const projectDir = this.requireProjectDir();
      const project = this.requireActive();
      const sceneId = str(p.sceneId).trim();
      if (!sceneId) throw new ApiError('params', '缺少场景（sceneId）');
      const scene = project.scenes[sceneId];
      if (!scene) throw new ApiError('not_found', '找不到这一场');
      const requested = Array.isArray(p.shotIds) ? p.shotIds.map((x) => str(x).trim()).filter(Boolean) : [];
      const wanted = new Set(requested);
      if (!wanted.size) throw new ApiError('params', '先勾选要生成的镜头');
      const orderedIds = scene.shots.filter((id) => wanted.has(id));
      if (!orderedIds.length) throw new ApiError('params', '勾选的镜头不在这一场里');
      const existing = loadStoredBatches(projectDir)[sceneId];
      if (existing && (existing.status === 'running' || existing.status === 'paused')) {
        throw new ApiError('conflict', '这一场已有未完成的批量任务，请先继续或完成它');
      }
      const rendered = await this.renderJobs();
      const jobViews = rendered.jobs;
      const items: BatchItemStored[] = [];
      const skipped: BatchSkippedStored[] = [];
      for (const shotId of orderedIds) {
        const shotJobs = jobViews.filter((j) => j.shotId === shotId);
        const active = shotJobs.find((j) => j.active);
        const latest = [...shotJobs].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
        if (active) {
          skipped.push({ shotId, reason: `这一镜正在出片（${RENDER_STAGE_LABEL[active.stage]}），已跳过` });
          continue;
        }
        if (latest && latest.stage === 'unknown') {
          skipped.push({ shotId, reason: '这一镜有提交待核对的任务，已跳过；请先到该镜处理' });
          continue;
        }
        if (latest && latest.stage === 'archive_failed') {
          skipped.push({ shotId, reason: '这一镜有归档失败的任务，已跳过；请先到该镜重新保存' });
          continue;
        }
        items.push({ shotId, status: 'pending', jobId: null, takeId: null, error: null, reason: null, startedAt: null, finishedAt: null });
      }
      if (!items.length) throw new ApiError('not_ready', '勾选的镜头都在运行中或有待处理任务，没有可提交的镜头');
      const ep = project.episodes.find((e) => e.scenes.includes(sceneId));
      const now = new Date().toISOString();
      const batch: StoredBatch = {
        id: newBatchId(),
        projectId: project.id,
        episodeId: ep?.id ?? '',
        sceneId,
        sceneTitle: scene.title || project.locations[scene.locationId ?? '']?.name || '',
        status: 'running',
        items,
        skipped,
        createdAt: now,
        updatedAt: now,
        finishedAt: null,
      };
      await updateStoredBatches(projectDir, (m) => {
        m[sceneId] = batch;
        return m;
      });
      await this.advanceBatchLocked(projectDir, sceneId);
      const view = this.batchViewFor(projectDir, sceneId);
      if (!view) throw new ApiError('io', '批量任务已保存，但读取状态失败；请刷新后再看');
      return { batch: view };
    });
  }

  private async pauseBatch(p: Record<string, unknown>): Promise<{ batch: BatchView }> {
    return this.withBatchQueue(async () => {
      const projectDir = this.requireProjectDir();
      const sceneId = str(p.sceneId).trim();
      if (!sceneId) throw new ApiError('params', '缺少场景（sceneId）');
      const current = loadStoredBatches(projectDir)[sceneId];
      if (!current) throw new ApiError('not_found', '这一场没有批量任务');
      if (current.status === 'running') {
        await updateStoredBatches(projectDir, (m) => {
          const b = m[sceneId];
          if (b && b.status === 'running') {
            b.status = 'paused';
            b.updatedAt = new Date().toISOString();
          }
          return m;
        });
        await this.advanceBatchLocked(projectDir, sceneId);
      }
      const view = this.batchViewFor(projectDir, sceneId);
      if (!view) throw new ApiError('not_found', '这一场没有批量任务');
      return { batch: view };
    });
  }

  private async resumeBatch(p: Record<string, unknown>): Promise<{ batch: BatchView }> {
    return this.withBatchQueue(async () => {
      const projectDir = this.requireProjectDir();
      const sceneId = str(p.sceneId).trim();
      if (!sceneId) throw new ApiError('params', '缺少场景（sceneId）');
      const current = loadStoredBatches(projectDir)[sceneId];
      if (!current) throw new ApiError('not_found', '这一场没有批量任务');
      if (current.status === 'paused') {
        await updateStoredBatches(projectDir, (m) => {
          const b = m[sceneId];
          if (b && b.status === 'paused') {
            b.status = 'running';
            b.finishedAt = null;
            b.updatedAt = new Date().toISOString();
          }
          return m;
        });
        await this.advanceBatchLocked(projectDir, sceneId);
      }
      const view = this.batchViewFor(projectDir, sceneId);
      if (!view) throw new ApiError('not_found', '这一场没有批量任务');
      return { batch: view };
    });
  }

  private async retryFailedBatch(p: Record<string, unknown>): Promise<{ batch: BatchView }> {
    return this.withBatchQueue(async () => {
      const projectDir = this.requireProjectDir();
      const sceneId = str(p.sceneId).trim();
      if (!sceneId) throw new ApiError('params', '缺少场景（sceneId）');
      const current = loadStoredBatches(projectDir)[sceneId];
      if (!current) throw new ApiError('not_found', '这一场没有批量任务');
      if (current.status === 'running' || current.items.some((i) => i.status === 'dispatching' || i.status === 'running')) {
        throw new ApiError('conflict', '批量还在运行，先等当前镜头结束或暂停后再补失败镜头');
      }
      const failed = current.items.filter((i) => i.status === 'failed');
      if (!failed.length) throw new ApiError('params', '没有可重试的失败镜头（提交待核对/归档失败需先到该镜处理）');
      await updateStoredBatches(projectDir, (m) => {
        const b = m[sceneId];
        if (!b) return m;
        for (const item of b.items) {
          if (item.status !== 'failed') continue;
          item.status = 'pending';
          item.jobId = null;
          item.takeId = null;
          item.error = null;
          item.reason = null;
          item.startedAt = null;
          item.finishedAt = null;
        }
        b.status = 'running';
        b.finishedAt = null;
        b.updatedAt = new Date().toISOString();
        return m;
      });
      await this.advanceBatchLocked(projectDir, sceneId);
      const view = this.batchViewFor(projectDir, sceneId);
      if (!view) throw new ApiError('not_found', '这一场没有批量任务');
      return { batch: view };
    });
  }

  /** Resolve a media target: a project asset (assetId) or an archived candidate take (takeId). */
  private mediaTarget(project: Project, projectDir: string, p: Record<string, unknown>): { kind: MediaTargetKind; id: string; asset: Asset } {
    const takeId = str(p.takeId).trim();
    if (takeId) {
      const take = findRenderTake(projectDir, takeId);
      if (!take) throw new ApiError('not_found', `找不到候选 ${takeId}`);
      if (!resolveTakeSource(projectDir, take)) throw new ApiError('preview_missing', '候选文件已不在工程目录里');
      return { kind: 'take', id: take.id, asset: takeAsAsset(take) };
    }
    const id = str(p.assetId).trim();
    const asset = project.assets[id];
    if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
    return { kind: 'asset', id, asset };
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
      case 'selection.set':
        return ok(this.selectionSet(p));
      case 'selection.clear':
        return ok(this.selectionClear(p));
      case 'selection.ping':
        return ok(this.selectionPing(p));
      case 'proposal.poll':
        return ok(this.proposalPoll(p));
      case 'proposal.accept':
        return ok(this.proposalAccept(p));
      case 'proposal.dismiss':
        return ok(this.proposalDismiss(p));
      case 'proposal.clearDraft':
        return ok(this.proposalClearDraft(p));
      case 'env.probe': {
        // round 05: read-only check of the local machine + Tela Studio; never installs or starts anything
        const studio = this.configValue.studio;
        const report = await probeStudioEnv({
          baseUrl: studio.baseUrl,
          installDir: studio.installDir || undefined,
          modelDir: studio.modelDir || undefined,
        });
        return ok({ report });
      }
      case 'env.studio.save': {
        // round 06 连接现有 Studio: validate and save the user's chosen address + install folder
        const baseUrl = normalizeBaseUrl(str(p.baseUrl));
        if (!parseLoopbackUrl(baseUrl)) {
          throw new ApiError('params', 'Studio 地址必须是本机回环地址，例如 http://127.0.0.1:17860（不会连接外网）');
        }
        const rawDir = str(p.installDir).trim();
        let installDir = '';
        if (rawDir) {
          installDir = isAbsolute(rawDir) ? resolve(rawDir) : resolve(this.paths.workspace, rawDir);
          if (!looksLikeStudioInstall(installDir)) {
            throw new ApiError('params', `这个目录里没有找到 Tela Studio（应包含 studio/app.py 等文件）：${installDir}`);
          }
        }
        this.configValue = { ...this.configValue, studio: { ...this.configValue.studio, baseUrl, installDir } };
        saveConfig(this.paths, this.configValue);
        return ok({ studio: this.configValue.studio });
      }
      case 'env.install.plan': {
        // round 06 安装前核对: read-only preview; nothing is created, downloaded or changed
        const plan = planStudioInstall({
          dataDir: this.paths.dataDir,
          workspace: this.paths.workspace,
          studio: this.configValue.studio,
          targetDir: str(p.targetDir).trim() || undefined,
          source: this.deps.studioSource,
          now: this.deps.studioNow?.(),
          statfsImpl: this.deps.studioStatfs,
        });
        return ok({ plan });
      }
      case 'env.install': {
        // round 06 引导安装: explicit confirmation, verified archive, isolated target, transactional rollback
        if (p.confirm !== true) throw new ApiError('params', '安装前需要单独确认（confirm: true）');
        const targetDir = str(p.targetDir).trim();
        if (!targetDir) throw new ApiError('params', '缺少安装目标目录（targetDir）');
        const plan = planStudioInstall({
          dataDir: this.paths.dataDir,
          workspace: this.paths.workspace,
          studio: this.configValue.studio,
          targetDir,
          source: this.deps.studioSource,
          now: this.deps.studioNow?.(),
          statfsImpl: this.deps.studioStatfs,
        });
        if (str(p.planId) !== plan.planId) {
          throw new ApiError('stale', '目标目录或安装计划已经变化，请重新核对安装计划后再确认');
        }
        if (!plan.installable) throw new ApiError('blocked', plan.blockReason ?? '当前目标目录不能安装');
        let result;
        try {
          result = await executeStudioInstall({
            plan,
            dataDir: this.paths.dataDir,
            workspace: this.paths.workspace,
            source: this.deps.studioSource ?? plan.source,
            fetchImpl: this.deps.studioFetch,
          });
        } catch (error) {
          throw new ApiError('install', errorMessage(error));
        }
        if (this.configValue.studio.installDir !== result.installDir) {
          this.configValue = { ...this.configValue, studio: { ...this.configValue.studio, installDir: result.installDir } };
          try {
            saveConfig(this.paths, this.configValue);
          } catch (error) {
            throw new ApiError('io', `主程序已装到 ${result.installDir}，但保存连接设置失败：${errorMessage(error)}`);
          }
        }
        return ok({ ...result, studio: this.configValue.studio });
      }
      case 'env.download.preview': {
        // round 08 确认变化再下载: read-only change list (writes / new files / reused / deps); no POST
        const preview = await this.buildDownloadPreview(p);
        return ok({ preview });
      }
      case 'env.download.start': {
        // round 08: only after explicit confirm + matching planId; hands the missing ids to Studio
        if (p.confirm !== true) throw new ApiError('params', '下载前需要单独确认（confirm: true）');
        const preview = await this.buildDownloadPreview(p);
        if (str(p.planId) !== preview.planId) {
          throw new ApiError('stale', '模型文件或下载源在核对后有变化，请重新核对后再确认');
        }
        if (preview.blockedReason) throw new ApiError('blocked', preview.blockedReason);
        if (preview.allInstalled) {
          return ok({ started: false, allInstalled: true, preview, job: this.downloadJob });
        }
        if (this.downloadJob && this.downloadJob.status === 'running') {
          const rec = await reconcileDownloadJob(this.downloadJob, { fetchImpl: this.deps.studioFetch });
          this.persistDownloadJob(rec.job);
          if (rec.job.status === 'running' && rec.studio.reachable) {
            throw new ApiError('busy', '已有一个模型下载任务在进行中；等它结束或在 Tela Studio 里查看后再试');
          }
        }
        const studio = this.configValue.studio;
        // Studio runs one system task at a time; never submit (and never let Studio write the source
        // preference) while something else is running there.
        const taskNow = await fetchStudioTask(studio.baseUrl, { fetchImpl: this.deps.studioFetch });
        if (taskNow.ok && taskNow.task.running) {
          throw new ApiError('busy', `Tela Studio 正在执行任务（${taskNow.task.title || taskNow.task.taskType || '忙碌'}），等它结束后再试`);
        }
        const started = await startStudioModelDownload(
          studio.baseUrl,
          { modelIds: preview.modelIds, source: preview.source },
          { fetchImpl: this.deps.studioFetch },
        );
        if (!started.ok) throw new ApiError('download', started.error);
        const nowIso = new Date().toISOString();
        const job: DownloadJob = {
          id: newDownloadJobId(),
          baseUrl: studio.baseUrl,
          modelsDir: preview.modelsDir,
          source: preview.source,
          existingSource: preview.existingSource,
          sourceChanged: preview.sourceChanged,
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
        };
        this.persistDownloadJob(job);
        return ok({ started: true, allInstalled: false, preview, job });
      }
      case 'env.download.status': {
        // round 08: progress survives leaving the page / restarting StoryDesk; reconciled with Studio
        const job = this.downloadJob;
        if (!job) return ok({ job: null, studio: { reachable: true } });
        const rec = await reconcileDownloadJob(job, { fetchImpl: this.deps.studioFetch });
        if (JSON.stringify(rec.job) !== JSON.stringify(job)) this.persistDownloadJob(rec.job);
        return ok({ job: rec.job, studio: rec.studio });
      }
      case 'prefs.get':
        // round 09: local machine / workflow preferences (never stored in project.json)
        return ok({ prefs: this.localPrefs });
      case 'prefs.save':
        return ok({ prefs: this.saveLocalPrefsFrom(p) });
      case 'shot.preflight': {
        // round 09 把「模型齐了」和「这镜能跑」分开: read-only per-shot preflight
        const preflight = await this.computeShotPreflight(p);
        return ok({ preflight });
      }
      case 'render.prepare': {
        // round 11: freeze the exact input for review before submitting (read-only, creates 1 prepare record)
        return ok(await this.prepareRender(p));
      }
      case 'render.submit': {
        // round 11: single-use prepare bound to project + shot + input; double clicks return the same job
        return ok(await this.submitRender(p));
      }
      case 'render.jobs': {
        // round 11/12: active stage progress + archived candidates; polls Studio only for running jobs
        return ok(await this.renderJobs());
      }
      case 'render.queue': {
        // round 12: read-only Studio queue snapshot for 提交待核对 / 人工关联 / 取消指引
        return ok(await this.renderQueue(p));
      }
      case 'render.link': {
        // round 12: manually bind a 提交待核对 job to a task id chosen from the Studio queue
        return ok(await this.linkRender(p));
      }
      case 'render.retryArchive': {
        // round 12: retry ONLY saving the finished video to the project (never re-render)
        return ok(await this.retryArchive(p));
      }
      case 'enhance.prepare': {
        // round 21: read-only review for a dub/upscale derivation of an archived take
        return ok(await this.prepareEnhance(p));
      }
      case 'enhance.submit': {
        // round 21: single-use prepare; double clicks return the same derived job, never change selection
        return ok(await this.submitEnhance(p));
      }
      case 'batch.list':
        return ok(await this.listBatches());
      case 'batch.plan':
        return ok(await this.planBatch(p));
      case 'batch.start':
        return ok(await this.startBatch(p));
      case 'batch.pause':
        return ok(await this.pauseBatch(p));
      case 'batch.resume':
        return ok(await this.resumeBatch(p));
      case 'batch.retryFailed':
        return ok(await this.retryFailedBatch(p));
      case 'project.commit': {
        const ops = Array.isArray(p.ops) ? p.ops : null;
        if (!ops) throw new ApiError('params', '缺少操作列表（ops 必须是数组）');
        let expectedRevision: number | undefined;
        if (p.expectedRevision !== undefined && p.expectedRevision !== null) {
          const n = Number(p.expectedRevision);
          if (!Number.isFinite(n)) throw new ApiError('params', 'expectedRevision 无效');
          expectedRevision = n;
        }
        const committed = this.store.commit(ops, { remap: p.remap === true, ...(expectedRevision !== undefined ? { expectedRevision } : {}) });
        if (committed.splits && Object.keys(committed.splits).length && this.store.activePath) {
          try {
            await markRenderSplitReview(this.requireProjectDir(), committed.splits);
          } catch {
            /* split itself is saved; ledger review marking is best effort */
          }
        }
        return ok(committed);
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
      case 'legacy.pick': {
        return ok({ path: await pickLegacyBackupFile() });
      }
      case 'legacy.scan': {
        const projectDir = this.requireProjectDir();
        const project = this.requireActive();
        const sourcePath = this.requirePath(p.path, '旧作备份路径（path）');
        const now = Date.now();
        for (const [id, rec] of this.legacyScans) {
          if (rec.expiresAt <= now) this.legacyScans.delete(id);
        }
        while (this.legacyScans.size > 20) {
          const first = this.legacyScans.keys().next().value;
          if (first === undefined) break;
          this.legacyScans.delete(first);
        }
        const { scan, view } = scanLegacySource({ paths: this.paths, projectDir, project, sourcePath });
        this.legacyScans.set(scan.id, scan);
        return ok(view);
      }
      case 'legacy.import': {
        const scanId = str(p.scanId).trim();
        const rec = this.legacyScans.get(scanId);
        if (!rec) throw new ApiError('stale', '这份扫描已过期或不存在，请重新扫描后再导入。');
        if (rec.expiresAt <= Date.now()) {
          this.legacyScans.delete(scanId);
          throw new ApiError('stale', '这份扫描已过期，请重新扫描后再导入。');
        }
        const shotIds = Array.isArray(p.shotIds) ? p.shotIds.map((x) => str(x)).filter(Boolean) : [];
        const expectedRevision = p.expectedRevision === undefined || p.expectedRevision === null ? undefined : Number(p.expectedRevision);
        if (expectedRevision !== undefined && !Number.isFinite(expectedRevision)) throw new ApiError('params', 'expectedRevision 无效');
        const result = await importLegacyScan({ store: this.store, paths: this.paths, scan: rec, shotIds, ...(expectedRevision !== undefined ? { expectedRevision } : {}) });
        this.legacyScans.delete(scanId);
        return ok(result);
      }
      case 'legacy.status': {
        const projectDir = this.requireProjectDir();
        return ok(legacyLedgerView(projectDir));
      }
      case 'legacy.claim': {
        const id = str(p.id).trim();
        if (!id) throw new ApiError('params', '缺少待认领条目 id');
        const res = legacyClaimUnclaimed(this.store, id);
        return ok({ asset: res.asset, ledger: res.ledger, project: res.project, path: res.path });
      }
      case 'legacy.dismiss': {
        const id = str(p.id).trim();
        if (!id) throw new ApiError('params', '缺少待认领条目 id');
        return ok({ ledger: legacyDismissUnclaimed(this.store, id) });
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
      case 'assets.referencePaths': {
        const paths = Array.isArray(p.paths) ? p.paths.map((x) => str(x)).filter(Boolean) : [];
        if (!paths.length) throw new ApiError('params', '缺少文件或文件夹路径（paths）');
        const result = this.referenceAssetPaths(paths);
        return ok({ ...result, project: this.store.activeProject, path: this.store.activePath });
      }
      case 'assets.pickPaths': {
        const kind = str(p.kind) === 'folder' ? 'folder' : 'files';
        try {
          const paths = await pickNativePaths(kind);
          return ok({ paths });
        } catch (error) {
          throw new ApiError('picker', errorMessage(error));
        }
      }
      case 'assets.copyToProject': {
        const id = str(p.id);
        const active = this.requireActive();
        const asset = active.assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        if (!asset.linked) return ok({ asset, project: active, path: this.store.activePath });
        const dir = this.requireProjectDir();
        let copied: Asset;
        try {
          copied = copyAssetIntoProject(dir, asset);
        } catch (error) {
          throw new ApiError('io', errorMessage(error));
        }
        const saved = this.store.updateAssets([copied]);
        return ok({ asset: copied, project: saved.project, path: saved.path, changes: [`把素材「${copied.label || copied.name}」复制进了工程`] });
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
        const active = this.requireActive();
        const asset = active.assets[id];
        if (!asset) throw new ApiError('not_found', `找不到素材 ${id}`);
        // Round 14: 删除前检查文件引用 — archived takes may have frozen this file as first frame
        this.assertAssetDeleteSafe(this.requireProjectDir(), active, id);
        trashAssetFile(this.requireProjectDir(), asset);
        clearAssetPreviews(this.requireProjectDir(), asset.id);
        const saved = this.store.commit([{ op: 'remove_asset', id }]);
        return ok({ project: saved.project, path: saved.path, changes: saved.changes });
      }
      case 'media.prepare': {
        // round 10/11: cached poster / low-bitrate proxy built from a video asset or archived take
        const project = this.requireActive();
        const projectDir = this.requireProjectDir();
        const target = this.mediaTarget(project, projectDir, p);
        if (target.asset.kind !== 'video') throw new ApiError('params', '只有视频素材需要播放预览');
        const rawKinds = Array.isArray(p.kinds) ? p.kinds.map((x) => str(x)) : ['poster'];
        const kinds = [...new Set(rawKinds.filter((k): k is MediaPrepareKind => k === 'poster' || k === 'proxy'))];
        if (!kinds.length) throw new ApiError('params', 'kinds 只能是 poster 或 proxy');
        const preview = await prepareAssetMedia(projectDir, target.asset, kinds, {
          rebuild: p.rebuild === true,
          deps: { run: this.deps.mediaRun, ffmpeg: this.deps.mediaFfmpeg, now: this.deps.mediaNow },
        });
        return ok({ preview: target.kind === 'take' ? { ...preview, takeId: target.id } : preview });
      }
      case 'media.grant': {
        // round 10/11: short-lived URL token for /media/<token>; the long-lived service key stays out of URLs
        const project = this.requireActive();
        const projectDir = this.requireProjectDir();
        const target = this.mediaTarget(project, projectDir, p);
        const variant = str(p.variant) as MediaVariant;
        if (variant !== 'poster' && variant !== 'proxy' && variant !== 'original') {
          throw new ApiError('params', 'variant 只能是 poster、proxy 或 original');
        }
        const isImage = target.kind === 'asset' && target.asset.kind === 'image';
        if (isImage && variant !== 'original') throw new ApiError('params', '图片素材只有原图地址');
        if (!isImage && target.asset.kind !== 'video') throw new ApiError('params', '只有视频或图片素材有媒体地址');
        if (!this.webUrlValue || !this.store.activePath) throw new ApiError('no_web', '本机媒体服务还没启动');
        const file = resolveMediaFile(projectDir, target.asset, variant);
        if (!file) {
          throw new ApiError(
            'preview_missing',
            variant === 'original' ? (target.asset.linked ? '原文件已不在（可能被移动或删除）' : '原片文件已不在工程目录里') : '预览还没生成，请先生成预览',
          );
        }
        const grant = this.mediaGrants.issue(
          target.id,
          variant,
          this.store.activePath,
          target.kind,
          isImage ? 12 * 60 * 60 * 1000 : undefined,
        );
        const origin = new URL(this.webUrlValue).origin;
        return ok({
          url: `${origin}/media/${grant.token}`,
          token: grant.token,
          expiresAt: grant.expiresAt,
          variant,
          bytes: file.size,
          ...(target.kind === 'take' ? { takeId: target.id } : {}),
        });
      }
      case 'media.readChunk': {
        // round 10 surface fallback: bounded base64 slices of poster / proxy only — never the original
        const token = str(p.token);
        const grant = this.mediaGrants.resolve(token);
        if (!grant) throw new ApiError('unauthorized', '媒体凭据无效或已过期，请重新打开播放器');
        if (!this.store.activePath || this.store.activePath !== grant.projectPath) throw new ApiError('not_found', '媒体不属于当前工程');
        if (grant.variant === 'original') throw new ApiError('forbidden', '原片不能整段传给面板，请改用媒体地址或打开原片');
        const project = this.requireActive();
        const projectDir = this.requireProjectDir();
        let asset: Asset | undefined;
        if (grant.kind === 'take') {
          const take = findRenderTake(projectDir, grant.assetId);
          if (take && resolveTakeSource(projectDir, take)) asset = takeAsAsset(take);
        } else {
          asset = project.assets[grant.assetId];
        }
        if (!asset) throw new ApiError('not_found', '找不到素材');
        const chunk = readMediaChunk(projectDir, asset, grant.variant, Number(p.offset) || 0, Number(p.length) || undefined);
        if (!chunk.ok) throw new ApiError('preview_missing', chunk.error ?? '预览文件还没生成');
        return ok({ dataBase64: chunk.dataBase64, total: chunk.total, nextOffset: chunk.nextOffset, eof: chunk.eof });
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
      case 'roughcut.plan':
        return this.roughcutPlan(p);
      case 'roughcut.export':
        return this.roughcutExport(p);
      case 'frame.generate':
        return this.frameGenerate(p);
      case 'frame.jobs':
        return this.frameJobs();
      case 'frame.materialize':
        return this.frameMaterialize(p);
      case 'frame.read':
        return this.frameRead(p);
      case 'continuity.extract':
        return this.continuityExtract(p);
      case 'continuity.read':
        return this.continuityRead(p);
      case 'continuity.apply':
        return this.continuityApply(p);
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
  // 选中的镜头: in-memory session context, never written to project.json
  // -------------------------------------------------------------------------

  private projectKey(path: string): string {
    return createHash('sha1').update(resolve(path).toLowerCase()).digest('hex').slice(0, 12);
  }

  private selectionSet(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    if (!viewId) throw new ApiError('params', '缺少视图标识（viewId）');
    this.store.refreshIfStale();
    const project = this.requireActive();
    const activePath = this.store.activePath!;
    const episodeId = str(p.episodeId);
    const sceneId = str(p.sceneId);
    const shotId = str(p.shotId);
    if (!episodeId || !sceneId || !shotId) throw new ApiError('params', 'selection.set 需要 episodeId、sceneId、shotId');
    const target = resolveSelectionTarget(project, episodeId, sceneId, shotId);
    if (!target) {
      const episode = project.episodes.find((e) => e.id === episodeId);
      if (!episode) throw new ApiError('not_found', `找不到集 ${episodeId}`);
      if (!project.scenes[sceneId] || !episode.scenes.includes(sceneId)) throw new ApiError('not_found', `找不到这一集里的场 ${sceneId}`);
      if (!project.shots[shotId]) throw new ApiError('not_found', `找不到镜头 ${shotId}`);
      throw new ApiError('params', '该镜头不属于这一场，无法选中');
    }
    const seqRaw = Number(p.seq);
    const seq = Number.isFinite(seqRaw) ? Math.floor(seqRaw) : 0;
    const prev = this.selections.get(viewId);
    if (prev && prev.projectId === project.id && prev.seq > seq) {
      return {
        selected: { viewId, projectKey: prev.projectKey, episodeId: prev.episodeId, sceneId: prev.sceneId, shotId: prev.shotId },
        seq: prev.seq,
        stale: true,
      };
    }
    const now = Date.now();
    const record: PanelSelectionRecord = {
      viewId,
      viewKind: str(p.kind) || 'panel',
      projectPath: activePath,
      projectKey: this.projectKey(activePath),
      projectId: project.id,
      episodeId,
      sceneId,
      shotId,
      seq,
      selectedAt: new Date(now).toISOString(),
      selectedRevision: project.revision,
      lastSeenAt: now,
    };
    this.selections.set(viewId, record);
    return {
      selected: { viewId, projectKey: record.projectKey, episodeId, sceneId, shotId, displayNo: target.no },
      seq,
      revision: project.revision,
    };
  }

  private selectionClear(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    if (!viewId) throw new ApiError('params', '缺少视图标识（viewId）');
    const prev = this.selections.get(viewId);
    if (!prev) return { cleared: false };
    const seqRaw = Number(p.seq);
    if (Number.isFinite(seqRaw) && Math.floor(seqRaw) < prev.seq) return { cleared: false, stale: true };
    this.selections.delete(viewId);
    return { cleared: true };
  }

  private selectionPing(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    if (!viewId) throw new ApiError('params', '缺少视图标识（viewId）');
    const rec = this.selections.get(viewId);
    if (rec) rec.lastSeenAt = Date.now();
    return { alive: !!rec };
  }

  /**
   * Read-only view of the selected shot for the conversation (get_selected_shot tool): the active
   * project's one picked shot with identity, revision, fields, first/last frame summary and the
   * selected-version summary. Drops picks whose project switched, target disappeared or view went
   * silent; two views picking different shots asks the user to disambiguate instead of guessing.
   */
  selectionSnapshot(opts: { now?: number; viewId?: string } = {}): SelectionSnapshot {
    const now = opts.now ?? Date.now();
    this.store.refreshIfStale();
    const project = this.store.activeProject;
    const activePath = this.store.activePath;
    if (!project || !activePath) {
      return { ok: true, selected: false, reason: 'no-project', message: '当前还没有打开工程；请用户先在剧本分镜台打开工程，并在分镜卡里点选一镜。' };
    }
    const projectKey = this.projectKey(activePath);
    let sawMissing = false;
    let sawStale = false;
    for (const [viewId, rec] of [...this.selections]) {
      if (rec.projectPath !== activePath || rec.projectId !== project.id || rec.projectKey !== projectKey) {
        this.selections.delete(viewId);
        continue;
      }
      if (now - rec.lastSeenAt > SELECTION_TTL_MS) {
        this.selections.delete(viewId);
        sawStale = true;
        continue;
      }
      if (!resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)) {
        this.selections.delete(viewId);
        sawMissing = true;
      }
    }
    const projectInfo = { id: project.id, key: projectKey, title: project.title, revision: project.revision };
    const all = [...this.selections.values()];
    const records = opts.viewId ? all.filter((r) => r.viewId === opts.viewId) : all;
    if (!records.length) {
      const reason = sawMissing ? 'target-missing' : sawStale ? 'stale' : 'no-selection';
      const message =
        reason === 'target-missing'
          ? '之前选中的镜头已经不存在（可能被删除或移出这一场），选择已清空。请用户先在分镜卡里重新点选一镜，再问我。'
          : reason === 'stale'
            ? '之前选中的镜头对应的面板已断联或长时间没有回应，选择已失效。请用户重新点选一镜。'
            : '当前没有选中任何镜头。请用户先在分镜卡里点选一镜（画布上会出现选中环和「当前镜头」面板），再问我；不要从剧本或最近改动里猜。';
      return { ok: true, selected: false, reason, message, project: projectInfo, revision: project.revision };
    }
    const latestByShot = new Map<string, PanelSelectionRecord>();
    for (const rec of records) {
      const key = `${rec.episodeId}|${rec.sceneId}|${rec.shotId}`;
      const prev = latestByShot.get(key);
      if (!prev || rec.selectedAt > prev.selectedAt || (rec.selectedAt === prev.selectedAt && rec.seq > prev.seq)) latestByShot.set(key, rec);
    }
    if (latestByShot.size > 1) {
      const candidates = [...latestByShot.values()].map((rec) => {
        const t = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)!;
        return {
          viewId: rec.viewId,
          viewKind: rec.viewKind,
          episodeId: rec.episodeId,
          sceneId: rec.sceneId,
          shotId: rec.shotId,
          displayNo: t.no,
          sceneTitle: t.scene.title,
          selectedAt: rec.selectedAt,
        };
      });
      return {
        ok: true,
        selected: false,
        ambiguous: true,
        reason: 'ambiguous',
        message: `有多个视图分别选中了不同的镜头：${candidates.map((c) => `${c.displayNo}（${c.sceneTitle || '未命名场'}，视图 ${c.viewId}）`).join('、')}。请用户明确要用哪一个（在画布上只保留目标镜头的选中，或直接说出镜号），不要自己猜。`,
        project: projectInfo,
        revision: project.revision,
        candidates,
      };
    }
    const rec = [...latestByShot.values()][0];
    const target = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)!;
    const { episode, scene, shot, sceneNo, shotNo } = target;
    const displayNo = `${sceneNo}-${shotNo}`;
    const firstFrame = this.assetSummary(project, shot.firstFrame);
    const lastFrame = this.assetSummary(project, shot.lastFrame);
    const statusLabel = SHOT_STATUS_LABEL[shot.status] ?? shot.status;
    const shotTakes = loadRenderTakes(dirname(activePath))
      .filter((t) => t.shotId === shot.id)
      .slice()
      .sort((a, b) => a.archivedAt.localeCompare(b.archivedAt) || a.id.localeCompare(b.id));
    const availableVersions = shotTakes.map((t, i) => ({ id: t.id, label: `V${i + 1}` }));
    const selectedIdx = shot.selectedTakeId ? shotTakes.findIndex((t) => t.id === shot.selectedTakeId) : -1;
    const selectedTake = selectedIdx >= 0 ? shotTakes[selectedIdx] : null;
    const refs = shot.refs.map((id): { id: string; kind: 'character' | 'location' | 'asset' | 'unknown'; name: string } => {
      const character = project.characters[id];
      if (character) return { id, kind: 'character', name: character.name };
      const location = project.locations[id];
      if (location) return { id, kind: 'location', name: location.name };
      const asset = project.assets[id];
      if (asset) return { id, kind: 'asset', name: asset.label || asset.name };
      return { id, kind: 'unknown', name: id };
    });
    const episodeIndex = project.episodes.indexOf(episode) + 1;
    const pendingRec = this.proposals.get(shot.id);
    const pendingProposal = pendingRec && this.proposalStaleReason(project, pendingRec) === null
      ? { id: pendingRec.id, summary: pendingRec.summary, createdAt: pendingRec.createdAt }
      : undefined;
    const draftRec = [...this.drafts.values()].find((d) => d.shotId === shot.id && d.projectPath === activePath);
    const acceptedDraft = draftRec && this.proposalStaleReason(project, draftRec) === null
      ? { id: draftRec.id, proposalId: draftRec.proposalId, summary: draftRec.summary, acceptedAt: draftRec.acceptedAt, viewId: draftRec.viewId }
      : undefined;
    return {
      ok: true,
      selected: true,
      message: `当前选中的是《${project.title}》第 ${episodeIndex} 集「${episode.title}」第 ${sceneNo} 场${scene.title ? `「${scene.title}」` : ''}的镜头 ${displayNo}。`,
      project: projectInfo,
      revision: project.revision,
      episode: { id: episode.id, index: episodeIndex, title: episode.title },
      scene: {
        id: scene.id,
        no: sceneNo,
        title: scene.title,
        heading: sceneHeading(project, scene),
        setting: scene.setting,
        location: locationName(project, scene),
        time: scene.time,
      },
      shot: {
        id: shot.id,
        displayNo,
        sceneId: shot.sceneId,
        duration: shot.duration,
        size: shot.size,
        angle: shot.angle,
        movement: shot.movement,
        visual: shot.visual,
        dialogue: shot.dialogue,
        sfx: shot.sfx,
        music: shot.music,
        transition: shot.transition,
        prompt: shot.prompt,
        negative: shot.negative,
        status: shot.status,
        statusLabel,
        notes: shot.notes,
        refs,
        firstFrame,
        lastFrame,
      },
      selection: {
        viewId: rec.viewId,
        viewKind: rec.viewKind,
        seq: rec.seq,
        selectedAt: rec.selectedAt,
        selectedRevision: rec.selectedRevision,
      },
      changedSinceSelected: rec.selectedRevision !== project.revision,
      selectedVersion: {
        basis: selectedTake ? 'archived-take' : 'shot-fields',
        status: shot.status,
        statusLabel,
        firstFrame,
        lastFrame,
        takeId: selectedTake?.id ?? null,
        availableVersions,
        note: selectedTake
          ? `当前选用 V${selectedIdx + 1}（候选 ${selectedTake.id}${selectedTake.needsReview ? '，需复核' : ''}）；共 ${shotTakes.length} 个已归档候选。`
          : shotTakes.length
            ? `还没有选用版本；共 ${shotTakes.length} 个已归档候选（${shotTakes.map((_, i) => `V${i + 1}`).join('、')}），可在面板里预览或选用。`
            : '当前还没有生成候选/选版；已选内容就是这一镜的镜头字段与首/尾帧。',
      },
      ...(pendingProposal ? { pendingProposal } : {}),
      ...(acceptedDraft ? { acceptedDraft } : {}),
    };
  }

  private assetSummary(project: Project, id: string | undefined): SelectedShotAssetSummary | null {
    if (!id) return null;
    const asset = project.assets[id];
    if (!asset) return { id, missing: true, available: false };
    const dir = this.store.projectDir();
    return {
      id: asset.id,
      available: !!dir && assetFileAvailable(dir, asset),
      label: asset.label || asset.name,
      name: asset.name,
      kind: asset.kind,
      width: asset.width ?? null,
      height: asset.height ?? null,
      duration: asset.duration ?? null,
      bytes: asset.bytes,
    };
  }

  // -------------------------------------------------------------------------
  // 镜头修改提案: propose → panel polls → user accepts (仅本次 / 写回分镜) or dismisses
  // -------------------------------------------------------------------------

  /**
   * Create (or replace) the pending in-memory proposal for one shot. Never writes project.json,
   * never starts generation. The target defaults to the currently selected shot; baseRevision
   * protects against a proposal built from a stale read (AI thinking while the user edits).
   */
  proposeShotChange(input: { shotId?: string; viewId?: string; changes?: unknown; summary?: string; baseRevision?: number }): Record<string, unknown> {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const activePath = this.store.activePath!;
    let shotId = str(input.shotId).trim();
    let viewId = str(input.viewId).trim();
    if (!shotId) {
      const snap = this.selectionSnapshot(viewId ? { viewId } : {});
      if (snap.ambiguous) throw new ApiError('ambiguous', `${snap.message} 请让用户明确要哪一镜，或传 viewId 后再调用。`);
      if (!snap.selected || !snap.shot || !snap.episode || !snap.scene) {
        throw new ApiError('no-selection', `当前没有选中镜头，无法默认对「这一镜」提案。${snap.message}`);
      }
      shotId = snap.shot.id;
      viewId = snap.selection?.viewId ?? viewId;
    }
    const shot = project.shots[shotId];
    if (!shot) throw new ApiError('not_found', `找不到镜头 ${shotId}（请先调用 get_selected_shot 或 get_overview 取最新的 shotId）`);
    const scene = project.scenes[shot.sceneId];
    if (!scene) throw new ApiError('not_found', `镜头 ${shotId} 没有所属场景`);
    const episode = project.episodes.find((e) => e.scenes.includes(shot.sceneId));
    if (!episode) throw new ApiError('not_found', `镜头 ${shotId} 不在任何一集里`);
    const target = resolveSelectionTarget(project, episode.id, scene.id, shotId);
    if (!target) throw new ApiError('not_found', `镜头 ${shotId} 不在当前工程的结构里`);
    if (input.baseRevision !== undefined && input.baseRevision !== null) {
      const baseNum = Number(input.baseRevision);
      if (!Number.isFinite(baseNum)) throw new ApiError('params', 'baseRevision 必须是数字（工程版本号）');
      if (Math.floor(baseNum) !== project.revision) {
        throw new ApiError(
          'stale',
          `提案基于第 ${Math.floor(baseNum)} 版，但《${project.title}》现在是第 ${project.revision} 版——你读取这一镜之后工程或这一镜已被改动。请重新调用 get_selected_shot 读取最新内容，再按新值重新提案；不要沿用旧值。`,
        );
      }
    }
    const changes = this.buildProposalChanges(project, shot, input.changes);
    const summary =
      str(input.summary).trim() ||
      `镜头 ${target.no}：${changes.map((c) => `${c.label} ${clipProposalText(c.oldText, 24)} → ${clipProposalText(c.newText, 40)}`).join('；')}`;
    const now = Date.now();
    const record: ShotProposalRecord = {
      id: `prop_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      projectPath: activePath,
      projectKey: this.projectKey(activePath),
      projectId: project.id,
      episodeId: episode.id,
      sceneId: scene.id,
      shotId,
      displayNo: target.no,
      baseRevision: project.revision,
      summary: summary.slice(0, 400),
      changes,
      createdAt: new Date(now).toISOString(),
      expiresAt: now + PROPOSAL_TTL_MS,
    };
    // one pending proposal per shot: the newest replaces the previous one
    this.proposals.set(shotId, record);
    const view = this.proposalView(project, record);
    return {
      ok: true,
      proposal: view,
      defaultScope: 'once',
      projectUnchanged: true,
      revision: project.revision,
      tasksStarted: 0,
      generationStarted: false,
      ...(viewId ? { viewId } : {}),
    };
  }

  private buildProposalChanges(project: Project, shot: Shot, raw: unknown): ProposalChange[] {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError('params', 'changes 必须是对象：{ 字段名: 新值 }');
    const entries = Object.entries(raw as Record<string, unknown>);
    if (!entries.length) throw new ApiError('params', 'changes 不能为空：请写出要修改的字段和新值');
    const byField = new Map<string, ProposalValue>();
    for (const [key, value] of entries) {
      const field = key.trim();
      if (!isProposalField(field)) {
        throw new ApiError('params', `提案不支持修改字段「${field}」。允许的字段：${PROPOSAL_FIELDS.join('、')}（不能改 id、sceneId、status 等）`);
      }
      byField.set(field, this.validateProposalValue(project, field, value));
    }
    const changes: ProposalChange[] = [];
    for (const field of PROPOSAL_FIELDS) {
      if (!byField.has(field)) continue;
      const newValue = byField.get(field)!;
      const oldValue = proposalValueOf(shot, field);
      if (proposalValueEquals(oldValue, newValue)) continue;
      changes.push({
        field,
        label: PROPOSAL_FIELD_LABEL[field],
        oldValue,
        newValue,
        oldText: formatProposalValue(project, field, oldValue),
        newText: formatProposalValue(project, field, newValue),
      });
    }
    if (!changes.length) throw new ApiError('params', '提案没有任何实际改动（新值和这一镜当前值一样）。请只提交要改的字段和新值。');
    return changes;
  }

  private validateProposalValue(project: Project, field: ProposalField, value: unknown): ProposalValue {
    if (field === 'duration') {
      const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
      if (!Number.isFinite(num)) throw new ApiError('params', 'duration 必须是数字秒数（例如 4 或 3.5）');
      return Math.round(Math.min(MAX_SHOT_SECONDS, Math.max(MIN_SHOT_SECONDS, num)) * 10) / 10;
    }
    if (PROPOSAL_TEXT_FIELDS.has(field)) {
      if (typeof value !== 'string') throw new ApiError('params', `${field}（${PROPOSAL_FIELD_LABEL[field]}）必须是文字`);
      if (value.length > 20_000) throw new ApiError('params', `${field}（${PROPOSAL_FIELD_LABEL[field]}）太长了（上限 20000 字）`);
      return value;
    }
    if (field === 'firstFrame' || field === 'lastFrame') {
      if (typeof value !== 'string') throw new ApiError('params', `${field} 必须是图片素材 id 或空字符串`);
      const id = value.trim();
      if (!id) return '';
      const asset = project.assets[id];
      if (!asset) throw new ApiError('params', `${field} 引用的素材 ${id} 不存在；请先用 import_assets 导入，或从 get_overview 取已有素材 id；清空请传空字符串`);
      if (asset.kind !== 'image') throw new ApiError('params', `${field} 只能选图片素材（${id} 是 ${asset.kind}）；首帧/尾帧需要图片`);
      return id;
    }
    if (field === 'refs') {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new ApiError('params', 'refs 必须是 id 字符串数组（人物 / 地点 / 素材）');
      const ids = [...new Set(value.map((v) => v.trim()).filter(Boolean))];
      if (ids.length > 50) throw new ApiError('params', 'refs 最多 50 个');
      for (const id of ids) {
        if (!project.characters[id] && !project.locations[id] && !project.assets[id]) {
          throw new ApiError('params', `refs 里的 ${id} 不存在；只能引用已有的人物 / 地点 / 素材 id`);
        }
      }
      return ids;
    }
    throw new ApiError('params', `不支持的提案字段：${field}`);
  }

  /** null = still applicable; otherwise why it no longer applies (expired / target missing / field edited). */
  private proposalStaleReason(
    project: Project,
    rec: { expiresAt: number; episodeId: string; sceneId: string; shotId: string; changes: ProposalChange[] },
    now = Date.now(),
  ): 'expired' | 'target-missing' | 'changed' | null {
    if (now > rec.expiresAt) return 'expired';
    const target = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId);
    if (!target) return 'target-missing';
    for (const c of rec.changes) {
      if (!proposalValueEquals(proposalValueOf(target.shot, c.field), c.oldValue)) return 'changed';
    }
    return null;
  }

  private proposalView(project: Project, rec: ShotProposalRecord): ProposalView {
    const target = resolveSelectionTarget(project, rec.episodeId, rec.sceneId, rec.shotId)!;
    const preview = proposalPreview(project, target.shot, rec.changes, this.customValue);
    return {
      id: rec.id,
      shotId: rec.shotId,
      episodeId: rec.episodeId,
      sceneId: rec.sceneId,
      displayNo: rec.displayNo,
      baseRevision: rec.baseRevision,
      summary: rec.summary,
      createdAt: rec.createdAt,
      changes: rec.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: this.assetSummary(project, preview.firstFrameId ?? undefined),
      changedSinceProposed: rec.baseRevision !== project.revision,
    };
  }

  private proposalDraftView(project: Project, draft: ShotDraftRecord): ProposalDraftView {
    const target = resolveSelectionTarget(project, draft.episodeId, draft.sceneId, draft.shotId)!;
    const preview = proposalPreview(project, target.shot, draft.changes, this.customValue);
    return {
      id: draft.id,
      proposalId: draft.proposalId,
      shotId: draft.shotId,
      episodeId: draft.episodeId,
      sceneId: draft.sceneId,
      displayNo: draft.displayNo,
      acceptedAt: draft.acceptedAt,
      summary: draft.summary,
      changes: draft.changes.map((c) => ({ ...c })),
      preview,
      firstFrame: this.assetSummary(project, preview.firstFrameId ?? undefined),
      scope: 'once',
      changedSinceAccepted: draft.baseRevision !== project.revision,
    };
  }

  /**
   * Panel poll: returns the pending proposal and/or "仅本次" draft for the selected shot, freshly
   * validated against the project. Expired, retargeted or field-edited proposals are dropped and
   * reported through `invalidated` so the panel can tell the user why the card vanished.
   */
  private proposalPoll(p: Record<string, unknown>): Record<string, unknown> {
    return this.proposalPollAt(p, Date.now());
  }

  private proposalPollAt(p: Record<string, unknown>, now: number): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    const shotId = str(p.shotId).trim();
    if (!viewId || !shotId) throw new ApiError('params', 'proposal.poll 需要 viewId 和 shotId');
    this.store.refreshIfStale();
    const project = this.store.activeProject;
    const activePath = this.store.activePath;
    if (!project || !activePath) return { proposal: null, draft: null };
    const projectKey = this.projectKey(activePath);
    let invalidated: 'stale' | 'expired' | 'target-missing' | 'project-changed' | undefined;
    let draftView: ProposalDraftView | null = null;
    const draftKey = `${viewId}::${shotId}`;
    const draft = this.drafts.get(draftKey);
    if (draft) {
      const wrongProject = draft.projectPath !== activePath || draft.projectId !== project.id || draft.projectKey !== projectKey;
      const reason = wrongProject ? 'project-changed' : this.proposalStaleReason(project, draft, now);
      if (reason) {
        this.drafts.delete(draftKey);
        invalidated = reason === 'changed' ? 'stale' : reason;
      } else {
        draftView = this.proposalDraftView(project, draft);
      }
    }
    let proposalView: ProposalView | null = null;
    const rec = this.proposals.get(shotId);
    if (rec) {
      const wrongProject = rec.projectPath !== activePath || rec.projectId !== project.id || rec.projectKey !== projectKey;
      const reason = wrongProject ? 'project-changed' : this.proposalStaleReason(project, rec, now);
      if (reason) {
        this.proposals.delete(shotId);
        invalidated = reason === 'changed' ? 'stale' : reason;
      } else {
        proposalView = this.proposalView(project, rec);
      }
    }
    return { proposal: proposalView, draft: draftView, ...(invalidated ? { invalidated } : {}) };
  }

  /**
   * Panel confirms a proposal: scope 'once' keeps a session-only draft (project untouched);
   * scope 'write' applies the changes to the shot via the normal op pipeline (undoable, revision
   * bumped). Either way a stale proposal (field edited / target gone / shot switched / project
   * switched / expired) is refused; no generation or GPU work is ever started here.
   */
  private proposalAccept(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    const proposalId = str(p.proposalId).trim();
    const scope = str(p.scope) || 'once';
    const shotId = str(p.shotId).trim();
    if (!viewId) throw new ApiError('params', 'proposal.accept 需要 viewId');
    if (!proposalId) throw new ApiError('params', 'proposal.accept 需要 proposalId');
    if (scope !== 'once' && scope !== 'write') throw new ApiError('params', "scope 只能是 'once'（仅本次）或 'write'（写回分镜）");
    if (!shotId) throw new ApiError('params', 'proposal.accept 需要当前选中的 shotId（防止旧提案套到别的镜头）');
    this.store.refreshIfStale();
    const project = this.requireActive();
    const activePath = this.store.activePath!;
    const projectKey = this.projectKey(activePath);
    let rec: ShotProposalRecord | undefined;
    let recKey = '';
    for (const [key, item] of this.proposals) {
      if (item.id === proposalId) {
        rec = item;
        recKey = key;
        break;
      }
    }
    if (!rec) throw new ApiError('not_found', '这份提案不存在或已经处理过了（忽略 / 已接受 / 已过期）。请让对话重新读取这一镜后再提案。');
    if (rec.projectPath !== activePath || rec.projectId !== project.id || rec.projectKey !== projectKey) {
      this.proposals.delete(recKey);
      throw new ApiError('stale', '工程已经切换，这份提案已失效，没有做任何改动。');
    }
    if (rec.shotId !== shotId) {
      throw new ApiError('stale', `这份提案属于镜头 ${rec.displayNo}（${rec.shotId}），不是当前选中的镜头 ${shotId}；旧提案不会套到新目标。请让对话重新读取当前选中的镜头后再提案。`);
    }
    const reason = this.proposalStaleReason(project, rec);
    if (reason) {
      this.proposals.delete(recKey);
      throw new ApiError(
        'stale',
        reason === 'target-missing'
          ? '提案对应的镜头已不存在（可能被删除或移出这一场），提案已失效，没有做任何改动。'
          : reason === 'expired'
            ? '提案已过期，没有做任何改动。请让对话重新读取这一镜后再提案。'
            : '这一镜的字段在你核对后已经改动，旧提案不能套用，没有做任何改动。请让对话重新读取最新内容后再提案。',
      );
    }
    if (scope === 'once') {
      const now = Date.now();
      const draft: ShotDraftRecord = {
        id: `draft_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        proposalId: rec.id,
        viewId,
        projectPath: activePath,
        projectKey,
        projectId: project.id,
        episodeId: rec.episodeId,
        sceneId: rec.sceneId,
        shotId: rec.shotId,
        displayNo: rec.displayNo,
        baseRevision: rec.baseRevision,
        summary: rec.summary,
        changes: rec.changes,
        acceptedAt: new Date(now).toISOString(),
        expiresAt: now + PROPOSAL_DRAFT_TTL_MS,
      };
      this.proposals.delete(recKey);
      this.drafts.set(`${viewId}::${rec.shotId}`, draft);
      return {
        scope: 'once',
        draft: this.proposalDraftView(project, draft),
        revision: project.revision,
        projectUnchanged: true,
        tasksStarted: 0,
        generationStarted: false,
        message: '已作为本次输入（仅本次）：原分镜没有改动，也没有启动生成。',
      };
    }
    const patch: Record<string, unknown> = {};
    for (const c of rec.changes) patch[c.field] = c.newValue;
    const saved = this.store.commit([{ op: 'update_shot', id: rec.shotId, patch }]);
    this.proposals.delete(recKey);
    for (const [key, d] of [...this.drafts]) if (d.shotId === rec.shotId) this.drafts.delete(key);
    return {
      scope: 'write',
      project: saved.project,
      path: saved.path,
      changes: saved.changes,
      warnings: saved.warnings,
      revision: saved.project.revision,
      tasksStarted: 0,
      generationStarted: false,
      message: '已写回分镜（面板里可以撤销），没有启动生成。',
    };
  }

  private proposalDismiss(p: Record<string, unknown>): Record<string, unknown> {
    const proposalId = str(p.proposalId).trim();
    if (!proposalId) throw new ApiError('params', 'proposal.dismiss 需要 proposalId');
    for (const [key, rec] of this.proposals) {
      if (rec.id === proposalId) {
        this.proposals.delete(key);
        return { dismissed: true, message: '已忽略提案，分镜没有改动。' };
      }
    }
    return { dismissed: false };
  }

  private proposalClearDraft(p: Record<string, unknown>): Record<string, unknown> {
    const viewId = str(p.viewId).trim();
    const shotId = str(p.shotId).trim();
    if (!viewId || !shotId) throw new ApiError('params', 'proposal.clearDraft 需要 viewId 和 shotId');
    return { cleared: this.drafts.delete(`${viewId}::${shotId}`) };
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

  /** Collect supported files from explicit files and recursively from folders (skips hidden files). */
  private collectReferenceFiles(path: string, out: string[]): void {
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'Thumbs.db' || entry.name === 'desktop.ini') continue;
      const full = join(path, entry.name);
      if (entry.isDirectory()) this.collectReferenceFiles(full, out);
      else if (entry.isFile() && kindOf(entry.name)) out.push(full);
    }
  }

  /** Direct references: record absolute paths in the project, never copy bytes (dedupe by original path). */
  private referenceAssetPaths(paths: string[]): {
    assets: Asset[];
    errors: { path: string; message: string }[];
    skipped: number;
    duplicates: number;
  } {
    this.requireProjectDir();
    const project = this.requireActive();
    const assets: Asset[] = [];
    const errors: { path: string; message: string }[] = [];
    const existing = new Set<string>();
    for (const a of Object.values(project.assets)) {
      if (a.linked && a.file) existing.add(resolve(a.file).toLowerCase());
    }
    for (const a of assets) existing.add(resolve(a.file).toLowerCase());
    const maxFiles = 5000;
    let skipped = 0;
    let duplicates = 0;
    for (const raw of paths) {
      const abs = this.resolvePath(raw);
      if (!abs || !existsSync(abs)) {
        errors.push({ path: raw, message: '文件不存在' });
        continue;
      }
      let st;
      try {
        st = statSync(abs);
      } catch {
        errors.push({ path: raw, message: '无法读取文件信息' });
        continue;
      }
      const candidates: string[] = [];
      if (st.isDirectory()) {
        this.collectReferenceFiles(abs, candidates);
        if (!candidates.length) errors.push({ path: raw, message: '文件夹里没有支持的文件（图片/视频/音频/文本）' });
      } else if (st.isFile()) {
        if (!kindOf(abs)) {
          errors.push({ path: raw, message: '不支持的文件类型' });
          continue;
        }
        candidates.push(abs);
      } else {
        errors.push({ path: raw, message: '不是普通文件或文件夹' });
        continue;
      }
      for (const file of candidates) {
        if (assets.length >= maxFiles) {
          skipped += 1;
          continue;
        }
        const key = resolve(file).toLowerCase();
        if (existing.has(key)) {
          duplicates += 1;
          continue;
        }
        try {
          const linked = linkFile(file, newId('asset')).asset;
          assets.push(linked);
          existing.add(key);
        } catch (error) {
          errors.push({ path: file, message: errorMessage(error) });
        }
      }
    }
    if (assets.length) this.store.addAssets(assets);
    return { assets, errors, skipped, duplicates };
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

  // -------------------------------------------------------------------------
  // Round 17 首帧生成: Studio /api/generate/image → separate candidates; bind only on confirm
  // -------------------------------------------------------------------------

  private async frameGenerate(p: Record<string, unknown>): Promise<unknown> {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const projectDir = this.requireProjectDir();
    const shotId = str(p.shotId).trim();
    const shot = project.shots[shotId];
    if (!shot) throw new ApiError('not_found', `找不到镜头 ${shotId || '(空)'}`);
    const scene = project.scenes[shot.sceneId];
    if (!scene) throw new ApiError('not_found', '镜头所属的场次已不存在');
    const episode = project.episodes.find((e) => e.scenes.includes(scene.id));
    if (!episode) throw new ApiError('not_found', '镜头所属的集已不存在');
    const sceneIndex = episode.scenes.indexOf(scene.id);
    const shotIndex = scene.shots.indexOf(shotId);
    if (sceneIndex < 0 || shotIndex < 0) throw new ApiError('not_found', '镜头不在场次的顺序里');
    const displayNo = `${sceneIndex + 1}-${shotIndex + 1}`;
    const prompt = str(p.prompt).trim();
    if (!prompt) throw new ApiError('params', '先写一下这一镜的开场画面描述，再生成首帧');
    if (prompt.length > 4000) throw new ApiError('params', '首帧描述太长了（最多 4000 字），请精简一下');
    const promptNeg = str(p.promptNeg).trim();
    if (promptNeg.length > 2000) throw new ApiError('params', '负向描述太长了（最多 2000 字）');
    const aspectRaw = str(p.aspect).trim() || project.settings.aspect || '16:9';
    if (!(FRAME_ASPECTS as readonly string[]).includes(aspectRaw)) {
      throw new ApiError('params', `首帧画幅只能是 ${FRAME_ASPECTS.join(' / ')}`);
    }
    const studio = this.configValue.studio;
    const identity = await probeStudioIdentity(studio.baseUrl, { fetchImpl: this.deps.studioFetch });
    if (!identity.ok) throw new ApiError('not_ready', `Studio 没有通过版本核对：${identity.error ?? '未知原因'}`);
    const input: FrameInputView = { prompt, promptNeg, aspect: aspectRaw, megapixels: FRAME_MEGAPIXELS, size: null };
    const params = buildFrameStudioParams(input);
    const preview = await requestStudioPreviewParams(studio.baseUrl, params as unknown as Record<string, unknown>, { fetchImpl: this.deps.studioFetch }, 'image');
    if (!preview.ok) throw new ApiError('not_ready', `生图预检失败：${preview.error}`);
    if (!preview.preview.ready) {
      const reasons = preview.preview.reasons.length ? preview.preview.reasons.join('；') : 'Studio 预检没有通过';
      throw new ApiError('not_ready', `生图暂未就绪：${reasons}`);
    }
    const checkpoint = preview.preview.effective?.checkpoint || null;
    const lora = preview.preview.effective?.lora || null;
    const effectiveSize = preview.preview.effective?.size || null;
    if (effectiveSize) input.size = effectiveSize;
    try {
      const result = await startFrameJob(
        projectDir,
        { shotId, sceneId: scene.id, episodeId: episode.id, displayNo, projectId: project.id },
        input,
        studio.baseUrl,
        {
          fetchImpl: this.deps.studioFetch,
          studioVersion: identity.version,
          checkpoint,
          lora,
        },
      );
      return ok({ ...result });
    } catch (e) {
      if (e instanceof FrameGenError) throw new ApiError(e.code, e.message);
      throw e;
    }
  }

  private async frameJobs(): Promise<unknown> {
    this.requireActive();
    const projectDir = this.requireProjectDir();
    const result = await reconcileFrameJobs(projectDir, { fetchImpl: this.deps.studioFetch });
    return ok({ ...result });
  }

  private frameMaterialize(p: Record<string, unknown>): unknown {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const projectDir = this.requireProjectDir();
    const shotId = str(p.shotId).trim();
    const id = str(p.id).trim() || str(p.candidateId).trim();
    if (!shotId || !id) throw new ApiError('params', '缺少镜头或首帧候选编号');
    try {
      const asset = materializeFrameCandidate(projectDir, project, shotId, id);
      return ok({ asset });
    } catch (e) {
      if (e instanceof FrameGenError) throw new ApiError(e.code, e.message);
      throw e;
    }
  }

  private frameRead(p: Record<string, unknown>): unknown {
    this.requireActive();
    const projectDir = this.requireProjectDir();
    const id = str(p.id).trim();
    if (!id) throw new ApiError('params', '缺少首帧候选编号');
    try {
      return ok(readFrameCandidateImage(projectDir, id));
    } catch (e) {
      if (e instanceof FrameGenError) throw new ApiError(e.code, e.message);
      throw e;
    }
  }

  // -------------------------------------------------------------------------
  // Round 18 连续性: tail frame of selected take → preview → apply to next shot
  // -------------------------------------------------------------------------

  private async continuityExtract(p: Record<string, unknown>): Promise<unknown> {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const projectDir = this.requireProjectDir();
    const shotId = str(p.shotId).trim();
    if (!shotId) throw new ApiError('params', '缺少镜头编号');
    try {
      const candidate = await extractTailFrameCandidate(projectDir, project, shotId, {
        run: this.deps.mediaRun,
        ffmpeg: this.deps.mediaFfmpeg,
        now: this.deps.mediaNow,
      });
      return ok({ candidate });
    } catch (e) {
      if (e instanceof ContinuityError) throw new ApiError(e.code, e.message);
      throw e;
    }
  }

  private continuityRead(p: Record<string, unknown>): unknown {
    this.store.refreshIfStale();
    this.requireActive();
    const projectDir = this.requireProjectDir();
    const id = str(p.id).trim();
    if (!id) throw new ApiError('params', '缺少尾帧预览编号');
    try {
      return ok(readTailFrameImage(projectDir, id));
    } catch (e) {
      if (e instanceof ContinuityError) throw new ApiError(e.code, e.message);
      throw e;
    }
  }

  private continuityApply(p: Record<string, unknown>): unknown {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const projectDir = this.requireProjectDir();
    const id = str(p.id).trim();
    if (!id) throw new ApiError('params', '缺少尾帧预览编号');
    try {
      return ok(materializeTailFrameCandidate(projectDir, project, id));
    } catch (e) {
      if (e instanceof ContinuityError) throw new ApiError(e.code, e.message);
      throw e;
    }
  }

  /** Round 16: read-only roughcut checklist + checks (never writes files or touches Studio). */
  private roughcutPlan(p: Record<string, unknown>): unknown {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const dir = this.requireProjectDir();
    const episodeId = this.roughcutEpisodeId(project, p);
    const plan = buildRoughcutPlan(project, episodeId, dir, loadRenderTakes(dir), {
      run: this.deps.mediaRun,
      ffmpeg: this.deps.mediaFfmpeg,
      now: this.deps.mediaNow,
    });
    return ok({ plan });
  }

  private roughcutEpisodeId(project: Project, p: Record<string, unknown>): string {
    const raw = str(p.episodeId).trim();
    const episodeId = raw || project.episodes[0]?.id || '';
    if (!episodeId || !project.episodes.some((e) => e.id === episodeId)) throw new ApiError('params', `找不到集 ${episodeId || '(空)'}`);
    return episodeId;
  }

  /** Round 16: write the checklist, then copy (single clip) or concatenate (multi) into exports/. */
  private async roughcutExport(p: Record<string, unknown>): Promise<unknown> {
    this.store.refreshIfStale();
    const project = this.requireActive();
    const dir = this.requireProjectDir();
    const episodeId = this.roughcutEpisodeId(project, p);
    try {
      const result = await exportRoughcut(
        project,
        episodeId,
        dir,
        loadRenderTakes(dir),
        { acknowledgeWarnings: p.acknowledgeWarnings === true },
        { run: this.deps.mediaRun, ffmpeg: this.deps.mediaFfmpeg, now: this.deps.mediaNow },
      );
      return ok(result);
    } catch (e) {
      if (e instanceof RoughcutError) throw new ApiError(e.code, e.message);
      throw e;
    }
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
      return asset ? (assetSourcePath(dir, asset) ?? '') : '';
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
        .map((a) => ({ id: a.id, label: a.label || a.name, path: assetSourcePath(dir, a) ?? '' }));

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
        path: assetSourcePath(dir, a) ?? '',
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
