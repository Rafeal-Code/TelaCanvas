import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StoryDeskApp } from './api';
import { localPrefsPath } from './prefs';
import { sanitizeStudioPreview } from './shotPreview';
import { h3Frames, videoSizeFor } from '../core/shotPreflight';
import type { LocalPrefs, ShotPreflight } from '../core/shotPreflight';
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

interface FakePreviewCall {
  mp: string;
  seconds: number;
  aspect: string;
  audioMode: string;
  prompt: string;
  firstFrame: string;
}

interface FakeStudio {
  baseUrl: string;
  installed: Set<string>;
  /** tiers whose preview reports a tight streaming budget (suggesting a lower resolution) */
  tightMps: Set<string>;
  previewCalls: FakePreviewCall[];
  requests: { method: string; url: string }[];
  close(): Promise<void>;
}

async function fakeStudio(over: { installed?: string[]; tightMps?: string[] } = {}): Promise<FakeStudio> {
  const fake: FakeStudio = {
    baseUrl: '',
    installed: new Set(over.installed ?? VIDEO_IDS),
    tightMps: new Set(over.tightMps ?? []),
    previewCalls: [],
    requests: [],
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
      ffmpeg_version: 'ffmpeg version 9.0.2-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers',
      ffmpeg_path: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
      driver: { driver_version: '566.36', driver_ok: true },
      drives: [],
    },
    models: {
      catalog: CATALOG.map((c) => ({ ...c, installed: fake.installed.has(c.id) })),
      incompatible_dit: [],
      extra_roots_summary: [],
    },
  });
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let data = '';
      req.on('data', (chunk) => (data += chunk));
      req.on('end', () => resolve(data));
    });
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '';
    const method = req.method ?? '';
    fake.requests.push({ method, url });
    if (method === 'GET' && url === '/api/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(statusBody()));
      return;
    }
    if (method === 'POST' && url === '/api/preview-cmd') {
      const body = JSON.parse((await readBody(req)) || '{}') as { task?: string; params?: Record<string, unknown> };
      const params = body.params ?? {};
      const mp = String(params.mp ?? '0.98');
      const seconds = Number(params.seconds ?? 5);
      const aspect = String(params.aspect ?? '16:9');
      const audioMode = String(params.audio_mode ?? 'generate');
      fake.previewCalls.push({ mp, seconds, aspect, audioMode, prompt: String(params.prompt ?? ''), firstFrame: String(params.first_frame ?? '') });
      const tight = fake.tightMps.has(mp);
      const missing = VIDEO_IDS.some((id) => !fake.installed.has(id));
      const size = videoSizeFor(aspect, mp) ?? '1312x736';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          cmd_display: 'tela.exe --secret-command-line-should-not-leak',
          effective: {
            checkpoint: 'minimax-h3-fl2va-int4.safetensors',
            ckpt_precision: 'int4',
            lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
            size,
            frames: h3Frames(seconds),
            gpu_device: 0,
            prompt: 'raw effective echo should not be copied',
          },
          vram_plan: tight
            ? {
                level: 'warn',
                summary: '流式预算偏紧：当前安全线 (推荐安全) = 9gb，但本任务全流式底噪约 ~7.3G（建议降分辨率档位、调高安全线）。',
                vram_total_gb: 12,
                vram_free_gb: 10.4,
                safe_budget_gb: 9.6,
                est_active_gb: 17.9,
                est_stream_floor_gb: 7.3,
                stream_floor_tight: true,
                commit_tight: false,
                commit_avail_gb: 39,
                need_commit_gb: 29,
                vram_budget: '9gb',
              }
            : {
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
          model_conflicts: missing ? [{ id: 'model_missing', severity: 'error', message: '缺少首帧视频模型（模拟）' }] : [],
          readiness: missing ? { ready: false, reasons: ['缺少首帧视频模型（模拟）'] } : { ready: true, reasons: [] },
        }),
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ detail: 'not found' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  fake.baseUrl = `http://127.0.0.1:${port}`;
  fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return fake;
}

interface Bench {
  app: StoryDeskApp;
  dataDir: string;
  workspace: string;
  projectFile: string;
  shotWithFrame: string;
  shotNoFrame: string;
}

async function makeBench(studioUrl: string, dataDir?: string): Promise<Bench> {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'storydesk-pf-'));
  const app = new StoryDeskApp({ dataDir: dir, pluginRoot: dir, workspace: dir }, { studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }) });
  // never let a test probe the real local Studio: always pin the fake address before anything else
  await app.handle('env.studio.save', { baseUrl: studioUrl, installDir: '' });
  const loaded = (await app.handle('sample.load', {})) as { ok: true; project: Project; path: string };
  const ep = loaded.project.episodes[0];
  const scene = loaded.project.scenes[ep.scenes[0]];
  return {
    app,
    dataDir: dir,
    workspace: dir,
    projectFile: loaded.path,
    shotWithFrame: scene.shots[0],
    shotNoFrame: scene.shots[1],
  };
}

