import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StoryDeskApp } from './api';
import { MOCK_VIDEO_BASE64 } from '../ui/dev/mockMedia';
import { h3Frames, videoSizeFor } from '../core/shotPreflight';
import type { Asset, Project } from '../core/types';
import type { BatchListResult, BatchPlan, BatchView } from '../core/batch';

const VIDEO_IDS = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'];
const CATALOG = [
  { id: 'qwen3vl_int4', name: 'Qwen3-VL INT4', category: 'text_encoders', filename: 'qwen3vl_32b_minimax_h3_int4.safetensors', size_gb: 14.73, group: 'core', precision: 'int4', role: 'text_encoder' },
  { id: 'video_vae_int8', name: 'Video VAE INT8', category: 'vae', filename: 'minimax_h3_video_vae_int8_convrot.safetensors', size_gb: 2.4, group: 'core' },
  { id: 'audio_vae_fp32', name: 'Audio VAE FP32', category: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', size_gb: 0.5, group: 'core' },
  { id: 'image_vae_2d', name: 'Image VAE 2D', category: 'vae', filename: 'ostris_h3_image_vae_fp16.safetensors', size_gb: 1.11, group: 'core' },
  { id: 'dit_fl2va_int4', name: 'FL2VA INT4', category: 'diffusion_models', filename: 'minimax-h3-fl2va-int4.safetensors', size_gb: 11.78, group: 'dit_int4', precision: 'int4', role: 'fl2va' },
  { id: 'lora_lightx2v_fl2va_8step', name: 'LightX2V LoRA', category: 'loras', filename: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', size_gb: 1.96, group: 'lora' },
];
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4_BYTES = Buffer.from(MOCK_VIDEO_BASE64, 'base64');

interface FakeTask {
  id: string;
  prompt: string;
  seed: number;
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled';
  createdAtMs: number;
}

interface FakeMultiStudio {
  baseUrl: string;
  generateCalls: number;
  generateBodies: Record<string, unknown>[];
  requests: { method: string; url: string }[];
  statuses: Map<string, FakeTask['status']>;
  tasks: Map<string, FakeTask>;
  uploadPaths: string[];
  failNextGenerate: boolean;
  dropNextGenerateResponse: boolean;
  close(): Promise<void>;
}

async function fakeMultiStudio(): Promise<FakeMultiStudio> {
  const fake: FakeMultiStudio = {
    baseUrl: '',
    generateCalls: 0,
    generateBodies: [],
    requests: [],
    statuses: new Map(),
    tasks: new Map(),
    uploadPaths: [],
    failNextGenerate: false,
    dropNextGenerateResponse: false,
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
  const taskStatus = (t: FakeTask) => fake.statuses.get(t.id) ?? t.status;
  const taskView = (t: FakeTask) => {
    const status = taskStatus(t);
    const done = status === 'done';
    return {
      id: t.id,
      status,
      seed: t.seed,
      seed_mode: 'random',
      prompt: t.prompt,
      error: status === 'failed' ? '模拟生成失败' : '',
      result_url: done ? `/outputs/videos/${t.id}.mp4` : '',
      output_rel: done ? `${t.id}.mp4` : '',
      output_name: done ? `${t.id}.mp4` : '',
      output_path: done ? `C:\\fake\\studio\\outputs\\videos\\${t.id}.mp4` : '',
      params: {},
      created_at: new Date(t.createdAtMs).toISOString(),
      started_at: '',
      finished_at: '',
      elapsed_sec: done ? 2 : 0,
      elapsed_text: '',
      progress_text: '',
      result: null,
      title: 'fake',
      kind: 'video',
      source: 'webui',
      orig_url: '',
    };
  };
  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const method = req.method ?? '';
    fake.requests.push({ method, url });
    if (method === 'GET' && url === '/api/status') return send(res, 200, statusBody());
    if (method === 'GET' && url === '/api/queue') {
      return send(res, 200, { paused: false, system_busy: false, active: null, pending: [], pending_count: 0, total_queued: 0, history_count: 0 });
    }
    if (method === 'POST' && url === '/api/upload') {
      const raw = await readRaw(req);
      const text = raw.toString('latin1');
      const fn = /filename="([^"]*)"/.exec(text)?.[1] ?? 'frame.png';
      const p = `C:\\fake\\studio\\uploads\\upload_${fake.uploadPaths.length + 1}_${fn.replace(/[^A-Za-z0-9._-]/g, '_')}`;
      fake.uploadPaths.push(p);
      return send(res, 200, { ok: true, path: p, filename: `upload_${fake.uploadPaths.length}`, media_type: 'image' });
    }
    if (method === 'POST' && url === '/api/preview-cmd') {
      const raw = await readRaw(req);
      const body = JSON.parse(raw.toString('utf8') || '{}') as { params?: Record<string, unknown> };
      const params = body.params ?? {};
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
        },
        vram_plan: {
          level: 'ok',
          summary: 'ok',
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
      if (!params.first_frame || !fake.uploadPaths.includes(String(params.first_frame))) {
        return send(res, 400, { detail: '首帧文件不存在（请先上传）' });
      }
      if (Number(params.batch_count) !== 1) return send(res, 400, { detail: '只接受 batch_count=1' });
      if (!fake.dropNextGenerateResponse && fake.failNextGenerate) {
        fake.failNextGenerate = false;
        return send(res, 400, { detail: '模拟生成被拒绝（批量测试）' });
      }
      const id = `task_batch_${String(fake.generateCalls).padStart(3, '0')}`;
      const task: FakeTask = {
        id,
        prompt: String(params.prompt ?? ''),
        seed: 700000 + fake.generateCalls,
        status: 'queued',
        createdAtMs: Date.now(),
      };
      fake.tasks.set(id, task);
      if (fake.dropNextGenerateResponse) {
        fake.dropNextGenerateResponse = false;
        req.socket.destroy();
        return;
      }
      return send(res, 200, {
        ok: true,
        queued: 1,
        tasks: [{ ...taskView(task), status: taskStatus(task) }],
        queue: { active: null, pending: [] },
      });
    }
    if (method === 'GET' && url.startsWith('/api/history/')) {
      const id = decodeURIComponent(url.slice('/api/history/'.length));
      const task = fake.tasks.get(id);
      if (!task) return send(res, 404, { detail: '找不到任务' });
      return send(res, 200, { ok: true, task: taskView(task) });
    }
    if (method === 'GET' && url.startsWith('/outputs/videos/')) {
      const name = decodeURIComponent(url.slice('/outputs/videos/'.length));
      const id = name.replace(/\.mp4$/i, '');
      if (!fake.tasks.has(id)) return send(res, 404, { detail: '找不到输出文件' });
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': MP4_BYTES.length });
      res.end(MP4_BYTES);
      return;
    }
    if (method === 'GET' && url.startsWith('/outputs/')) return send(res, 404, { detail: 'not found' });
    send(res, 404, { detail: `not found: ${method} ${url}` });
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fake studio did not bind');
  fake.baseUrl = `http://127.0.0.1:${address.port}`;
  fake.close = () => new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  return fake;
}

interface BatchBench {
  app: StoryDeskApp;
  dataDir: string;
  projectDir: string;
  projectFile: string;
  sceneId: string;
  shots: string[];
  files: string[];
  assets: Asset[];
}

async function makeBatchBench(studioUrl: string, opts: { shots?: number; dataDir?: string; missingLast?: boolean } = {}): Promise<BatchBench> {
  const dir = opts.dataDir ?? mkdtempSync(join(tmpdir(), 'storydesk-batch-'));
  const app = new StoryDeskApp(
    { dataDir: dir, pluginRoot: dir, workspace: dir },
    {
      studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }),
      mediaRun: async (_cmd: string, args: string[]) => {
        writeFileSync(args[args.length - 1], Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
        return { code: 0, stderr: '' };
      },
    },
  );
  app.setWebUrl('http://127.0.0.1:17900');
  await app.handle('env.studio.save', { baseUrl: studioUrl, installDir: '' });
  const created = (await app.handle('projects.create', { name: 'batch-test', title: '批量测试' })) as { ok: true; project: Project; path: string };
  const sceneId = created.project.episodes[0].scenes[0];
  const count = opts.shots ?? 3;
  const files: string[] = [];
  for (let i = 0; i < count; i++) {
    const file = join(dir, `frame-${i + 1}.png`);
    writeFileSync(file, PNG_1X1);
    files.push(file);
  }
  const refRes = (await app.handle('assets.referencePaths', { paths: files })) as { ok: true; assets: Asset[] };
  const assets = refRes.assets;
  const shots: string[] = [];
  const ops: unknown[] = [{ op: 'update_scene', id: sceneId, patch: { title: '码头', setting: '外', locationText: '码头', time: '夜' } }];
  for (let i = 0; i < count; i++) {
    const id = `sh_batch${i + 1}`;
    shots.push(id);
    ops.push({
      op: 'add_shot',
      sceneId,
      shot: {
        id,
        duration: 2.5,
        size: '中景',
        angle: '平拍',
        movement: '固定',
        visual: `第 ${i + 1} 镜画面`,
        status: 'draft',
        ...(!(opts.missingLast && i === count - 1) ? { firstFrame: assets[i].id } : {}),
      },
    });
  }
  await app.handle('project.commit', { ops });
  return { app, dataDir: dir, projectDir: dirname(created.path), projectFile: created.path, sceneId, shots, files, assets };
}

