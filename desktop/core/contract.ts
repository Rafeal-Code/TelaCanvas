// The contract between the renderer and the local host service.
// The renderer never talks to Tela Studio or the disk directly: it calls these
// methods over loopback HTTP and listens to these events.

import { z } from 'zod';
import type { CanvasDocument, NodeType, Version } from './graph';
import { NODE_TYPES } from './graph';
import type { MediaRef } from './media';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

// ---------------------------------------------------------------------------
// Run plans: what a node turns into when the user presses "generate"
// ---------------------------------------------------------------------------

export interface TelaUpload {
  /** Placeholder key used inside `params` as "@@key@@". */
  key: string;
  /** Absolute path of the file on this machine. */
  path: string;
}

export interface TelaPlan {
  kind: 'tela';
  task: 'video' | 'image' | 'swap' | 'upscale';
  uploads: TelaUpload[];
  /** Body for POST /api/generate/<task>; "@@key@@" strings are replaced with the uploaded file's Studio path. */
  params: Record<string, Json>;
  /** Number of versions requested (Studio's batch_count). */
  versions: number;
  /** Studio output folder the results land in. */
  outputs: 'images' | 'videos' | 'swaps' | 'upscales';
}

export type FfmpegPlan =
  | { kind: 'ffmpeg'; op: 'extractFrame'; input: string; position: 'first' | 'last' | 'time'; at: number }
  | { kind: 'ffmpeg'; op: 'trim'; input: string; start: number; end: number; cropTop: number; cropBottom: number }
  | { kind: 'ffmpeg'; op: 'concat'; inputs: string[]; normalizeAudio: boolean };

const avFields = z.object({
  kind: z.literal('av'),
  op: z.enum(['latent','continueAV','decodeAV']),
  inputs: z.array(z.string().min(1)).max(20),
  frames: z.number().int().refine(n => [39,73,124,175].includes(n)),
  vertical: z.boolean(),
  noise: z.number().min(0).max(0.5),
  sigma: z.string().max(32),
  blocks: z.string().max(200),
  seed: z.number().int().min(-1),
});
export type AVPlan = z.infer<typeof avFields>;

export type RunPlan = {
  nodeId: string;
  nodeType: NodeType;
  /** Human name shown in the queue. */
  title: string;
  /** Upstream signature at submit time; written back to the node when the run finishes. */
  inputSig: string;
  /** The prompt that was sent, for the history list. */
  prompt: string;
} & (TelaPlan | FfmpegPlan | AVPlan);

const jsonSchema: z.ZodType<Json> = z.lazy(() => z.union([z.null(), z.boolean(), z.number(), z.string(), z.array(jsonSchema), z.record(z.string(), jsonSchema)])) as z.ZodType<Json>;

const planBase = {
  nodeId: z.string().min(1),
  nodeType: z.enum(NODE_TYPES),
  title: z.string(),
  inputSig: z.string(),
  prompt: z.string().default(''),
};

// Not a discriminated union: the two ffmpeg operations share the "kind" value and differ by "op".
const planSchema = z.union([
  avFields.extend(planBase).strict(),
  z
    .object({
      ...planBase,
      kind: z.literal('tela'),
      task: z.enum(['video', 'image', 'swap', 'upscale']),
      uploads: z.array(z.object({ key: z.string().min(1), path: z.string().min(1) })).max(24),
      params: z.record(z.string(), jsonSchema),
      versions: z.number().int().min(1).max(10),
      outputs: z.enum(['images', 'videos', 'swaps', 'upscales']),
    })
    .strict(),
  z
    .object({
      ...planBase,
      kind: z.literal('ffmpeg'),
      op: z.literal('extractFrame'),
      input: z.string().min(1),
      position: z.enum(['first', 'last', 'time']),
      at: z.number().min(0),
    })
    .strict(),
  z
    .object({
      ...planBase,
      kind: z.literal('ffmpeg'),
      op: z.literal('trim'),
      input: z.string().min(1),
      start: z.number().min(0),
      end: z.number().min(0),
      cropTop: z.number().min(0).default(0),
      cropBottom: z.number().min(0).default(0),
    })
    .strict(),
  z
    .object({
      ...planBase,
      kind: z.literal('ffmpeg'),
      op: z.literal('concat'),
      inputs: z.array(z.string().min(1)).min(1).max(40),
      normalizeAudio: z.boolean(),
    })
    .strict(),
]);

