import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StoryDeskApp } from './api';
import { MOCK_VIDEO_BASE64 } from '../ui/dev/mockMedia';
import { h3Frames, videoSizeFor } from '../core/shotPreflight';
import { diffRenderInputsBetween } from '../core/render';
import type { RenderJobView, RenderJobsResult, RenderPrepareView, RenderTakeView } from '../core/render';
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
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4_BYTES = Buffer.from(MOCK_VIDEO_BASE64, 'base64');

interface FakeStudio {
  baseUrl: string;
  requests: { method: string; url: string }[];
  uploadCalls: number;
  previewCalls: number;
  generateCalls: number;
  uploadPaths: string[];
  previewBodies: Record<string, unknown>[];
  generateBodies: Record<string, unknown>[];
  taskStatus: 'queued' | 'running' | 'done' | 'failed';
  taskError: string;
  taskId: string;
  taskSeed: number;
  studioVersion: string;
  failGenerate: boolean;
  failPreviewReady: boolean;
  outputUrl: string;
  outputBytes: Buffer;
  close(): Promise<void>;
}

async function fakeRenderStudio(): Promise<FakeStudio> {
  const fake: FakeStudio = {
    baseUrl: '',
    requests: [],
    uploadCalls: 0,
    previewCalls: 0,
    generateCalls: 0,
    uploadPaths: [],
    previewBodies: [],
    generateBodies: [],
    taskStatus: 'queued',
    taskError: '',
    taskId: 'task_fake_001',
    taskSeed: 424242,
    studioVersion: '0.5.0',
    failGenerate: false,
    failPreviewReady: false,
    outputUrl: '/outputs/videos/out.mp4',
    outputBytes: MP4_BYTES,
    close: async () => {},
  };
  const statusBody = () => ({
    version: fake.studioVersion,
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
      fake.previewBodies.push(params);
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
        readiness: fake.failPreviewReady ? { ready: false, reasons: ['模型或运行环境未就绪（模拟）'] } : { ready: true, reasons: [] },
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
      return send(res, 200, {
        ok: true,
        queued: 1,
        tasks: [{ id: fake.taskId, kind: 'video', status: 'queued', seed: fake.taskSeed }],
        queue: { active: null, pending: [] },
      });
    }
    if (method === 'GET' && url === `/api/history/${fake.taskId}`) {
      const status = fake.taskStatus;
      const done = status === 'done';
      return send(res, 200, {
        ok: true,
        task: {
          id: fake.taskId,
          status,
          seed: fake.taskSeed,
          prompt: String(fake.generateBodies.at(-1)?.prompt ?? ''),
          error: status === 'failed' ? fake.taskError || '生成失败（模拟）' : '',
          result_url: done ? fake.outputUrl : '',
          output_rel: done ? 'out.mp4' : '',
          output_name: done ? 'out.mp4' : '',
          output_path: done ? 'C:\\fake\\studio\\outputs\\videos\\out.mp4' : '',
          seed_mode: 'random',
          params: fake.generateBodies.at(-1) ?? {},
          created_at: new Date().toISOString(),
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
        },
      });
    }
    if (method === 'GET' && url.startsWith('/api/history/')) {
      return send(res, 404, { detail: '找不到指定任务记录' });
    }
    if (method === 'GET' && url === fake.outputUrl) {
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
}

async function makeBench(studioUrl: string, dataDir?: string): Promise<Bench> {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'storydesk-render-'));
  const deps = {
    studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }),
    // write a tiny "poster" file without needing a real ffmpeg for unit tests
    mediaRun: async (_cmd: string, args: string[]) => {
      writeFileSync(args[args.length - 1], Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
      return { code: 0, stderr: '' };
    },
  };
  const app = new StoryDeskApp({ dataDir: dir, pluginRoot: dir, workspace: dir }, deps);
  app.setWebUrl('http://127.0.0.1:17900');
  await app.handle('env.studio.save', { baseUrl: studioUrl, installDir: '' });
  const loaded = (await app.handle('sample.load', {})) as { ok: true; project: Project; path: string };
  const ep = loaded.project.episodes[0];
  const scene = loaded.project.scenes[ep.scenes[0]];
  const otherScene = loaded.project.scenes[ep.scenes[1]] ?? scene;
  const shotWithFrame = scene.shots[0];
  const shotNoFrame = scene.shots[1];
  const png = join(dir, 'frame.png');
  writeFileSync(png, PNG_1X1);
  const imported = (await app.handle('assets.importPaths', { paths: [png] })) as { ok: true; assets: Asset[] };
  const frameAsset = imported.assets[0];
  await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotWithFrame, patch: { firstFrame: frameAsset.id } }] });
  return {
    app,
    dataDir: dir,
    workspace: dir,
    projectDir: dirname(loaded.path),
    projectFile: loaded.path,
    shotWithFrame,
    shotNoFrame,
    otherShot: otherScene.shots[0] ?? shotWithFrame,
    frameAsset,
  };
}

const prepareOf = async (app: StoryDeskApp, shotId: string, extra: Record<string, unknown> = {}): Promise<RenderPrepareView> => {
  const res = (await app.handle('render.prepare', { shotId, ...extra })) as { ok: true; prepare: RenderPrepareView };
  assert.equal(res.ok, true);
  return res.prepare;
};

const jobsOf = async (app: StoryDeskApp): Promise<RenderJobsResult> => {
  const res = (await app.handle('render.jobs', {})) as { ok: true } & RenderJobsResult;
  assert.equal(res.ok, true);
  return { jobs: res.jobs, takes: res.takes };
};

