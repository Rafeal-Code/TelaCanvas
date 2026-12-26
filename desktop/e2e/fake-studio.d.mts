// Types for e2e/fake-studio.mjs (the fake itself is plain ESM JavaScript so it can also run
// as a script without a build step).

export interface FakeStartOptions {
  /** 0 = any free port (default) */
  port?: number;
  /** milliseconds per task step (queued -> running -> done); default 600 */
  stepMs?: number;
  /** real media to serve as outputs; defaults are generated with ffmpeg when available */
  clips?: { video?: string; image?: string };
}

export interface FakeUpload {
  path: string;
  name: string;
  bytes: number;
}

export interface FakeTaskInfo {
  id: string;
  kind: string;
  seed: number;
  status: string;
  params: Record<string, unknown>;
}

export interface FakeFaults {
  rejectNextGenerate: boolean;
  errorNextGenerate: boolean;
  dropNextGenerateResponse: boolean;
  failNextTask: boolean;
  cutNextOutput: boolean;
  failNextOutput: boolean;
  hidden: string[];
}

export interface FakeState {
  version: string;
  statusCalls: number;
  uploadCalls: number;
  previewCalls: number;
  generateCalls: number;
  queueCalls: number;
  historyCalls: number;
  outputCalls: number;
  /** calls to endpoints the host must never use (cancel, queue delete/clear/pause, rerun) */
  forbidden: Array<{ method: string; url: string }>;
  lastPreview: { task: string; params: Record<string, unknown> } | null;
  lastGenerate: { kind: string; params: Record<string, unknown> } | null;
  uploads: FakeUpload[];
  tasks: FakeTaskInfo[];
  queue: { active: { id: string } | null; pending: Array<{ id: string }>; pending_count: number; system_busy: boolean };
  faults: FakeFaults;
  requests: Array<{ method: string; url: string }>;
}

export type FakeAdminOp =
  | { op: 'fault'; name: 'rejectNextGenerate' | 'errorNextGenerate' | 'dropNextGenerateResponse' | 'failNextTask' | 'cutNextOutput' | 'failNextOutput'; value?: boolean }
  | { op: 'fault'; name: 'hideTaskHistory'; taskId: string; value?: boolean }
  | { op: 'clearFaults' }
  | { op: 'setStatus'; taskId: string; status: 'queued' | 'running' | 'done' | 'failed' | 'canceled' }
  | { op: 'setPreview'; ready: boolean; reasons?: string[] }
  | { op: 'setVersion'; version: string }
  | { op: 'reset' };

export interface FakeStudio {
  port: number;
  baseUrl: string;
  state(): FakeState;
  admin(op: FakeAdminOp): { ok: boolean; error?: string };
  close(): Promise<void>;
}

export function startFakeStudio(opts?: FakeStartOptions): Promise<FakeStudio>;
export function makeTinyClip(dest: string, seconds?: number, size?: string): string | null;
export function makeTinyImage(dest: string, size?: string): string | null;
export const FAKE_SECRET: string;
export const FAKE_LAN_TOKEN: string;
