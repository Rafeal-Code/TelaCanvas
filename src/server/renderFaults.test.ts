// Round 12 故障演练: covers the seven fault scenarios between submit and archive with a fake
// Studio + real project folders. Two independent StoryDeskApp instances and two real project
// copies are used for the cross-session / isolation cases.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StoryDeskApp } from './api';
import type { StoryDeskDeps } from './api';
import { MOCK_VIDEO_BASE64 } from '../ui/dev/mockMedia';
import { h3Frames, videoSizeFor } from '../core/shotPreflight';
import type { RenderJobView, RenderJobsResult, RenderPrepareView, RenderQueueView, RenderTakeView } from '../core/render';
import type { Asset, Project } from '../core/types';

const VIDEO_IDS = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'];
const CATALOG = [
  { id: 'qwen3vl_int4', name: 'Qwen3-VL INT4', category: 'text_encoders', filename: 'qwen3vl_32b_minimax_h3_int4.safetensors', size_gb: 14.73, group: 'core', precision: 'int4', role: 'text_encoder' },
  { id: 'video_vae_int8', name: 'Video VAE INT8', category: 'vae', filename: 'minimax_h3_video_vae_int8_convrot.safetensors', size_gb: 2.4, group: 'core' },
  { id: 'audio_vae_fp32', name: 'Audio VAE FP32', category: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', size_gb: 0.5, group: 'core' },
  { id: 'image_vae_2d', name: 'Image VAE 2D', category: 'vae', filename: 'ostris_h3_image_vae_fp16.safetensors', size_gb: 1.11, group: 'core' },
  { id: 'dit_fl2va_int4', name: 'FL2VA INT4', category: 'diffusion_models', filename: 'minimax-h3-fl2va-int4.safetensors', size_gb: 11.78, group: 'dit_int4', precision: 'int4', role: 'fl2va' },
  { id: 'lora_lightx2v_fl2va_8step', name: 'LightX2V LoRA', category: 'loras', filename: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', size_gb: 1.96, group: 'lora' },
];
const PNG_A = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PNG_B = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const MP4_BYTES = Buffer.from(MOCK_VIDEO_BASE64, 'base64');

const FORBIDDEN = ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'secret-command-line', 'C:\\\\fake', 'raw effective echo'];

interface FaultStudio {
  baseUrl: string;
  requests: { method: string; url: string }[];
  uploadCalls: number;
  previewCalls: number;
  generateCalls: number;
  historyCalls: number;
  outputCalls: number;
  queueCalls: number;
  uploadPaths: string[];
  generateBodies: Record<string, unknown>[];
  tasks: { id: string; seed: number; prompt: string; params: Record<string, unknown>; createdAtMs: number }[];
  taskStatus: 'queued' | 'running' | 'done' | 'failed';
  taskStatusById: Map<string, string>;
  taskErrorById: Map<string, string>;
  taskError: string;
  failGenerate: boolean;
  dropNextGenerateResponse: boolean;
  hideHistory: boolean;
  hiddenTaskIds: Set<string>;
  cutNextOutput: boolean;
  failNextOutput: boolean;
  outputBytes: Buffer;
  close(): Promise<void>;
}

async function fakeFaultStudio(): Promise<FaultStudio> {
  const fake: FaultStudio = {
    baseUrl: '',
    requests: [],
    uploadCalls: 0,
    previewCalls: 0,
    generateCalls: 0,
    historyCalls: 0,
    outputCalls: 0,
    queueCalls: 0,
    uploadPaths: [],
    generateBodies: [],
    tasks: [],
    taskStatus: 'queued',
    taskStatusById: new Map(),
    taskErrorById: new Map(),
    taskError: '',
    failGenerate: false,
    dropNextGenerateResponse: false,
    hideHistory: false,
    hiddenTaskIds: new Set(),
    cutNextOutput: false,
    failNextOutput: false,
    outputBytes: MP4_BYTES,
    close: async () => {},
  };
  const statusBody = () => ({
    version: '0.5.0',
    config: {
      models_dir: 'C:\\fake\\models',
      model_download_source: 'auto',
      extra_models_dirs: [],
      llm_api_key: 'sk-secret-must-not-leak',
      mcp_lan_token: 'lan-secret-must-not-leak',
    },
    env: {
      root_dir: 'C:\\fake\\tela',
      ram_total_gb: 32,
      active_gpu_device: 0,
      gpus: [{ index: 0, name: 'NVIDIA GeForce RTX 4070', driver_version: '566.36', vram_total_gb: 12, vram_free_gb: 10.4, gpu_cc: 89 }],
      doctor: {
        tela_exists: true,
        tela_version: '0.5.21',
        gpu_name: 'NVIDIA GeForce RTX 4070',
        vram_total_gb: 12,
        vram_free_gb: 10.4,
        ram_total_gb: 32,
        cuda_runtime_version: 12080,
        cuda_driver_version: 12080,
        cuda_toolkit: 'cu12',
      },
      cublas_ok: true,
      cuda_toolkit: 'cu12',
      ffmpeg_ok: true,
      ffmpeg_version: 'ffmpeg version 9.0.2-full_build',
      ffmpeg_path: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
      driver: { driver_version: '566.36', driver_ok: true },
      drives: [],
    },
    models: {
      catalog: CATALOG.map((c) => ({ ...c, installed: VIDEO_IDS.includes(c.id) })),
      incompatible_dit: [],
      extra_roots_summary: [],
    },
  });
  const readRaw = (req: IncomingMessage) =>
    new Promise<Buffer>((resolveRead) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolveRead(Buffer.concat(chunks)));
    });
  const send = (res: ServerResponse, status: number, body: unknown) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(text);
  };
  const taskStatusOf = (id: string): string => fake.taskStatusById.get(id) ?? fake.taskStatus;
  const taskViewOf = (task: FaultStudio['tasks'][number]) => {
    const status = taskStatusOf(task.id);
    const done = status === 'done';
    return {
      id: task.id,
      kind: 'video',
      title: `fake ${task.id}`,
      status,
      source: 'webui',
      prompt: task.prompt,
      seed: task.seed,
      seed_mode: 'random',
      params: task.params,
      created_at: new Date(task.createdAtMs).toISOString(),
      started_at: '',
      finished_at: '',
      elapsed_sec: done ? 2 : 0,
      elapsed_text: '',
      progress_text: '',
      error: fake.taskErrorById.get(task.id) ?? (status === 'failed' ? fake.taskError || '生成失败（模拟）' : ''),
      result: null,
      result_url: done ? `/outputs/videos/${task.id}.mp4` : '',
      orig_url: '',
      output_name: done ? `${task.id}.mp4` : '',
      output_rel: done ? `${task.id}.mp4` : '',
      output_path: done ? `C:\\fake\\studio\\outputs\\videos\\${task.id}.mp4` : '',
    };
  };
  const queueSnapshot = () => {
    const views = fake.tasks.map(taskViewOf);
    const active = views.find((v) => v.status === 'running') ?? null;
    const pending = views.filter((v) => v.status === 'queued');
    return {
      paused: false,
      system_busy: !!active,
      system_title: active ? active.title : '',
      active,
      pending,
      pending_count: pending.length,
      total_queued: (active ? 1 : 0) + pending.length,
    };
  };
  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const method = req.method ?? '';
    fake.requests.push({ method, url });
    if (method === 'GET' && url === '/api/status') return send(res, 200, statusBody());
    if (method === 'POST' && url === '/api/upload') {
      const raw = await readRaw(req);
      fake.uploadCalls++;
      const text = raw.toString('latin1');
      const fn = /filename="([^"]*)"/.exec(text)?.[1] ?? 'frame.png';
      const p = `C:\\fake\\studio\\uploads\\upload_${fake.uploadCalls}_${fn.replace(/[^A-Za-z0-9._-]/g, '_')}`;
      fake.uploadPaths.push(p);
      return send(res, 200, { ok: true, path: p, filename: `upload_${fake.uploadCalls}`, media_type: 'image' });
    }
    if (method === 'POST' && url === '/api/preview-cmd') {
      const raw = await readRaw(req);
      const body = JSON.parse(raw.toString('utf8') || '{}') as { task?: string; params?: Record<string, unknown> };
      const params = body.params ?? {};
      fake.previewCalls++;
      const size = videoSizeFor(String(params.aspect ?? '16:9'), String(params.mp ?? '0.98')) ?? '1312x736';
      const frames = h3Frames(Number(params.seconds ?? 5));
      return send(res, 200, {
        ok: true,
        cmd_display: 'tela.exe --secret-command-line-should-not-leak',
        effective: {
          checkpoint: 'minimax-h3-fl2va-int4.safetensors',
          ckpt_precision: 'int4',
          lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
          size,
          frames,
          gpu_device: 0,
          prompt: 'raw effective echo should not be copied',
        },
        vram_plan: {
          level: 'ok',
          summary: '按块流式护航 (推荐安全)：12G 显存 · 预算 9gb · 提交 39G · 单次整段直出。',
          vram_total_gb: 12,
          vram_free_gb: 10.4,
          safe_budget_gb: 9.6,
          est_active_gb: 15.7,
          est_stream_floor_gb: 5.1,
          stream_floor_tight: false,
          commit_tight: false,
          commit_avail_gb: 39,
          need_commit_gb: 29,
          vram_budget: '9gb',
        },
        conflicts: [],
        model_conflicts: [],
        readiness: { ready: true, reasons: [] },
      });
    }
    if (method === 'POST' && url === '/api/generate/video') {
      const raw = await readRaw(req);
      const params = JSON.parse(raw.toString('utf8') || '{}') as Record<string, unknown>;
      fake.generateCalls++;
      fake.generateBodies.push(params);
      if (fake.failGenerate) {
        return send(res, 400, { detail: '模型目录配置错误：C:\\fake\\models\\secret-command-line sk-secret-must-not-leak' });
      }
      if (!params.first_frame || !fake.uploadPaths.includes(String(params.first_frame))) {
        return send(res, 400, { detail: '首帧文件不存在（请先上传）' });
      }
      if (Number(params.batch_count) !== 1) return send(res, 400, { detail: '只接受 batch_count=1' });
      const id = `task_fake_${String(fake.tasks.length + 1).padStart(3, '0')}`;
      const seed = 424242 + fake.tasks.length + 1;
      const task = { id, seed, prompt: String(params.prompt), params, createdAtMs: Date.now() };
      fake.tasks.push(task);
      if (fake.dropNextGenerateResponse) {
        // the task exists but the response never arrives → 提交待核对
        fake.dropNextGenerateResponse = false;
        req.socket.destroy();
        return;
      }
      const view = taskViewOf(task);
      return send(res, 200, { ok: true, queued: 1, tasks: [view], queue: { active: null, pending: [view] } });
    }
    if (method === 'GET' && url === '/api/queue') {
      fake.queueCalls++;
      return send(res, 200, queueSnapshot());
    }
    if (method === 'GET' && url === '/api/task') {
      fake.queueCalls++;
      return send(res, 200, { ok: true, running: !!queueSnapshot().active, queue: queueSnapshot() });
    }
    if (method === 'GET' && url.startsWith('/api/history/')) {
      fake.historyCalls++;
      const id = decodeURIComponent(url.slice('/api/history/'.length));
      const task = fake.tasks.find((t) => t.id === id);
      if (!task || fake.hideHistory || fake.hiddenTaskIds.has(id)) return send(res, 404, { detail: '找不到指定任务记录' });
      return send(res, 200, { ok: true, task: taskViewOf(task) });
    }
    if (method === 'GET' && url.startsWith('/outputs/videos/')) {
      fake.outputCalls++;
      const id = decodeURIComponent(url.slice('/outputs/videos/'.length)).replace(/\.mp4$/i, '');
      if (!fake.tasks.some((t) => t.id === id)) return send(res, 404, { detail: '找不到输出文件' });
      if (fake.failNextOutput) {
        fake.failNextOutput = false;
        return send(res, 500, { detail: '模拟输出读取失败' });
      }
      if (fake.cutNextOutput) {
        fake.cutNextOutput = false;
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': fake.outputBytes.length });
        res.write(fake.outputBytes.subarray(0, Math.min(1800, fake.outputBytes.length)));
        res.destroy();
        return;
      }
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': fake.outputBytes.length });
      res.end(fake.outputBytes);
      return;
    }
    return send(res, 404, { detail: 'not found' });
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  fake.baseUrl = `http://127.0.0.1:${port}`;
  fake.close = () => new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return fake;
}

