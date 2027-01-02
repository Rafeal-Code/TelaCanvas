// Shared fixtures for the server tests: temp dirs, the in-process fake Studio, a HostApp wired
// to it, tiny media files and a "wait until the run reaches a state" helper.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startFakeStudio, type FakeStudio } from '../e2e/fake-studio.mjs';
import type { AppSettings, HostEvent, RunPlan, RunRecord } from '../core/contract';
import { HostApp } from './app';
import { resolveTools, ffmpegVersion } from './ffmpeg';
import { RecordingShell } from './shell';
import type { PickerRunner, PickerRunResult } from './pickers';

export const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `${prefix}-`));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writePng(file: string): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, PNG_1X1);
  return file;
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let ffmpegOk: boolean | null = null;
/** Is ffmpeg on PATH? (cached) */
export function hasFfmpeg(): boolean {
  if (ffmpegOk === null) {
    try {
      // synchronous on purpose: the answer has to be final by the time this returns
      execFileSync('ffmpeg', ['-version'], { windowsHide: true, stdio: 'ignore', timeout: 20_000 });
      ffmpegOk = true;
    } catch {
      ffmpegOk = false;
    }
  }
  return ffmpegOk;
}

let sharedClip: string | null = null;
/** One tiny MP4 (testsrc2 + sine) per process for the fake Studio to serve. */
export function sharedVideoClip(): string {
  if (!sharedClip) {
    const dir = tempDir('telacanvas-clip');
    const file = join(dir, 'clip.mp4');
    if (hasFfmpeg()) {
      // synchronous so the file is complete before anybody serves it
      execFileSync(
        'ffmpeg',
        ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=0.4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', file],
        { windowsHide: true, stdio: 'ignore', timeout: 60_000 },
      );
      sharedClip = file;
    } else {
      sharedClip = '';
    }
  }
  return sharedClip;
}

export interface TestHost {
  app: HostApp;
  fake: FakeStudio;
  dataDir: string;
  projectsDir: string;
  tmp: string;
  shell: RecordingShell;
  events: HostEvent[];
  pickerRuns: Array<{ file: string; args: string[] }>;
  setPickerResult(result: Partial<PickerRunResult>): void;
  close(): Promise<void>;
}

export interface MakeHostOptions {
  stepMs?: number;
  pollSeconds?: number;
  defaults?: Partial<AppSettings>;
  /** start the fake Studio (default true) */
  fake?: boolean;
  watchDebounceMs?: number;
}

/** A HostApp on temp dirs, pointed at a fresh in-process fake Studio. */
export async function makeHost(opts: MakeHostOptions = {}): Promise<TestHost> {
  const tmp = tempDir('telacanvas-test');
  const dataDir = join(tmp, 'data');
  const projectsDir = join(tmp, 'projects');
  mkdirSync(projectsDir, { recursive: true });
  const fake = opts.fake === false ? null : await startFakeStudio({ port: 0, stepMs: opts.stepMs ?? 60, clips: { video: sharedVideoClip() || undefined, image: undefined } });
  const events: HostEvent[] = [];
  const shell = new RecordingShell();
  const pickerRuns: Array<{ file: string; args: string[] }> = [];
  let pickerResult: PickerRunResult = { code: 0, stdout: '', stderr: '' };
  const runner: PickerRunner = async (file, args) => {
    pickerRuns.push({ file, args });
    return pickerResult;
  };
  const app = new HostApp({
    dataDir,
    shell,
    pickerRunner: runner,
    watchDebounceMs: opts.watchDebounceMs ?? 30,
    pollSeconds: () => opts.pollSeconds ?? 0.1,
    sleep: (ms) => sleep(ms),
    defaults: {
      projectsDir,
      studioBaseUrl: fake?.baseUrl ?? 'http://127.0.0.1:1',
      studioDir: null,
      ffmpegPath: null,
      libraryRoots: [],
      recentProjects: [],
      lastProjectDir: null,
      pollSeconds: 3,
      theme: 'dark',
      autoStartStudio: false,
      githubMirror: 'auto',
      ...opts.defaults,
    },
  });
  app.onEvent((e) => events.push(e));
  return {
    app,
    fake: fake as FakeStudio,
    dataDir,
    projectsDir,
    tmp,
    shell,
    events,
    pickerRuns,
    setPickerResult(result) {
      pickerResult = { code: 0, stdout: '', stderr: '', ...result };
    },
    async close() {
      await app.shutdown();
      if (fake) await fake.close();
      removeDir(tmp);
    },
  };
}

export async function rpc<T = unknown>(app: HostApp, method: string, params: unknown = {}): Promise<T> {
  return (await app.handle(method, params)) as T;
}

/** Poll the run store until `run` satisfies `predicate` (or time out). */
export async function waitForRun(app: HostApp, runId: string, predicate: (r: RunRecord) => boolean, timeoutMs = 15_000): Promise<RunRecord> {
  const started = Date.now();
  for (;;) {
    const run = app.projects.open?.runs.get(runId) ?? null;
    if (run && predicate(run)) return run;
    if (Date.now() - started > timeoutMs) throw new Error(`run ${runId} did not reach the expected state; last: ${JSON.stringify(run && { state: run.state, stage: run.stage, message: run.message, error: run.error })}`);
    await sleep(15);
  }
}

export const isSettled = (r: RunRecord): boolean => ['done', 'failed', 'unknown', 'archive_failed'].includes(r.state);

/** A first+last frame video plan (`@@first@@` / `@@last@@` placeholders, two uploads). */
export function fl2vaPlan(nodeId: string, first: string, last: string, extra: Record<string, unknown> = {}): RunPlan {
  return {
    kind: 'tela',
    nodeId,
    nodeType: 'video.gen',
    title: '首尾帧',
    inputSig: 'sig',
    prompt: 'A lighthouse at dawn',
    task: 'video',
    uploads: [
      { key: 'first', path: first },
      { key: 'last', path: last },
    ],
    versions: 1,
    outputs: 'videos',
    params: {
      video_submode: 'fl2va',
      prompt: 'A lighthouse at dawn',
      first_frame: '@@first@@',
      last_frame: '@@last@@',
      aspect: '16:9',
      mp: '0.5',
      seconds: 5,
      audio_mode: 'generate',
      checkpoint: 'auto',
      lora: 'auto',
      out_name: 'tc_test',
      seed: -1,
      batch_count: 1,
      batch_seed_mode: 'random',
      ...extra,
    },
  } as RunPlan;
}

export function toolsOk(): Promise<boolean> {
  return ffmpegVersion(resolveTools(null)).then((v) => v.ok);
}