export function parsePlan(raw: unknown): { ok: true; plan: RunPlan } | { ok: false; error: string } {
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue ? `${issue.path.join('.')}: ${issue.message}` : '生成方案格式不对' };
  }
  return { ok: true, plan: parsed.data as RunPlan };
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export type RunState = 'queued' | 'running' | 'done' | 'failed' | 'unknown' | 'archive_failed';
export type RunStage = 'waiting' | 'checking' | 'uploading' | 'submitting' | 'generating' | 'saving' | 'finished';

export interface RunRecord {
  id: string;
  nodeId: string;
  nodeType: NodeType;
  title: string;
  state: RunState;
  stage: RunStage;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  plan: RunPlan;
  /** Plain-language status line for the node and the queue. */
  message: string;
  /** Latest raw progress line from Studio (informational). */
  progressText: string | null;
  taskIds: string[];
  versions: Version[];
  error: { code: string; message: string; detail?: string } | null;
  /** Written to disk right before the generate call; its presence means "may have been sent". */
  dispatchedAt: string | null;
  elapsedSec: number | null;
  /** Studio output paths that were seen done but not archived yet. */
  pendingOutputs: string[];
}

export function isTerminal(state: RunState): boolean {
  return state === 'done' || state === 'failed';
}

export function isUnsettled(state: RunState): boolean {
  return state === 'unknown' || state === 'archive_failed';
}

// ---------------------------------------------------------------------------
// Engine, settings, projects
// ---------------------------------------------------------------------------

export type EngineState = 'connected' | 'starting' | 'not-running' | 'incompatible' | 'not-found' | 'port-conflict';

export interface EngineStatus {
  state: EngineState;
  baseUrl: string;
  studioVersion: string | null;
  engineVersion: string | null;
  compatible: boolean;
  systemBusy: boolean;
  pending: number;
  active: boolean;
  progressText: string | null;
  gpu: { name: string; vramTotalGb: number; vramFreeGb: number } | null;
  modelsDir: string | null;
  /** A launcher for Tela Studio is known, so the app can start it. */
  canLaunch: boolean;
  message: string;
  /** Why it is not ready and what to do next, in plain words (a failed or slow start, a wrong version). */
  detail: string | null;
  /**
   * Acceleration LoRAs Studio reported installed, as "<line>:<family>[:<variant>]" tokens
   * (see studio-recipes.ts), so the recipe picker can mark the ones this machine lacks. Absent on an
   * older host, which the picker reads as "not reported".
   */
  accelLoras?: string[];
  dwdAdapter?: boolean;
  /** Whether Studio says the base models for images / videos are in place (read with the full status). */
  modelsReady?: { image: boolean; video: boolean };
  checkedAt: string;
}

/** What "open Studio's page" came to: the page was opened, or `status` and `reason` say why not. */
export interface EngineOpenResult {
  status: EngineStatus;
  opened: boolean;
  reason: string | null;
}

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppSettings {
  projectsDir: string;
  studioBaseUrl: string;
  studioDir: string | null;
  ffmpegPath: string | null;
  libraryRoots: string[];
  favorites?: {path:string; label:string; group:string}[];
  recentProjects: string[];
  lastProjectDir: string | null;
  /** Seconds between two Studio status polls while a run is in flight. */
  pollSeconds: number;
  /** Dark, light, or follow the operating system's light/dark setting. */
  theme: ThemeMode;
  /** Start Studio once the canvas host is up, instead of waiting for the button or the first generation. */
  autoStartStudio: boolean;
  /**
   * How the one-click install fetches GitHub release files: 'auto' tries github.com first and then public
   * mirror prefixes, 'off' never uses a mirror, anything else is a mirror prefix such as https://ghproxy.net/.
   */
  githubMirror: string;
}

export const DEFAULT_POLL_SECONDS = 3;

// ---------------------------------------------------------------------------
// Engine setup: is Tela on this machine, and can it be installed here
// ---------------------------------------------------------------------------

export interface SetupHardware {
  gpu: { name: string; vramTotalGb: number; vramFreeGb: number } | null;
  /** NVIDIA driver version, '' when unknown. */
  driver: string;
  /** Compute capability as a number (86 = sm_86); null when it could not be read. */
  arch: number | null;
  /** Whether the official prebuilt tela package supports this GPU; null when the architecture is unknown. */
  archSupported: boolean | null;
  /** The tela package this driver can run; null when the driver is too old for either. */
  cudaPackage: 'cu128' | 'cu134' | null;
  ramGb: number;
}

/** How the canvas would launch a Studio install. */
export type LaunchMode = 'venv' | 'bat' | 'py';