function testDeps(writeFault?: { error: Error | null }): StoryDeskDeps {
  return {
    studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }),
    mediaRun: async (_cmd: string, args: string[], _timeoutMs: number) => {
      writeFileSync(args[args.length - 1], Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
      return { code: 0, stderr: '' };
    },
    ...(writeFault
      ? {
          renderWriteFile: (path: string, bytes: Buffer) => {
            if (writeFault.error) {
              const err = writeFault.error;
              writeFault.error = null;
              throw err;
            }
            writeFileSync(path, bytes);
          },
        }
      : {}),
  };
}

interface Bench {
  app: StoryDeskApp;
  dataDir: string;
  workspace: string;
  projectDir: string;
  projectFile: string;
  shotWithFrame: string;
  shotNoFrame: string;
  otherShot: string;
  frameAsset: Asset;
  writeFault: { error: Error | null };
}

async function makeBench(studioUrl: string): Promise<Bench> {
  const dataDir = mkdtempSync(join(tmpdir(), 'storydesk-fault-'));
  const writeFault = { error: null as Error | null };
  const app = new StoryDeskApp({ dataDir, pluginRoot: dataDir, workspace: dataDir }, testDeps(writeFault));
  app.setWebUrl('http://127.0.0.1:17900');
  await app.handle('env.studio.save', { baseUrl: studioUrl, installDir: '' });
  const loaded = (await app.handle('sample.load', {})) as { ok: true; project: Project; path: string };
  const ep = loaded.project.episodes[0];
  const scene = loaded.project.scenes[ep.scenes[0]];
  const otherScene = loaded.project.scenes[ep.scenes[1]] ?? scene;
  const shotWithFrame = scene.shots[0];
  const shotNoFrame = scene.shots[1];
  const png = join(dataDir, 'frame.png');
  writeFileSync(png, PNG_A);
  const imported = (await app.handle('assets.importPaths', { paths: [png] })) as { ok: true; assets: Asset[] };
  const frameAsset = imported.assets[0];
  await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotWithFrame, patch: { firstFrame: frameAsset.id } }] });
  return {
    app,
    dataDir,
    workspace: dataDir,
    projectDir: dirname(loaded.path),
    projectFile: loaded.path,
    shotWithFrame,
    shotNoFrame,
    otherShot: otherScene.shots[0] ?? shotWithFrame,
    frameAsset,
    writeFault,
  };
}

