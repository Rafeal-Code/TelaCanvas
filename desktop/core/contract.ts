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
}

export const DEFAULT_POLL_SECONDS = 3;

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
  nodePreflight: 'node.preflight',
  runSubmit: 'run.submit',
  runList: 'run.list',
  runRetryArchive: 'run.retryArchive',
  runDiscard: 'run.discard',
  runLinkTask: 'run.linkTask',
} as const;

export type RpcName = (typeof RPC)[keyof typeof RPC];

export interface RpcParams {
  [RPC.appBootstrap]: Record<string, never>;
  [RPC.settingsSet]: { patch: Partial<AppSettings> };
  [RPC.projectList]: Record<string, never>;
  [RPC.projectCreate]: { title: string; parentDir?: string };
  [RPC.projectOpen]: { dir: string };
  [RPC.projectSave]: { doc: CanvasDocument; expectedRevision: number };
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
  [RPC.nodePreflight]: { plan: RunPlan };
  [RPC.runSubmit]: { plan: RunPlan };
  [RPC.runList]: Record<string, never>;
  [RPC.runRetryArchive]: { runId: string };
  [RPC.runDiscard]: { runId: string };
  [RPC.runLinkTask]: { runId: string; taskId: string };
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
  [RPC.projectSave]: { revision: number; savedAt: string };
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
  [RPC.nodePreflight]: PreflightResult;
  [RPC.runSubmit]: { run: RunRecord };
  [RPC.runList]: { runs: RunRecord[] };
  [RPC.runRetryArchive]: { run: RunRecord };
  [RPC.runDiscard]: Record<string, never>;
  [RPC.runLinkTask]: { run: RunRecord };
}

export interface RpcError {
  code: 'bad_request' | 'not_found' | 'conflict' | 'unavailable' | 'internal' | 'revision_conflict' | 'io';
  message: string;
  detail?: string;
}

export type RpcEnvelope<T> = { ok: true; result: T } | { ok: false; error: RpcError };

export type HostEvent =
  | { event: 'run.updated'; data: { run: RunRecord } }
  | { event: 'engine.status'; data: { status: EngineStatus } }
  | { event: 'project.changed'; data: { dir: string; revision: number } }
  | { event: 'settings.changed'; data: { settings: AppSettings } };