export interface SetupStudio {
  state: 'not-installed' | 'installed' | 'running' | 'incompatible' | 'port-conflict';
  /** The install folder the canvas uses (from settings, or found on this machine); null when there is none. */
  dir: string | null;
  /** How that folder was found. */
  source: 'settings' | 'candidate' | 'env' | null;
  launch: LaunchMode | null;
  /** Other valid installs seen on this machine. */
  others: string[];
  /** The folder named in settings is not a valid install (moved or deleted). */
  settingsInvalid: boolean;
  /** Running Studio's version, when it is running. */
  version: string | null;
  compatible: boolean | null;
}

export interface SetupStatus {
  hardware: SetupHardware;
  studio: SetupStudio;
  engine: { present: boolean; path: string | null; version: string | null; state: EngineState };
  models: { image: boolean | null; video: boolean | null; dir: string | null };
  /** Room on the drive an install would go to: the install folder's drive, else the roomiest one. */
  disk: { dir: string | null; freeGb: number | null; warnBelowGb: number; minGb: number };
  /** Nothing about this machine blocks the one-click install. */
  canInstall: boolean;
  blockers: string[];
  warnings: string[];
  checkedAt: string;
}

/** What installing into the folder the user picked would mean. Never deletes anything. */
export type SetupPlan =
  | { kind: 'reuse'; dir: string; message: string }
  | { kind: 'fresh'; dir: string; message: string }
  | { kind: 'renamed'; dir: string; requested: string; message: string };

/** Which base models the one-click install fetches: enough to generate images, or images and video. */
export type SetupModelSet = 'image' | 'image-video';
/** Model download route, the same choices Studio offers. */
export type SetupDownloadSource = 'auto' | 'modelscope' | 'hf_mirror' | 'huggingface';

export interface SetupRequest {
  /** The folder the user picked; the install lands in it (or in its `Tela` sub-folder, see SetupPlan). */
  dir: string;
  models: SetupModelSet;
  source: SetupDownloadSource;
  /** Once installed, start Studio whenever the canvas opens. */
  autoStart: boolean;
}

/** The install pipeline, in order. Every step can be re-run: each one first looks at what is already there. */
export type SetupStep = 'precheck' | 'engine' | 'studio' | 'python' | 'launch' | 'envfix' | 'models' | 'verify';

export type SetupRunState = 'running' | 'failed' | 'cancelled' | 'done' | 'interrupted';

export interface SetupRun {
  state: SetupRunState;
  request: SetupRequest | null;
  /** What is happening now; 'done' once everything is in place. */
  step: SetupStep | 'done';
  done: SetupStep[];
  /** 0–100 over the whole pipeline. */
  percent: number;
  message: string;
  error: string | null;
  /** Log tail or further explanation when something went wrong. */
  detail: string | null;
  dir: string | null;
  engineVersion: string | null;
  studioVersion: string | null;
  startedAt: string | null;
  updatedAt: string | null;
}

/**
 * Rough size of a model bundle, in GB, for the confirmation dialog before Studio exists to ask.
 * Mirrors Studio's catalog (Qwen3-VL text encoder + three VAEs + the DiT for each playstyle);
 * Studio decides the real list when it runs, so this is only a number to show.
 */
export function bundleEstimateGb(models: SetupModelSet, precision: string): number {
  const prec = precision === 'nvfp4' || precision === 'int8' ? precision : 'int4';
  const base = prec === 'int8' ? 31.1 : prec === 'nvfp4' ? 19.7 : 18.7;
  const image = prec === 'int4' ? 11.8 : 12.8;
  const video = prec === 'int8' ? 23 : 13.7;
  return Math.round(base + image + (models === 'image-video' ? video : 0));
}

export interface ProjectSummary {
  dir: string;
  title: string;
  updatedAt: string;
  revision: number;
}

export interface ProjectOpened {
  dir: string;
  title: string;
  doc: CanvasDocument;
  revision: number;
  runs: RunRecord[];
}

export interface PreflightResult {
  ready: boolean;
  blockers: string[];
  warnings: string[];
  /** What will be sent, in one or two plain lines (mode, size, length, versions). */
  summary: string[];
  /** Studio's rendered command, for the curious (collapsed in the UI). */
  command: string | null;
}

// ---------------------------------------------------------------------------
// RPC surface
// ---------------------------------------------------------------------------

