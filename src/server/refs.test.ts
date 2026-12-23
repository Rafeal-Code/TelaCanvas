import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StoryDeskApp } from './api';
import { MOCK_VIDEO_BASE64 } from '../ui/dev/mockMedia';
import { h3Frames, videoSizeFor } from '../core/shotPreflight';
import type { RenderJobsResult, RenderPrepareView, RenderTakeView } from '../core/render';
import type { Asset, Project } from '../core/types';

const VIDEO_IDS = [
  'qwen3vl_int4',
  'video_vae_int8',
  'audio_vae_fp32',
  'image_vae_2d',
  'dit_fl2va_int4',
  'lora_lightx2v_fl2va_8step',
  'dit_ref2va_int4',
  'lora_pika_ref2va_6step',
];
const CATALOG = [
  { id: 'qwen3vl_int4', name: 'Qwen3-VL INT4', category: 'text_encoders', filename: 'qwen3vl_32b_minimax_h3_int4.safetensors', size_gb: 14.73, group: 'core', precision: 'int4', role: 'text_encoder' },
  { id: 'video_vae_int8', name: 'Video VAE INT8', category: 'vae', filename: 'minimax_h3_video_vae_int8_convrot.safetensors', size_gb: 2.4, group: 'core' },
  { id: 'audio_vae_fp32', name: 'Audio VAE FP32', category: 'vae', filename: 'minimax_h3_audio_vae_fp32.safetensors', size_gb: 0.5, group: 'core' },
  { id: 'image_vae_2d', name: 'Image VAE 2D', category: 'vae', filename: 'ostris_h3_image_vae_fp16.safetensors', size_gb: 1.11, group: 'core' },
  { id: 'dit_fl2va_int4', name: 'FL2VA INT4', category: 'diffusion_models', filename: 'minimax-h3-fl2va-int4.safetensors', size_gb: 11.78, group: 'dit_int4', precision: 'int4', role: 'fl2va' },
  { id: 'dit_ref2va_int4', name: 'Ref2VA INT4', category: 'diffusion_models', filename: 'minimax-h3-ref2va-int4.safetensors', size_gb: 11.77, group: 'dit_int4', precision: 'int4', role: 'ref2va' },
  { id: 'lora_lightx2v_fl2va_8step', name: 'LightX2V LoRA', category: 'loras', filename: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', size_gb: 1.96, group: 'lora' },
  { id: 'lora_pika_ref2va_6step', name: 'Pika Ref2VA LoRA', category: 'loras', filename: 'pika_h3_flex_ref2va_v1_bf16.safetensors', size_gb: 1.96, group: 'lora', role: 'ref2va' },
];
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4_BYTES = Buffer.from(MOCK_VIDEO_BASE64, 'base64');

interface FakeStudio {
  baseUrl: string;
  uploadCalls: number;
  previewCalls: number;
  generateCalls: number;
  uploadPaths: string[];
  previewBodies: Record<string, unknown>[];
  generateBodies: Record<string, unknown>[];
  taskStatus: 'queued' | 'done';
  taskId: string;
  close(): Promise<void>;
}

async function fakeMultiStudio(): Promise<FakeStudio> {
  const fake: FakeStudio = {
    baseUrl: '',
    uploadCalls: 0,
    previewCalls: 0,
    generateCalls: 0,
    uploadPaths: [],
    previewBodies: [],
    generateBodies: [],
    taskStatus: 'queued',
    taskId: 'task_multi_001',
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
  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const method = req.method ?? '';
    if (method === 'GET' && url === '/api/status') return send(res, 200, statusBody());
    if (method === 'POST' && url === '/api/upload') {
      const raw = await readRaw(req);
      fake.uploadCalls++;
      const text = raw.toString('latin1');
      const fn = /filename="([^"]*)"/.exec(text)?.[1] ?? 'ref.png';
      const p = `C:\\fake\\studio\\uploads\\upload_${fake.uploadCalls}_${fn.replace(/[^A-Za-z0-9._-]/g, '_')}`;
      fake.uploadPaths.push(p);
      return send(res, 200, { ok: true, path: p, filename: `upload_${fake.uploadCalls}`, media_type: 'image' });
    }
    if (method === 'POST' && url === '/api/preview-cmd') {
      const raw = await readRaw(req);
      const body = JSON.parse(raw.toString('utf8') || '{}') as { params?: Record<string, unknown> };
      const params = body.params ?? {};
      fake.previewCalls++;
      fake.previewBodies.push(params);
      const size = videoSizeFor(String(params.aspect ?? '16:9'), String(params.mp ?? '0.98')) ?? '1312x736';
      const frames = h3Frames(Number(params.seconds ?? 5));
      const multi = params.video_submode === 'multiref';
      return send(res, 200, {
        ok: true,
        cmd_display: 'tela.exe --secret-command-line-should-not-leak',
        effective: multi
          ? {
              checkpoint: 'minimax-h3-ref2va-int4.safetensors',
              ckpt_precision: 'int4',
              ckpt_role: 'ref2va',
              lora: 'pika_h3_flex_ref2va_v1_bf16.safetensors',
              size,
              frames,
              gpu_device: 0,
            }
          : {
              checkpoint: 'minimax-h3-fl2va-int4.safetensors',
              ckpt_precision: 'int4',
              lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
              size,
              frames,
              gpu_device: 0,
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
      if (params.video_submode === 'multiref') {
        const refs = Array.isArray(params.ref_items) ? params.ref_items.map(String) : [];
        if (!refs.length || refs.some((r) => !fake.uploadPaths.includes(r))) {
          return send(res, 400, { detail: '参考图文件不存在（请先上传）' });
        }
      } else if (!params.first_frame || !fake.uploadPaths.includes(String(params.first_frame))) {
        return send(res, 400, { detail: '首帧文件不存在（请先上传）' });
      }
      return send(res, 200, {
        ok: true,
        queued: 1,
        tasks: [{ id: fake.taskId, kind: 'video', status: 'queued', seed: 424242 }],
        queue: { active: null, pending: [] },
      });
    }
    if (method === 'GET' && url === `/api/history/${fake.taskId}`) {
      const done = fake.taskStatus === 'done';
      return send(res, 200, {
        ok: true,
        task: {
          id: fake.taskId,
          status: fake.taskStatus,
          seed: 424242,
          prompt: String(fake.generateBodies.at(-1)?.prompt ?? ''),
          error: '',
          result_url: done ? '/outputs/videos/out.mp4' : '',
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
    if (method === 'GET' && url === '/outputs/videos/out.mp4') {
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

const FORBIDDEN = ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'secret-command-line', 'C:\\\\fake'];

async function multiBench(studioUrl: string) {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-refs-'));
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
  const assets: Asset[] = [];
  for (let i = 1; i <= 10; i++) {
    const p = join(dir, `ref-${i}.png`);
    writeFileSync(p, Buffer.concat([PNG_1X1, Buffer.from(`ref-${i}`)]));
    const imported = (await app.handle('assets.importPaths', { paths: [p] })) as { ok: true; assets: Asset[] };
    assets.push(imported.assets[0]);
  }
  return { app, dir, projectFile: loaded.path, shotId, assets };
}

const prepareOf = async (app: StoryDeskApp, shotId: string, extra: Record<string, unknown> = {}): Promise<RenderPrepareView> => {
  const res = (await app.handle('render.prepare', { shotId, ...extra })) as { ok: true; prepare: RenderPrepareView };
  return res.prepare;
};
const jobsOf = async (app: StoryDeskApp): Promise<RenderJobsResult> => {
  const res = (await app.handle('render.jobs', {})) as { ok: true } & RenderJobsResult;
  return { jobs: res.jobs, takes: res.takes };
};

test('multiref: preflight order + over-limit, prepare freezes 9 refs in order, submit uploads them in order with no frames', async () => {
  const fake = await fakeMultiStudio();
  try {
    const bench = await multiBench(fake.baseUrl);
    const a = bench.assets.slice(0, 9);
    const tenth = bench.assets[9];
    const refItems = [
      { assetId: a[0].id, slot: 'character' },
      { assetId: a[1].id, slot: 'character' },
      { assetId: a[2].id, slot: 'costume' },
      { assetId: a[3].id, slot: 'costume' },
      { assetId: a[4].id, slot: 'scene' },
      { assetId: a[5].id, slot: 'scene' },
      { assetId: a[6].id, slot: 'character' },
      { assetId: a[7].id, slot: 'costume' },
      { assetId: a[8].id, slot: 'scene' },
      { assetId: tenth.id, slot: 'scene' },
    ];
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotId, patch: { renderMode: 'multiref', refItems } }] });

    const pfRes = (await bench.app.handle('shot.preflight', { shotId: bench.shotId })) as { ok: true; preflight: import('../core/shotPreflight').ShotPreflight };
    const pf = pfRes.preflight;
    assert.equal(pf.ready, true);
    assert.equal(pf.renderMode, 'multiref');
    assert.equal(pf.refsSent, 9);
    assert.deepEqual(pf.refsDropped.map((r) => r.assetId), [tenth.id]);
    const refsCheck = pf.checks.find((c) => c.id === 'refs')!;
    assert.equal(refsCheck.state, 'warn');
    assert.match(refsCheck.message, /超出 9 张上限/);
    assert.match(refsCheck.detail ?? '', /第 10 张/);
    assert.equal(pf.checks.find((c) => c.id === 'files')!.state, 'ok');
    assert.equal(pf.checks.find((c) => c.id === 'model')!.state, 'ok');
    assert.match(pf.checks.find((c) => c.id === 'model')!.message, /Ref2VA/);
    const previewBody = fake.previewBodies.at(-1)!;
    assert.equal(previewBody.video_submode, 'multiref');
    assert.equal((previewBody.ref_items as string[]).length, 9);
    assert.equal('first_frame' in previewBody, false);

    const beforeFile = readFileSync(bench.projectFile, 'utf8');
    const prepare = await prepareOf(bench.app, bench.shotId);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), beforeFile);
    assert.equal(prepare.input.renderMode, 'multiref');
    assert.equal(prepare.input.firstFrame, null);
    assert.equal(prepare.input.refs?.length, 9);
    assert.deepEqual(
      prepare.input.refs?.map((r) => [r.assetId, r.slot]),
      [
        [a[0].id, 'character'],
        [a[1].id, 'character'],
        [a[6].id, 'character'],
        [a[2].id, 'costume'],
        [a[3].id, 'costume'],
        [a[7].id, 'costume'],
        [a[4].id, 'scene'],
        [a[5].id, 'scene'],
        [a[8].id, 'scene'],
      ],
    );
    assert.match(prepare.input.model?.label ?? '', /Ref2VA/);
    const json = JSON.stringify(prepare);
    for (const bad of FORBIDDEN) assert.equal(json.includes(bad), false, `prepare leaked ${bad}`);
    assert.equal(json.includes('sha256'), false);
    assert.equal(fake.generateCalls, 0);
    assert.equal(fake.uploadCalls, 0);

    // swapping two refs makes the prepared input stale
    const swapped = [refItems[1], refItems[0], ...refItems.slice(2)];
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotId, patch: { refItems: swapped } }] });
    await assert.rejects(
      () => bench.app.handle('render.submit', { prepareId: prepare.prepareId }),
      (e: { code?: string }) => e.code === 'stale',
    );
    assert.equal(fake.generateCalls, 0);
    assert.equal(fake.uploadCalls, 0);

    // fresh prepare + submit: uploads exactly the 9 sent refs in canonical slot order (人物 → 服饰 → 场景)
    const prepare2 = await prepareOf(bench.app, bench.shotId);
    assert.deepEqual(
      prepare2.input.refs?.map((r) => r.assetId),
      [a[1].id, a[0].id, a[6].id, a[2].id, a[3].id, a[7].id, a[4].id, a[5].id, a[8].id],
    );
    const sub = (await bench.app.handle('render.submit', { prepareId: prepare2.prepareId })) as {
      ok: true;
      job: { id: string; taskId: string; stage: string };
    };
    assert.equal(sub.job.taskId, 'task_multi_001');
    assert.equal(fake.uploadCalls, 9);
    assert.equal(fake.generateCalls, 1);
    const gen = fake.generateBodies[0];
    assert.equal(gen.video_submode, 'multiref');
    assert.equal(gen.first_frame, '');
    assert.equal(gen.last_frame, '');
    assert.deepEqual(gen.ref_items, fake.uploadPaths.slice(0, 9));
    assert.deepEqual(fake.previewBodies.at(-1), gen);
    // upload order matches the canonical order's file names
    assert.match(fake.uploadPaths[0], /ref-2\.png$/);
    assert.match(fake.uploadPaths[1], /ref-1\.png$/);

    // archive
    fake.taskStatus = 'done';
    await jobsOf(bench.app); // saving
    const ready = await jobsOf(bench.app);
    const take = ready.takes.find((t) => t.jobId === sub.job.id)! as RenderTakeView;
    assert.equal(take.available, true);
    assert.equal(take.input.renderMode, 'multiref');
    assert.equal(take.input.refs?.length, 9);

    // deleting an asset used by the archived take as an ordinary reference is refused
    await assert.rejects(
      () => bench.app.handle('project.commit', { ops: [{ op: 'remove_asset', id: a[0].id }] }),
      (e: { message?: string }) => /删除前检查文件引用未通过/.test(e.message ?? '') && /参考图/.test(e.message ?? ''),
    );

    // reuse the multiref take: frozen refs/order are kept even though the shot order changed back
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotId, patch: { refItems } }] });
    const reused = await prepareOf(bench.app, bench.shotId, { reuseTakeId: take.id });
    assert.equal(reused.reuseTakeId, take.id);
    assert.deepEqual(
      reused.input.refs?.map((r) => r.assetId),
      [a[1].id, a[0].id, a[6].id, a[2].id, a[3].id, a[7].id, a[4].id, a[5].id, a[8].id],
    );
    assert.equal(reused.reuseDiff.some((d) => d.field === 'refs'), true);
  } finally {
    await fake.close();
  }
});

