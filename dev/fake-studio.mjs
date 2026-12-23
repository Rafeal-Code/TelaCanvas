// Minimal fake Tela Studio 0.5.x for Round 11 ("先用假 Studio 跑通一镜").
// Implements only the loopback endpoints the StoryDesk render adapter uses:
//   GET  /api/status                  (same shape probeStudioEnv expects, with fake secrets to test leak checks)
//   POST /api/preview-cmd             (read-only readiness / effective model / VRAM ok)
//   POST /api/upload                  (multipart field "file" → fake absolute upload path)
//   POST /api/generate/video          (creates one queued task; batch_count must be 1; supports multiref + dub)
//   POST /api/generate/upscale        (creates one queued upscale task; input_path must be uploaded)
//   GET  /api/history/:id             (queued → running → done over stepMs; done returns /outputs/<folder>/<id>.<ext>)
//   GET  /outputs/videos/<file>       (serves the test clip)
//   GET  /outputs/upscales/<file>     (serves the test clip)
//   GET  /__fake/state                (counts + last requests for e2e assertions)
// Usage: node dev/fake-studio.mjs [port=17861] [--step=600] [--clip=path.mp4]
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const SIZE_16_9 = { '0.38': '832x480', '0.4': '832x480', '0.5': '928x544', '0.57': '1024x576', '0.7': '1120x640', '0.98': '1312x736', '1.5': '1632x928', '2.0': '1888x1056' };

function fakeSize(aspect, mp) {
  const a = String(aspect || '16:9').replace(/\s+/g, '');
  const m = SIZE_16_9[String(mp)] || SIZE_16_9['0.98'];
  if (a === '16:9') return m;
  const [w, h] = m.split('x').map(Number);
  if (a === '9:16') return `${h}x${w}`;
  return m;
}

function fakeImageSize(aspect, megapixels) {
  const a = String(aspect || '16:9').replace(/\s+/g, '');
  const mp = String(megapixels || '4mp');
  const map = {
    '16:9': { '4mp': '2560x1440', '8mp': '3840x2176', '16mp': '5120x2880' },
    '9:16': { '4mp': '1536x2720', '8mp': '2144x3808', '16mp': '3072x5440' },
    '4:3': { '4mp': '2304x1728', '8mp': '3264x2432', '16mp': '4608x3456' },
    '3:4': { '4mp': '1728x2304', '8mp': '2432x3264', '16mp': '3456x4608' },
    '1:1': { '4mp': '2048x2048', '8mp': '2816x2816', '16mp': '4096x4096' },
  };
  return (map[a] && map[a][mp]) || '2560x1440';
}

function h3Frames(seconds) {
  const s = Math.max(0.5, Number.isFinite(Number(seconds)) ? Number(seconds) : 5);
  const k = Math.max(1, Math.round((s * 24 - 5) / 17));
  return 17 * k + 5;
}