const batchListOf = async (app: StoryDeskApp): Promise<BatchView[]> => {
  const res = (await app.handle('batch.list', {})) as { ok: true } & BatchListResult;
  assert.equal(res.ok, true);
  return res.batches;
};

const batchOf = async (app: StoryDeskApp, sceneId: string): Promise<BatchView> => {
  const list = await batchListOf(app);
  const b = list.find((x) => x.sceneId === sceneId);
  assert.ok(b, 'batch view exists');
  return b!;
};

const settleTwoPolls = async (app: StoryDeskApp): Promise<void> => {
  await batchListOf(app);
  await batchListOf(app);
};

const planOf = async (app: StoryDeskApp, sceneId: string): Promise<BatchPlan> => {
  const res = (await app.handle('batch.plan', { sceneId })) as { ok: true; plan: BatchPlan };
  assert.equal(res.ok, true);
  return res.plan;
};

const submitSingle = async (app: StoryDeskApp, shotId: string): Promise<string> => {
  const prep = (await app.handle('render.prepare', { shotId })) as { ok: true; prepare: { prepareId: string } };
  const sub = (await app.handle('render.submit', { prepareId: prep.prepare.prepareId })) as { ok: true; job: { id: string; taskId: string | null; stage: string } };
  return sub.job.taskId ?? sub.job.id;
};