async function addFirstFrame(bench: Bench): Promise<Asset> {
  const png = join(bench.workspace, 'frame.png');
  writeFileSync(png, PNG_1X1);
  const imported = (await bench.app.handle('assets.importPaths', { paths: [png] })) as { ok: true; assets: Asset[] };
  assert.equal(imported.assets.length, 1);
  const asset = imported.assets[0];
  await bench.app.handle('project.commit', { ops: [{ op: 'update_shot', id: bench.shotWithFrame, patch: { firstFrame: asset.id } }] });
  return asset;
}

async function preflight(app: StoryDeskApp, shotId: string, extra: Record<string, unknown> = {}): Promise<ShotPreflight> {
  const res = (await app.handle('shot.preflight', { shotId, ...extra })) as { ok: true; preflight: ShotPreflight };
  assert.equal(res.ok, true);
  return res.preflight;
}

function checkOf(pf: ShotPreflight, id: string) {
  const c = pf.checks.find((x) => x.id === id);
  assert.ok(c, `missing check ${id}`);
  return c;
}

test('prefs: saved on this machine in dataDir/prefs.json, never in project.json; reload restores them', async () => {
  const fake = await fakeStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    assert.equal(existsSync(localPrefsPath({ dataDir: bench.dataDir, pluginRoot: bench.workspace, workspace: bench.workspace })), false);
    const get0 = (await bench.app.handle('prefs.get', {})) as { prefs: LocalPrefs };
    assert.deepEqual(get0.prefs, { videoMp: '0.98', audioMode: 'generate', gpuIndex: null, precision: 'auto' });

    const saved = (await bench.app.handle('prefs.save', { patch: { videoMp: '0.5', audioMode: 'none' } })) as { prefs: LocalPrefs };
    assert.equal(saved.prefs.videoMp, '0.5');
    assert.equal(saved.prefs.audioMode, 'none');
    assert.equal(saved.prefs.precision, 'auto');
    const file = join(bench.dataDir, 'prefs.json');
    assert.equal(existsSync(file), true);
    const disk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    assert.equal(disk.videoMp, '0.5');
    assert.equal(disk.audioMode, 'none');
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);

    // device prefs travel through the same local file
    const dev = (await bench.app.handle('prefs.save', { precision: 'int8', gpuIndex: 1 })) as { prefs: LocalPrefs };
    assert.equal(dev.prefs.precision, 'int8');
    assert.equal(dev.prefs.gpuIndex, 1);
    assert.equal(dev.prefs.videoMp, '0.5');

    // a fresh app instance on the same data dir restores them
    const again = new StoryDeskApp({ dataDir: bench.dataDir, pluginRoot: bench.workspace, workspace: bench.workspace }, { studioStatfs: () => ({ freeGb: 149.3, path: 'C:\\fake\\models' }) });
    const get1 = (await again.handle('prefs.get', {})) as { prefs: LocalPrefs };
    assert.deepEqual(get1.prefs, { videoMp: '0.5', audioMode: 'none', gpuIndex: 1, precision: 'int8' });
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);

    await assert.rejects(() => bench.app.handle('prefs.save', { videoMp: '9.9' }), /分辨率档位无效/);
    await assert.rejects(() => bench.app.handle('prefs.save', { audioMode: 'loud' }), /声音偏好/);
    await assert.rejects(() => bench.app.handle('prefs.save', { precision: 'bf16' }), /模型精度偏好无效/);
    await assert.rejects(() => bench.app.handle('prefs.save', { gpuIndex: -1 }), /显卡序号无效/);
    const get2 = (await bench.app.handle('prefs.get', {})) as { prefs: LocalPrefs };
    assert.equal(get2.prefs.videoMp, '0.5');
  } finally {
    await fake.close();
  }
});