const submitOf = async (app: StoryDeskApp, prepareId: string): Promise<{ job: RenderJobView; takes: RenderTakeView[] }> => {
  const res = (await app.handle('render.submit', { prepareId })) as { ok: true; job: RenderJobView; takes: RenderTakeView[] };
  assert.equal(res.ok, true);
  return { job: res.job, takes: res.takes };
};

const FORBIDDEN = ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'secret-command-line', 'C:\\\\fake', 'raw effective echo'];

async function archiveNextTake(
  bench: Bench,
  fake: FakeStudio,
  opts: { taskId: string; seed?: number; prompt?: string; reuseTakeId?: string },
): Promise<{ take: RenderTakeView; job: RenderJobView; prepare: RenderPrepareView }> {
  if (opts.prompt !== undefined) {
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { prompt: opts.prompt } }] });
  }
  fake.taskId = opts.taskId;
  fake.taskStatus = 'queued';
  if (opts.seed !== undefined) fake.taskSeed = opts.seed;
  const prepare = await prepareOf(bench.app, bench.shotWithFrame, opts.reuseTakeId ? { reuseTakeId: opts.reuseTakeId } : {});
  const sub = await submitOf(bench.app, prepare.prepareId);
  assert.equal(sub.job.taskId, opts.taskId);
  fake.taskStatus = 'done';
  const saving = await jobsOf(bench.app);
  assert.equal(saving.jobs.find((j) => j.id === sub.job.id)?.stage, 'saving');
  const ready = await jobsOf(bench.app);
  const job = ready.jobs.find((j) => j.id === sub.job.id)!;
  assert.equal(job.stage, 'ready');
  const take = ready.takes.find((t) => t.jobId === sub.job.id)!;
  assert.ok(take, 'archived take is listed once ready');
  assert.equal(take.available, true);
  return { take, job, prepare };
}

test('render.prepare: shows the exact frozen input once, read-only, without leaking paths or secrets', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    const prepare = await prepareOf(bench.app, bench.shotWithFrame);
    assert.equal(prepare.shotId, bench.shotWithFrame);
    assert.equal(prepare.displayNo, '1-1');
    assert.match(prepare.digest, /^[0-9a-f]{64}$/);
    const input = prepare.input;
    assert.equal(input.versionCount, 1);
    assert.equal(input.duration, 5);
    assert.equal(input.aspect, '16:9');
    assert.equal(input.audioMode, 'generate');
    assert.equal(input.mp, '0.98');
    assert.equal(input.firstFrame?.assetId, bench.frameAsset.id);
    assert.equal(input.firstFrame?.name, 'frame.png');
    assert.ok(input.firstFrame?.bytes && input.firstFrame.bytes > 0);
    assert.ok(input.prompt.length > 10);
    assert.equal(input.promptSource, 'template');
    assert.match(input.model?.label ?? '', /FL2VA/);
    assert.match(input.model?.label ?? '', /INT4/);
    assert.match(input.model?.label ?? '', /LightX2V/);
    assert.equal(input.model?.checkpoint, 'minimax-h3-fl2va-int4.safetensors');
    assert.equal(input.model?.size, videoSizeFor('16:9', '0.98'));

    // read-only: prepare only probed status + preview-cmd; nothing was uploaded, generated or archived
    assert.equal(fake.uploadCalls, 0);
    assert.equal(fake.generateCalls, 0);
    assert.equal(fake.previewBodies.length, 1);
    assert.equal(fake.previewBodies[0].first_frame, '<first_frame>');
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
    assert.deepEqual(await jobsOf(bench.app), { jobs: [], takes: [] });

    // the payload never carries local paths, hashes or secrets
    const json = JSON.stringify(prepare);
    for (const bad of FORBIDDEN) assert.equal(json.includes(bad), false, `prepare leaked ${bad}`);
    assert.equal(json.includes('sha256'), false);
    assert.equal(json.includes('studioBaseUrl'), false);

    // a shot without a usable first frame cannot be prepared and never calls Studio generate
    await assert.rejects(
      () => bench.app.handle('render.prepare', { shotId: bench.shotNoFrame }),
      (e: { code?: string; message?: string }) => e.code === 'not_ready' && /还不能跑/.test(e.message ?? ''),
    );
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: 'prep_nope' }),
      (e: { code?: string }) => e.code === 'stale',
    );
    assert.equal(fake.generateCalls, 0);
  } finally {
    await fake.close();
  }
});

test('render lastFrame: frozen separately, uploaded as last_frame, changing it makes prepare stale, archived reference protected', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const lastPng = join(bench.dataDir, 'last.png');
    const lastBytes = Buffer.concat([PNG_1X1, Buffer.from('last-frame-marker')]);
    writeFileSync(lastPng, lastBytes);
    const imported = (await bench.app.handle('assets.importPaths', { paths: [lastPng] })) as { ok: true; assets: Asset[] };
    const lastAsset = imported.assets[0];
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { lastFrame: lastAsset.id } }] });

    const prepare = await prepareOf(bench.app, bench.shotWithFrame);
    assert.equal(prepare.input.firstFrame?.assetId, bench.frameAsset.id);
    assert.equal(prepare.input.lastFrame?.assetId, lastAsset.id);
    assert.equal(prepare.input.lastFrame?.name, lastAsset.name);
    assert.equal(JSON.stringify(prepare).includes('sha256'), false);
    const sub = await submitOf(bench.app, prepare.prepareId);
    assert.equal(sub.job.stage, 'queued');
    assert.equal(fake.uploadCalls, 2);
    assert.equal(fake.generateCalls, 1);
    const gen = fake.generateBodies[0];
    assert.equal(gen.first_frame, fake.uploadPaths[0]);
    assert.equal(gen.last_frame, fake.uploadPaths[1]);
    assert.deepEqual(fake.previewBodies.at(-1), gen);
    assert.equal(sub.job.input.lastFrame?.assetId, lastAsset.id);

    // archive the take, then the last-frame asset is protected by reference checks
    fake.taskStatus = 'done';
    await jobsOf(bench.app); // saving
    const ready = await jobsOf(bench.app);
    const take = ready.takes[0];
    assert.equal(take.input.lastFrame?.assetId, lastAsset.id);
    await assert.rejects(
      () => bench.app.handle('assets.remove', { id: lastAsset.id }),
      (e: { code?: string; message?: string }) => e.code === 'params' && /尾帧/.test(e.message ?? ''),
    );

    // changing lastFrame after prepare makes submit stale before any upload/generate
    const prepare2 = await prepareOf(bench.app, bench.shotWithFrame);
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { lastFrame: '' } }] });
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: prepare2.prepareId }),
      (e: { code?: string }) => e.code === 'stale',
    );
    assert.equal(fake.uploadCalls, 2);
    assert.equal(fake.generateCalls, 1);
  } finally {
    await fake.close();
  }
});