test('batch.plan: default-selects ready shots, defaults-skip selected/running, lists missing items and totals', async () => {
  const fake = await fakeMultiStudio();
  const bench = await makeBatchBench(fake.baseUrl, { shots: 4, missingLast: true });
  try {
    // shot 1: archive a take and select it
    const task1 = await submitSingle(bench.app, bench.shots[0]);
    fake.statuses.set(task1, 'done');
    await bench.app.handle('render.jobs', {});
    const ready = (await bench.app.handle('render.jobs', {})) as { ok: true; takes: { id: string; jobId: string; shotId: string }[] };
    const take = ready.takes.find((t) => t.shotId === bench.shots[0])!;
    assert.ok(take, 'single take archived for selected-version shot');
    await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shots[0], takeId: take.id }] });

    // shot 2: leave a queued job running
    await submitSingle(bench.app, bench.shots[1]);

    const generateBefore = fake.generateCalls;
    const plan = await planOf(bench.app, bench.sceneId);
    assert.equal(fake.generateCalls, generateBefore, 'plan is read-only (no new Studio tasks)');
    assert.equal(plan.shots.length, 4);
    const [s1, s2, s3, s4] = plan.shots;
    assert.equal(s1.hasSelectedTake, true);
    assert.equal(s1.skipReason, 'selected');
    assert.equal(s1.defaultSelected, false);
    assert.equal(s1.selectable, true);
    assert.equal(s1.preflightReady, true);
    assert.match(s1.skipLabel, /已选版本/);
    assert.equal(s2.skipReason, 'running');
    assert.equal(s2.selectable, false);
    assert.equal(s2.defaultSelected, false);
    assert.equal(s2.activeStage, 'queued');
    assert.match(s2.skipLabel, /正在出片/);
    assert.equal(s3.defaultSelected, true);
    assert.equal(s3.preflightReady, true);
    assert.equal(s3.missing.length, 0);
    assert.equal(s4.preflightReady, false);
    assert.equal(s4.skipReason, 'missing');
    assert.equal(s4.defaultSelected, false);
    assert.equal(s4.selectable, true);
    assert.ok(s4.missing.length >= 1);
    assert.match(s4.missing.map((m) => `${m.label}:${m.message}`).join('|'), /文件.*缺首帧/);
    assert.deepEqual(plan.defaultSelectedIds, [bench.shots[2]]);
    assert.deepEqual(plan.counts, { total: 4, ready: 2, missing: 1, skippedSelected: 1, skippedRunning: 1, skippedNeedsReview: 0 });
    assert.equal(plan.totalDuration, 10);
    assert.equal(existsSync(join(bench.projectDir, '.storydesk', 'batches.json')), false, 'plan does not write a batch');
  } finally {
    await fake.close();
  }
});