const callOk = async <T = Record<string, unknown>>(app: StoryDeskApp, method: string, params: Record<string, unknown> = {}): Promise<T & { ok: true }> => {
  const res = (await app.handle(method, params)) as { ok: true } & T;
  assert.equal(res.ok, true, `${method} failed: ${JSON.stringify(res).slice(0, 300)}`);
  return res;
};

const prepareOf = async (app: StoryDeskApp, shotId: string, extra: Record<string, unknown> = {}): Promise<RenderPrepareView> => {
  const res = await callOk<{ prepare: RenderPrepareView }>(app, 'render.prepare', { shotId, ...extra });
  return res.prepare;
};

const jobsOf = async (app: StoryDeskApp): Promise<RenderJobsResult> => {
  const res = await callOk<RenderJobsResult>(app, 'render.jobs', {});
  return { jobs: res.jobs, takes: res.takes };
};

const submitOf = async (app: StoryDeskApp, prepareId: string): Promise<{ job: RenderJobView; takes: RenderTakeView[] }> => {
  return callOk<{ job: RenderJobView; takes: RenderTakeView[] }>(app, 'render.submit', { prepareId });
};

const readProject = (file: string): Project => JSON.parse(readFileSync(file, 'utf8')) as Project;

test('fault 1: response lost before a task id → 提交待核对; no auto resend; queue is read-only; manual link tracks the task', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const prep = await prepareOf(bench.app, bench.shotWithFrame);
    fake.dropNextGenerateResponse = true;
    const first = await submitOf(bench.app, prep.prepareId);
    assert.equal(first.job.stage, 'unknown');
    assert.equal(first.job.active, false);
    assert.equal(first.job.taskId, null);
    assert.equal(first.job.problem, 'submission_unknown');
    assert.match(first.job.error ?? '', /发送结果未知/);
    assert.match(first.job.error ?? '', /不会自动重发/);
    assert.equal(fake.generateCalls, 1);
    assert.equal(fake.tasks.length, 1);
    const taskId = fake.tasks[0].id;

    // polling never resends and never auto-links, even though the task is visible in the queue
    for (let i = 0; i < 3; i++) {
      const snap = await jobsOf(bench.app);
      assert.equal(snap.jobs.length, 1);
      assert.equal(snap.jobs[0].stage, 'unknown');
      assert.equal(snap.jobs[0].taskId, null);
    }
    assert.equal(fake.generateCalls, 1);

    // the consumed prepareId only returns the same unknown job (no background/duplicate send)
    const again = await submitOf(bench.app, prep.prepareId);
    assert.equal(again.job.id, first.job.id);
    assert.equal(again.job.stage, 'unknown');
    assert.equal(fake.generateCalls, 1);

    // read-only queue snapshot: shows the task, carries no paths/secrets
    const qres = await callOk<{ queue: RenderQueueView }>(bench.app, 'render.queue', { jobId: first.job.id });
    assert.equal(qres.queue.reachable, true);
    assert.equal(qres.queue.tasks.some((t) => t.id === taskId), true);
    assert.match(qres.queue.tasks[0].promptExcerpt, /雨幕|灯塔/);
    const qjson = JSON.stringify(qres);
    for (const bad of FORBIDDEN) assert.equal(qjson.includes(bad), false, `queue leaked ${bad}`);

    // wrong task id is rejected; picking the real one binds and tracks it without resending
    await assert.rejects(
      () => bench.app.handle('render.link', { jobId: first.job.id, taskId: 'task_nope' }),
      (e: { code?: string }) => e.code === 'not_found',
    );
    const linked = await callOk<RenderJobsResult>(bench.app, 'render.link', { jobId: first.job.id, taskId });
    const lj = linked.jobs.find((j) => j.id === first.job.id)!;
    assert.equal(lj.taskId, taskId);
    assert.equal(lj.stage, 'queued');
    assert.equal(lj.problem, null);
    assert.equal(fake.generateCalls, 1);

    fake.taskStatusById.set(taskId, 'done');
    await jobsOf(bench.app); // 正在保存
    const ready = await jobsOf(bench.app);
    assert.equal(ready.jobs.find((j) => j.id === first.job.id)?.stage, 'ready');
    assert.equal(ready.takes.length, 1);
    assert.equal(fake.generateCalls, 1);

    // the plugin never sends a DELETE / cancel request
    assert.equal(fake.requests.some((r) => r.method === 'DELETE'), false);
    assert.equal(fake.requests.some((r) => r.url.includes('/api/task/cancel') || r.url.includes('/api/queue/clear')), false);
  } finally {
    await fake.close();
  }
});