test('shot.preflight: missing first frame is a fix; Studio preview is read-only and only sees whitelisted fields', async () => {
  const fake = await fakeStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    const pf = await preflight(bench.app, bench.shotNoFrame);
    assert.equal(pf.ready, false);
    assert.equal(pf.headline, '还不能跑：缺首帧');
    assert.equal(pf.nextStep.title, '缺首帧，选择图片');
    assert.equal(pf.nextStep.action?.kind, 'select-frame');
    const files = checkOf(pf, 'files');
    assert.equal(files.state, 'fix');
    assert.equal(files.action?.label, '选择图片');
    // once env is ready the preview also ran, so model/vram already report real Studio values
    assert.equal(checkOf(pf, 'model').state, 'ok');
    assert.match(checkOf(pf, 'model').message, /FL2VA 首帧视频 INT4/);
    assert.equal(checkOf(pf, 'vram').state, 'ok');
    assert.equal(fake.previewCalls.length, 1);
    assert.equal(fake.previewCalls[0].mp, '0.98');
    assert.equal(fake.previewCalls[0].seconds, 5);
    assert.equal(fake.previewCalls[0].aspect, '16:9');
    assert.equal(fake.previewCalls[0].audioMode, 'generate');
    assert.equal(fake.previewCalls[0].firstFrame, '<first_frame>');

    // read-only: only GET /api/status and POST /api/preview-cmd; no generate / download / cancel; project untouched
    assert.deepEqual(
      fake.requests.map((r) => `${r.method} ${r.url}`),
      ['GET /api/status', 'POST /api/preview-cmd'],
    );
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);

    // secrets, raw command lines and local paths never leak into the preflight payload
    const json = JSON.stringify(pf);
    for (const bad of ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'secret-command-line', 'C:\\\\fake', 'raw effective echo']) {
      assert.equal(json.includes(bad), false, `preflight leaked ${bad}`);
    }
    assert.equal('env' in pf, false);
    assert.equal('modelPlan' in pf, false);
  } finally {
    await fake.close();
  }
});

test('shot.preflight: adding a first frame makes all six checks pass without touching the project', async () => {
  const fake = await fakeStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const asset = await addFirstFrame(bench);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    const pf = await preflight(bench.app, bench.shotWithFrame);
    assert.equal(pf.ready, true);
    assert.equal(pf.headline, '可以跑：预检通过');
    assert.ok(pf.checks.every((c) => c.state === 'ok' || c.state === 'warn'));
    assert.equal(pf.checks.filter((c) => c.state === 'fix').length, 0);
    assert.match(checkOf(pf, 'files').message, /首帧/);
    assert.match(checkOf(pf, 'model').message, /FL2VA 首帧视频 INT4/);
    assert.equal(pf.params.frames, 124);
    assert.equal(pf.params.size, '1312x736');
    assert.match(pf.nextStep.detail, /不会启动任务/);
    assert.ok(asset.id);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
    assert.equal(
      fake.requests.some((r) => r.url.startsWith('/api/generate') || r.url.startsWith('/api/download') || r.url.startsWith('/api/task') || r.url.includes('cancel')),
      false,
    );
  } finally {
    await fake.close();
  }
});

test('shot.preflight: VRAM tight suggests a lower resolution tier via Studio preview, keeps prefs and project as they were', async () => {
  const fake = await fakeStudio({ tightMps: ['2.0', '1.5'] });
  try {
    const bench = await makeBench(fake.baseUrl);
    await addFirstFrame(bench);
    await bench.app.handle('prefs.save', { patch: { videoMp: '2.0' } });
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    const prefsBefore = readFileSync(join(bench.dataDir, 'prefs.json'), 'utf8');
    const pf = await preflight(bench.app, bench.shotWithFrame);
    const vram = checkOf(pf, 'vram');
    assert.equal(vram.state, 'fix');
    assert.equal(vram.short, '显存紧张');
    assert.match(vram.message, /2.0 MP · 1888×1056/);
    assert.match(vram.message, /0\.98 MP · 1312×736/);
    assert.equal(vram.action?.kind, 'open-resolution');
    assert.equal(vram.action?.suggestMp, '0.98');
    assert.equal(pf.nextStep.title, '显存紧张，查看建议分辨率');
    assert.equal(pf.nextStep.action?.suggestMp, '0.98');
    assert.equal(pf.ready, false);
    assert.equal(pf.params.mp, '2.0');
    // preview tried 2.0 → 1.5 → 0.98 and stopped at the first passing tier
    assert.deepEqual(
      fake.previewCalls.map((c) => c.mp),
      ['2.0', '1.5', '0.98'],
    );
    // nothing was applied silently
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
    assert.equal(readFileSync(join(bench.dataDir, 'prefs.json'), 'utf8'), prefsBefore);
    const got = (await bench.app.handle('prefs.get', {})) as { prefs: LocalPrefs };
    assert.equal(got.prefs.videoMp, '2.0');

    // only after an explicit prefs.save does the check pass
    await bench.app.handle('prefs.save', { patch: { videoMp: '0.98' } });
    const after = await preflight(bench.app, bench.shotWithFrame);
    assert.equal(checkOf(after, 'vram').state, 'ok');
    assert.equal(after.ready, true);
  } finally {
    await fake.close();
  }
});