test('multiref: no refs blocks prepare, FL2VA mode with refs keeps exact first frame and ignores ordinary refs', async () => {
  const fake = await fakeMultiStudio();
  try {
    const bench = await multiBench(fake.baseUrl);
    await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotId, patch: { renderMode: 'multiref' } }] });
    const pf = ((await bench.app.handle('shot.preflight', { shotId: bench.shotId })) as { preflight: import('../core/shotPreflight').ShotPreflight }).preflight;
    assert.equal(pf.ready, false);
    assert.match(pf.headline, /缺参考图/);
    await assert.rejects(
      () => bench.app.handle('render.prepare', { shotId: bench.shotId }),
      (e: { code?: string }) => e.code === 'not_ready',
    );
    assert.equal(fake.generateCalls, 0);

    // FL2VA: exact first frame required; ordinary refs kept in the project but not sent
    const firstPng = join(bench.dir, 'first.png');
    writeFileSync(firstPng, Buffer.concat([PNG_1X1, Buffer.from('first-frame')]));
    const imported = (await bench.app.handle('assets.importPaths', { paths: [firstPng] })) as { ok: true; assets: Asset[] };
    await bench.app.handle('project.commit', {
      ops: [
        {
          op: 'update_shot',
          id: bench.shotId,
          patch: { firstFrame: imported.assets[0].id, renderMode: 'fl2va', refItems: [{ assetId: bench.assets[0].id, slot: 'character' }] },
        },
      ],
    });
    const prepare = await prepareOf(bench.app, bench.shotId);
    assert.equal(prepare.input.renderMode, 'fl2va');
    assert.equal(prepare.input.firstFrame?.assetId, imported.assets[0].id);
    assert.equal(prepare.input.refs, undefined);
    const sub = (await bench.app.handle('render.submit', { prepareId: prepare.prepareId })) as { ok: true };
    assert.equal(sub.ok, true);
    assert.equal(fake.uploadCalls, 1);
    const gen = fake.generateBodies[0];
    assert.equal(gen.video_submode, 'fl2va');
    assert.equal(gen.first_frame, fake.uploadPaths[0]);
    assert.equal('ref_items' in gen, false);
  } finally {
    await fake.close();
  }
});