test('render.submit + jobs: double submit is one task; 检查中→排队→生成→正在保存→待选用; archive is idempotent; project.json untouched', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    const prepare = await prepareOf(bench.app, bench.shotWithFrame);
    assert.equal(prepare.studioVersion, '0.5.0');
    const first = await submitOf(bench.app, prepare.prepareId);
    assert.equal(first.job.stage, 'queued');
    assert.equal(first.job.taskId, fake.taskId);
    assert.equal(first.job.seed, fake.taskSeed);
    assert.equal(first.job.studioVersion, '0.5.0');
    assert.equal(first.takes.length, 0);

    // upload used the real project first-frame bytes; preview-cmd got the returned upload path;
    // preview and generate carried the exact SAME frozen params object with batch_count 1
    assert.equal(fake.uploadCalls, 1);
    assert.equal(fake.generateCalls, 1);
    assert.equal(fake.previewBodies.length, 2);
    assert.equal(fake.previewBodies[1].first_frame, fake.uploadPaths[0]);
    const gen = fake.generateBodies[0];
    assert.deepEqual(fake.previewBodies[1], gen);
    assert.equal(gen.video_submode, 'fl2va');
    assert.equal(gen.first_frame, fake.uploadPaths[0]);
    assert.equal(gen.prompt, prepare.input.prompt);
    assert.equal(gen.prompt_neg, prepare.input.promptNeg);
    assert.equal(gen.seconds, 5);
    assert.equal(gen.aspect, '16:9');
    assert.equal(gen.mp, '0.98');
    assert.equal(gen.audio_mode, 'generate');
    assert.equal(gen.batch_count, 1);
    assert.equal(gen.seed, -1);
    // Round 13: frozen effective model/size are part of the same payload
    assert.equal(gen.checkpoint, prepare.input.model?.checkpoint);
    assert.equal(gen.lora, prepare.input.model?.lora);
    assert.equal(gen.size, prepare.input.model?.size);
    assert.match(String(gen.checkpoint), /fl2va/i);
    assert.match(String(gen.lora), /8step/i);

    // the same prepareId (double click / retry) returns the SAME job and sends nothing twice
    const again = await submitOf(bench.app, prepare.prepareId);
    assert.equal(again.job.id, first.job.id);
    assert.equal(fake.uploadCalls, 1);
    assert.equal(fake.generateCalls, 1);

    // queued → generating → saving → ready
    let snap = await jobsOf(bench.app);
    assert.equal(snap.jobs.length, 1);
    assert.equal(snap.jobs[0].stage, 'queued');
    assert.equal(snap.jobs[0].active, true);
    assert.equal(snap.jobs[0].input.versionCount, 1);

    fake.taskStatus = 'running';
    snap = await jobsOf(bench.app);
    assert.equal(snap.jobs[0].stage, 'generating');

    fake.taskStatus = 'done';
    snap = await jobsOf(bench.app);
    assert.equal(snap.jobs[0].stage, 'saving');
    assert.equal(snap.takes.length, 0);

    snap = await jobsOf(bench.app);
    assert.equal(snap.jobs[0].stage, 'ready');
    assert.equal(snap.jobs[0].active, false);
    assert.equal(snap.takes.length, 1);
    const take = snap.takes[0];
    assert.equal(snap.jobs[0].takeId, take.id);
    assert.equal(take.shotId, bench.shotWithFrame);
    assert.equal(take.seed, fake.taskSeed);
    assert.equal(take.taskId, fake.taskId);
    assert.equal(take.studioVersion, '0.5.0');
    assert.equal(take.input.prompt, prepare.input.prompt);
    assert.equal(take.input.firstFrame?.assetId, bench.frameAsset.id);
    assert.match(take.modelLabel, /FL2VA/);
    assert.equal(take.bytes, MP4_BYTES.length);
    assert.match(take.file, /^takes\/tk_[a-z0-9]+\.mp4$/);
    assert.equal(existsSync(join(bench.projectDir, take.file)), true);
    // every byte in the archived file is the fake Studio output
    assert.equal(readFileSync(join(bench.projectDir, take.file)).length, MP4_BYTES.length);
    // ledger persists real task id, actual seed, model, Studio version and output source
    const jobsLedger = JSON.parse(readFileSync(join(bench.projectDir, '.storydesk', 'render-jobs.json'), 'utf8')) as {
      jobs: { taskId: string; seed: number; studioVersion: string; modelLabel?: string; input: { model: { checkpoint: string } } }[];
    };
    assert.equal(jobsLedger.jobs[0].taskId, fake.taskId);
    assert.equal(jobsLedger.jobs[0].seed, fake.taskSeed);
    assert.equal(jobsLedger.jobs[0].studioVersion, '0.5.0');
    assert.match(jobsLedger.jobs[0].input.model.checkpoint, /fl2va/i);
    const takesLedger = JSON.parse(readFileSync(join(bench.projectDir, '.storydesk', 'takes.json'), 'utf8')) as {
      takes: { seed: number; studioVersion: string; outputRel: string; taskId: string }[];
    };
    assert.equal(takesLedger.takes[0].seed, fake.taskSeed);
    assert.equal(takesLedger.takes[0].taskId, fake.taskId);
    assert.equal(takesLedger.takes[0].studioVersion, '0.5.0');
    assert.equal(takesLedger.takes[0].outputRel, 'out.mp4');

    // duplicate completion messages / repeated polls never add a second take
    for (let i = 0; i < 4; i++) {
      const dup = await jobsOf(bench.app);
      assert.equal(dup.takes.length, 1);
      assert.equal(dup.jobs.length, 1);
    }
    // ledger files sit beside project.json, and project.json itself is byte-identical
    assert.equal(existsSync(join(bench.projectDir, '.storydesk', 'render-jobs.json')), true);
    assert.equal(existsSync(join(bench.projectDir, '.storydesk', 'takes.json')), true);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
    // no candidate was selected or added as a project asset
    const projectNow = JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project;
    assert.equal(projectNow.assets[take.id], undefined);
    assert.equal(projectNow.shots[bench.shotWithFrame].status, 'draft');

    // whitelisted views leak nothing
    const json = JSON.stringify(snap);
    for (const bad of FORBIDDEN) assert.equal(json.includes(bad), false, `render jobs leaked ${bad}`);
    assert.equal(json.includes('sha256'), false);
    assert.equal(json.includes('studioBaseUrl'), false);
    assert.equal(json.includes('%'), false);
  } finally {
    await fake.close();
  }
});

