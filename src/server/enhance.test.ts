import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StoryDeskApp } from './api';
import { loadRenderTakes, takesUsingAsset } from './render';
import { normalizeProject } from './store';
import { MOCK_VIDEO_BASE64 } from '../ui/dev/mockMedia';
import type { EnhancePrepareView, RenderJobView, RenderJobsResult, RenderPrepareView, RenderTakeView } from '../core/render';
import type { Asset, Project } from '../core/types';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4_BYTES = Buffer.from(MOCK_VIDEO_BASE64, 'base64');
const FORBIDDEN = ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'secret-command-line', 'C:\\\\fake', 'raw effective echo'];
const VIDEO_IDS = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'];
const CATALOG = [
  { id: 'qwen3vl_int4', name: 'Qwen3-VL INT4', category: 'text_encoders', filename: 'qwen3vl_32b_minimax_h3_int4.safetensors', size_gb: 14.73, group: 'core', precision: 'int4', role: 'text_encoder' },
  { id: 'video_vae_int8', name: 'Video VAE INT8', category: 'vae', filename: 'minimax_h3_video_vae_int8_convrot.safetensors', size_gb: 2.4, group: 'core' },
  { id: 'audio_vae_fp32', name: 'Audio VAE FP32', category: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', size_gb: 0.5, group: 'core' },
  { id: 'image_vae_2d', name: 'Image VAE 2D', category: 'vae', filename: 'ostris_h3_image_vae_fp16.safetensors', size_gb: 1.11, group: 'core' },
  { id: 'dit_fl2va_int4', name: 'FL2VA INT4', category: 'diffusion_models', filename: 'minimax-h3-fl2va-int4.safetensors', size_gb: 11.78, group: 'dit_int4', precision: 'int4', role: 'fl2va' },
  { id: 'lora_lightx2v_fl2va_8step', name: 'LightX2V LoRA', category: 'loras', filename: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', size_gb: 1.96, group: 'lora' },
];

interface FakeTask {
  id: string;
  kind: 'video' | 'upscale';
  status: 'queued' | 'running' | 'done' | 'failed';
  seed: number;
  error: string;
}

interface FakeEnhanceStudio {
  baseUrl: string;
  uploadPaths: string[];
  previewBodies: { task: string; params: Record<string, unknown> }[];
  videoBodies: Record<string, unknown>[];
  upscaleBodies: Record<string, unknown>[];
  tasks: Map<string, FakeTask>;
  nextId: number;
  failUpscaleGenerate: boolean;
  failVideoGenerate: boolean;
  upscalePreviewNotReady: boolean;
  close(): Promise<void>;
}

async function fakeEnhanceStudio(): Promise<FakeEnhanceStudio> {
  const fake: FakeEnhanceStudio = {
    baseUrl: '',
    uploadPaths: [],
    previewBodies: [],
    videoBodies: [],
    upscaleBodies: [],
    tasks: new Map(),
    nextId: 0,
    failUpscaleGenerate: false,
    failVideoGenerate: false,
    upscalePreviewNotReady: false,
    close: async () => {},
  };
  const statusBody = () => ({
    version: '0.5.0',
    config: { models_dir: 'C:\\fake\\models', model_download_source: 'auto', extra_models_dirs: [], llm_api_key: 'sk-secret-must-not-leak', mcp_lan_token: 'lan-secret-must-not-leak' },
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
  const newTask = (kind: 'video' | 'upscale'): FakeTask => {
    const id = `task_f_${String(++fake.nextId).padStart(3, '0')}`;
    const task: FakeTask = { id, kind, status: 'queued', seed: 500000 + fake.nextId, error: '' };
    fake.tasks.set(id, task);
    return task;
  };
  const taskBody = (task: FakeTask) => {
    const done = task.status === 'done';
    const folder = task.kind === 'upscale' ? 'upscales' : 'videos';
    return {
      ok: true,
      task: {
        id: task.id,
        kind: task.kind,
        status: task.status,
        seed: task.seed,
        prompt: String(fake.videoBodies.at(-1)?.prompt ?? ''),
        error: task.status === 'failed' ? task.error || '生成失败（模拟）' : '',
        result_url: done ? `/outputs/${folder}/${task.id}.mp4` : '',
        output_rel: done ? `${task.id}.mp4` : '',
        output_name: done ? `${task.id}.mp4` : '',
        output_path: done ? `C:\\fake\\studio\\outputs\\${folder}\\${task.id}.mp4` : '',
      },
    };
  };

  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const method = req.method ?? '';
    if (method === 'GET' && url === '/api/status') return send(res, 200, statusBody());
    if (method === 'GET' && url === '/api/queue') {
      return send(res, 200, { paused: false, system_busy: false, active: null, pending: [], pending_count: 0, total_queued: 0, history_count: 0 });
    }
    if (method === 'POST' && url === '/api/upload') {
      const raw = await readRaw(req);
      const text = raw.toString('latin1');
      const fn = /filename="([^"]*)"/.exec(text)?.[1] ?? 'upload.bin';
      const p = `C:\\fake\\studio\\uploads\\upload_${fake.uploadPaths.length + 1}_${fn.replace(/[^A-Za-z0-9._-]/g, '_')}`;
      fake.uploadPaths.push(p);
      return send(res, 200, { ok: true, path: p, filename: `upload_${fake.uploadPaths.length}`, media_type: 'video' });
    }
    if (method === 'POST' && url === '/api/preview-cmd') {
      const raw = await readRaw(req);
      const body = JSON.parse(raw.toString('utf8') || '{}') as { task?: string; params?: Record<string, unknown> };
      const task = String(body.task ?? 'video');
      const params = body.params ?? {};
      fake.previewBodies.push({ task, params });
      const notReady = task === 'upscale' && fake.upscalePreviewNotReady;
      return send(res, 200, {
        ok: true,
        cmd_display: 'tela.exe --secret-command-line-should-not-leak',
        effective: task === 'upscale'
          ? { upscaler: String(params.upscaler ?? 'relayvsr-x2'), scale: Number(params.scale ?? 2), gpu_device: 0 }
          : { checkpoint: 'minimax-h3-fl2va-int4.safetensors', lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', size: '1312x736', frames: 141, gpu_device: 0 },
        vram_plan: { level: 'ok', summary: 'ok', vram_total_gb: 12, vram_free_gb: 10.4, safe_budget_gb: 9.6, stream_floor_tight: false, commit_tight: false },
        conflicts: notReady ? [{ id: 'upscaler_ckpt_missing', severity: 'error', message: '未检测到 RelayVSR ×2 超分模型权重（模拟）' }] : [],
        model_conflicts: [],
        readiness: notReady ? { ready: false, reasons: ['未检测到 RelayVSR ×2 超分模型权重（模拟）'] } : { ready: true, reasons: [] },
      });
    }
    if (method === 'POST' && url === '/api/generate/video') {
      const raw = await readRaw(req);
      const params = JSON.parse(raw.toString('utf8') || '{}') as Record<string, unknown>;
      fake.videoBodies.push(params);
      if (fake.failVideoGenerate) return send(res, 400, { detail: '模拟配音失败：C:\\fake\\models\\secret-command-line sk-secret-must-not-leak' });
      if (!params.prompt || !String(params.prompt).trim()) return send(res, 400, { detail: '缺少提示词' });
      if (String(params.video_submode) === 'dub') {
        if (!params.dub_video || !fake.uploadPaths.includes(String(params.dub_video))) return send(res, 400, { detail: '待配音原视频不存在' });
        if (String(params.audio_mode) !== 'generate') return send(res, 400, { detail: '配音需要生成新音轨' });
      } else if (!params.first_frame || !fake.uploadPaths.includes(String(params.first_frame))) {
        return send(res, 400, { detail: '首帧文件不存在（请先上传）' });
      }
      if (Number(params.batch_count) !== 1) return send(res, 400, { detail: '只接受 batch_count=1' });
      const task = newTask('video');
      return send(res, 200, { ok: true, queued: 1, tasks: [{ id: task.id, kind: 'video', status: task.status, seed: task.seed }] });
    }
    if (method === 'POST' && url === '/api/generate/upscale') {
      const raw = await readRaw(req);
      const params = JSON.parse(raw.toString('utf8') || '{}') as Record<string, unknown>;
      fake.upscaleBodies.push(params);
      if (fake.failUpscaleGenerate) return send(res, 400, { detail: '模拟放大失败：C:\\fake\\models\\secret-command-line sk-secret-must-not-leak' });
      if (!params.input_path || !fake.uploadPaths.includes(String(params.input_path))) return send(res, 400, { detail: '输入文件不存在' });
      if (Number(params.batch_count ?? 1) !== 1) return send(res, 400, { detail: '只接受 batch_count=1' });
      const task = newTask('upscale');
      return send(res, 200, { ok: true, queued: 1, tasks: [{ id: task.id, kind: 'upscale', status: task.status, seed: task.seed }] });
    }
    if (method === 'GET' && url.startsWith('/api/history/')) {
      const id = decodeURIComponent(url.slice('/api/history/'.length));
      const task = fake.tasks.get(id);
      if (!task) return send(res, 404, { detail: '找不到指定任务记录' });
      return send(res, 200, taskBody(task));
    }
    if (method === 'GET' && (url.startsWith('/outputs/videos/') || url.startsWith('/outputs/upscales/'))) {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': MP4_BYTES.length });
      res.end(MP4_BYTES);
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
  projectDir: string;
  projectFile: string;
  shotId: string;
  shotNoFrame: string;
  frameAsset: Asset;
}

async function makeBench(studioUrl: string): Promise<Bench> {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-enhance-'));
  const deps = {
    studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }),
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
  const shotId = scene.shots[0];
  const shotNoFrame = scene.shots[1];
  const png = join(dir, 'frame.png');
  writeFileSync(png, PNG_1X1);
  const imported = (await app.handle('assets.importPaths', { paths: [png] })) as { ok: true; assets: Asset[] };
  const frameAsset = imported.assets[0];
  await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { firstFrame: frameAsset.id } }] });
  return { app, dataDir: dir, projectDir: dirname(loaded.path), projectFile: loaded.path, shotId, shotNoFrame, frameAsset };
}