test('multiref with a linked original: prepare freezes the absolute path + hash and submit uploads the original bytes without copying', async () => {
  const fake = await fakeMultiStudio();
  try {
    const bench = await multiBench(fake.baseUrl);
    const linkedFile = join(bench.dir, 'linked-ref.png');
    const bytes = Buffer.concat([PNG_1X1, Buffer.from('linked-original-bytes')]);
    writeFileSync(linkedFile, bytes);
    const linkedRes = (await bench.app.handle('assets.referencePaths', { paths: [linkedFile] })) as { ok: true; assets: Asset[] };
    const linked = linkedRes.assets[0];
    assert.equal(linked.linked, true);
    await bench.app.handle('project.commit', {
      ops: [
        {
          op: 'update_shot',
          id: bench.shotId,
          patch: {
            renderMode: 'multiref',
            refItems: [
              { assetId: linked.id, slot: 'character' },
              { assetId: bench.assets[0].id, slot: 'scene' },
            ],
          },
        },
      ],
    });
    const pf = ((await bench.app.handle('shot.preflight', { shotId: bench.shotId })) as { ok: true; preflight: import('../core/shotPreflight').ShotPreflight }).preflight;
    assert.equal(pf.ready, true);
    assert.equal(pf.checks.find((c) => c.id === 'files')!.state, 'ok');
    const prepare = await prepareOf(bench.app, bench.shotId);
    assert.equal(prepare.input.refs?.length, 2);
    assert.equal(prepare.input.refs![0].assetId, linked.id);
    assert.equal(prepare.input.refs![0].name, 'linked-ref.png');
    const sub = (await bench.app.handle('render.submit', { prepareId: prepare.prepareId })) as { ok: true };
    assert.equal(sub.ok, true);
    assert.equal(fake.uploadCalls, 2);
    assert.match(fake.uploadPaths[0], /linked-ref\.png$/);
    assert.match(fake.uploadPaths[1], /ref-1\.png$/);
    const gen = fake.generateBodies[0];
    assert.equal(gen.video_submode, 'multiref');
    assert.deepEqual(gen.ref_items, fake.uploadPaths);
    // no copy of the linked original landed in the project's assets folder
    const saved = JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project;
    assert.equal(saved.assets[linked.id].linked, true);
    assert.equal(existsSync(join(bench.dir, 'storydesk', 'storydesk-sample', 'assets', 'linked-ref.png')), false);
  } finally {
    await fake.close();
  }
});