test('render: prepared input is bound — edited shot/prefs/config go stale; unrelated edits do not; job survives later edits', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);

    // unrelated shot edit does not invalidate the prepared input
    const prepare1 = await prepareOf(bench.app, bench.shotWithFrame);
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.otherShot, patch: { dialogue: '第 2 场改一句对白' } }] });
    const submitted = await submitOf(bench.app, prepare1.prepareId);
    assert.equal(fake.generateCalls, 1);

    // editing the shot after submit does not affect the running job / consumed receipt
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { visual: '提交之后又改了画面' } }] });
    const again = await submitOf(bench.app, prepare1.prepareId);
    assert.equal(again.job.id, submitted.job.id);
    assert.equal(fake.generateCalls, 1);

    // editing the shot's input invalidates a fresh prepare
    const prepare2 = await prepareOf(bench.app, bench.shotWithFrame);
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { prompt: '新的手写提示词' } }] });
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: prepare2.prepareId }),
      (e: { code?: string; message?: string }) => e.code === 'stale' && /输入有变化/.test(e.message ?? ''),
    );
    assert.equal(fake.generateCalls, 1);

    // changing local prefs (audio mode) also invalidates
    const prepare3 = await prepareOf(bench.app, bench.shotWithFrame);
    await bench.app.handle('prefs.save', { patch: { audioMode: 'none' } });
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: prepare3.prepareId }),
      (e: { code?: string }) => e.code === 'stale',
    );
    // and a fresh prepare sees the new audio mode
    const prepare4 = await prepareOf(bench.app, bench.shotWithFrame);
    assert.equal(prepare4.input.audioMode, 'none');
    assert.equal(prepare4.input.promptSource, 'manual');
    assert.equal(prepare4.input.prompt, '新的手写提示词');
    const ok = await submitOf(bench.app, prepare4.prepareId);
    assert.equal(ok.job.stage, 'queued');
    assert.equal(fake.generateCalls, 2);

    // switching Studio address invalidates a prepare
    const prepare5 = await prepareOf(bench.app, bench.shotWithFrame);
    await bench.app.handle('env.studio.save', { baseUrl: 'http://127.0.0.1:17899', installDir: '' });
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: prepare5.prepareId }),
      (e: { code?: string }) => e.code === 'stale',
    );
    assert.equal(fake.generateCalls, 2);
  } finally {
    await fake.close();
  }
});

test('render: Studio failure, preview-not-ready and transient states are reported honestly; a failed prepare never auto-resends', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');

    // Studio rejects the order → job is failed with a sanitized error; no take; no retry
    fake.failGenerate = true;
    const prepFail = await prepareOf(bench.app, bench.shotWithFrame);
    const failed = await submitOf(bench.app, prepFail.prepareId);
    assert.equal(failed.job.stage, 'failed');
    assert.match(failed.job.error ?? '', /Studio 拒绝了这次提交/);
    for (const bad of FORBIDDEN) assert.equal((failed.job.error ?? '').includes(bad), false, `error leaked ${bad}`);
    assert.equal(fake.generateCalls, 1);
    assert.equal((await jobsOf(bench.app)).takes.length, 0);
    const failedAgain = await submitOf(bench.app, prepFail.prepareId);
    assert.equal(failedAgain.job.id, failed.job.id);
    assert.equal(fake.generateCalls, 1);
    assert.equal(fake.uploadCalls, 1);

    // preview-cmd not ready at submit → failed before any order
    const prepNotReady = await prepareOf(bench.app, bench.shotWithFrame);
    fake.failPreviewReady = true;
    const blocked = await submitOf(bench.app, prepNotReady.prepareId);
    fake.failPreviewReady = false;
    fake.failGenerate = false;
    assert.equal(blocked.job.stage, 'failed');
    assert.match(blocked.job.error ?? '', /Studio 预检未通过/);
    assert.equal(fake.generateCalls, 1);

    // a fresh prepare after failure works and archives normally; Studio 'failed' status is shown
    const prepOk = await prepareOf(bench.app, bench.shotWithFrame);
    const job = await submitOf(bench.app, prepOk.prepareId);
    assert.equal(job.job.stage, 'queued');
    fake.taskStatus = 'failed';
    fake.taskError = '显存不足（模拟）';
    const snap = await jobsOf(bench.app);
    assert.equal(snap.jobs.find((j) => j.id === job.job.id)?.stage, 'failed');
    assert.match(snap.jobs.find((j) => j.id === job.job.id)?.error ?? '', /显存不足/);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
  } finally {
    await fake.close();
  }
});