const jobsOf = async (app: StoryDeskApp): Promise<RenderJobsResult> => {
  const res = (await app.handle('render.jobs', {})) as { ok: true } & RenderJobsResult;
  assert.equal(res.ok, true);
  return { jobs: res.jobs, takes: res.takes };
};

/** Produce one ordinary (non-derived) archived take V1 and select it. */
async function seedSelectedTake(bench: Bench, fake: FakeEnhanceStudio): Promise<RenderTakeView> {
  const prep = (await bench.app.handle('render.prepare', { shotId: bench.shotId })) as { ok: true; prepare: RenderPrepareView };
  const sub = (await bench.app.handle('render.submit', { prepareId: prep.prepare.prepareId })) as { ok: true; job: RenderJobView };
  const task = fake.tasks.get(sub.job.taskId!)!;
  task.status = 'done';
  await jobsOf(bench.app); // saving
  const ready = await jobsOf(bench.app);
  const take = ready.takes.find((t) => t.jobId === sub.job.id)!;
  assert.ok(take);
  await bench.app.handle('project.commit', { ops: [{ op: 'select_take', id: bench.shotId, takeId: take.id }] });
  const project = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
  assert.equal(project.project.shots[bench.shotId].selectedTakeId, take.id);
  return take;
}

const prepareEnhance = async (app: StoryDeskApp, params: Record<string, unknown>): Promise<EnhancePrepareView> => {
  const res = (await app.handle('enhance.prepare', params)) as { ok: true; prepare: EnhancePrepareView };
  assert.equal(res.ok, true);
  return res.prepare;
};