test('fault 1b: a dispatch receipt left behind by a dead process becomes 提交待核对 on reopen, never resent', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const prep = await prepareOf(bench.app, bench.shotWithFrame);
    const sub = await submitOf(bench.app, prep.prepareId);
    const ledgerFile = join(bench.projectDir, '.storydesk', 'render-jobs.json');
    const ledger = JSON.parse(readFileSync(ledgerFile, 'utf8')) as { jobs: Record<string, unknown>[] };
    const job = ledger.jobs.find((j) => j.id === sub.job.id)!;
    // simulate: the intent was persisted, the process died before any task id came back
    job.stage = 'checking';
    job.submissionState = 'dispatching';
    job.dispatchedAt = new Date(Date.now() - 120_000).toISOString();
    job.taskId = null;
    job.taskIds = [];
    writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));
    const generateBefore = fake.generateCalls;
    const snap = await jobsOf(bench.app);
    const recovered = snap.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(recovered.stage, 'unknown');
    assert.equal(recovered.problem, 'submission_unknown');
    assert.match(recovered.error ?? '', /中断/);
    assert.match(recovered.error ?? '', /不会自动重发/);
    assert.equal(fake.generateCalls, generateBefore);
  } finally {
    await fake.close();
  }
});

test('fault 2: with a task id, closing/restarting re-queries the same task; missing history explains and never fails it', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const prep = await prepareOf(bench.app, bench.shotWithFrame);
    const sub = await submitOf(bench.app, prep.prepareId);
    const taskId = sub.job.taskId!;
    fake.hideHistory = true;
    const first = await jobsOf(bench.app);
    let job = first.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(job.active, true);
    assert.notEqual(job.stage, 'failed');
    assert.equal(job.problem, 'task_not_found');
    assert.match(job.problemNote ?? '', /找不到/);
    assert.match(job.problemNote ?? '', /不代表失败/);
    assert.equal(fake.generateCalls, 1);

    // restart: a brand-new app instance (separate data dir) opens the same project
    const data2 = mkdtempSync(join(tmpdir(), 'storydesk-fault-p2-'));
    const restarted = new StoryDeskApp({ dataDir: data2, pluginRoot: data2, workspace: data2 }, testDeps());
    await restarted.handle('env.studio.save', { baseUrl: fake.baseUrl, installDir: '' });
    await restarted.handle('projects.open', { path: bench.projectFile });
    const histBefore = fake.historyCalls;
    const after = await jobsOf(restarted);
    job = after.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(job.taskId, taskId);
    assert.equal(job.active, true);
    assert.equal(job.problem, 'task_not_found');
    assert.equal(fake.generateCalls, 1);
    assert.ok(fake.historyCalls > histBefore, 're-queried the same task id');

    // the task shows up again under the same id: continues normally to 待选用
    fake.hideHistory = false;
    fake.taskStatusById.set(taskId, 'running');
    const running = await jobsOf(restarted);
    job = running.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(job.stage, 'generating');
    assert.equal(job.problem, null);
    fake.taskStatusById.set(taskId, 'done');
    await jobsOf(restarted); // 正在保存
    const ready = await jobsOf(restarted);
    assert.equal(ready.jobs.find((j) => j.id === sub.job.id)?.stage, 'ready');
    assert.equal(ready.takes.length, 1);
    assert.equal(fake.generateCalls, 1);
  } finally {
    await fake.close();
  }
});