test('render: take media plays through the controlled endpoint; take paths stay inside takes/; ledger survives a restart', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const prepare = await prepareOf(bench.app, bench.shotWithFrame);
    const sub = await submitOf(bench.app, prepare.prepareId);
    fake.taskStatus = 'done';
    await jobsOf(bench.app); // saving
    const done = await jobsOf(bench.app); // ready + archived
    assert.equal(done.takes.length, 1);
    const take = done.takes[0];
    assert.equal(done.jobs[0].id, sub.job.id);

    // take media: poster prepare + grant (via takeId), original grant resolves to takes/<id>.mp4
    const prepPoster = (await bench.app.handle('media.prepare', { takeId: take.id, kinds: ['poster'] })) as {
      ok: true;
      preview: { takeId?: string; poster?: { ok: boolean } };
    };
    assert.equal(prepPoster.preview.takeId, take.id);
    assert.equal(prepPoster.preview.poster?.ok, true);
    const posterGrant = (await bench.app.handle('media.grant', { takeId: take.id, variant: 'poster' })) as {
      ok: true;
      token: string;
      url: string;
    };
    assert.match(posterGrant.url, /\/media\/[A-Za-z0-9_-]+$/);
    const posterResolved = bench.app.resolveMediaToken(posterGrant.token);
    assert.ok(!('code' in posterResolved));
    if (!('code' in posterResolved)) {
      assert.equal(posterResolved.kind, 'take');
      assert.ok(posterResolved.file.absolute.endsWith('.previews\\' + `${take.id}-poster.jpg`) || posterResolved.file.absolute.endsWith('.previews/' + `${take.id}-poster.jpg`));
    }
    const originalGrant = (await bench.app.handle('media.grant', { takeId: take.id, variant: 'original' })) as {
      ok: true;
      token: string;
      url: string;
    };
    assert.equal(originalGrant.url.includes('#k='), false);
    const resolved = bench.app.resolveMediaToken(originalGrant.token);
    assert.ok(!('code' in resolved));
    if (!('code' in resolved)) {
      assert.equal(resolved.kind, 'take');
      assert.equal(resolved.file.absolute, join(bench.projectDir, take.file));
      assert.equal(resolved.file.size, MP4_BYTES.length);
    }
    // takes are NOT project assets: asking by assetId must not resolve
    await assert.rejects(
      () => bench.app.handle('media.grant', { assetId: take.id, variant: 'original' }),
      (e: { code?: string }) => e.code === 'not_found',
    );

    // ledger survives a restart: a new app instance on the same data dir sees the job + take
    const again = new StoryDeskApp({ dataDir: bench.dataDir, pluginRoot: bench.workspace, workspace: bench.workspace }, { studioStatfs: () => ({ freeGb: 100, path: 'C:\\fake\\models' }) });
    await again.handle('projects.open', { path: bench.projectFile });
    const reloaded = await jobsOf(again);
    assert.equal(reloaded.takes.length, 1);
    assert.equal(reloaded.takes[0].id, take.id);
    assert.equal(reloaded.jobs.find((j) => j.id === sub.job.id)?.stage, 'ready');

    // tampering with the manifest cannot make media read outside takes/
    const takesFile = join(bench.projectDir, '.storydesk', 'takes.json');
    const manifest = JSON.parse(readFileSync(takesFile, 'utf8')) as { takes: { file: string }[] };
    manifest.takes[0].file = '../project.json';
    writeFileSync(takesFile, JSON.stringify(manifest));
    await assert.rejects(
      () => bench.app.handle('media.grant', { takeId: take.id, variant: 'original' }),
      (e: { code?: string; message?: string }) => e.code === 'preview_missing' && /候选文件已不在工程目录里/.test(e.message ?? ''),
    );
  } finally {
    await fake.close();
  }
});

test('render: a job persisted before a restart is reconciled with the same Studio task and only archived once', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const prepare = await prepareOf(bench.app, bench.shotWithFrame);
    const sub = await submitOf(bench.app, prepare.prepareId);
    fake.taskStatus = 'running';
    const running = await jobsOf(bench.app);
    assert.equal(running.jobs[0].stage, 'generating');

    // "restart": a fresh app instance opens the same project and polls the same task id
    const restarted = new StoryDeskApp({ dataDir: bench.dataDir, pluginRoot: bench.workspace, workspace: bench.workspace }, { studioStatfs: () => ({ freeGb: 100, path: 'C:\\fake\\models' }) });
    await restarted.handle('env.studio.save', { baseUrl: fake.baseUrl, installDir: '' });
    await restarted.handle('projects.open', { path: bench.projectFile });
    fake.taskStatus = 'done';
    const saving = await jobsOf(restarted);
    assert.equal(saving.jobs.find((j) => j.id === sub.job.id)?.stage, 'saving');
    const ready = await jobsOf(restarted);
    assert.equal(ready.jobs.find((j) => j.id === sub.job.id)?.stage, 'ready');
    assert.equal(ready.takes.length, 1);
    assert.equal(fake.generateCalls, 1);
    const dup = await jobsOf(restarted);
    assert.equal(dup.takes.length, 1);
  } finally {
    await fake.close();
  }
});