test('batch run: sequential, pause keeps in-flight shot and stops scheduling; middle failure only retries that shot', async () => {
  const fake = await fakeMultiStudio();
  const bench = await makeBatchBench(fake.baseUrl, { shots: 3 });
  const projectBytesBefore = readFileSync(bench.projectFile);
  try {
    const started = (await bench.app.handle('batch.start', { sceneId: bench.sceneId, shotIds: bench.shots })) as { ok: true; batch: BatchView };
    const b0 = started.batch;
    assert.equal(b0.status, 'running');
    assert.deepEqual(
      b0.items.map((i) => i.status),
      ['running', 'pending', 'pending'],
    );
    assert.equal(fake.generateCalls, 1);
    const job1 = b0.items[0].jobId!;
    const task1 = [...fake.tasks.values()][0].id;

    // pause while shot 1 is running: no cancel, no new task, shot 1 still running
    const paused = (await bench.app.handle('batch.pause', { sceneId: bench.sceneId })) as { ok: true; batch: BatchView };
    assert.equal(paused.batch.status, 'paused');
    assert.equal(paused.batch.items[0].status, 'running');
    assert.equal(paused.batch.items[0].jobId, job1);
    assert.equal(fake.generateCalls, 1);
    assert.equal(fake.requests.some((r) => r.method === 'DELETE'), false, 'pause never cancels Studio tasks');
    assert.equal(fake.statuses.get(task1) ?? 'queued', 'queued');

    // shot 1 completes and archives while paused; batch stays paused, shot 2/3 untouched
    fake.statuses.set(task1, 'done');
    await settleTwoPolls(bench.app);
    const afterFinish1 = await batchOf(bench.app, bench.sceneId);
    assert.equal(afterFinish1.status, 'paused');
    assert.deepEqual(
      afterFinish1.items.map((i) => i.status),
      ['done', 'pending', 'pending'],
    );
    assert.ok(afterFinish1.items[0].takeId, 'shot 1 archived candidate while paused');
    assert.equal(fake.generateCalls, 1);

    // resume: dispatches shot 2 only (shot 1 is done and never rerun)
    const resumed = (await bench.app.handle('batch.resume', { sceneId: bench.sceneId })) as { ok: true; batch: BatchView };
    assert.equal(resumed.batch.status, 'running');
    assert.deepEqual(
      resumed.batch.items.map((i) => i.status),
      ['done', 'running', 'pending'],
    );
    assert.equal(fake.generateCalls, 2);
    const task2 = [...fake.tasks.values()][1].id;
    assert.match(String(fake.generateBodies[1].prompt), /第 2 镜画面/);

    // shot 2 fails: shot 3 proceeds in the same batch; shot 1 stays done
    fake.statuses.set(task2, 'failed');
    const afterFail2 = await batchOf(bench.app, bench.sceneId);
    assert.deepEqual(
      afterFail2.items.map((i) => i.status),
      ['done', 'failed', 'running'],
    );
    assert.match(afterFail2.items[1].error ?? '', /模拟生成失败/);
    assert.equal(fake.generateCalls, 3);
    const task3 = [...fake.tasks.values()][2].id;
    assert.match(String(fake.generateBodies[2].prompt), /第 3 镜画面/);

    // shot 3 completes: batch done with 2 done + 1 failed; retry failed touches only shot 2
    fake.statuses.set(task3, 'done');
    await settleTwoPolls(bench.app);
    const finished = await batchOf(bench.app, bench.sceneId);
    assert.equal(finished.status, 'done');
    assert.deepEqual(
      finished.items.map((i) => i.status),
      ['done', 'failed', 'done'],
    );
    assert.equal(finished.retryableFailed, 1);
    assert.equal(fake.generateCalls, 3);
    assert.equal(finished.counts.done, 2);

    const retried = (await bench.app.handle('batch.retryFailed', { sceneId: bench.sceneId })) as { ok: true; batch: BatchView };
    assert.equal(retried.batch.status, 'running');
    assert.deepEqual(
      retried.batch.items.map((i) => i.status),
      ['done', 'running', 'done'],
    );
    assert.equal(fake.generateCalls, 4, 'retry creates exactly one new task for the failed shot');
    assert.match(String(fake.generateBodies[3].prompt), /第 2 镜画面/);
    assert.notEqual(retried.batch.items[1].jobId, job1);
    const task4 = [...fake.tasks.values()][3].id;
    fake.statuses.set(task4, 'done');
    await settleTwoPolls(bench.app);
    const final = await batchOf(bench.app, bench.sceneId);
    assert.equal(final.status, 'done');
    assert.deepEqual(
      final.items.map((i) => i.status),
      ['done', 'done', 'done'],
    );
    assert.equal(final.retryableFailed, 0);
    assert.equal(fake.generateCalls, 4);
    const jobsPerShot = new Map<string, number>();
    for (const body of fake.generateBodies) {
      const p = String(body.prompt);
      const key = p.includes('第 1 镜画面') ? '1' : p.includes('第 2 镜画面') ? '2' : '3';
      jobsPerShot.set(key, (jobsPerShot.get(key) ?? 0) + 1);
    }
    assert.deepEqual(Object.fromEntries(jobsPerShot), { '1': 1, '2': 2, '3': 1 });
    assert.deepEqual(readFileSync(bench.projectFile), projectBytesBefore, 'batch never edits project.json');
    assert.equal(existsSync(join(bench.projectDir, '.storydesk', 'batches.json')), true);
    const ledger = JSON.parse(readFileSync(join(bench.projectDir, '.storydesk', 'batches.json'), 'utf8')) as { batches: Record<string, { status: string; items: unknown[] }> };
    assert.equal(ledger.batches[bench.sceneId].status, 'done');
    assert.equal(ledger.batches[bench.sceneId].items.length, 3);
    const serialized = JSON.stringify(final);
    for (const bad of ['sk-secret', 'lan-secret', 'llm_api_key', 'C:\\fake']) assert.equal(serialized.includes(bad), false);
  } finally {
    await fake.close();
  }
});