test('fault 3: shot edited after submit → 按旧输入生成 with a diff; snapshot preserved and project untouched', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);

    // editing an unrelated shot does not mark a result stale
    const prep1 = await prepareOf(bench.app, bench.shotWithFrame);
    const sub1 = await submitOf(bench.app, prep1.prepareId);
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.otherShot, patch: { dialogue: '别的镜改了台词' } }] });
    fake.taskStatusById.set(sub1.job.taskId!, 'done');
    await jobsOf(bench.app);
    const ready1 = await jobsOf(bench.app);
    const take1 = ready1.takes.find((t) => t.jobId === sub1.job.id)!;
    assert.equal(take1.inputStale, false);
    assert.deepEqual(take1.inputDiff, []);

    // second job: change prompt, first frame and duration while it is running
    const prep2 = await prepareOf(bench.app, bench.shotWithFrame);
    const sub2 = await submitOf(bench.app, prep2.prepareId);
    const frameB = join(bench.dataDir, 'frame2.png');
    writeFileSync(frameB, PNG_B);
    const importedB = (await bench.app.handle('assets.importPaths', { paths: [frameB] })) as { ok: true; assets: Asset[] };
    const newAsset = importedB.assets[0];
    await bench.app.handle('project.commit', {
      ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { prompt: '后来改过的提示词', firstFrame: newAsset.id, duration: 4 } }],
    });
    const projectAfterEdit = readFileSync(bench.projectFile, 'utf8');
    fake.taskStatusById.set(sub2.job.taskId!, 'done');
    await jobsOf(bench.app);
    const ready2 = await jobsOf(bench.app);
    const take2 = ready2.takes.find((t) => t.jobId === sub2.job.id)!;
    assert.equal(take2.inputStale, true);
    const fields = take2.inputDiff.map((d) => d.field);
    assert.ok(fields.includes('prompt'));
    assert.ok(fields.includes('firstFrame'));
    assert.ok(fields.includes('duration'));
    const pd = take2.inputDiff.find((d) => d.field === 'prompt')!;
    assert.equal(pd.before, prep2.input.prompt);
    assert.equal(pd.after, '后来改过的提示词');
    const fd = take2.inputDiff.find((d) => d.field === 'firstFrame')!;
    assert.match(fd.after, /frame2\.png/);
    const jd = ready2.jobs.find((j) => j.id === sub2.job.id)!;
    assert.equal(jd.inputStale, true);
    assert.ok(jd.inputDiff.length >= 3);

    // the archived take keeps the snapshot it was generated from, and project.json stays byte-identical
    assert.equal(take2.input.prompt, prep2.input.prompt);
    assert.equal(take2.input.firstFrame?.assetId, bench.frameAsset.id);
    assert.equal(take2.input.duration, 5);
    assert.equal(existsSync(join(bench.projectDir, take2.file)), true);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectAfterEdit);
    const proj = readProject(bench.projectFile);
    assert.equal(proj.assets[take2.id], undefined);
    assert.equal(proj.shots[bench.shotWithFrame].status, 'draft');
    assert.equal(proj.shots[bench.shotWithFrame].firstFrame, newAsset.id);
  } finally {
    await fake.close();
  }
});

