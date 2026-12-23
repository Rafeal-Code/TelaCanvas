import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleProject } from './sample';
import { buildModelPlan, type ModelGpuDevice, type ModelPrecisionChoice, type StudioModelSnapshot } from './modelPlan';
import { buildStudioEnvReport, emptyEnvFacts } from './studioEnv';
import {
  buildShotPreflight,
  DEFAULT_LOCAL_PREFS,
  describeEffectiveModel,
  diffLocalPrefs,
  formatMpChoice,
  h3Frames,
  lowerMpTiers,
  mergeLocalPrefs,
  normalizeLocalPrefs,
  simulateShotPreview,
  simulateSuggestedMp,
  videoSizeFor,
} from './shotPreflight';
import type { LocalPrefs, StudioShotPreview } from './shotPreflight';

const RTX4070: ModelGpuDevice = {
  index: 0,
  name: 'NVIDIA GeForce RTX 4070 SUPER',
  vramTotalGb: 12,
  vramFreeGb: 10.4,
  gpuCc: 89,
  ccSupported: true,
  isBlackwell: false,
  recommendedPrecision: 'int4',
};

const VIDEO_IDS = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step'];

function snapshot(installed: string[] = VIDEO_IDS): StudioModelSnapshot {
  const set = new Set(installed);
  const items = [
    { id: 'qwen3vl_int4', name: 'Qwen3-VL INT4', category: 'text_encoders', filename: 'qwen3vl_32b_int4.safetensors', sizeGb: 14.73, group: 'core', precision: 'int4', role: 'text_encoder' },
    { id: 'video_vae_int8', name: 'Video VAE INT8', category: 'vae', filename: 'video_vae_int8.safetensors', sizeGb: 2.4, group: 'core' },
    { id: 'audio_vae_fp32', name: 'Audio VAE', category: 'vae', filename: 'audio_vae_fp32.safetensors', sizeGb: 0.5, group: 'core' },
    { id: 'image_vae_2d', name: 'Image VAE', category: 'vae', filename: 'image_vae_2d.safetensors', sizeGb: 1.11, group: 'core' },
    { id: 'dit_fl2va_int4', name: 'FL2VA INT4', category: 'diffusion_models', filename: 'minimax-h3-fl2va-int4.safetensors', sizeGb: 11.78, group: 'dit_int4', precision: 'int4', role: 'fl2va' },
    { id: 'lora_lightx2v_fl2va_8step', name: 'LightX2V LoRA', category: 'loras', filename: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', sizeGb: 1.96, group: 'lora' },
  ];
  return {
    available: true,
    catalogAvailable: true,
    catalog: items.map((c) => ({ ...c, installed: set.has(c.id) })),
    incompatible: [],
    modelsDir: 'D:\\Tela\\models',
    extraDirs: [],
    devices: [RTX4070],
    activeDevice: 0,
    diskFreeGb: 100,
    diskPath: 'D:\\Tela\\models',
    downloadSource: 'auto',
  };
}

function connectedEnv(installed: string[] = VIDEO_IDS) {
  return buildStudioEnvReport({
    state: 'connected',
    baseUrl: 'http://127.0.0.1:17860',
    facts: {
      ...emptyEnvFacts(),
      studioVersion: '0.5.0',
      engineVersion: '0.5.21',
      gpu: RTX4070.name,
      vramTotalGb: 12,
      vramFreeGb: 10.4,
      ffmpeg: 'v7.1',
      ffmpegOk: true,
      modelDir: 'D:\\Tela\\models',
    },
    models: snapshot(installed),
  });
}

function okPreview(over: Partial<StudioShotPreview> = {}): StudioShotPreview {
  return {
    ready: true,
    reasons: [],
    conflicts: [],
    vram: {
      level: 'ok',
      summary: '按块流式护航 (推荐安全)：12G 显存 · 预算 9gb · 提交 39G · 单次整段直出。',
      vramTotalGb: 12,
      safeBudgetGb: 9.6,
      estPeakGb: 15.7,
      streamFloorGb: 5.1,
      streamFloorTight: false,
      commitTight: false,
      commitAvailGb: 39,
      needCommitGb: 29,
      vramBudget: '9gb',
    },
    effective: {
      checkpoint: 'minimax-h3-fl2va-int4.safetensors',
      lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
      size: '1312x736',
      frames: 124,
      gpuDevice: 0,
    },
    ...over,
  };
}

function sampleSetup() {
  const project = createSampleProject();
  const ep = project.episodes[0];
  const scene = project.scenes[ep.scenes[0]];
  const shotWithFrame = project.shots[scene.shots[0]];
  const shotNoFrame = project.shots[scene.shots[1]];
  project.assets['a_frame'] = {
    id: 'a_frame',
    file: 'assets/a_frame-rain.jpg',
    name: 'rain.jpg',
    kind: 'image',
    label: '雨夜灯塔首帧',
    tags: [],
    bytes: 1024,
  };
  shotWithFrame.firstFrame = 'a_frame';
  return { project, scene, shotWithFrame, shotNoFrame };
}

function planFor(installed: string[] = VIDEO_IDS, precision: ModelPrecisionChoice = 'auto') {
  return buildModelPlan({ snapshot: snapshot(installed), purposes: ['video'], precision, gpuIndex: null });
}

function run(over: {
  setup?: ReturnType<typeof sampleSetup>;
  shotId?: 'with' | 'no';
  prefs?: Partial<LocalPrefs>;
  env?: ReturnType<typeof connectedEnv> | null;
  envError?: string | null;
  preview?: StudioShotPreview | null;
  previewError?: string | null;
  modelPlan?: ReturnType<typeof planFor> | null;
  assetFileExists?: Record<string, boolean> | null;
} = {}) {
  const base = over.setup ?? sampleSetup();
  const project = base.project;
  const shot = over.shotId === 'no' ? base.shotNoFrame : base.shotWithFrame;
  const env = over.env === undefined ? connectedEnv() : over.env;
  const modelPlan = over.modelPlan === undefined ? planFor() : over.modelPlan;
  const preview = over.preview === undefined ? okPreview() : over.preview;
  return buildShotPreflight({
    project,
    shot,
    scene: base.scene,
    displayNo: over.shotId === 'no' ? '1-2' : '1-1',
    prefs: { ...DEFAULT_LOCAL_PREFS, ...(over.prefs ?? {}) },
    env,
    envError: over.envError ?? null,
    modelPlan,
    preview,
    previewError: over.previewError ?? null,
    assetFileExists: over.assetFileExists ?? null,
  });
}

test('local prefs: defaults, normalization and merge keep invalid values out', () => {
  assert.deepEqual(normalizeLocalPrefs(null), DEFAULT_LOCAL_PREFS);
  assert.deepEqual(normalizeLocalPrefs({ videoMp: '9.9', audioMode: 'loud', gpuIndex: -2, precision: 'bf16' }), DEFAULT_LOCAL_PREFS);
  const merged = mergeLocalPrefs(DEFAULT_LOCAL_PREFS, { videoMp: '0.5', precision: 'int8' });
  assert.equal(merged.videoMp, '0.5');
  assert.equal(merged.precision, 'int8');
  assert.equal(merged.audioMode, 'generate');
  assert.equal(mergeLocalPrefs(merged, { gpuIndex: 1 }).videoMp, '0.5');
  assert.equal(mergeLocalPrefs(merged, { gpuIndex: null }).gpuIndex, null);
});

test('resolution diff shows old → new with Studio WxH; only changed fields appear', () => {
  const before: LocalPrefs = { ...DEFAULT_LOCAL_PREFS };
  const after: LocalPrefs = { ...DEFAULT_LOCAL_PREFS, videoMp: '0.5' };
  const diff = diffLocalPrefs(before, after, '16:9');
  assert.equal(diff.length, 1);
  assert.equal(diff[0].field, 'resolution');
  assert.equal(diff[0].oldText, '0.98 MP · 1312×736');
  assert.equal(diff[0].newText, '0.5 MP · 928×544');
  assert.equal(diffLocalPrefs(before, { ...before, audioMode: 'none' }, '16:9')[0].field, 'audio');
  assert.equal(diffLocalPrefs(before, before, '16:9').length, 0);
  assert.equal(formatMpChoice('0.98', '9:16'), '0.98 MP · 736×1312');
});

test('video specs: size map, lower tiers and H3 frame snapping', () => {
  assert.equal(videoSizeFor('16:9', '0.98'), '1312x736');
  assert.equal(videoSizeFor('16：9', '0.5'), '928x544');
  assert.equal(videoSizeFor('2.39:1', '0.98'), null);
  assert.deepEqual(lowerMpTiers('0.98'), ['0.7', '0.57', '0.5', '0.4', '0.38']);
  assert.deepEqual(lowerMpTiers('0.38'), []);
  assert.equal(h3Frames(5), 124);
  assert.equal(h3Frames(10), 243);
});

test('missing first frame: files needs fixing, next step is 缺首帧，选择图片', () => {
  const p = run({ shotId: 'no' });
  const files = p.checks.find((c) => c.id === 'files')!;
  assert.equal(files.state, 'fix');
  assert.match(files.message, /缺首帧/);
  assert.equal(files.action?.kind, 'select-frame');
  assert.equal(files.action?.label, '选择图片');
  assert.equal(p.ready, false);
  assert.equal(p.headline, '还不能跑：缺首帧');
  assert.equal(p.nextStep.title, '缺首帧，选择图片');
  assert.equal(p.nextStep.action?.kind, 'select-frame');
  // the other six checks still ran and report their own state
  assert.deepEqual(
    p.checks.map((c) => c.id),
    ['files', 'refs', 'characters', 'duration', 'aspect', 'model', 'vram'],
  );
  assert.equal(p.checks.find((c) => c.id === 'model')!.state, 'ok');
  assert.equal(p.checks.find((c) => c.id === 'vram')!.state, 'ok');
});

test('first frame added + models installed + preview ok: all six pass and project is untouched', () => {
  const base = sampleSetup();
  const before = JSON.stringify(base.project);
  const p = run({ setup: base });
  assert.equal(p.ready, true);
  assert.equal(p.headline, '可以跑：预检通过');
  assert.ok(p.checks.every((c) => c.state === 'ok'));
  assert.match(p.checks.find((c) => c.id === 'files')!.message, /雨夜灯塔首帧/);
  assert.match(p.checks.find((c) => c.id === 'model')!.message, /FL2VA 首帧视频 INT4/);
  assert.match(p.nextStep.title, /预检通过/);
  assert.match(p.nextStep.detail, /不会启动任务/);
  assert.equal(p.params.frames, 124);
  assert.equal(p.params.size, '1312x736');
  assert.equal(JSON.stringify(base.project), before);
});

test('duration over the project cap offers an explicit diff fix, never changes silently', () => {
  const base = sampleSetup();
  base.shotWithFrame.duration = 8;
  const before = JSON.stringify(base.project);
  const p = run({ setup: base });
  const dur = p.checks.find((c) => c.id === 'duration')!;
  assert.equal(dur.state, 'fix');
  assert.equal(dur.short, '时长超上限');
  assert.equal(dur.action?.kind, 'fix-duration');
  assert.equal(dur.action?.seconds, 5);
  assert.equal(p.headline, '还不能跑：时长超上限');
  assert.equal(p.nextStep.action?.kind, 'fix-duration');
  assert.match(p.nextStep.title, /改到 5 秒/);
  assert.equal(base.shotWithFrame.duration, 8);
  assert.equal(JSON.stringify(base.project), before);
});

test('unsupported aspect points to project settings instead of changing it', () => {
  const base = sampleSetup();
  base.project.settings.aspect = '2.39:1';
  const p = run({ setup: base });
  const aspect = p.checks.find((c) => c.id === 'aspect')!;
  assert.equal(aspect.state, 'fix');
  assert.equal(aspect.short, '画幅不支持');
  assert.equal(aspect.action?.kind, 'open-settings');
  assert.equal(base.project.settings.aspect, '2.39:1');
});

test('missing model files: model check is a fix pointing at the model plan', () => {
  const base = sampleSetup();
  const plan = planFor(['video_vae_int8', 'audio_vae_fp32', 'image_vae_2d', 'dit_fl2va_int4', 'lora_lightx2v_fl2va_8step']);
  assert.equal(plan.missingCount, 1);
  const p = run({ setup: base, modelPlan: plan, preview: okPreview({ ready: false, reasons: ['缺少 1 个模型文件'] }) });
  const model = p.checks.find((c) => c.id === 'model')!;
  assert.equal(model.state, 'fix');
  assert.equal(model.short, '模型未齐');
  assert.match(model.message, /还缺 1 个模型文件/);
  assert.equal(model.action?.kind, 'open-model-plan');
  assert.equal(p.headline, '还不能跑：模型未齐');
  assert.equal(p.modelMissing, 1);
  assert.deepEqual(p.modelMissingIds, ['qwen3vl_int4']);
});

test('Studio preview ready with installed alternative encoder: missing catalog recommendation is not a blocker', () => {
  // e.g. this machine has the INT8 text encoder installed while the INT4 catalog item is not downloaded
  const plan = planFor(VIDEO_IDS.filter((id) => id !== 'qwen3vl_int4'));
  assert.equal(plan.missingCount, 1);
  const p = run({ modelPlan: plan, preview: okPreview({ ready: true }) });
  const model = p.checks.find((c) => c.id === 'model')!;
  assert.equal(model.state, 'ok');
  assert.match(model.message, /实际解析/);
  assert.equal(p.ready, true);
  assert.equal(p.modelMissing, 0);
});

test('VRAM tight: suggests a lower resolution with its own preview, never applies it', () => {
  const tight: StudioShotPreview = okPreview({
    suggestedMp: '0.5',
    suggestedSize: '928x544',
    vram: {
      ...okPreview().vram!,
      level: 'warn',
      summary: '流式预算偏紧：当前安全线 (推荐安全) = 6gb，但本任务全流式底噪约 ~7.3G（建议降分辨率档位、调高安全线或用 || 分段）。',
      streamFloorTight: true,
      streamFloorGb: 7.3,
      vramBudget: '6gb',
    },
  });
  const p = run({ preview: tight });
  const vram = p.checks.find((c) => c.id === 'vram')!;
  assert.equal(vram.state, 'fix');
  assert.equal(vram.short, '显存紧张');
  assert.match(vram.message, /0\.98 MP · 1312×736/);
  assert.match(vram.message, /0\.5 MP · 928×544/);
  assert.equal(vram.action?.kind, 'open-resolution');
  assert.equal(vram.action?.suggestMp, '0.5');
  assert.equal(p.nextStep.title, '显存紧张，查看建议分辨率');
  assert.equal(p.nextStep.action?.kind, 'open-resolution');
  assert.equal(p.params.mp, '0.98');
  assert.equal(p.ready, false);
  assert.equal(p.vramTight, true);
});

test('preview failure is reported under VRAM with a retry action, not silently passed', () => {
  const p = run({ preview: null, previewError: '请求超时' });
  const vram = p.checks.find((c) => c.id === 'vram')!;
  assert.equal(vram.state, 'fix');
  assert.match(vram.message, /显存预检没有完成：请求超时/);
  assert.equal(vram.action?.kind, 'retry-preflight');
  assert.equal(p.ready, false);
});

test('Studio not connected: local checks still run, model/vram point to env page', () => {
  const env = buildStudioEnvReport({ state: 'installed-not-running', baseUrl: 'http://127.0.0.1:17860', installDir: 'D:\\Apps\\TelaStudio' });
  const base = sampleSetup();
  const p = run({ setup: base, env, modelPlan: null, preview: null, shotId: 'no' });
  assert.equal(p.checks.find((c) => c.id === 'files')!.state, 'fix');
  const model = p.checks.find((c) => c.id === 'model')!;
  assert.equal(model.state, 'fix');
  assert.match(model.message, /Tela Studio 未就绪/);
  assert.equal(model.action?.kind, 'open-env');
  const vram = p.checks.find((c) => c.id === 'vram')!;
  assert.equal(vram.state, 'warn');
  assert.match(vram.message, /连接并就绪 Tela Studio/);
  // files is the first fix, so it stays the highlighted next step
  assert.equal(p.nextStep.title, '缺首帧，选择图片');
});

test('characters: unknown speaker is a warning with a bible action; registered cast is ok', () => {
  const base = sampleSetup();
  const ok = run({ setup: base });
  assert.equal(ok.checks.find((c) => c.id === 'characters')!.state, 'ok');
  base.scene.blocks.push({ id: 'b_ghost', type: 'dialogue', text: '谁在那儿？', speakerLabel: '陌生人' });
  const warned = run({ setup: base });
  const chars = warned.checks.find((c) => c.id === 'characters')!;
  assert.equal(chars.state, 'warn');
  assert.match(chars.message, /陌生人/);
  assert.equal(chars.action?.kind, 'open-bible');
  assert.equal(warned.ready, true);
  assert.match(warned.headline, /可以跑，有 1 条提醒/);
  assert.match(warned.nextStep.title, /陌生人/);
});

test('missing asset file on disk is distinguished from an unselected first frame', () => {
  const p = run({ assetFileExists: { a_frame: false } });
  const files = p.checks.find((c) => c.id === 'files')!;
  assert.equal(files.state, 'fix');
  assert.equal(files.short, '首帧文件缺失');
  assert.equal(files.action?.kind, 'select-frame');
});

test('mock preview simulator: default 12 GB passes at 0.98; simulated weak card trips and suggests 0.7', () => {
  const plan = planFor();
  const common = { device: RTX4070, modelPlan: plan, aspect: '16:9', seconds: 5, audioMode: 'generate' as const };
  const normal = simulateShotPreview({ ...common, mp: '0.98' });
  assert.equal(normal.ready, true);
  assert.equal(normal.vram?.level, 'ok');
  assert.equal(normal.effective?.size, '1312x736');
  assert.equal(normal.effective?.frames, 124);
  assert.equal(normal.suggestedMp, undefined);

  const weakPreview = simulateShotPreview({ ...common, mp: '0.98', simulateVram: true });
  assert.equal(weakPreview.vram?.level, 'warn');
  assert.equal(weakPreview.vram?.streamFloorTight, true);
  assert.equal(weakPreview.vram?.simulated, true);
  assert.equal(weakPreview.simulated, true);
  assert.equal(weakPreview.vram?.vramBudget, '4600mb');

  const sug = simulateSuggestedMp({ ...common, currentMp: '0.98', simulateVram: true });
  assert.deepEqual(sug, { mp: '0.7', size: '1120x640' });
  const after = simulateShotPreview({ ...common, mp: '0.7', simulateVram: true });
  assert.equal(after.vram?.level, 'ok');
  assert.equal(after.vram?.streamFloorTight, false);
});

test('effective model label names the real Studio pair', () => {
  assert.equal(
    describeEffectiveModel({
      checkpoint: 'minimax-h3-fl2va-int4.safetensors',
      lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
      size: '1312x736',
      frames: 124,
      gpuDevice: 0,
    }),
    'FL2VA 首帧视频 INT4 + LightX2V 8 步加速',
  );
  assert.equal(
    describeEffectiveModel({
      checkpoint: 'minimax-h3-ref2va-int4.safetensors',
      lora: 'pika_h3_flex_ref2va_v1_bf16.safetensors',
      size: '1312x736',
      frames: 124,
      gpuDevice: 0,
    }),
    'Ref2VA 多参考 INT4 + Pika 6 步加速',
  );
  assert.equal(describeEffectiveModel(null), null);
});

test('multi-ref preflight: ordered slots, 9-image cap names the unused image, mode separates exact frames', () => {
  const setup = sampleSetup();
  const ids = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10'];
  for (const id of ids) {
    setup.project.assets[id] = { id, file: `assets/${id}.png`, name: `${id}.png`, kind: 'image', label: `图 ${id}`, tags: [], bytes: 100 };
  }
  const shot = setup.shotWithFrame;
  const items = [
    ...ids.slice(0, 5).map((assetId) => ({ assetId, slot: 'character' as const })),
    ...ids.slice(5, 8).map((assetId) => ({ assetId, slot: 'costume' as const })),
    ...ids.slice(8, 10).map((assetId) => ({ assetId, slot: 'scene' as const })),
  ];
  shot.refItems = items;
  shot.renderMode = 'multiref';
  const p = run({ setup, assetFileExists: Object.fromEntries(ids.map((id) => [id, true])) });
  assert.equal(p.renderMode, 'multiref');
  assert.equal(p.ready, true);
  const refs = p.checks.find((c) => c.id === 'refs')!;
  assert.equal(refs.state, 'warn');
  assert.match(refs.message, /共 10 张.*超出 9 张上限.*1 张不会送出/);
  assert.match(refs.detail ?? '', /第 10 张「图 r10」（场景）/);
  assert.equal(p.refs.length, 10);
  assert.equal(p.refsSent, 9);
  assert.deepEqual(p.refsDropped.map((r) => r.assetId), ['r10']);
  // exact first frame is kept but not part of multi-ref
  const files = p.checks.find((c) => c.id === 'files')!;
  assert.equal(files.state, 'ok');
  assert.match(files.message, /多参考生成：不发送首帧/);
  assert.equal(p.checks.find((c) => c.id === 'characters')!.state, 'ok');
});

test('multi-ref preflight: swapping two refs changes the preflight order; missing refs block and zero refs ask for one', () => {
  const setup = sampleSetup();
  for (const id of ['r1', 'r2', 'r3']) {
    setup.project.assets[id] = { id, file: `assets/${id}.png`, name: `${id}.png`, kind: 'image', label: `图 ${id}`, tags: [], bytes: 100 };
  }
  const shot = setup.shotWithFrame;
  shot.renderMode = 'multiref';
  shot.refItems = [
    { assetId: 'r1', slot: 'character' },
    { assetId: 'r2', slot: 'character' },
  ];
  const first = run({ setup, assetFileExists: { r1: true, r2: true, r3: true } });
  assert.equal(first.checks.find((c) => c.id === 'refs')!.state, 'ok');
  assert.match(first.checks.find((c) => c.id === 'refs')!.detail ?? '', /1\. 图 r1（人物） → 2\. 图 r2（人物）/);
  assert.deepEqual(first.refs.map((r) => [r.order, r.assetId, r.slotLabel]), [
    [1, 'r1', '人物'],
    [2, 'r2', '人物'],
  ]);

  // swap r1/r2: the preflight order follows
  shot.refItems = [
    { assetId: 'r2', slot: 'character' },
    { assetId: 'r1', slot: 'character' },
  ];
  const swapped = run({ setup, assetFileExists: { r1: true, r2: true, r3: true } });
  assert.match(swapped.checks.find((c) => c.id === 'refs')!.detail ?? '', /1\. 图 r2（人物） → 2\. 图 r1（人物）/);
  assert.deepEqual(swapped.refs.map((r) => [r.order, r.assetId]), [
    [1, 'r2'],
    [2, 'r1'],
  ]);

  // canonical slot order is always 人物 → 服饰 → 场景 even if stored out of order
  shot.refItems = [
    { assetId: 'r3', slot: 'scene' },
    { assetId: 'r1', slot: 'character' },
  ];
  const grouped = run({ setup, assetFileExists: { r1: true, r3: true } });
  assert.deepEqual(grouped.refs.map((r) => [r.order, r.assetId, r.slotLabel]), [
    [1, 'r1', '人物'],
    [2, 'r3', '场景'],
  ]);

  // zero refs: fix, no first frame needed
  const emptySetup = sampleSetup();
  emptySetup.project.shots[emptySetup.shotNoFrame.id].renderMode = 'multiref';
  const empty = run({ setup: emptySetup, shotId: 'no' });
  assert.equal(empty.ready, false);
  assert.equal(empty.headline, '还不能跑：缺参考图');
  assert.equal(empty.checks.find((c) => c.id === 'files')!.state, 'ok');
  assert.equal(empty.checks.find((c) => c.id === 'refs')!.action?.kind, 'open-refs');

  // missing file on a sent ref: fix names the entry
  shot.refItems = [
    { assetId: 'r1', slot: 'character' },
    { assetId: 'r2', slot: 'character' },
  ];
  const missing = run({ setup, assetFileExists: { r1: true, r2: false } });
  assert.equal(missing.ready, false);
  const bad = missing.checks.find((c) => c.id === 'refs')!;
  assert.equal(bad.state, 'fix');
  assert.match(bad.message, /2 张参考图不可用|1 张参考图不可用/);
  assert.match(bad.detail ?? '', /第 2 张「图 r2」（人物，图片文件缺失）/);
});

test('multi-ref preflight: FL2VA keeps first frame exact; ordinary refs are reported as unused, not mixed in', () => {
  const setup = sampleSetup();
  setup.project.assets['r1'] = { id: 'r1', file: 'assets/r1.png', name: 'r1.png', kind: 'image', label: '图 r1', tags: [], bytes: 100 };
  const shot = setup.shotWithFrame;
  shot.refItems = [{ assetId: 'r1', slot: 'costume' }];
  const p = run({ setup, assetFileExists: { r1: true, a_frame: true } });
  assert.equal(p.renderMode, 'fl2va');
  assert.equal(p.ready, true);
  const refs = p.checks.find((c) => c.id === 'refs')!;
  assert.equal(refs.state, 'warn');
  assert.match(refs.message, /当前按首帧开始：1 张普通参考图不会送出/);
  assert.match(refs.detail ?? '', /首帧才是精确起始帧/);
  assert.equal(p.checks.find((c) => c.id === 'files')!.state, 'ok');
});

test('mock preview simulator: multiref resolves Ref2VA/Pika effective model', () => {
  const plan = planFor();
  const preview = simulateShotPreview({
    device: RTX4070,
    modelPlan: plan,
    aspect: '16:9',
    seconds: 5,
    audioMode: 'generate',
    renderMode: 'multiref',
    mp: '0.98',
  });
  assert.equal(preview.effective?.checkpoint, 'minimax-h3-ref2va-int4.safetensors');
  assert.equal(preview.effective?.lora, 'pika_h3_flex_ref2va_v1_bf16.safetensors');
});
