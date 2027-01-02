// Fake Tela Studio 0.5.x for tests and e2e runs. Implements only the loopback endpoints the
// TelaCanvas host uses, with injectable faults. It fakes status / queue / task / preview-cmd /
// upload / generate (video, image, swap, upscale) / history / outputs, and records every call to
// an endpoint the host is never allowed to touch (cancel, queue delete/clear/pause).
//
//   import { startFakeStudio } from './e2e/fake-studio.mjs'
//   const fake = await startFakeStudio({ port: 0, stepMs: 150 })
//   const baseUrl = fake.baseUrl          // http://127.0.0.1:<port>
//   fake.state()                          // counters, last requests, uploads, tasks, faults
//   fake.admin({ op: 'fault', name: 'dropNextGenerateResponse' })
//   await fake.close()
//
// CLI: node e2e/fake-studio.mjs [--port=17861] [--step=600] [--pidfile=<file>]
// The one-click install's steps talk to /api/fix-all-env, /api/download-bundle and /api/task:
// each starts a single maintenance task (env_fix / download) that lasts one or two steps; the
// fault failNextDownload makes the download end with Studio's own error text.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FAKE_ROOT = 'C:\\fake\\tela';
const FAKE_UPLOADS = `${FAKE_ROOT}\\outputs\\uploads`;
const FORBIDDEN = [
  { method: 'POST', match: (u) => u === '/api/task/cancel' || u === '/api/queue/clear' || u === '/api/queue/pause' || u.startsWith('/api/history/') && u.endsWith('/rerun') },
  { method: 'DELETE', match: (u) => u.startsWith('/api/queue') || u.startsWith('/api/history') || u.startsWith('/api/gallery') },
];

export const FAKE_SECRET = 'sk-fake-secret-must-not-leak';
export const FAKE_LAN_TOKEN = 'lan-fake-secret-must-not-leak';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** A minimal MP4-looking buffer (ftyp box) for machines without ffmpeg. */
function syntheticMp4() {
  const head = Buffer.alloc(1024);
  head.writeUInt32BE(0x18, 0);
  head.write('ftypisom', 4, 'ascii');
  head.writeUInt32BE(0x200, 16);
  head.write('isomiso2avc1mp41', 24, 'ascii');
  return head;
}

/** Generate a tiny real MP4 with ffmpeg; returns null when ffmpeg is unavailable. */
export function makeTinyClip(dest, seconds = 0.4, size = '320x180') {
  try {
    execFileSync(
      'ffmpeg',
      [
        '-v', 'error', '-nostdin', '-y', '-threads', '1',
        '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24:duration=${seconds}`,
        '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', dest,
      ],
      { windowsHide: true, stdio: 'pipe' },
    );
    return dest;
  } catch {
    return null;
  }
}