test('fault 4: move follows the id; split needs review; delete leaves 待认领; another project copy is never written', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    // a second real copy of the project folder (before any job/ledger exists)
    const dirB = join(bench.dataDir, 'copyB');
    cpSync(bench.projectDir, dirB, { recursive: true });
    const projectB = join(dirB, 'project.json');

    const prep = await prepareOf(bench.app, bench.shotWithFrame);
    const sub = await submitOf(bench.app, prep.prepareId);
    assert.equal((await jobsOf(bench.app)).jobs[0].displayNo, '1-1');

    // move the shot to scene 2: the job still tracks the same shot id, display number follows
    const project = readProject(bench.projectFile);
    const ep = project.episodes[0];
    const targetScene = ep.scenes[1];
    assert.ok(targetScene);
    await bench.app.handle('project.commit', { ops: [{ op: 'move_shot', id: bench.shotWithFrame, toSceneId: targetScene, afterShotId: null }] });
    const movedProj = readProject(bench.projectFile);
    const si = movedProj.episodes[0].scenes.indexOf(targetScene);
    const ii = movedProj.scenes[targetScene].shots.indexOf(bench.shotWithFrame);
    const expectedNo = `${si + 1}-${ii + 1}`;
    fake.taskStatusById.set(sub.job.taskId!, 'done');
    await jobsOf(bench.app);
    let snap = await jobsOf(bench.app);
    assert.equal(snap.takes.length, 1);
    assert.equal(snap.takes[0].shotId, bench.shotWithFrame);
    const movedJob = snap.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(movedJob.shotId, bench.shotWithFrame);
    assert.equal(movedJob.displayNo, expectedNo);
    assert.notEqual(expectedNo, '1-1');

    // split the shot: existing result stays on the first half but is flagged 需复核; second half inherits nothing
    const splitRes = await callOk<{ splits: Record<string, string> }>(bench.app, 'project.commit', {
      ops: [{ op: 'split_shot', id: bench.shotWithFrame, atSeconds: 2 }],
    });
    const secondHalf = splitRes.splits[bench.shotWithFrame];
    assert.ok(secondHalf);
    snap = await jobsOf(bench.app);
    const take = snap.takes[0];
    assert.equal(take.needsReview, true);
    assert.match(take.reviewNote ?? '', /拆分/);
    assert.equal(snap.jobs.find((j) => j.id === sub.job.id)?.needsReview, true);
    assert.equal(snap.takes.some((t) => t.shotId === secondHalf), false);

    // delete the original shot: the take stays in the ledger as 待认领 (orphan), file still playable
    await bench.app.handle('project.commit', { ops: [{ op: 'remove_shot', id: bench.shotWithFrame }] });
    snap = await jobsOf(bench.app);
    assert.equal(snap.takes.length, 1);
    assert.equal(snap.takes[0].orphan, true);
    assert.equal(snap.takes[0].shotId, bench.shotWithFrame);
    assert.equal(existsSync(join(bench.projectDir, snap.takes[0].file)), true);
    const grant = await callOk<{ token: string; url: string }>(bench.app, 'media.grant', { takeId: snap.takes[0].id, variant: 'original' });
    const resolved = bench.app.resolveMediaToken(grant.token);
    assert.ok(!('code' in resolved));

    // open the second real project copy: it sees zero jobs/takes and never receives project A's ledger
    const openedB = await callOk<{ path: string }>(bench.app, 'projects.open', { path: projectB });
    assert.match(openedB.path, /copyB[\\/]project\.json$/i);
    const snapB = await jobsOf(bench.app);
    assert.equal(snapB.jobs.length, 0);
    assert.equal(snapB.takes.length, 0);
    assert.equal(existsSync(join(dirB, '.storydesk', 'takes.json')), false);
    assert.equal(existsSync(join(dirB, '.storydesk', 'render-jobs.json')), false);

    // switching back shows the orphan again (the ledger belongs to project A only)
    await callOk(bench.app, 'projects.open', { path: bench.projectFile });
    const back = await jobsOf(bench.app);
    assert.equal(back.takes.length, 1);
    assert.equal(back.takes[0].orphan, true);
    assert.equal(back.jobs.find((j) => j.id === sub.job.id)?.orphan, true);
  } finally {
    await fake.close();
  }
});