test('Round 13: verified Studio version is frozen per review; incompatible or changed versions never submit', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);

    // incompatible version: prepare is refused before any upload/preview/generate, nothing is persisted
    fake.studioVersion = '0.4.9';
    await assert.rejects(
      () => bench.app.handle('render.prepare', { shotId: bench.shotWithFrame }),
      (e: { code?: string; message?: string }) => e.code === 'not_ready' && /0\.4\.9|已核对|版本/.test(e.message ?? ''),
    );
    assert.equal(fake.uploadCalls, 0);
    assert.equal(fake.generateCalls, 0);
    assert.equal(fake.previewBodies.length, 0);
    assert.deepEqual(await jobsOf(bench.app), { jobs: [], takes: [] });

    // version changes between review and click → stale, no upload, no order, no job created
    fake.studioVersion = '0.5.0';
    const prepare = await prepareOf(bench.app, bench.shotWithFrame);
    assert.equal(prepare.studioVersion, '0.5.0');
    fake.studioVersion = '0.5.1';
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: prepare.prepareId }),
      (e: { code?: string; message?: string }) => e.code === 'stale' && /Studio 版本已变化/.test(e.message ?? ''),
    );
    assert.equal(fake.uploadCalls, 0);
    assert.equal(fake.generateCalls, 0);
    assert.deepEqual(await jobsOf(bench.app), { jobs: [], takes: [] });

    // same verified version after re-review → submits normally
    fake.studioVersion = '0.5.1';
    const prepare2 = await prepareOf(bench.app, bench.shotWithFrame);
    assert.equal(prepare2.studioVersion, '0.5.1');
    const sub = await submitOf(bench.app, prepare2.prepareId);
    assert.equal(sub.job.studioVersion, '0.5.1');
    assert.equal(fake.generateCalls, 1);
  } finally {
    await fake.close();
  }
});

test('Round 13: archived take only shows 待选用 after archive and stays playable after Studio is gone', async () => {
  const fake = await fakeRenderStudio();
  let closed = false;
  try {
    const bench = await makeBench(fake.baseUrl);
    const prepare = await prepareOf(bench.app, bench.shotWithFrame);
    const sub = await submitOf(bench.app, prepare.prepareId);
    fake.taskStatus = 'done';
    const saving = await jobsOf(bench.app);
    assert.equal(saving.jobs[0].stage, 'saving');
    assert.equal(saving.takes.length, 0); // 原片归档前绝不出现待选用候选
    const ready = await jobsOf(bench.app);
    assert.equal(ready.jobs[0].stage, 'ready');
    const take = ready.takes[0];
    assert.equal(take.file, `takes/${take.id}.mp4`);

    // Studio goes away: archive copy and playback live in the project, not in Studio
    await fake.close();
    closed = true;
    const after = await jobsOf(bench.app);
    assert.equal(after.jobs.find((j) => j.id === sub.job.id)?.stage, 'ready');
    assert.equal(after.takes.length, 1);
    assert.equal(after.takes[0].id, take.id);
    const poster = (await bench.app.handle('media.prepare', { takeId: take.id, kinds: ['poster'] })) as {
      ok: true;
      preview: { takeId?: string; poster?: { ok: boolean } };
    };
    assert.equal(poster.preview.takeId, take.id);
    assert.equal(poster.preview.poster?.ok, true);
    const grant = (await bench.app.handle('media.grant', { takeId: take.id, variant: 'original' })) as { ok: true; token: string };
    const resolved = bench.app.resolveMediaToken(grant.token);
    assert.ok(!('code' in resolved));
    if (!('code' in resolved)) {
      assert.equal(resolved.kind, 'take');
      assert.equal(resolved.file.absolute, join(bench.projectDir, take.file));
      assert.equal(readFileSync(resolved.file.absolute).length, MP4_BYTES.length);
    }
  } finally {
    if (!closed) await fake.close();
  }
});