export function makeTinyImage(dest, size = '320x180') {
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=1:duration=1`, '-frames:v', '1', dest], { windowsHide: true, stdio: 'pipe' });
    return dest;
  } catch {
    return null;
  }
}

function loadClip(path, fallback) {
  if (path && existsSync(path)) return readFileSync(path);
  const dir = mkdtempSync(join(tmpdir(), 'fake-studio-'));
  const made = fallback(join(dir, `media_${Date.now()}_${Math.floor(Math.random() * 1e6)}`));
  return made && existsSync(made) ? readFileSync(made) : syntheticMp4();
}

function parseMultipart(body, contentType) {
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
  const nameMatch = /name="([^"]*)"/i.exec(headerText);
  const next = body.indexOf(sep, headerEnd + 4);
  const end = next >= 0 ? next : body.length;
  let data = body.subarray(headerEnd + 4, end);
  if (data.length >= 2 && data[data.length - 2] === 13 && data[data.length - 1] === 10) data = data.subarray(0, data.length - 2);
  return { filename: fn ? fn[1] : 'upload.bin', field: nameMatch ? nameMatch[1] : '', data };
}

export async function startFakeStudio(opts = {}) {
  const stepMs = Number.isFinite(opts.stepMs) ? opts.stepMs : 600;
  const clips = opts.clips || {};
  const tmp = mkdtempSync(join(tmpdir(), 'fake-studio-media-'));
  const videoBytes = loadClip(clips.video, (p) => makeTinyClip(`${p}.mp4`));
  const imageBytes = clips.image && existsSync(clips.image) ? readFileSync(clips.image) : PNG_1X1;

  const state = {
    version: '0.5.9',
    requests: [],
    statusCalls: 0,
    uploadCalls: 0,
    previewCalls: 0,
    generateCalls: 0,
    queueCalls: 0,
    historyCalls: 0,
    outputCalls: 0,
    forbidden: [],
    lastPreview: null,
    lastGenerate: null,
    generateBodies: [],
    uploads: new Map(), // path -> { name, bytes, data }
    tasks: new Map(), // id -> task
    taskSeq: 0,
    stepMs,
    preview: { ready: true, reasons: [] },
    overrides: new Map(), // taskId -> status
    // The maintenance task Studio runs one at a time (env_fix / download); its type and error stay after it ends.
    system: { running: false, type: '', title: '', progress: '', startedAt: 0, items: [], lastError: '', fail: false, modelsReady: false, videoReady: false },
    fixAllCalls: 0,
    bundleBodies: [],
    faults: {
      rejectNextGenerate: false,
      errorNextGenerate: false,
      dropNextGenerateResponse: false,
      failNextTask: false,
      hideTaskHistory: new Set(),
      cutNextOutput: false,
      failNextOutput: false,
      failNextDownload: false,
    },
  };

  const now = () => Date.now();
  const systemMs = (type) => state.stepMs * (type === 'download' ? 2 : 1);
  /** The maintenance task as Studio's /api/task tells it; a finished task keeps its type and error. */
  const systemView = () => {
    const s = state.system;
    if (s.running && now() - s.startedAt >= systemMs(s.type)) {
      s.running = false;
      s.progress = '总耗时 1 秒';
      s.items = s.items.map((i) => ({ ...i, state: s.fail ? 'failed' : 'done', percent: s.fail ? i.percent : 100 }));
      if (s.type === 'download') {
        if (s.fail) s.lastError = '模型 dit_image_int4 下载失败：连接被重置';
        else {
          s.modelsReady = true;
          if (s.items.some((i) => i.id.startsWith('dit_fl2va'))) s.videoReady = true;
        }
      }
    }
    const age = now() - s.startedAt;
    const fraction = s.running ? Math.min(0.95, age / systemMs(s.type)) : 1;
    return {
      running: s.running,
      task_type: s.type,
      title: s.title,
      progress_text: s.running ? (s.type === 'download' ? `正在下载基础模型 ${Math.round(fraction * 100)}%` : '正在补齐运行环境…') : s.progress,
      elapsed_sec: Math.round(age / 1000),
      elapsed_text: '',
      last_error: s.lastError,
      last_result: null,
      download_items: s.items.map((i) => (s.running ? { ...i, percent: Math.max(i.percent, Math.round(fraction * 100)) } : i)),
      queue: queueSnapshot(),
    };
  };
  const startSystem = (type, title, items, fail = false) => {
    if (state.system.running) return false;
    state.system = { running: true, type, title, progress: '', startedAt: now(), items, lastError: '', fail, modelsReady: state.system.modelsReady, videoReady: state.system.videoReady };
    return true;
  };
  const statusOf = (task) => {
    if (state.overrides.has(task.id)) return state.overrides.get(task.id);
    const age = now() - task.createdAtMs;
    if (task.failed) return 'failed';
    if (age >= state.stepMs * 2) return 'done';
    if (age >= state.stepMs) return 'running';
    return 'queued';
  };

  const folderOf = (kind) => (kind === 'image' ? 'images' : kind === 'upscale' ? 'upscales' : kind === 'swap' ? 'swaps' : 'videos');
  const extOf = (kind) => (kind === 'image' ? 'png' : 'mp4');

  const outputUrl = (task, shotIndex) => {
    const folder = folderOf(task.kind);
    const base = `${task.id}`;
    const file = shotIndex ? `${base}_shot${String(shotIndex).padStart(2, '0')}.mp4` : `${base}.${extOf(task.kind)}`;
    return { url: `/outputs/${folder}/${file}`, name: file, rel: file, path: `${FAKE_ROOT}\\outputs\\${folder}\\${file}` };
  };

  const taskView = (task) => {
    const status = statusOf(task);
    const view = {
      id: task.id,
      kind: task.kind,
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
      elapsed_sec: status === 'done' ? (state.stepMs * 2) / 1000 : 0,
      elapsed_text: '',
      progress_text: status === 'queued' ? '排队等待中...' : status === 'running' ? '生成中 42%' : status === 'done' ? '总耗时' : '',
      result: null,
      result_url: '',
      output_name: '',
      output_rel: '',
      output_path: '',
      error: status === 'failed' ? task.errorText : '',
    };
    if (status === 'done') {
      const main = outputUrl(task, 0);
      view.result_url = main.url;
      view.output_rel = main.rel;
      view.output_name = main.name;
      view.output_path = main.path;
      view.result = { kind: task.kind, path: main.path, url: main.url, name: main.name, rel: main.rel, output_rel: main.rel, seed: task.seed };
      if (task.splitClips) {
        view.result.split_clips = [1, 2].map((i) => ({ shot_index: i, ...outputUrl(task, i) }));
      }
    }
    return view;
  };

  const queueSnapshot = () => {
    const views = [...state.tasks.values()].map(taskView);
    const active = views.find((v) => v.status === 'running') ?? null;
    const pending = views.filter((v) => v.status === 'queued');
    return {
      paused: false,
      system_busy: false,
      system_title: '',
      active,
      pending,
      pending_count: pending.length,
      total_queued: (active ? 1 : 0) + pending.length,
      history_count: views.filter((v) => ['done', 'failed', 'canceled'].includes(v.status)).length,
    };
  };

  const modelConfig = {model_download_source:'auto'};
  const catalogItem = {id:'test_image',name:'测试图像模型',filename:'sample.safetensors',size_gb:1,installed:false};
  const statusBody = () => ({
    version: state.version,
    config: { ...modelConfig, models_dir: 'C:\\fake\\models', llm_api_key: FAKE_SECRET, mcp_lan_token: FAKE_LAN_TOKEN, mcp_lan_enabled: false },
    llm_enabled: true,
    env: {
      root_dir: FAKE_ROOT,
      ram_total_gb: 32,
      active_gpu_device: 0,
      gpus: [{ index: 0, name: 'NVIDIA GeForce RTX 4060 Laptop GPU', driver_version: '591.74', vram_total_gb: 8, vram_free_gb: 5.2, gpu_cc: 89 }],
      cublas_ok: true,
      ffmpeg_ok: true,
      ffmpeg_path: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
      doctor: { tela_exists: true, tela_version: '0.5.26', gpu_name: 'NVIDIA GeForce RTX 4060 Laptop GPU', vram_total_gb: 8, vram_free_gb: 5.2 },
      driver: { driver_version: '591.74' },
    },
    models: { catalog: [catalogItem], incompatible_dit: [], ready_for_image: state.system.modelsReady, ready_for_video: state.system.videoReady },
    queue: queueSnapshot(),
    mcp: { enabled: false, token: FAKE_LAN_TOKEN },
    task: state.system.type ? systemView() : { running: !!queueSnapshot().active, task_type: '', title: '', progress_text: queueSnapshot().active?.progress_text ?? '', elapsed_sec: 0, elapsed_text: '', last_error: '', last_result: null, download_items: [] },
  });

  const readRaw = (req) =>
    new Promise((resolveRead, rejectRead) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolveRead(Buffer.concat(chunks)));
      req.on('error', rejectRead);
    });

  function admin(op) {
    if (!op || typeof op !== 'object') return { ok: false, error: 'bad op' };
    switch (op.op) {
      case 'fault': {
        const name = String(op.name ?? '');
        if (name === 'hideTaskHistory') {
          if (op.value === false) state.faults.hideTaskHistory.delete(String(op.taskId ?? ''));
          else state.faults.hideTaskHistory.add(String(op.taskId ?? ''));
        } else if (Object.prototype.hasOwnProperty.call(state.faults, name)) {
          state.faults[name] = op.value === undefined ? true : op.value;
        } else return { ok: false, error: `unknown fault ${name}` };
        return { ok: true, faults: publicFaults() };
      }
      case 'clearFaults':
        for (const k of Object.keys(state.faults)) {
          if (state.faults[k] instanceof Set) state.faults[k].clear();
          else state.faults[k] = false;
        }
        state.overrides.clear();
        return { ok: true };
      case 'setStatus':
        state.overrides.set(String(op.taskId ?? ''), String(op.status ?? 'queued'));
        return { ok: true };
      case 'setPreview':
        state.preview = { ready: op.ready !== false, reasons: Array.isArray(op.reasons) ? op.reasons.map(String) : [] };
        return { ok: true };
      case 'setVersion':
        state.version = String(op.version ?? '0.5.9');
        return { ok: true };
      case 'reset':
        state.tasks.clear();
        state.uploads.clear();
        state.overrides.clear();
        state.system = { running: false, type: '', title: '', progress: '', startedAt: 0, items: [], lastError: '', fail: false, modelsReady: false, videoReady: false };
        return { ok: true };
      default:
        return { ok: false, error: 'unknown op' };
    }
  }

  const publicFaults = () => ({
    rejectNextGenerate: state.faults.rejectNextGenerate,
    errorNextGenerate: state.faults.errorNextGenerate,
    dropNextGenerateResponse: state.faults.dropNextGenerateResponse,
    failNextTask: state.faults.failNextTask,
    cutNextOutput: state.faults.cutNextOutput,
    failNextOutput: state.faults.failNextOutput,
    failNextDownload: state.faults.failNextDownload,
    hidden: [...state.faults.hideTaskHistory],
  });

  const publicState = () => ({
    version: state.version,
    statusCalls: state.statusCalls,
    uploadCalls: state.uploadCalls,
    previewCalls: state.previewCalls,
    generateCalls: state.generateCalls,
    queueCalls: state.queueCalls,
    historyCalls: state.historyCalls,
    outputCalls: state.outputCalls,
    forbidden: state.forbidden.slice(),
    lastPreview: state.lastPreview,
    lastGenerate: state.lastGenerate,
    uploads: [...state.uploads.values()].map((u) => ({ path: u.path, name: u.name, bytes: u.bytes })),
    tasks: [...state.tasks.values()].map((t) => ({ id: t.id, kind: t.kind, seed: t.seed, status: statusOf(t), params: t.params })),
    queue: queueSnapshot(),
    faults: publicFaults(),
    requests: state.requests.slice(-60),
    fixAllCalls: state.fixAllCalls,
    bundleBodies: state.bundleBodies.slice(),
    system: { type: state.system.type, running: state.system.running, lastError: state.system.lastError, modelsReady: state.system.modelsReady, videoReady: state.system.videoReady },
  });

  const server = createServer(async (req, res) => {
    const url = req.url ?? '';
    const method = (req.method ?? '').toUpperCase();
    state.requests.push({ method, url });
    const json = (status, body) => {
      const text = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
      res.end(text);
    };
    try {
      for (const rule of FORBIDDEN) {
        if (rule.method === method && rule.match(url.split('?')[0])) state.forbidden.push({ method, url });
      }
      if (method === 'GET' && (url === '/' || url.startsWith('/?'))) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>fake Tela Studio</title><p>fake</p>');
        return;
      }
      if (method === 'POST' && url === '/api/settings') {
        const spec = JSON.parse((await readRaw(req)).toString());
        modelConfig.model_download_source=spec.model_download_source;
        json(200,{ok:true});return;
      }
      if (method === 'POST' && url === '/api/download-models') {
        const spec = JSON.parse((await readRaw(req)).toString());
        catalogItem.installed = spec.model_ids?.[0]===catalogItem.id && spec.download_source==='modelscope';
        json(200,{ok:catalogItem.installed});return;
      }
      if (method === 'GET' && url === '/api/status') {
        state.statusCalls++;
        json(200, statusBody());
        return;
      }
      if (method === 'GET' && url === '/api/queue') {
        state.queueCalls++;
        json(200, queueSnapshot());
        return;
      }
      if (method === 'GET' && url === '/api/task') {
        if (state.system.type) {
          json(200, systemView());
          return;
        }
        const q = queueSnapshot();
        json(200, { running: !!q.active, task_type: q.active?.kind ?? '', title: q.active?.title ?? '', progress_text: q.active?.progress_text ?? '', elapsed_sec: 0, elapsed_text: '', last_error: '', last_result: null, download_items: [], queue: q });
        return;
      }
      if (method === 'POST' && url === '/api/fix-all-env') {
        state.fixAllCalls++;
        if (!startSystem('env_fix', '一键修复环境', [])) {
          json(409, { detail: '系统任务正在进行中' });
          return;
        }
        json(200, { ok: true });
        return;
      }
      if (method === 'POST' && url === '/api/download-bundle') {
        const body = JSON.parse((await readRaw(req)).toString('utf8') || '{}');
        state.bundleBodies.push(body);
        const playstyles = Array.isArray(body.playstyles) ? body.playstyles : [];
        const ids = ['qwen3vl_int4', 'video_vae_int8', 'audio_vae_fp32', 'image_vae_2d'];
        if (playstyles.includes('image')) ids.push('dit_image_int4');
        if (playstyles.includes('video')) ids.push('dit_fl2va_int8');
        const fail = state.faults.failNextDownload === true;
        if (fail) state.faults.failNextDownload = false;
        if (!startSystem('download', '一键配齐模型', ids.map((id) => ({ id, name: id, state: 'downloading', percent: 5 })), fail)) {
          json(409, { detail: '系统任务正在进行中' });
          return;
        }
        json(200, { ok: true, models_dir: String(body.path ?? ''), precision: 'int4', queued_models: ids.length, model_ids: ids, download_source: String(body.download_source ?? 'auto') });
        return;
      }
      if (method === 'GET' && url === '/api/thumb') {
        // 0.5.1+ route; a 404 JSON must not break anything
        json(404, { detail: 'no thumbnail' });
        return;
      }
      if (method === 'POST' && (url === '/__fake/admin' || url === '/__fake/state')) {
        const raw = await readRaw(req);
        let body = {};
        try {
          body = JSON.parse(raw.toString('utf8') || '{}');
        } catch {
          body = {};
        }
        json(200, url.endsWith('/state') ? publicState() : admin(body));
        return;
      }
      if (method === 'GET' && url === '/__fake/state') {
        json(200, publicState());
        return;
      }
      if (method === 'POST' && url === '/api/preview-cmd') {
        const raw = await readRaw(req);
        const body = JSON.parse(raw.toString('utf8') || '{}');
        state.previewCalls++;
        state.lastPreview = { task: body.task, params: body.params };
        const params = body.params ?? {};
        json(200, {
          ok: true,
          cmd_display: `tela.exe render --checkpoint fake.safetensors --out ${String(params.out_name ?? 'out')} --secret-command-line-must-not-leak`,
          effective: { prompt: 'raw effective echo should not be copied' },
          conflicts: [],
          model_conflicts: [],
          has_errors: false,
          has_hard_errors: false,
          has_warnings: false,
          readiness: { ready: state.preview.ready, reasons: state.preview.reasons.slice() },
        });
        return;
      }
      if (method === 'POST' && url === '/api/upload') {
        const raw = await readRaw(req);
        const parsed = parseMultipart(raw, req.headers['content-type']);
        state.uploadCalls++;
        const path = `${FAKE_UPLOADS}\\${parsed.filename.replace(/[^A-Za-z0-9._-]/g, '_')}`;
        state.uploads.set(path, { path, name: parsed.filename, bytes: parsed.data.length, data: parsed.data, field: parsed.field });
        json(200, { ok: true, path, url: `/outputs/uploads/${parsed.filename}`, filename: parsed.filename, orig_name: parsed.filename, media_type: 'image', meta: {}, deduplicated: false, sha256: 'fake' });
        return;
      }
      if (method === 'POST' && url.startsWith('/api/generate/')) {
        const kind = url.slice('/api/generate/'.length);
        if (!['video', 'image', 'swap', 'upscale'].includes(kind)) {
          json(404, { detail: 'not found' });
          return;
        }
        const raw = await readRaw(req);
        const params = JSON.parse(raw.toString('utf8') || '{}');
        state.generateCalls++;
        state.lastGenerate = { kind, params };
        state.generateBodies.push({ kind, params });
        if (state.faults.rejectNextGenerate) {
          state.faults.rejectNextGenerate = false;
          json(400, { detail: `模型目录配置错误：C:\\fake\\models\\missing ${FAKE_SECRET}` });
          return;
        }
        if (state.faults.errorNextGenerate) {
          state.faults.errorNextGenerate = false;
          json(500, { detail: 'internal fake error' });
          return;
        }
        const mediaParam = { video: ['first_frame', 'last_frame', 'extend_clip', 'dub_video'], image: ['canvas_path', 'mask_path'], swap: ['role_image', 'guide_video'], upscale: ['input_path'] }[kind] ?? [];
        for (const key of mediaParam) {
          if (params[key] && !state.uploads.has(String(params[key]))) {
            json(400, { detail: `素材文件不存在：${key}（请先上传）` });
            return;
          }
        }
        const batch = Math.max(1, Math.min(10, Number(params.batch_count ?? 1) || 1));
        const tasks = [];
        for (let i = 0; i < batch; i++) {
          const id = `task_${String(++state.taskSeq).padStart(4, '0')}`;
          const seed = 424200 + state.taskSeq;
          const isShots = kind === 'video' && String(params.video_submode ?? '') === 'shots' && Array.isArray(params.shots) && params.shots.length >= 2 && !!params.shots_split_export;
          state.tasks.set(id, { id, kind, seed, prompt: String(params.prompt ?? params.custom_prompt ?? ''), params, createdAtMs: Date.now(), splitClips: isShots, failed: false, errorText: '' });
          tasks.push(taskView(state.tasks.get(id)));
        }
        if (state.faults.failNextTask) {
          state.faults.failNextTask = false;
          const last = state.tasks.get(tasks[tasks.length - 1].id);
          last.failed = true;
          last.errorText = `模拟生成失败：CUDA out of memory at ${FAKE_ROOT}\\bin\\tela.exe key=${FAKE_SECRET}`;
        }
        if (state.faults.dropNextGenerateResponse) {
          // the tasks WERE created; the response is lost — this is the 提交结果未知 scenario
          state.faults.dropNextGenerateResponse = false;
          req.socket.destroy();
          return;
        }
        json(200, { ok: true, queued: tasks.length, tasks, queue: { active: null, pending: tasks } });
        return;
      }
      if (method === 'GET' && url.startsWith('/api/history/')) {
        state.historyCalls++;
        const id = decodeURIComponent(url.slice('/api/history/'.length));
        const task = state.tasks.get(id);
        if (!task || state.faults.hideTaskHistory.has(id)) {
          json(404, { detail: '找不到指定任务记录' });
          return;
        }
        json(200, { ok: true, task: taskView(task) });
        return;
      }
      if (method === 'GET' && url.startsWith('/outputs/')) {
        state.outputCalls++;
        const rel = decodeURIComponent(url.slice('/outputs/'.length));
        const [folder, ...rest] = rel.split('/');
        const file = rest.join('/');
        if (folder === 'uploads') {
          const entry = [...state.uploads.values()].find((u) => u.name === file);
          if (!entry) {
            json(404, { detail: '找不到上传文件' });
            return;
          }
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': entry.data.length });
          res.end(entry.data);
          return;
        }
        const id = file.replace(/(_shot\d+)?\.(mp4|png)$/i, '');
        const task = state.tasks.get(id);
        if (!task || statusOf(task) !== 'done') {
          json(404, { detail: '找不到输出文件' });
          return;
        }
        const bytes = task.kind === 'image' ? imageBytes : videoBytes;
        if (state.faults.failNextOutput) {
          state.faults.failNextOutput = false;
          json(500, { detail: '模拟输出读取失败' });
          return;
        }
        if (state.faults.cutNextOutput) {
          // headers promise the full length, then the socket dies halfway
          state.faults.cutNextOutput = false;
          res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': bytes.length, 'accept-ranges': 'bytes' });
          res.write(bytes.subarray(0, Math.max(1, Math.floor(bytes.length / 2))));
          res.destroy();
          return;
        }
        res.writeHead(200, { 'content-type': task.kind === 'image' ? 'image/png' : 'video/mp4', 'content-length': bytes.length, 'accept-ranges': 'bytes' });
        res.end(bytes);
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
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    state: publicState,
    admin,
    close: () =>
      new Promise((resolveClose) => {
        server.closeAllConnections?.();
        server.close(() => resolveClose());
      }),
    mediaDir: tmp,
  };
}

const isCli = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const args = process.argv.slice(2);
  const portArg = args.find((a) => a.startsWith('--port=') || /^\d+$/.test(a));
  const stepArg = args.find((a) => a.startsWith('--step='));
  const pidArg = args.find((a) => a.startsWith('--pidfile='));
  const port = portArg ? Number(portArg.replace('--port=', '')) : 17861;
  const stepMs = stepArg ? Number(stepArg.slice('--step='.length)) : 600;
  const fake = await startFakeStudio({ port, stepMs });
  console.log(`fake Tela Studio listening at ${fake.baseUrl} (stepMs=${stepMs})`);
  // Launched by something else (the host's "start Studio"): it learns this process's PID from the file, to end exactly this one later.
  if (pidArg) writeFileSync(pidArg.slice('--pidfile='.length), String(process.pid));
  writeFileSync(join(fake.mediaDir, 'README.txt'), 'fake studio media scratch folder; safe to delete\n');
}