test('batch pause is isolated: a separate active job keeps going, and a shot that became busy is skipped on resume', async () => {
  const fake = await fakeMultiStudio();
  const bench = await makeBatchBench(fake.baseUrl, { shots: 3 });
  try {
    // start batch on shot1 + shot2; shot3 is handled independently
    const started = (await bench.app.handle('batch.start', { sceneId: bench.sceneId, shotIds: [bench.shots[0], bench.shots[1]] })) as { ok: true; batch: BatchView };
    assert.equal(started.batch.items[0].status, 'running');
    const task1 = [...fake.tasks.values()][0].id;

    // manual single job for the pending shot 2 while batch is paused: both jobs run independently
    const paused = (await bench.app.handle('batch.pause', { sceneId: bench.sceneId })) as { ok: true; batch: BatchView };
    assert.equal(paused.batch.status, 'paused');
    const manualTask = await submitSingle(bench.app, bench.shots[1]);
    assert.equal(fake.generateCalls, 2);
    // pausing the batch did not touch the manual job; pause again is idempotent
    const stillPaused = (await bench.app.handle('batch.pause', { sceneId: bench.sceneId })) as { ok: true; batch: BatchView };
    assert.equal(stillPaused.batch.status, 'paused');
    assert.equal(fake.statuses.get(manualTask) ?? 'queued', 'queued');

    // finish shot 1; batch remains paused with shot 2 pending
    fake.statuses.set(task1, 'done');
    await settleTwoPolls(bench.app);
    const pausedDone1 = await batchOf(bench.app, bench.sceneId);
    assert.equal(pausedDone1.status, 'paused');
    assert.deepEqual(
      pausedDone1.items.map((i) => i.status),
      ['done', 'pending'],
    );

    // resume: shot 2 now has an active manual job → skipped, batch finishes, manual job stays untouched
    const resumed = (await bench.app.handle('batch.resume', { sceneId: bench.sceneId })) as { ok: true; batch: BatchView };
    assert.equal(resumed.batch.status, 'done');
    assert.deepEqual(
      resumed.batch.items.map((i) => i.status),
      ['done', 'skipped'],
    );
    assert.match(resumed.batch.items[1].reason ?? '', /已有运行中的任务/);
    assert.equal(fake.generateCalls, 2, 'busy shot was skipped instead of double-submitted');
    assert.equal(fake.requests.some((r) => r.method === 'DELETE'), false);

    // the manual job still completes and archives normally
    fake.statuses.set(manualTask, 'done');
    await bench.app.handle('render.jobs', {});
    const jobs = (await bench.app.handle('render.jobs', {})) as { ok: true; takes: { shotId: string }[] };
    assert.ok(jobs.takes.some((t) => t.shotId === bench.shots[1]), 'manual job archived despite batch pause/resume');
  } finally {
    await fake.close();
  }
});