test('fault 5: two tasks at a queue switch — no cancel button/RPC, no DELETE, each result stays with its own task', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotNoFrame, patch: { firstFrame: bench.frameAsset.id } }] });
    const p1 = await prepareOf(bench.app, bench.shotWithFrame);
    const j1 = await submitOf(bench.app, p1.prepareId);
    const p2 = await prepareOf(bench.app, bench.shotNoFrame);
    const j2 = await submitOf(bench.app, p2.prepareId);
    const t1 = j1.job.taskId!;
    const t2 = j2.job.taskId!;
    assert.notEqual(t1, t2);

    // queue flips which task is active; the plugin only reads the queue
    fake.taskStatusById.set(t1, 'running');
    fake.taskStatusById.set(t2, 'queued');
    let q = (await callOk<{ queue: RenderQueueView }>(bench.app, 'render.queue', {})).queue;
    assert.equal(q.activeId, t1);
    fake.taskStatusById.set(t1, 'queued');
    fake.taskStatusById.set(t2, 'running');
    q = (await callOk<{ queue: RenderQueueView }>(bench.app, 'render.queue', {})).queue;
    assert.equal(q.activeId, t2);

    const snap = await jobsOf(bench.app);
    assert.equal(snap.jobs.length, 2);
    assert.equal(snap.jobs.every((j) => j.active), true);

    // there is no cancel RPC; the plugin never sends DELETE / queue-clear / global task cancel
    await assert.rejects(
      () => bench.app.handle('render.cancel', { jobId: j1.job.id }),
      (e: { code?: string; message?: string }) => e.code === 'params' && /未知方法/.test(e.message ?? ''),
    );
    assert.equal(fake.requests.some((r) => r.method === 'DELETE'), false);
    assert.equal(fake.requests.some((r) => /\/api\/task\/cancel|\/api\/queue\/clear/.test(r.url)), false);

    // per-task outcomes stay exact: t1 done archives one take, t2 failed fails alone
    fake.taskStatusById.set(t1, 'done');
    await jobsOf(bench.app); // t1 → 正在保存
    fake.taskStatusById.set(t2, 'failed');
    fake.taskErrorById.set(t2, '显存不足（模拟）');
    const after = await jobsOf(bench.app);
    assert.equal(after.jobs.find((j) => j.id === j1.job.id)?.stage, 'ready');
    assert.equal(after.jobs.find((j) => j.id === j2.job.id)?.stage, 'failed');
    assert.match(after.jobs.find((j) => j.id === j2.job.id)?.error ?? '', /显存不足/);
    assert.equal(after.takes.length, 1);
    assert.equal(after.takes[0].taskId, t1);
    assert.equal(fake.generateCalls, 2);
    assert.equal(fake.requests.some((r) => r.method === 'DELETE'), false);
  } finally {
    await fake.close();
  }
});

test('fault 6: video done but copy cut / disk full → retry archive only; recovery yields one file/take, no re-render', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const prep = await prepareOf(bench.app, bench.shotWithFrame);
    const sub = await submitOf(bench.app, prep.prepareId);
    const taskId = sub.job.taskId!;
    fake.taskStatusById.set(taskId, 'done');
    await jobsOf(bench.app); // 正在保存
    fake.cutNextOutput = true;
    let snap = await jobsOf(bench.app); // copy interrupted midway
    let job = snap.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(job.stage, 'archive_failed');
    assert.match(job.error ?? '', /视频已生成，但归档失败/);
    assert.equal(snap.takes.length, 0);
    assert.equal(fake.generateCalls, 1);
    assert.ok(fake.outputCalls >= 1);

    // disk full on the first archive retry
    bench.writeFault.error = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    snap = await callOk<RenderJobsResult>(bench.app, 'render.retryArchive', { jobId: job.id });
    job = snap.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(job.stage, 'archive_failed');
    assert.match(job.error ?? '', /保存到工程目录时出错/);
    assert.equal(snap.takes.length, 0);
    const takesFolder = join(bench.projectDir, 'takes');
    const leftovers = existsSync(takesFolder) ? readdirSync(takesFolder).filter((n) => n.includes('.tmp-')) : [];
    assert.deepEqual(leftovers, []);
    assert.equal(fake.generateCalls, 1);
    assert.equal(fake.uploadCalls, 1);

    // space is back: retrying only saves the already-generated video (no upload / no generate)
    snap = await callOk<RenderJobsResult>(bench.app, 'render.retryArchive', { jobId: job.id });
    job = snap.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(job.stage, 'ready');
    assert.equal(snap.takes.length, 1);
    assert.equal(fake.generateCalls, 1);
    assert.equal(fake.uploadCalls, 1);
    const files = readdirSync(takesFolder).filter((n) => n.endsWith('.mp4'));
    assert.deepEqual(files, [`${snap.takes[0].id}.mp4`]);

    // repeated retry stays idempotent: still one take and one file
    snap = await callOk<RenderJobsResult>(bench.app, 'render.retryArchive', { jobId: job.id });
    assert.equal(snap.takes.length, 1);
    assert.equal(fake.generateCalls, 1);
    assert.equal(readdirSync(takesFolder).filter((n) => n.endsWith('.mp4')).length, 1);

    // polling afterwards adds no copy either
    const polled = await jobsOf(bench.app);
    assert.equal(polled.takes.length, 1);
    assert.equal(fake.generateCalls, 1);
  } finally {
    await fake.close();
  }
});