const submitEnhance = async (app: StoryDeskApp, prepareId: string): Promise<{ job: RenderJobView; takes: RenderTakeView[] }> => {
  const res = (await app.handle('enhance.submit', { prepareId })) as { ok: true; job: RenderJobView; takes: RenderTakeView[] };
  assert.equal(res.ok, true);
  return res;
};

test('enhance dub: read-only prepare → frozen dub params → derived take, original + selection untouched, idempotent submit', async () => {
  const fake = await fakeEnhanceStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const v1 = await seedSelectedTake(bench, fake);
    const projectBefore = JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project;
    const rawBefore = readFileSync(bench.projectFile, 'utf8');

    // validation: empty prompt and unknown kind never reach Studio
    await assert.rejects(() => bench.app.handle('enhance.prepare', { shotId: bench.shotId, takeId: v1.id, kind: 'dub', prompt: '   ' }), /配音文案/);
    await assert.rejects(() => bench.app.handle('enhance.prepare', { shotId: bench.shotId, takeId: v1.id, kind: 'boom' }), /处理方式无效/);
    await assert.rejects(() => bench.app.handle('enhance.prepare', { shotId: bench.shotNoFrame, takeId: v1.id, kind: 'dub', prompt: 'x' }), /只能处理当前镜头/);

    const uploadsBefore = fake.uploadPaths.length;
    const videosBefore = fake.videoBodies.length;
    const prep = await prepareEnhance(bench.app, { shotId: bench.shotId, takeId: v1.id, kind: 'dub', prompt: '雨终于停了，我们该回去了。' });
    assert.equal(prep.kind, 'dub');
    assert.equal(prep.kindLabel, '配音');
    assert.equal(prep.sourceTakeId, v1.id);
    assert.equal(prep.sourceVersion, 1);
    assert.equal(prep.label, '给 V1 配音');
    assert.equal(prep.prompt, '雨终于停了，我们该回去了。');
    assert.equal(prep.ready, true);
    assert.equal(fake.uploadPaths.length, uploadsBefore, 'prepare is read-only (no upload)');
    assert.equal(fake.videoBodies.length, videosBefore, 'prepare never orders');
    const prepPreview = fake.previewBodies.at(-1)!;
    assert.equal(prepPreview.task, 'video');
    assert.equal(prepPreview.params.video_submode, 'dub');
    assert.equal(prepPreview.params.dub_video, '<source_video>');
    assert.equal(prepPreview.params.audio_mode, 'generate');
    const prepJson = JSON.stringify(prep);
    for (const bad of FORBIDDEN) assert.equal(prepJson.includes(bad), false, `prepare leaked ${bad}`);
    assert.equal(prepJson.includes('sha256'), false);

    const sub = await submitEnhance(bench.app, prep.prepareId);
    assert.equal(fake.uploadPaths.length, uploadsBefore + 1, 'submit uploads the source take once');
    assert.equal(fake.videoBodies.length, videosBefore + 1);
    const body = fake.videoBodies.at(-1)!;
    assert.equal(body.video_submode, 'dub');
    assert.equal(body.dub_video, fake.uploadPaths.at(-1));
    assert.equal(body.prompt, '雨终于停了，我们该回去了。');
    assert.equal(body.audio_mode, 'generate');
    assert.equal(body.batch_count, 1);
    assert.equal(body.seed, -1);
    assert.deepEqual(fake.previewBodies.at(-1)?.params, body, 'preview and order use the exact same params');
    assert.equal(sub.job.stage, 'queued');
    assert.equal(sub.job.derive?.kind, 'dub');
    assert.equal(sub.job.derive?.sourceTakeId, v1.id);
    const jobJson = JSON.stringify(sub.job);
    for (const bad of FORBIDDEN) assert.equal(jobJson.includes(bad), false, `job leaked ${bad}`);

    // double submit (same prepareId) returns the same job and never orders twice
    const subAgain = await submitEnhance(bench.app, prep.prepareId);
    assert.equal(subAgain.job.id, sub.job.id);
    assert.equal(fake.videoBodies.length, videosBefore + 1);

    // finish the Studio task → saving → ready; a derived candidate appears, V1 still exists & selected
    const task = fake.tasks.get(sub.job.taskId!)!;
    task.status = 'done';
    const saving = await jobsOf(bench.app);
    assert.equal(saving.jobs.find((j) => j.id === sub.job.id)?.stage, 'saving');
    const ready = await jobsOf(bench.app);
    const job = ready.jobs.find((j) => j.id === sub.job.id)!;
    assert.equal(job.stage, 'ready');
    const derived = ready.takes.find((t) => t.jobId === sub.job.id)!;
    assert.ok(derived);
    assert.equal(derived.shotId, bench.shotId);
    assert.equal(derived.derive?.kind, 'dub');
    assert.equal(derived.derive?.sourceTakeId, v1.id);
    assert.equal(derived.derive?.sourceVersion, 1);
    assert.equal(derived.derive?.label, '给 V1 配音');
    assert.equal(derived.derive?.summary, '无损配音 · 画面沿用原片');
    assert.equal(derived.modelLabel, '无损配音');
    assert.equal(derived.available, true);
    assert.equal(derived.inputStale, false);
    assert.ok(existsSync(join(bench.projectDir, derived.file)));
    const original = ready.takes.find((t) => t.id === v1.id)!;
    assert.equal(original.available, true);
    assert.equal(original.derive, undefined);

    // project.json is untouched: same revision, same selected take (no auto replace)
    const after = JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project;
    assert.equal(after.revision, projectBefore.revision);
    assert.equal(after.shots[bench.shotId].selectedTakeId, v1.id);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), rawBefore);

    // derived take's inherited input clone does not pin source assets (deleting frames is guarded by V1 only)
    const stored = loadRenderTakes(bench.projectDir);
    const onlyDerived = stored.filter((t) => t.derive);
    assert.equal(takesUsingAsset(onlyDerived, bench.frameAsset.id).length, 0);
    assert.equal(takesUsingAsset(stored, bench.frameAsset.id).length, 1);

    // reuse of an enhanced candidate for a fresh generation is rejected
    await assert.rejects(
      () => bench.app.handle('render.prepare', { shotId: bench.shotId, reuseTakeId: derived.id }),
      /增强候选/,
    );
  } finally {
    await fake.close();
  }
});