export const RPC = {
  appBootstrap: 'app.bootstrap',
  settingsSet: 'settings.set',
  projectList: 'project.list',
  projectCreate: 'project.create',
  projectOpen: 'project.open',
  /** The open project straight out of memory: no reload, no watcher, no run resume. */
  projectCurrent: 'project.current',
  projectSave: 'project.save',
  projectClose: 'project.close',
  projectReveal: 'project.reveal',
  dialogPickFiles: 'dialog.pickFiles',
  dialogPickFolder: 'dialog.pickFolder',
  mediaImport: 'media.import',
  mediaPoster: 'media.poster',
  mediaExport: 'media.export',
  mediaReveal: 'media.reveal',
  mediaOpen: 'media.open',
  libraryList: 'library.list',
  modelProgress: 'model.progress',
  systemReport: 'system.report',
  systemStats: 'system.stats',
  modelApply: 'model.apply',
  engineStatus: 'engine.status',
  engineStart: 'engine.start',
  engineOpen: 'engine.open',
  engineReveal: 'engine.reveal',
  setupStatus: 'setup.status',
  setupPlan: 'setup.plan',
  setupRun: 'setup.run',
  setupStart: 'setup.start',
  setupRetry: 'setup.retry',
  setupCancel: 'setup.cancel',
  setupDismiss: 'setup.dismiss',
  nodePreflight: 'node.preflight',
  runSubmit: 'run.submit',
  runList: 'run.list',
  runRetryArchive: 'run.retryArchive',
  runDiscard: 'run.discard',
  runLinkTask: 'run.linkTask',
  runAssetDelete: 'run.assetDelete',
} as const;

export type RpcName = (typeof RPC)[keyof typeof RPC];

export interface RpcParams {
  [RPC.appBootstrap]: Record<string, never>;
  [RPC.settingsSet]: { patch: Partial<AppSettings> };
  [RPC.projectList]: Record<string, never>;
  [RPC.projectCreate]: { title: string; parentDir?: string };
  [RPC.projectOpen]: { dir: string };
  [RPC.projectCurrent]: Record<string, never>;
  /** `dir` is the project the caller believes it is editing; a save for another project is refused. */
  [RPC.projectSave]: { doc: CanvasDocument; expectedRevision: number; dir?: string };
  [RPC.projectClose]: Record<string, never>;
  [RPC.projectReveal]: Record<string, never>;
  [RPC.dialogPickFiles]: { kinds?: Array<'image' | 'video' | 'audio'>; multiple?: boolean };
  [RPC.dialogPickFolder]: { title?: string };
  [RPC.mediaImport]: { paths: string[] };
  [RPC.mediaPoster]: { path: string };
  [RPC.mediaExport]: { path: string; suggestedName: string };
  [RPC.mediaReveal]: { path: string };
  [RPC.mediaOpen]: { path: string };
  [RPC.libraryList]: { root: string; sub?: string };
  [RPC.modelProgress]: Record<string, never>;
  [RPC.systemReport]: Record<string, never>;
  [RPC.systemStats]: Record<string, never>;
  [RPC.modelApply]: { dir: string; source: string; ids: string[] };
  [RPC.engineStatus]: { fresh?: boolean };
  [RPC.engineStart]: Record<string, never>;
  [RPC.engineOpen]: Record<string, never>;
  [RPC.engineReveal]: Record<string, never>;
  /** `fresh` re-reads the hardware and Studio's full status; otherwise a recent answer is reused. */
  [RPC.setupStatus]: { fresh?: boolean };
  /** What installing into `dir` would mean (reuse, fresh folder, or a renamed one). Nothing is written. */
  [RPC.setupPlan]: { dir: string };
  [RPC.setupRun]: Record<string, never>;
  [RPC.setupStart]: { request: SetupRequest };
  [RPC.setupRetry]: Record<string, never>;
  [RPC.setupCancel]: Record<string, never>;
  /** Forget a finished, cancelled or interrupted install; never touches the install folder. */
  [RPC.setupDismiss]: Record<string, never>;
  [RPC.nodePreflight]: { plan: RunPlan };
  [RPC.runSubmit]: { plan: RunPlan };
  [RPC.runList]: Record<string, never>;
  [RPC.runRetryArchive]: { runId: string };
  [RPC.runDiscard]: { runId: string };
  [RPC.runLinkTask]: { runId: string; taskId: string };
  [RPC.runAssetDelete]: { runId: string; versionId: string };
}