test('Round 14: select_take is validated against this shot archived take + file; undo/reopen keeps V1 and V2 stays', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const v1 = await archiveNextTake(bench, fake, { taskId: 'task_v1', seed: 111 });
    assert.equal(v1.take.shotId, bench.shotWithFrame);
    let loaded = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.shots[bench.shotWithFrame].selectedTakeId, undefined, 'archiving never auto-selects');

    // invalid selections are rejected before writing anything
    const revBefore = loaded.project.revision;
    await assert.rejects(
      () => bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotNoFrame, takeId: v1.take.id }] }),
      (e: { code?: string; message?: string }) => e.code === 'params' && /不属于当前镜头/.test(e.message ?? ''),
    );
    await assert.rejects(
      () => bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: 'tk_missing01' }] }),
      (e: { code?: string; message?: string }) => e.code === 'params' && /找不到候选/.test(e.message ?? ''),
    );
    loaded = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.revision, revBefore, 'rejected selections write nothing');

    // select V1 through the project op; selecting never calls Studio / submits
    const callsBefore = fake.generateCalls;
    const selected = (await bench.app.handle('project.commit', {
      ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: v1.take.id }],
      expectedRevision: revBefore,
    })) as { ok: true; project: Project };
    assert.equal(selected.project.shots[bench.shotWithFrame].selectedTakeId, v1.take.id);
    assert.equal(fake.generateCalls, callsBefore, 'selecting never submits');
    assert.equal(readFileSync(bench.projectFile, 'utf8').includes(v1.take.id), true, 'selection is saved in project.json');

    // V2 archives after V1 is selected: V1 stays selected, V2 is only a new candidate
    const v2 = await archiveNextTake(bench, fake, { taskId: 'task_v2', seed: 222, prompt: '第二版镜头文案，和第一版不同' });
    let snap = await jobsOf(bench.app);
    assert.equal(snap.takes.length, 2);
    assert.equal(snap.jobs.filter((j) => j.stage === 'ready').length, 2);
    loaded = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.shots[bench.shotWithFrame].selectedTakeId, v1.take.id, 'V2 does not steal selection');
    assert.equal(v2.take.input.prompt, '第二版镜头文案，和第一版不同');
    const v1Now = snap.takes.find((t) => t.id === v1.take.id)!;
    assert.equal(v1Now.inputStale, true);
    assert.ok(v1Now.inputDiff.some((d) => d.field === 'prompt'));

    // select V2, then undo the selection (whole-project replace) -> V1 restored; files stay
    const withV2 = (await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: v2.take.id }] })) as { ok: true; project: Project };
    assert.equal(withV2.project.shots[bench.shotWithFrame].selectedTakeId, v2.take.id);
    const undone = (await bench.app.handle('project.replace', { project: structuredClone(selected.project) })) as { ok: true; project: Project };
    assert.equal(undone.project.shots[bench.shotWithFrame].selectedTakeId, v1.take.id, 'undo restores V1');
    assert.ok(existsSync(join(bench.projectDir, v1.take.file)));
    assert.ok(existsSync(join(bench.projectDir, v2.take.file)));
    const reopened = (await bench.app.handle('projects.open', { path: bench.projectFile })) as { ok: true; project: Project };
    assert.equal(reopened.project.shots[bench.shotWithFrame].selectedTakeId, v1.take.id);
    snap = await jobsOf(bench.app);
    assert.deepEqual(snap.takes.map((t) => t.id).sort(), [v1.take.id, v2.take.id].sort());
    assert.equal(fake.generateCalls, 2, 'undo/reopen/selection never re-submit');

    // unselect via op; the original file stays
    const cleared = (await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: null }] })) as { ok: true; project: Project };
    assert.equal(cleared.project.shots[bench.shotWithFrame].selectedTakeId, undefined);
    assert.ok(existsSync(join(bench.projectDir, v1.take.file)), 'unselecting keeps the original file');

    // broken reference: moving the original away marks available=false and selection refuses
    const v1Abs = join(bench.projectDir, v1.take.file);
    const v1Away = `${v1Abs}.away`;
    renameSync(v1Abs, v1Away);
    try {
      snap = await jobsOf(bench.app);
      assert.equal(snap.takes.find((t) => t.id === v1.take.id)?.available, false);
      await assert.rejects(
        () => bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: v1.take.id }] }),
        (e: { code?: string; message?: string }) => e.code === 'params' && /原片文件已不在工程目录里/.test(e.message ?? ''),
      );
    } finally {
      renameSync(v1Away, v1Abs);
    }

    // deleting an asset frozen as a take's first frame is refused before trashing
    await assert.rejects(
      () => bench.app.handle('assets.remove', { id: bench.frameAsset.id }),
      (e: { code?: string; message?: string }) => e.code === 'params' && /删除前检查文件引用未通过/.test(e.message ?? ''),
    );
    assert.ok(existsSync(join(bench.projectDir, bench.frameAsset.file)), 'first-frame file stays after refused delete');

    // deleting a shot keeps its archived originals; takes become orphan candidates, not deleted files
    await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: v2.take.id }] });
    const deleted = (await bench.app.handle('project.commit', { ops: [{ op: 'remove_shot', id: bench.shotWithFrame }] })) as { ok: true; project: Project };
    assert.equal(deleted.project.shots[bench.shotWithFrame], undefined);
    assert.ok(existsSync(join(bench.projectDir, v1.take.file)) && existsSync(join(bench.projectDir, v2.take.file)), 'shot deletion removes no files');
    const afterDelete = await jobsOf(bench.app);
    assert.equal(afterDelete.takes.length, 2);
    assert.ok(afterDelete.takes.every((t) => t.orphan), 'takes are kept as orphans to claim');
  } finally {
    await fake.close();
  }
});