test('fault 7: last-char save + another session editing → explicit conflict, no silent overwrite; submit re-checks final input', async () => {
  const fake = await fakeFaultStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    // a second app instance on the SAME real project file (separate data dir)
    const data2 = mkdtempSync(join(tmpdir(), 'storydesk-fault-p2-'));
    const app2 = new StoryDeskApp({ dataDir: data2, pluginRoot: data2, workspace: data2 }, testDeps());
    await app2.handle('env.studio.save', { baseUrl: fake.baseUrl, installDir: '' });
    const opened2 = await callOk<{ project: Project }>(app2, 'projects.open', { path: bench.projectFile });
    const rev0 = opened2.project.revision;

    // session A prepared the old snapshot
    const prepOld = await prepareOf(bench.app, bench.shotWithFrame);

    // session B saves the last character of its edit against revision 0
    const resB = await callOk<{ project: Project }>(app2, 'project.commit', {
      ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { prompt: '写到最后一个字' } }],
      expectedRevision: rev0,
    });
    assert.equal(resB.project.shots[bench.shotWithFrame].prompt, '写到最后一个字');

    // A's prepared old input is stale: submit is refused and nothing reaches Studio
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: prepOld.prepareId }),
      (e: { code?: string; message?: string }) => e.code === 'stale' && /输入有变化/.test(e.message ?? ''),
    );
    assert.equal(fake.generateCalls, 0);
    assert.equal(readProject(bench.projectFile).shots[bench.shotWithFrame].prompt, '写到最后一个字');

    // A tries to save a last-changed edit based on the old revision: explicit conflict, B is not overwritten
    await assert.rejects(
      () =>
        bench.app.handle('project.commit', {
          ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { prompt: 'A 基于旧版本的修改' } }],
          expectedRevision: rev0,
        }),
      (e: { code?: string; message?: string }) => e.code === 'conflict' && /没有覆盖对方/.test(e.message ?? ''),
    );
    assert.equal(readProject(bench.projectFile).shots[bench.shotWithFrame].prompt, '写到最后一个字');
    assert.equal(fake.generateCalls, 0);

    // A reloads, reviews again and sees the final text; submit sends exactly that
    await callOk(bench.app, 'projects.open', { path: bench.projectFile });
    const prepNew = await prepareOf(bench.app, bench.shotWithFrame);
    assert.equal(prepNew.input.prompt, '写到最后一个字');
    assert.notEqual(prepNew.digest, prepOld.digest);
    await submitOf(bench.app, prepNew.prepareId);
    assert.equal(fake.generateBodies.at(-1)?.prompt, '写到最后一个字');

    // cross-session writes on another shot: stale revision conflicts; after reload both edits survive
    const revA = (await callOk<{ project: Project }>(bench.app, 'projects.open', { path: bench.projectFile })).project.revision;
    const resA = await callOk<{ project: Project }>(bench.app, 'project.commit', {
      ops: [{ op: 'update_shot', id: bench.otherShot, patch: { notes: 'A 的备注' } }],
      expectedRevision: revA,
    });
    await assert.rejects(
      () =>
        app2.handle('project.commit', {
          ops: [{ op: 'update_shot', id: bench.otherShot, patch: { dialogue: 'B 的对白' } }],
          expectedRevision: resB.project.revision,
        }),
      (e: { code?: string }) => e.code === 'conflict',
    );
    assert.equal(readProject(bench.projectFile).shots[bench.otherShot].notes, 'A 的备注');
    assert.notEqual(readProject(bench.projectFile).shots[bench.otherShot].dialogue, 'B 的对白');
    const reloadedB = await callOk<{ project: Project }>(app2, 'projects.open', { path: bench.projectFile });
    assert.equal(reloadedB.project.revision, resA.project.revision);
    await callOk(app2, 'project.commit', {
      ops: [{ op: 'update_shot', id: bench.otherShot, patch: { dialogue: 'B 的对白' } }],
      expectedRevision: reloadedB.project.revision,
    });
    const both = readProject(bench.projectFile);
    assert.equal(both.shots[bench.otherShot].notes, 'A 的备注');
    assert.equal(both.shots[bench.otherShot].dialogue, 'B 的对白');

    // legacy write without expectedRevision still re-reads under the lock (no lost update)
    const revBefore = both.revision;
    await callOk(bench.app, 'project.commit', { ops: [{ op: 'update_shot', id: bench.otherShot, patch: { notes: '无版本号的追加' } }] });
    const final = readProject(bench.projectFile);
    assert.ok(final.revision > revBefore);
    assert.equal(final.shots[bench.otherShot].dialogue, 'B 的对白');
    assert.equal(final.shots[bench.otherShot].notes, '无版本号的追加');
  } finally {
    await fake.close();
  }
});