export interface ModelInfo {
  id: string; name: string; category: string; description: string; size: number; installed: boolean; precision: string; filename: string;
}
export interface SystemReport {
  cpu: string; threads: number; os: string; ram: number; free: number;
  studio: string; gpu: EngineStatus['gpu']; driver: string; cuda: string; blas: boolean | null; ffmpeg: boolean | null;
  dir: string; available: number | null; source: string; recommended: string;
  image: boolean; video: boolean; catalog: ModelInfo[]; busy: boolean; downloading: boolean; progress: string; error: string;
}
/** Lightweight real-time hardware usage for the top-bar meter (not the full Studio self-check). */
export interface SystemStats {
  cpu: { percent: number; cores: number; model: string; history: number[] };
  ram: { percent: number; usedGb: number; totalGb: number; history: number[] };
  gpu: { percent: number; vramUsedGb: number; vramTotalGb: number; tempC: number | null; name: string; history: number[] } | null;
  at: number;
}

export interface LibraryEntry {
  path: string;
  name: string;
  kind: 'image' | 'video' | 'audio';
  bytes: number;
}

export interface Bootstrap {
  appVersion: string;
  settings: AppSettings;
  engine: EngineStatus | null;
  ffmpeg: { ok: boolean; version: string | null };
  /** Native file/folder pickers are available (always true on Windows). */
  pickers: boolean;
}

export interface RpcResult {
  [RPC.appBootstrap]: Bootstrap;
  [RPC.settingsSet]: { settings: AppSettings };
  [RPC.projectList]: { items: ProjectSummary[] };
  [RPC.projectCreate]: ProjectOpened;
  [RPC.projectOpen]: ProjectOpened;
  [RPC.projectCurrent]: ProjectOpened;
  [RPC.projectSave]: { revision: number; savedAt: string; dir: string; docId: string };
  [RPC.projectClose]: Record<string, never>;
  [RPC.projectReveal]: Record<string, never>;
  [RPC.dialogPickFiles]: { paths: string[] };
  [RPC.dialogPickFolder]: { path: string | null };
  [RPC.mediaImport]: { items: MediaRef[] };
  [RPC.mediaPoster]: { ref: MediaRef | null };
  [RPC.mediaExport]: { savedAs: string | null };
  [RPC.mediaReveal]: Record<string, never>;
  [RPC.mediaOpen]: Record<string, never>;
  [RPC.libraryList]: { folders: Array<{ name: string; path: string }>; items: LibraryEntry[]; truncated: boolean };
  [RPC.modelProgress]: { active: boolean; progressText: string | null };
  [RPC.systemReport]: SystemReport;
  [RPC.systemStats]: SystemStats;
  [RPC.modelApply]: { ok: boolean };
  [RPC.engineStatus]: { status: EngineStatus };
  [RPC.engineStart]: { status: EngineStatus };
  [RPC.engineOpen]: EngineOpenResult;
  /** The folder that was opened, or null when no install folder is set. */
  [RPC.engineReveal]: { dir: string | null };
  [RPC.setupStatus]: { status: SetupStatus };
  [RPC.setupPlan]: { plan: SetupPlan; freeGb: number | null };
  [RPC.setupRun]: { run: SetupRun };
  [RPC.setupStart]: { run: SetupRun };
  [RPC.setupRetry]: { run: SetupRun };
  [RPC.setupCancel]: { run: SetupRun };
  [RPC.setupDismiss]: { run: SetupRun };
  [RPC.nodePreflight]: PreflightResult;
  [RPC.runSubmit]: { run: RunRecord };
  [RPC.runList]: { runs: RunRecord[] };
  [RPC.runRetryArchive]: { run: RunRecord };
  [RPC.runDiscard]: Record<string, never>;
  [RPC.runLinkTask]: { run: RunRecord };
  [RPC.runAssetDelete]: { run: RunRecord; fileDeleted: boolean; fileKeptReason: string | null; removedFavorite: boolean };
}

export interface RpcError {
  code: 'bad_request' | 'not_found' | 'conflict' | 'unavailable' | 'internal' | 'revision_conflict' | 'project_mismatch' | 'io';
  message: string;
  detail?: string;
}

export type RpcEnvelope<T> = { ok: true; result: T } | { ok: false; error: RpcError };

export type HostEvent =
  | { event: 'run.updated'; data: { run: RunRecord } }
  | { event: 'engine.status'; data: { status: EngineStatus } }
  /** The open project's file changed (another program, the agent, or a save through the host itself). */
  | { event: 'project.changed'; data: { dir: string; docId: string; revision: number } }
  /** The host switched to another project (another tab or the agent); pages still on the old one follow or ask. */
  | { event: 'project.opened'; data: { dir: string; docId: string; title: string; revision: number } }
  | { event: 'settings.changed'; data: { settings: AppSettings } }
  /** The one-click install moved on (step, percent, message), failed, was cancelled or finished. */
  | { event: 'setup.progress'; data: { run: SetupRun } };