test('batch start skips running shots; unknown submission becomes needs_attention and retryFailed never resends it', async () => {
  const fake = await fakeMultiStudio();
  const bench = await makeBatchBench(fake.baseUrl, { shots: 3 });
  try {
    // shot 3 is already running when a batch starts: skipped at start
    await submitSingle(bench.app, bench.shots[2]);
    const started = (await bench.app.handle('batch.start', { sceneId: bench.sceneId, shotIds: [bench.shots[0], bench.shots[2]] })) as { ok: true; batch: BatchView };
    assert.equal(started.batch.items.length, 1);
    assert.equal(started.batch.skipped.length, 1);
    assert.equal(started.batch.skipped[0].shotId, bench.shots[2]);
    assert.match(started.batch.skipped[0].reason, /正在出片/);
    assert.equal(started.batch.items[0].status, 'running');
    const task1 = [...fake.tasks.values()][0].id;
    // finish shot 3 manual job and batch shot 1
    fake.statuses.set(task1, 'done');
    fake.statuses.set([...fake.tasks.values()][1].id, 'done');
    await settleTwoPolls(bench.app);
    const done1 = await batchOf(bench.app, bench.sceneId);
    assert.equal(done1.status, 'done');
    assert.equal(done1.items[0].status, 'done');

    // new batch: first submission response is lost (unknown), next shot is rejected (failed)
    fake.dropNextGenerateResponse = true;
    fake.failNextGenerate = true;
    const genBefore = fake.generateCalls;
    const b2 = (await bench.app.handle('batch.start', { sceneId: bench.sceneId, shotIds: [bench.shots[1], bench.shots[2]] })) as { ok: true; batch: BatchView };
    assert.equal(b2.batch.status, 'done');
    assert.deepEqual(
      b2.batch.items.map((i) => i.status),
      ['needs_attention', 'failed'],
    );
    assert.match(b2.batch.items[0].reason ?? '', /提交待核对/);
    assert.match(b2.batch.items[1].error ?? '', /模拟生成被拒绝/);
    assert.equal(fake.generateCalls, genBefore + 2, 'unknown is not auto-resent; next shot still runs');

    // retry failed only resets the failed shot; needs_attention (unknown) keeps its job and is not resent
    const unknownJobId = b2.batch.items[0].jobId;
    const retried = (await bench.app.handle('batch.retryFailed', { sceneId: bench.sceneId })) as { ok: true; batch: BatchView };
    assert.equal(retried.batch.items[0].status, 'needs_attention');
    assert.equal(retried.batch.items[0].jobId, unknownJobId);
    assert.equal(retried.batch.items[1].status, 'running');
    assert.equal(fake.generateCalls, genBefore + 3, 'only the failed shot gets one new attempt');
    assert.match(String(fake.generateBodies.at(-1)?.prompt), /第 3 镜画面/);
    const taskRetry = [...fake.tasks.values()].at(-1)!.id;
    fake.statuses.set(taskRetry, 'done');
    await settleTwoPolls(bench.app);
    const final = await batchOf(bench.app, bench.sceneId);
    assert.equal(final.status, 'done');
    assert.equal(final.items[0].status, 'needs_attention');
    assert.equal(final.items[1].status, 'done');
    assert.equal(fake.generateCalls, genBefore + 3);
    // retryFailed with only needs_attention left rejects clearly
    await assert.rejects(
      () => bench.app.handle('batch.retryFailed', { sceneId: bench.sceneId }),
      (e: { message?: string }) => /没有可重试的失败镜头/.test(e.message ?? ''),
    );
  } finally {
    await fake.close();
  }
});