test('enhance upscale: separate upscale endpoint, preset frozen, failed order keeps original and creates no take', async () => {
  const fake = await fakeEnhanceStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const v1 = await seedSelectedTake(bench, fake);
    const rawBefore = readFileSync(bench.projectFile, 'utf8');

    await assert.rejects(() => bench.app.handle('enhance.prepare', { shotId: bench.shotId, takeId: v1.id, kind: 'upscale', upscaler: 'nope' }), /请选择放大方式/);

    // prepare reflects Studio readiness reasons (e.g. missing upscaler bundle) and blocks submit
    fake.upscalePreviewNotReady = true;
    const notReady = await prepareEnhance(bench.app, { shotId: bench.shotId, takeId: v1.id, kind: 'upscale', upscaler: 'relayvsr-x2' });
    assert.equal(notReady.ready, false);
    assert.match(notReady.reasons.join(' '), /未检测到 RelayVSR/);
    await assert.rejects(() => bench.app.handle('enhance.submit', { prepareId: notReady.prepareId }), /还不能开始/);
    assert.equal(fake.upscaleBodies.length, 0);
    fake.upscalePreviewNotReady = false;

    const prep = await prepareEnhance(bench.app, { shotId: bench.shotId, takeId: v1.id, kind: 'upscale', upscaler: 'seedvr2-3b' });
    assert.equal(prep.kind, 'upscale');
    assert.equal(prep.kindLabel, '放大');
    assert.equal(prep.upscaler, 'seedvr2-3b');
    assert.equal(prep.scale, 2);
    assert.equal(prep.upscalerLabel, 'SeedVR2 3B');
    assert.equal(prep.label, '放大 V1 · SeedVR2 3B');
    assert.equal(prep.summary, '放大 2× · SeedVR2 3B');
    assert.equal(prep.ready, true);
    assert.equal(fake.upscaleBodies.length, 0, 'prepare never orders');
    assert.equal(fake.previewBodies.at(-1)?.task, 'upscale');
    assert.equal(fake.previewBodies.at(-1)?.params.upscaler, 'seedvr2-3b');

    // first attempt: Studio rejects the order → job failed, no take, original still there
    fake.failUpscaleGenerate = true;
    const failedRes = (await bench.app.handle('enhance.submit', { prepareId: prep.prepareId })) as { ok: true; job: RenderJobView; takes: RenderTakeView[] };
    const failedJob = failedRes.job;
    assert.equal(failedJob.stage, 'failed');
    assert.match(failedJob.error ?? '', /Studio 拒绝了这次提交|模拟放大失败/);
    assert.equal(failedJob.error?.includes('sk-secret'), false);
    assert.equal(failedRes.takes.some((t) => t.derive), false);
    assert.equal(failedRes.takes.find((t) => t.id === v1.id)?.available, true);
    assert.equal(fake.upscaleBodies.length, 1);
    const body0 = fake.upscaleBodies[0];
    assert.equal(body0.upscaler, 'seedvr2-3b');
    assert.equal(body0.scale, 2);
    assert.equal(body0.quant, 'int8');
    assert.equal(body0.batch_count, 1);
    assert.equal(body0.seed, -1);
    assert.equal(body0.input_path, fake.uploadPaths.at(-1));

    // a fresh prepare + successful order hits /api/generate/upscale and archives a derived candidate
    const prep2 = await prepareEnhance(bench.app, { shotId: bench.shotId, takeId: v1.id, kind: 'upscale', upscaler: 'seedvr2-3b' });
    fake.failUpscaleGenerate = false;
    const sub = await submitEnhance(bench.app, prep2.prepareId);
    assert.equal(sub.job.stage, 'queued');
    assert.equal(sub.job.derive?.kind, 'upscale');
    assert.equal(sub.job.derive?.upscaler, 'seedvr2-3b');
    assert.equal(sub.job.derive?.scale, 2);
    assert.equal(fake.upscaleBodies.length, 2);
    assert.equal(fake.videoBodies.length, 1, 'upscale never goes through /api/generate/video (only the base take did)');
    const task = fake.tasks.get(sub.job.taskId!)!;
    assert.equal(task.kind, 'upscale');
    task.status = 'done';
    await jobsOf(bench.app);
    const ready = await jobsOf(bench.app);
    const derived = ready.takes.find((t) => t.jobId === sub.job.id)!;
    assert.ok(derived);
    assert.equal(derived.derive?.kind, 'upscale');
    assert.equal(derived.derive?.label, '放大 V1 · SeedVR2 3B');
    assert.equal(derived.derive?.summary, '放大 2× · SeedVR2 3B');
    assert.equal(derived.modelLabel, '放大 2× · SeedVR2 3B');
    assert.equal(derived.derive?.sourceTakeId, v1.id);
    assert.ok(existsSync(join(bench.projectDir, derived.file)));
    assert.equal(ready.takes.find((t) => t.id === v1.id)?.available, true);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), rawBefore, 'enhance never writes project.json or changes selection');
  } finally {
    await fake.close();
  }
});