test('Round 14: reuse V1 params creates V2 with identical input; old snapshot restores without resubmitting or deleting files', async () => {
  const fake = await fakeRenderStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const v1 = await archiveNextTake(bench, fake, { taskId: 'task_r1', seed: 1001 });
    await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: v1.take.id }] });
    const genBefore = fake.generateCalls;
    const v1Abs = join(bench.projectDir, v1.take.file);
    const v1Bytes = readFileSync(v1Abs);

    // edit the shot, then reuse V1's frozen params: review shows the diff but the order uses V1's prompt
    const edited = (await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { prompt: '编辑后的当前文案' } }] })) as { ok: true; project: Project };
    assert.equal(edited.project.shots[bench.shotWithFrame].prompt, '编辑后的当前文案');
    const v2 = await archiveNextTake(bench, fake, { taskId: 'task_r2', seed: 2002, reuseTakeId: v1.take.id });
    assert.equal(v2.prepare.reuseTakeId, v1.take.id);
    assert.equal(v2.prepare.input.prompt, v1.take.input.prompt, 'reused prompt is V1 frozen prompt, not current shot');
    assert.ok(v2.prepare.reuseDiff.some((d) => d.field === 'prompt'), 'review shows V1 vs current shot diff');
    const gen = fake.generateBodies.at(-1)!;
    assert.equal(gen.prompt, v1.take.input.prompt);
    assert.equal(gen.checkpoint, v1.take.input.model?.checkpoint);
    assert.equal(gen.lora, v1.take.input.model?.lora);
    assert.equal(gen.size, v1.take.input.model?.size);
    assert.equal(v2.take.input.prompt, v1.take.input.prompt);
    assert.equal(v2.take.seed, 2002);
    assert.equal(fake.generateCalls, genBefore + 1);
    let snap = await jobsOf(bench.app);
    assert.equal(snap.takes.length, 2);
    const loaded = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.shots[bench.shotWithFrame].selectedTakeId, v1.take.id, 'new V2 stays a candidate only');
    assert.deepEqual(diffRenderInputsBetween(v1.take.input, v2.take.input), [], 'reused params are identical to V1');

    // reuse refusals: missing take, and a first-frame image whose content changed after V1
    await assert.rejects(
      () => bench.app.handle('render.prepare', { shotId: bench.shotWithFrame, reuseTakeId: 'tk_missing99' }),
      (e: { code?: string; message?: string }) => e.code === 'not_found' && /找不到要复用的候选/.test(e.message ?? ''),
    );
    const frameAbs = join(bench.projectDir, bench.frameAsset.file);
    const frameBytes = readFileSync(frameAbs);
    writeFileSync(frameAbs, Buffer.concat([frameBytes, Buffer.from([0])]));
    try {
      await assert.rejects(
        () => bench.app.handle('render.prepare', { shotId: bench.shotWithFrame, reuseTakeId: v1.take.id }),
        (e: { code?: string; message?: string }) => e.code === 'not_ready' && /首帧图片内容后来变过/.test(e.message ?? ''),
      );
    } finally {
      writeFileSync(frameAbs, frameBytes);
    }

    // snapshot while V1 is selected (V2 exists) carries the take ledger; select V2, restore old snapshot
    const snapInfo = (await bench.app.handle('snapshot.create', { note: 'V1 selected' })) as { ok: true; snapshot: { id: string } };
    const snapshotFile = join(bench.projectDir, 'snapshots', `${snapInfo.snapshot.id}.json`);
    const snapshotJson = JSON.parse(readFileSync(snapshotFile, 'utf8'));
    assert.equal(snapshotJson.project.shots[bench.shotWithFrame].selectedTakeId, v1.take.id);
    assert.equal(Array.isArray(snapshotJson.takes), true, 'snapshot carries the take ledger copy');
    await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: v2.take.id }] });
    let now = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(now.project.shots[bench.shotWithFrame].selectedTakeId, v2.take.id);
    const jobCount = (await jobsOf(bench.app)).jobs.length;
    const genCalls = fake.generateCalls;
    const restored = (await bench.app.handle('snapshot.restore', { id: snapInfo.snapshot.id })) as { ok: true; project: Project };
    assert.equal(restored.project.shots[bench.shotWithFrame].selectedTakeId, v1.take.id, 'old snapshot restores V1 selection');
    assert.ok(existsSync(v1Abs) && existsSync(join(bench.projectDir, v2.take.file)));
    assert.deepEqual(readFileSync(v1Abs), v1Bytes);
    assert.equal(fake.generateCalls, genCalls, 'snapshot restore never submits');
    assert.equal((await jobsOf(bench.app)).jobs.length, jobCount);
    assert.equal((await jobsOf(bench.app)).takes.length, 2, 'snapshot restore deletes no candidates');

    // an old Round-13-style snapshot (no selectedTakeId, no takes copy) still restores cleanly
    const oldProject = structuredClone(loaded.project);
    for (const s of Object.values(oldProject.shots)) delete s.selectedTakeId;
    oldProject.title = '旧快照标题';
    const oldFile = join(bench.projectDir, 'snapshots', 'old-r13-snapshot.json');
    writeFileSync(oldFile, JSON.stringify({ savedAt: new Date().toISOString(), note: 'old', revision: 1, project: oldProject }));
    const restoredOld = (await bench.app.handle('snapshot.restore', { id: 'old-r13-snapshot' })) as { ok: true; project: Project };
    assert.equal(restoredOld.project.title, '旧快照标题');
    assert.equal(restoredOld.project.shots[bench.shotWithFrame].selectedTakeId, undefined);
    assert.ok(existsSync(v1Abs) && existsSync(join(bench.projectDir, v2.take.file)), 'old snapshot keeps files');
    assert.equal(fake.generateCalls, genCalls);

    // a snapshot whose selected original is gone is refused without changing the current project
    const brokenProject = structuredClone(restoredOld.project);
    brokenProject.shots[bench.shotWithFrame].selectedTakeId = v1.take.id;
    const brokenFile = join(bench.projectDir, 'snapshots', 'broken-selection.json');
    writeFileSync(brokenFile, JSON.stringify({ savedAt: new Date().toISOString(), note: 'broken', revision: 1, project: brokenProject }));
    const currentBefore = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
    renameSync(v1Abs, `${v1Abs}.away`);
    try {
      await assert.rejects(
        () => bench.app.handle('snapshot.restore', { id: 'broken-selection' }),
        (e: { code?: string; message?: string }) => e.code === 'params' && /恢复前检查文件引用未通过/.test(e.message ?? ''),
      );
      const after = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
      assert.equal(after.project.revision, currentBefore.project.revision, 'refused restore changes nothing');
    } finally {
      renameSync(`${v1Abs}.away`, v1Abs);
    }

    // snapshot.create also checks references before saving: select V2, move its file away, try to snapshot
    await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotWithFrame, takeId: v2.take.id }] });
    const v2Abs = join(bench.projectDir, v2.take.file);
    renameSync(v2Abs, `${v2Abs}.away`);
    try {
      await assert.rejects(
        () => bench.app.handle('snapshot.create', { note: 'bad' }),
        (e: { code?: string; message?: string }) => e.code === 'params' && /快照前检查文件引用未通过/.test(e.message ?? ''),
      );
    } finally {
      renameSync(`${v2Abs}.away`, v2Abs);
    }
  } finally {
    await fake.close();
  }
});