/** Generate a small real PNG image for the fake Studio image output. */
export function makeTinyImage(dest, size = '640x360') {
  try {
    execFileSync(
      'ffmpeg',
      ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=1:duration=1`, '-frames:v', '1', dest],
      { stdio: 'pipe' },
    );
    return dest;
  } catch {
    return '';
  }
}

/** Generate a small real MP4 clip for the fake Studio output (used by CLI / e2e). */
export function makeTinyClip(dest) {
  execFileSync(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin', '-y', '-threads', '1',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1.5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', dest,
    ],
    { stdio: 'pipe' },
  );
  return dest;
}

function parseMultipartFile(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  const boundary = m ? m[1] || m[2] : '';
  if (!boundary) return { filename: 'upload.bin', data: body };
  const sep = Buffer.from(`--${boundary}`);
  const start = body.indexOf(sep);
  const scanFrom = start >= 0 ? start + sep.length : 0;
  const headerEnd = body.indexOf(Buffer.from('\r\n\r\n'), scanFrom);
  if (headerEnd < 0) return { filename: 'upload.bin', data: body };
  const headerText = body.subarray(scanFrom, headerEnd).toString('utf8');
  const fn = /filename="([^"]*)"/i.exec(headerText);
  const next = body.indexOf(sep, headerEnd + 4);
  const end = next >= 0 ? next : body.length;
  let data = body.subarray(headerEnd + 4, end);
  if (data.length >= 2 && data[data.length - 2] === 13 && data[data.length - 1] === 10) data = data.subarray(0, data.length - 2);
  return { filename: fn ? fn[1] : 'upload.bin', data };
}

export async function createFakeStudio(opts = {}) {
  const stepMs = Number.isFinite(opts.stepMs) ? opts.stepMs : 600;
  let clipPath = opts.clipPath || '';
  let clipBytes = clipPath && existsSync(clipPath) ? readFileSync(clipPath) : null;
  if (!clipBytes) {
    const dir = mkdtempSync(join(tmpdir(), 'fake-studio-'));
    clipPath = makeTinyClip(join(dir, 'fake_clip.mp4'));
    clipBytes = readFileSync(clipPath);
  }

  let imagePath = opts.imagePath || '';
  let imageBytes = imagePath && existsSync(imagePath) ? readFileSync(imagePath) : null;
  if (!imageBytes) {
    const imgDir = mkdtempSync(join(tmpdir(), 'fake-studio-img-'));
    imagePath = makeTinyImage(join(imgDir, 'fake_image.png'));
    if (imagePath && existsSync(imagePath)) imageBytes = readFileSync(imagePath);
    if (!imageBytes) {
      imagePath = join(imgDir, 'fake_image.png');
      imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      writeFileSync(imagePath, imageBytes);
    }
  }

  const state = {
    requests: [],
    uploadCalls: 0,
    previewCalls: 0,
    generateCalls: 0,
    imageGenerateCalls: 0,
    imageOutputCalls: 0,
    upscaleGenerateCalls: 0,
    historyCalls: 0,
    outputCalls: 0,
    failNextGenerate: false,
    lastPreview: null,
    previewBodies: [],
    lastImagePreview: null,
    imagePreviewBodies: [],
    lastGenerate: null,
    generateBodies: [],
    lastImageGenerate: null,
    imageGenerateBodies: [],
    lastUpscaleGenerate: null,
    upscaleGenerateBodies: [],
    lastUpscalePreview: null,
    upscalePreviewBodies: [],
    uploads: new Map(),
    tasks: new Map(),
    taskSeq: 0,
    stepMs,
    // round 12 fault injection (also reachable over POST /__fake/admin for multi-process tests)
    faults: {
      dropNextGenerateResponse: false,
      cutNextOutput: false,
      failNextOutput: false,
      failNextImageGenerate: false,
      failNextUpscaleGenerate: false,
      hideTaskIds: new Set(),
    },
    statusOverrides: new Map(),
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

  const readRaw = (req) =>
    new Promise((resolveRead, rejectRead) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolveRead(Buffer.concat(chunks)));
      req.on('error', rejectRead);
    });

  const taskView = (task, now = Date.now()) => {
    const age = now - task.createdAtMs;
    let status = 'queued';
    if (age >= state.stepMs * 2) status = 'done';
    else if (age >= state.stepMs) status = 'running';
    if (state.statusOverrides.has(task.id)) status = state.statusOverrides.get(task.id);
    const kind = task.kind || 'video';
    const out = {
      id: task.id,
      kind,
      title: `fake ${task.id}`,
      status,
      source: 'webui',
      prompt: task.prompt,
      seed: task.seed,
      seed_mode: 'random',
      params: task.params,
      created_at: new Date(task.createdAtMs).toISOString(),
      started_at: status === 'queued' ? '' : new Date(task.createdAtMs + state.stepMs).toISOString(),
      finished_at: status === 'done' ? new Date(task.createdAtMs + state.stepMs * 2).toISOString() : '',
      elapsed_sec: status === 'done' ? (state.stepMs * 2) / 1000 : 0,
      elapsed_text: status === 'done' ? `${(state.stepMs * 2) / 1000} 秒` : '',
      progress_text: status === 'queued' ? '排队等待中...' : status === 'running' ? '生成中...' : '总耗时',
      result: null,
      result_url: '',
      orig_url: '',
      output_name: '',
      output_rel: '',
      output_path: '',
      error: status === 'failed' ? '模拟生成失败' : '',
    };
    if (status === 'done') {
      const folder = kind === 'image' ? 'images' : kind === 'upscale' ? 'upscales' : 'videos';
      const ext = kind === 'image' ? 'png' : 'mp4';
      out.result_url = `/outputs/${folder}/${task.id}.${ext}`;
      out.output_rel = `${task.id}.${ext}`;
      out.output_name = `${task.id}.${ext}`;
      out.output_path = `C:\\fake\\studio\\outputs\\${folder}\\${task.id}.${ext}`;
      out.result = { kind, url: out.result_url, output_rel: out.output_rel, output_name: out.output_name, seed: task.seed };
    }
    return out;
  };

  const queueSnapshot = () => {
    const views = [...state.tasks.values()].map((t) => taskView(t));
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
      history_count: views.filter((v) => v.status === 'done' || v.status === 'failed' || v.status === 'canceled').length,
    };
  };

  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const method = req.method ?? '';
    state.requests.push({ method, url });
    const json = (status, body) => {
      const text = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
      res.end(text);
    };
    try {
      if (method === 'GET' && url === '/api/status') {
        json(200, statusBody());
        return;
      }
      if (method === 'GET' && url === '/api/queue') {
        json(200, queueSnapshot());
        return;
      }
      if (method === 'GET' && url === '/api/task') {
        const queue = queueSnapshot();
        json(200, {
          ok: true,
          running: !!queue.active,
          task_type: queue.active ? 'video' : '',
          title: queue.active ? queue.active.title : '',
          progress_text: '',
          elapsed_sec: 0,
          elapsed_text: '',
          last_error: '',
          last_result: null,
          download_items: [],
          queue,
        });
        return;
      }
      if (method === 'POST' && url === '/__fake/admin') {
        const raw = await readRaw(req);
        const body = JSON.parse(raw.toString('utf8') || '{}');
        if (body.action === 'fault') {
          const name = String(body.name ?? '');
          const value = body.value === undefined ? true : body.value;
          if (name === 'hideTask') {
            const id = String(body.taskId ?? '');
            if (value) state.faults.hideTaskIds.add(id);
            else state.faults.hideTaskIds.delete(id);
          } else if (Object.prototype.hasOwnProperty.call(state.faults, name) && name !== 'hideTaskIds') {
            state.faults[name] = value;
          }
        } else if (body.action === 'clearFaults') {
          state.faults.dropNextGenerateResponse = false;
          state.faults.cutNextOutput = false;
          state.faults.failNextOutput = false;
          state.faults.hideTaskIds.clear();
          state.statusOverrides.clear();
          state.failNextGenerate = false;
          state.faults.failNextImageGenerate = false;
          state.faults.failNextUpscaleGenerate = false;
        } else if (body.action === 'setStatus') {
          state.statusOverrides.set(String(body.taskId ?? ''), String(body.status ?? 'queued'));
        }
        json(200, {
          ok: true,
          faults: {
            dropNextGenerateResponse: state.faults.dropNextGenerateResponse,
            cutNextOutput: state.faults.cutNextOutput,
            failNextOutput: state.faults.failNextOutput,
            hidden: [...state.faults.hideTaskIds],
          },
        });
        return;
      }
      if (method === 'GET' && url === '/__fake/state') {
        json(200, {
          uploadCalls: state.uploadCalls,
          previewCalls: state.previewCalls,
          generateCalls: state.generateCalls,
          imageGenerateCalls: state.imageGenerateCalls,
          imageOutputCalls: state.imageOutputCalls,
          upscaleGenerateCalls: state.upscaleGenerateCalls,
          historyCalls: state.historyCalls,
          outputCalls: state.outputCalls,
          lastPreview: state.lastPreview,
          lastGenerate: state.lastGenerate,
          lastImagePreview: state.lastImagePreview,
          lastImageGenerate: state.lastImageGenerate,
          lastUpscaleGenerate: state.lastUpscaleGenerate,
          lastUpscalePreview: state.lastUpscalePreview,
          uploads: [...state.uploads.entries()].map(([path, v]) => ({ path, name: v.name, bytes: v.bytes })),
          faults: {
            dropNextGenerateResponse: state.faults.dropNextGenerateResponse,
            cutNextOutput: state.faults.cutNextOutput,
            failNextOutput: state.faults.failNextOutput,
            hidden: [...state.faults.hideTaskIds],
          },
          tasks: [...state.tasks.values()].map((t) => ({ id: t.id, seed: t.seed, params: t.params, status: taskView(t).status })),
          queue: queueSnapshot(),
          requests: state.requests.slice(-40),
        });
        return;
      }
      if (method === 'POST' && url === '/api/preview-cmd') {
        const raw = await readRaw(req);
        const body = JSON.parse(raw.toString('utf8') || '{}');
        const params = body.params ?? {};
        state.previewCalls++;
        const isImage = body.task === 'image';
        const isUpscale = body.task === 'upscale';
        if (isImage) {
          state.lastImagePreview = { task: body.task, params };
          state.imagePreviewBodies.push(params);
        } else if (isUpscale) {
          state.lastUpscalePreview = { task: body.task, params };
          state.upscalePreviewBodies = state.upscalePreviewBodies || [];
          state.upscalePreviewBodies.push(params);
        } else {
          state.lastPreview = { task: body.task, params };
          state.previewBodies.push(params);
        }
        const mp = String(params.mp ?? '0.98');
        const seconds = Number(params.seconds ?? 5);
        const aspect = String(params.aspect ?? '16:9');
        const imgMp = String(params.megapixels ?? '4mp');
        const isMulti = String(params.video_submode || '') === 'multiref';
        const videoEffective = isMulti
          ? {
              checkpoint: 'minimax-h3-ref2va-int4.safetensors',
              ckpt_precision: 'int4',
              ckpt_role: 'ref2va',
              lora: 'pika_h3_flex_ref2va_v1_bf16.safetensors',
              size: fakeSize(aspect, mp),
              frames: h3Frames(seconds),
              gpu_device: 0,
              prompt: 'raw effective echo should not be copied',
            }
          : {
              checkpoint: 'minimax-h3-fl2va-int4.safetensors',
              ckpt_precision: 'int4',
              lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
              size: fakeSize(aspect, mp),
              frames: h3Frames(seconds),
              gpu_device: 0,
              prompt: 'raw effective echo should not be copied',
            };
        json(200, {
          ok: true,
          cmd_display: 'tela.exe --secret-command-line-should-not-leak',
          effective: isImage
            ? {
                checkpoint: 'minimax-h3-image-int4.safetensors',
                ckpt_precision: 'int4',
                ckpt_role: 'image',
                lora: 'none',
                size: fakeImageSize(aspect, imgMp),
                frames: 1,
                gpu_device: 0,
                prompt: 'raw effective echo should not be copied',
              }
            : isUpscale
              ? {
                  upscaler: String(params.upscaler ?? 'relayvsr-x2'),
                  upscaler_family: String(params.upscaler ?? '').toLowerCase().includes('relay') ? 'relayvsr' : 'seedvr2',
                  scale: Number(params.scale ?? 2),
                  gpu_device: 0,
                  prompt: 'raw effective echo should not be copied',
                }
              : videoEffective,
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
        return;
      }
      if (method === 'POST' && url === '/api/upload') {
        const raw = await readRaw(req);
        const parsed = parseMultipartFile(raw, req.headers['content-type']);
        state.uploadCalls++;
        const n = state.uploadCalls;
        const outPath = `C:\\fake\\studio\\outputs\\uploads\\upload_${n}_${parsed.filename.replace(/[^A-Za-z0-9._-]/g, '_')}`;
        state.uploads.set(outPath, { bytes: parsed.data.length, name: parsed.filename });
        json(200, { ok: true, path: outPath, url: `/outputs/uploads/${n}`, filename: `${n}`, orig_name: parsed.filename, media_type: 'image', meta: {}, deduplicated: false, sha256: 'fake' });
        return;
      }
      if (method === 'POST' && url === '/api/generate/video') {
        const raw = await readRaw(req);
        const params = JSON.parse(raw.toString('utf8') || '{}');
        state.generateCalls++;
        state.lastGenerate = params;
        state.generateBodies.push(params);
        if (state.failNextGenerate) {
          state.failNextGenerate = false;
          json(400, { detail: '模型目录配置错误：C:\\fake\\models\\secret-command-line sk-secret-must-not-leak' });
          return;
        }
        if (!params.prompt || !String(params.prompt).trim()) {
          json(400, { detail: '缺少提示词' });
          return;
        }
        const isDub = String(params.video_submode || '') === 'dub' || !!String(params.dub_video || '').trim();
        if (isDub) {
          if (!params.dub_video || !state.uploads.has(String(params.dub_video))) {
            json(400, { detail: '待配音原视频不存在（请先上传）' });
            return;
          }
          if (String(params.audio_mode || '') !== 'generate') {
            json(400, { detail: '--dub 无损配音需要生成新音轨（audio_mode=generate）' });
            return;
          }
          if (params.first_frame && !state.uploads.has(String(params.first_frame))) {
            json(400, { detail: '首帧文件不存在（请先上传）' });
            return;
          }
        } else if (String(params.video_submode || '') === 'multiref') {
          const refs = Array.isArray(params.ref_items) ? params.ref_items.map(String) : [];
          if (!refs.length) {
            json(400, { detail: '多参考模式缺少参考图' });
            return;
          }
          for (const r of refs) {
            if (!state.uploads.has(r)) {
              json(400, { detail: '参考图文件不存在（请先上传）' });
              return;
            }
          }
        } else {
          if (!params.first_frame || !state.uploads.has(String(params.first_frame))) {
            json(400, { detail: '首帧文件不存在（请先上传）' });
            return;
          }
          if (params.last_frame && !state.uploads.has(String(params.last_frame))) {
            json(400, { detail: '尾帧文件不存在（请先上传）' });
            return;
          }
        }
        if (Number(params.batch_count ?? 1) !== 1) {
          json(400, { detail: '本轮只接受 batch_count=1' });
          return;
        }
        const id = `task_${String(++state.taskSeq).padStart(4, '0')}`;
        const seed = 424200 + state.taskSeq;
        const task = { id, kind: 'video', seed, prompt: String(params.prompt), params, createdAtMs: Date.now() };
        state.tasks.set(id, task);
        if (state.faults.dropNextGenerateResponse) {
          // the task WAS created, but the response is lost — this is the 提交待核对 scenario
          state.faults.dropNextGenerateResponse = false;
          req.socket.destroy();
          return;
        }
        const view = taskView(task);
        json(200, { ok: true, queued: 1, tasks: [view], queue: { active: null, pending: [view] } });
        return;
      }
      if (method === 'POST' && url === '/api/generate/image') {
        const raw = await readRaw(req);
        const params = JSON.parse(raw.toString('utf8') || '{}');
        state.imageGenerateCalls++;
        state.lastImageGenerate = params;
        state.imageGenerateBodies.push(params);
        if (state.faults.failNextImageGenerate) {
          state.faults.failNextImageGenerate = false;
          json(400, { detail: '模拟生图失败：C:\\fake\\models\\secret-command-line sk-secret-must-not-leak' });
          return;
        }
        if (!params.prompt || !String(params.prompt).trim()) {
          json(400, { detail: '缺少提示词' });
          return;
        }
        if (Number(params.batch_count ?? 1) !== 1) {
          json(400, { detail: '本轮只接受 batch_count=1' });
          return;
        }
        const id = `task_${String(++state.taskSeq).padStart(4, '0')}`;
        const seed = 524200 + state.taskSeq;
        const task = { id, kind: 'image', seed, prompt: String(params.prompt), params, createdAtMs: Date.now() };
        state.tasks.set(id, task);
        if (state.faults.dropNextGenerateResponse) {
          state.faults.dropNextGenerateResponse = false;
          req.socket.destroy();
          return;
        }
        const view = taskView(task);
        json(200, { ok: true, queued: 1, tasks: [view], queue: { active: null, pending: [view] } });
        return;
      }
      if (method === 'POST' && url === '/api/generate/upscale') {
        const raw = await readRaw(req);
        const params = JSON.parse(raw.toString('utf8') || '{}');
        state.upscaleGenerateCalls++;
        state.lastUpscaleGenerate = params;
        state.upscaleGenerateBodies.push(params);
        if (state.faults.failNextUpscaleGenerate) {
          state.faults.failNextUpscaleGenerate = false;
          json(400, { detail: '模拟放大失败：C:\\fake\\models\\secret-command-line sk-secret-must-not-leak' });
          return;
        }
        if (!params.input_path || !state.uploads.has(String(params.input_path))) {
          json(400, { detail: '输入文件不存在（请先上传）' });
          return;
        }
        if (Number(params.batch_count ?? 1) !== 1) {
          json(400, { detail: '本轮只接受 batch_count=1' });
          return;
        }
        const id = `task_${String(++state.taskSeq).padStart(4, '0')}`;
        const seed = 434300 + state.taskSeq;
        const task = { id, kind: 'upscale', seed, prompt: '', params, createdAtMs: Date.now() };
        state.tasks.set(id, task);
        if (state.faults.dropNextGenerateResponse) {
          state.faults.dropNextGenerateResponse = false;
          req.socket.destroy();
          return;
        }
        const view = taskView(task);
        json(200, { ok: true, queued: 1, tasks: [view], queue: { active: null, pending: [view] } });
        return;
      }
      if (method === 'GET' && url.startsWith('/api/history/')) {
        state.historyCalls++;
        const id = decodeURIComponent(url.slice('/api/history/'.length));
        const task = state.tasks.get(id);
        if (!task || state.faults.hideTaskIds.has(id)) {
          json(404, { detail: '找不到指定任务记录' });
          return;
        }
        json(200, { ok: true, task: taskView(task) });
        return;
      }
      if (method === 'GET' && url.startsWith('/outputs/videos/')) {
        state.outputCalls++;
        const name = decodeURIComponent(url.slice('/outputs/videos/'.length));
        const id = name.replace(/\.mp4$/i, '');
        if (!state.tasks.has(id) || !clipBytes) {
          json(404, { detail: '找不到输出文件' });
          return;
        }
        if (state.faults.failNextOutput) {
          state.faults.failNextOutput = false;
          json(500, { detail: '模拟输出读取失败' });
          return;
        }
        if (state.faults.cutNextOutput) {
          // copy interrupted midway: headers promise the full length, then the socket dies
          state.faults.cutNextOutput = false;
          res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': clipBytes.length, 'accept-ranges': 'bytes' });
          res.write(clipBytes.subarray(0, Math.min(1800, clipBytes.length)));
          res.destroy();
          return;
        }
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': clipBytes.length, 'accept-ranges': 'bytes' });
        res.end(clipBytes);
        return;
      }
      if (method === 'GET' && url.startsWith('/outputs/upscales/')) {
        state.outputCalls++;
        const name = decodeURIComponent(url.slice('/outputs/upscales/'.length));
        const id = name.replace(/\.mp4$/i, '');
        if (!state.tasks.has(id) || !clipBytes) {
          json(404, { detail: '找不到输出文件' });
          return;
        }
        if (state.faults.failNextOutput) {
          state.faults.failNextOutput = false;
          json(500, { detail: '模拟输出读取失败' });
          return;
        }
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': clipBytes.length, 'accept-ranges': 'bytes' });
        res.end(clipBytes);
        return;
      }
      if (method === 'GET' && url.startsWith('/outputs/images/')) {
        state.imageOutputCalls++;
        const name = decodeURIComponent(url.slice('/outputs/images/'.length));
        const id = name.replace(/\.png$/i, '');
        if (!state.tasks.has(id) || !imageBytes) {
          json(404, { detail: '找不到输出图片' });
          return;
        }
        if (state.faults.failNextOutput) {
          state.faults.failNextOutput = false;
          json(500, { detail: '模拟输出读取失败' });
          return;
        }
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': imageBytes.length });
        res.end(imageBytes);
        return;
      }
      json(404, { detail: 'not found' });
    } catch (error) {
      json(500, { detail: String(error?.message ?? error) });
    }
  });

  await new Promise((resolveListen) => server.listen(opts.port ?? 0, '127.0.0.1', resolveListen));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    state,
    clipPath,
    imagePath,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  };
}

const isCli = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const args = process.argv.slice(2);
  const portArg = args.find((a) => /^\d+$/.test(a));
  const stepArg = args.find((a) => a.startsWith('--step='));
  const clipArg = args.find((a) => a.startsWith('--clip='));
  const port = portArg ? Number(portArg) : 17861;
  const stepMs = stepArg ? Number(stepArg.slice('--step='.length)) : 900;
  const clipPath = clipArg ? resolve(clipArg.slice('--clip='.length)) : '';
  const fake = await createFakeStudio({ port, stepMs, clipPath });
  console.log(`fake studio listening at ${fake.url} (stepMs=${stepMs}, clip=${fake.clipPath})`);
  if (!clipArg) {
    // keep the generated temp clip path visible for manual inspection
    console.log(`generated clip: ${fake.clipPath} (${statSync(fake.clipPath).size} bytes)`);
  }
}