test('enhance: 声音模式 is per-shot, falls back to local prefs, and survives reload normalization', async () => {
  const fake = await fakeEnhanceStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    // default: follows local prefs (generate)
    const def = (await bench.app.handle('render.prepare', { shotId: bench.shotId })) as { ok: true; prepare: RenderPrepareView };
    assert.equal(def.prepare.input.audioMode, 'generate');

    // set this shot to silent (undoable project op)
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotId, patch: { audioMode: 'none' } }] });
    const silent = (await bench.app.handle('render.prepare', { shotId: bench.shotId })) as { ok: true; prepare: RenderPrepareView };
    assert.equal(silent.prepare.input.audioMode, 'none');
    assert.equal(fake.previewBodies.at(-1)?.params.audio_mode, 'none');
    // another shot without its own setting still follows the local preference
    const otherPf = (await bench.app.handle('shot.preflight', { shotId: bench.shotNoFrame })) as { ok: true; preflight: { params: { audioMode: string } } };
    assert.equal(otherPf.preflight.params.audioMode, 'generate');
    // the project file records only the per-shot creative choice
    const saved = JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project;
    assert.equal(saved.shots[bench.shotId].audioMode, 'none');

    // submit uses the frozen per-shot mode
    fake.tasks.set('task_silent', { id: 'task_silent', kind: 'video', status: 'queued', seed: 1, error: '' });
    const sub = (await bench.app.handle('render.submit', { prepareId: silent.prepare.prepareId })) as { ok: true; job: RenderJobView };
    assert.equal(sub.job.input.audioMode, 'none');
    assert.equal(fake.videoBodies.at(-1)?.audio_mode, 'none');

    // clearing the override follows the local preference again
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotId, patch: { audioMode: null } }] });
    const afterClear = JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project;
    assert.equal(afterClear.shots[bench.shotId].audioMode, undefined);
    const again = (await bench.app.handle('render.prepare', { shotId: bench.shotId })) as { ok: true; prepare: RenderPrepareView };
    assert.equal(again.prepare.input.audioMode, 'generate');

    // invalid values are ignored by the op; reload normalization keeps only valid values
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotId, patch: { audioMode: 'loud' } }] });
    const bad = JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project;
    assert.equal(bad.shots[bench.shotId].audioMode, undefined);
    const normalized = normalizeProject({ ...bad, shots: { ...bad.shots, [bench.shotId]: { ...bad.shots[bench.shotId], audioMode: 'none' } } });
    assert.equal(normalized.shots[bench.shotId].audioMode, 'none');
    const dropped = normalizeProject({ ...bad, shots: { ...bad.shots, [bench.shotId]: { ...bad.shots[bench.shotId], audioMode: 'loud' } } });
    assert.equal(dropped.shots[bench.shotId].audioMode, undefined);
  } finally {
    await fake.close();
  }
});