test('batch survives an app restart: a running job finishes and the next pending shot is dispatched', async () => {
  const fake = await fakeMultiStudio();
  const bench = await makeBatchBench(fake.baseUrl, { shots: 2 });
  try {
    const started = (await bench.app.handle('batch.start', { sceneId: bench.sceneId, shotIds: bench.shots })) as { ok: true; batch: BatchView };
    assert.deepEqual(
      started.batch.items.map((i) => i.status),
      ['running', 'pending'],
    );
    const task1 = [...fake.tasks.values()][0].id;
    // simulate a server restart on the same data/workspace dirs
    const app2 = new StoryDeskApp(
      { dataDir: bench.dataDir, pluginRoot: bench.dataDir, workspace: bench.dataDir },
      {
        studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }),
        mediaRun: async (_cmd: string, args: string[]) => {
          writeFileSync(args[args.length - 1], Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
          return { code: 0, stderr: '' };
        },
      },
    );
    await app2.handle('projects.open', { path: bench.projectFile });
    fake.statuses.set(task1, 'done');
    await settleTwoPolls(app2);
    const after1 = await batchOf(app2, bench.sceneId);
    assert.deepEqual(
      after1.items.map((i) => i.status),
      ['done', 'running'],
    );
    assert.ok(after1.items[0].takeId, 'first shot archived on the restarted app');
    assert.equal(fake.generateCalls, 2, 'next pending shot was dispatched after restart');
    const task2 = [...fake.tasks.values()][1].id;
    fake.statuses.set(task2, 'done');
    await settleTwoPolls(app2);
    const done = await batchOf(app2, bench.sceneId);
    assert.equal(done.status, 'done');
    assert.deepEqual(
      done.items.map((i) => i.status),
      ['done', 'done'],
    );
    assert.equal(fake.generateCalls, 2);
  } finally {
    await fake.close();
  }
});