test('shot.preflight: missing model files point to the model plan instead of offering generation', async () => {
  const fake = await fakeStudio({ installed: ['video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'] });
  try {
    const bench = await makeBench(fake.baseUrl);
    await addFirstFrame(bench);
    const pf = await preflight(bench.app, bench.shotWithFrame);
    const model = checkOf(pf, 'model');
    assert.equal(model.state, 'fix');
    assert.equal(model.short, '模型未齐');
    assert.match(model.message, /还缺 1 个模型文件/);
    assert.equal(model.action?.kind, 'open-model-plan');
    assert.equal(pf.headline, '还不能跑：模型未齐');
    assert.equal(pf.ready, false);
    assert.equal(pf.modelMissing, 1);
    assert.deepEqual(pf.modelMissingIds, ['qwen3vl_int4']);
    // VRAM still comes from the preview and passes; model stays the highlighted fix
    assert.equal(pf.nextStep.action?.kind, 'open-model-plan');
  } finally {
    await fake.close();
  }
});

test('shot.preflight: Studio down keeps local checks, points model at env, never calls preview', async () => {
  const fake = await fakeStudio();
  const bench = await makeBench(fake.baseUrl);
  await fake.close();
  const pf = await preflight(bench.app, bench.shotWithFrame);
  assert.equal(checkOf(pf, 'files').state, 'fix');
  const model = checkOf(pf, 'model');
  assert.equal(model.state, 'fix');
  assert.match(model.message, /Tela Studio 未就绪/);
  assert.equal(model.action?.kind, 'open-env');
  const vram = checkOf(pf, 'vram');
  assert.equal(vram.state, 'warn');
  assert.match(vram.message, /连接并就绪 Tela Studio/);
  assert.equal(pf.params.frames, 124);
  assert.equal(pf.headline, '还不能跑：缺首帧');
});

test('shot.preflight: an accepted 「仅本次」 draft is checked without writing project.json', async () => {
  const fake = await fakeStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    await addFirstFrame(bench);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    const proposed = bench.app.proposeShotChange({ shotId: bench.shotWithFrame, changes: { duration: 9 } }) as { proposal: { id: string } };
    await bench.app.handle('proposal.accept', { viewId: 'view-pf', proposalId: proposed.proposal.id, shotId: bench.shotWithFrame, scope: 'once' });
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
    const pf = await preflight(bench.app, bench.shotWithFrame, { viewId: 'view-pf' });
    const dur = checkOf(pf, 'duration');
    assert.equal(dur.state, 'fix');
    assert.equal(dur.action?.kind, 'fix-duration');
    assert.equal(dur.action?.seconds, 5);
    assert.equal(pf.params.duration, 9);
    assert.equal(fake.previewCalls[fake.previewCalls.length - 1].seconds, 9);
    // without viewId the persisted shot (5 s) is checked
    const plain = await preflight(bench.app, bench.shotWithFrame);
    assert.equal(checkOf(plain, 'duration').state, 'ok');
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
  } finally {
    await fake.close();
  }
});

test('sanitizeStudioPreview: whitelists fields and drops unknown ones', () => {
  const raw = {
    readiness: { ready: false, reasons: ['缺少模型 A', 123, ''] },
    conflicts: [
      { id: 'c1', severity: 'error', message: '冲突一', fix_label: '修一下', fix_patch: { secret: 1 } },
      { severity: 'weird', message: '警告二' },
      { message: '' },
    ],
    model_conflicts: [{ id: 'm1', severity: 'error', message: '模型冲突' }],
    vram_plan: { level: 'err', summary: '紧', vram_total_gb: 8, safe_budget_gb: 6.3, est_active_gb: 15.7, est_stream_floor_gb: 9.1, stream_floor_tight: true, commit_tight: true, commit_avail_gb: 20, need_commit_gb: 29, vram_budget: '6gb', cmd: 'secret' },
    effective: { checkpoint: 'a.safetensors', lora: 'b.safetensors', size: '1312x736', frames: 124, gpu_device: 0, ref_image: '/secret/path.png' },
    cmd_display: 'tela.exe --secret',
    last_result: { path: 'C:\\secret' },
  };
  const res = sanitizeStudioPreview(raw);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.preview.ready, false);
  assert.deepEqual(res.preview.reasons, ['缺少模型 A']);
  assert.equal(res.preview.conflicts.length, 3);
  assert.equal(res.preview.conflicts[0].severity, 'error');
  assert.equal(res.preview.conflicts[0].fixLabel, '修一下');
  assert.equal(res.preview.conflicts[1].severity, 'warn');
  assert.equal(res.preview.conflicts[2].id, 'model:m1');
  assert.equal(res.preview.vram?.level, 'err');
  assert.equal(res.preview.vram?.commitTight, true);
  assert.equal(res.preview.effective?.checkpoint, 'a.safetensors');
  const json = JSON.stringify(res.preview);
  assert.equal(json.includes('secret'), false);
  assert.equal(JSON.stringify(sanitizeStudioPreview({ nope: true })).includes('无法识别'), true);
});
