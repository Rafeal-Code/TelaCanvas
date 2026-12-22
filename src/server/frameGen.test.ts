import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { StoryDeskApp } from './api';
import type { RenderInputStored, RenderJobsResult } from '../core/render';
import type { FrameJobsResult } from '../core/frameGen';
import type { Asset, Project } from '../core/types';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const OLD_PNG = Buffer.concat([PNG_1X1, Buffer.from('old-frame-marker')]);
const FORBIDDEN = ['sk-secret', 'lan-secret', 'llm_api_key', 'mcp_lan_token', 'secret-command-line', 'C:\\fake', 'raw effective echo'];

interface FakeImageStudio {
  baseUrl: string;
  previewCalls: number;
  generateCalls: number;
  imageOutputCalls: number;
  previewBodies: Record<string, unknown>[];
  generateBodies: Record<string, unknown>[];
  failPreviewReady: boolean;
  failGenerate: boolean;
  taskStatus: 'queued' | 'running' | 'done' | 'failed';
  taskId: string;
  taskSeed: number;
  close(): Promise<void>;
}

async function fakeImageStudio(): Promise<FakeImageStudio> {
  const fake: FakeImageStudio = {
    baseUrl: '',
    previewCalls: 0,
    generateCalls: 0,
    imageOutputCalls: 0,
    previewBodies: [],
    generateBodies: [],
    failPreviewReady: false,
    failGenerate: false,
    taskStatus: 'queued',
    taskId: 'task_img_001',
    taskSeed: 777001,
    close: async () => {},
  };
  const statusBody = () => ({
    version: '0.5.0',
    config: { models_dir: 'C:\\fake\\models', llm_api_key: 'sk-secret-must-not-leak', mcp_lan_token: 'lan-secret-must-not-leak' },
    env: { root_dir: 'C:\\fake\\tela', ram_total_gb: 32, gpus: [], doctor: { tela_version: '0.5.21' } },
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
    if (method === 'POST' && url === '/api/preview-cmd') {
      const raw = await readRaw(req);
      const body = JSON.parse(raw.toString('utf8') || '{}') as { task?: string; params?: Record<string, unknown> };
      const params = body.params ?? {};
      fake.previewCalls++;
      fake.previewBodies.push(params);
      return send(res, 200, {
        ok: true,
        cmd_display: 'tela.exe --secret-command-line-should-not-leak',
        effective: {
          checkpoint: 'minimax-h3-image-int4.safetensors',
          ckpt_precision: 'int4',
          ckpt_role: 'image',
          lora: 'none',
          size: '2560x1440',
          frames: 1,
          gpu_device: 0,
          prompt: 'raw effective echo should not be copied',
        },
        vram_plan: { level: 'ok', summary: 'ok', vram_total_gb: 12, safe_budget_gb: 9.6, est_active_gb: 8, est_stream_floor_gb: 4, stream_floor_tight: false, commit_tight: false, commit_avail_gb: 39, need_commit_gb: 20, vram_budget: '9gb' },
        conflicts: [],
        model_conflicts: [],
        readiness: fake.failPreviewReady ? { ready: false, reasons: ['生图模型未就绪（模拟）'] } : { ready: true, reasons: [] },
      });
    }
    if (method === 'POST' && url === '/api/generate/image') {
      const raw = await readRaw(req);
      const params = JSON.parse(raw.toString('utf8') || '{}') as Record<string, unknown>;
      fake.generateCalls++;
      fake.generateBodies.push(params);
      if (fake.failGenerate) return send(res, 400, { detail: '模拟生图失败：C:\\fake\\models\\secret-command-line sk-secret-must-not-leak' });
      if (!params.prompt || !String(params.prompt).trim()) return send(res, 400, { detail: '缺少提示词' });
      if (Number(params.batch_count) !== 1) return send(res, 400, { detail: '只接受 batch_count=1' });
      return send(res, 200, { ok: true, queued: 1, tasks: [{ id: fake.taskId, kind: 'image', status: 'queued', seed: fake.taskSeed }], queue: { active: null, pending: [] } });
    }
    if (method === 'GET' && url === `/api/history/${fake.taskId}`) {
      const status = fake.taskStatus;
      const done = status === 'done';
      return send(res, 200, {
        ok: true,
        task: {
          id: fake.taskId,
          kind: 'image',
          status,
          seed: fake.taskSeed,
          prompt: String(fake.generateBodies.at(-1)?.prompt ?? ''),
          error: status === 'failed' ? '生图失败（模拟）' : '',
          result_url: done ? '/outputs/images/out.png' : '',
          output_rel: done ? 'out.png' : '',
          output_name: done ? 'out.png' : '',
          output_path: done ? 'C:\\fake\\studio\\outputs\\images\\out.png' : '',
          title: 'fake image',
          elapsed_sec: done ? 1 : 0,
        },
      });
    }
    if (method === 'GET' && url === '/outputs/images/out.png') {
      fake.imageOutputCalls++;
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG_1X1.length });
      res.end(PNG_1X1);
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

async function makeBench(studioUrl: string) {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-framegen-'));
  const app = new StoryDeskApp({ dataDir: dir, pluginRoot: dir, workspace: dir });
  await app.handle('env.studio.save', { baseUrl: studioUrl, installDir: '' });
  const loaded = (await app.handle('sample.load', {})) as { ok: true; project: Project; path: string };
  const ep = loaded.project.episodes[0];
  const scene = loaded.project.scenes[ep.scenes[0]];
  const shotId = scene.shots[0];
  const otherShotId = scene.shots[1];
  const projectDir = dirname(loaded.path);
  // an existing first-frame image asset imported the normal way
  const png = join(dir, 'old.png');
  writeFileSync(png, OLD_PNG);
  const imported = (await app.handle('assets.importPaths', { paths: [png] })) as { ok: true; assets: Asset[] };
  const oldAsset = imported.assets[0];
  await app.handle('project.commit', { ops: [{ op: 'update_shot', id: shotId, patch: { firstFrame: oldAsset.id } }] });
  // an archived old video take frozen with the old first frame (simulates a previous render)
  const sha = createHash('sha256').update(OLD_PNG).digest('hex');
  const input: RenderInputStored = {
    shotId,
    sceneId: scene.id,
    episodeId: ep.id,
    displayNo: '1-1',
    projectId: loaded.project.id,
    prompt: '旧视频的提示词',
    promptNeg: '',
    promptSource: 'manual',
    duration: 5,
    aspect: '16:9',
    audioMode: 'generate',
    mp: '0.98',
    size: '1312x736',
    frames: 125,
    model: null,
    firstFrame: { assetId: oldAsset.id, name: 'old.png', bytes: OLD_PNG.length, width: 1, height: 1, file: oldAsset.file, sha256: sha },
    versionCount: 1,
  };
  mkdirSync(join(projectDir, '.storydesk'), { recursive: true });
  mkdirSync(join(projectDir, 'takes'), { recursive: true });
  const videoBytes = Buffer.from('old-video-bytes-must-stay');
  writeFileSync(join(projectDir, 'takes', 'tk_old.mp4'), videoBytes);
  const take = {
    id: 'tk_old',
    jobId: 'job_old',
    taskId: 'task_video_old',
    shotId,
    projectId: loaded.project.id,
    file: 'takes/tk_old.mp4',
    bytes: videoBytes.length,
    width: 1312,
    height: 736,
    duration: 5,
    seed: 5,
    modelLabel: 'FL2VA',
    studioVersion: '0.5.0',
    outputRel: 'old.mp4',
    input,
    needsReview: false,
    reviewNote: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    archivedAt: '2026-12-22T00:01:00.000Z',
  };
  writeFileSync(join(projectDir, '.storydesk', 'takes.json'), JSON.stringify({ version: 2, takes: [take] }, null, 2));
  await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotId, takeId: 'tk_old' }] });
  return { app, dir, projectDir, projectFile: loaded.path, shotId, otherShotId, oldAsset, videoBytes, takesFile: join(projectDir, '.storydesk', 'takes.json'), takesBefore: readFileSync(join(projectDir, '.storydesk', 'takes.json'), 'utf8') };
}

const jobsOf = async (app: StoryDeskApp): Promise<FrameJobsResult> => {
  const res = (await app.handle('frame.jobs', {})) as { ok: true } & FrameJobsResult;
  assert.equal(res.ok, true);
  return { jobs: res.jobs, candidates: res.candidates };
};

test('frame.generate: frozen image request, separate candidates, confirmation-only binding, old videos untouched', async () => {
  const fake = await fakeImageStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');

    // validation / readiness failures never call /api/generate/image or write frames
    await assert.rejects(
      () => bench.app.handle('frame.generate', { shotId: bench.shotId, prompt: '   ', aspect: '16:9' }),
      (e: { code?: string }) => e.code === 'params',
    );
    await assert.rejects(
      () => bench.app.handle('frame.generate', { shotId: bench.shotId, prompt: '雨夜码头', aspect: '21:9' }),
      (e: { code?: string }) => e.code === 'params',
    );
    fake.failPreviewReady = true;
    await assert.rejects(
      () => bench.app.handle('frame.generate', { shotId: bench.shotId, prompt: '雨夜码头', aspect: '16:9' }),
      (e: { code?: string; message?: string }) => e.code === 'not_ready' && /生图暂未就绪/.test(e.message ?? ''),
    );
    assert.equal(fake.generateCalls, 0);
    assert.deepEqual(await jobsOf(bench.app), { jobs: [], candidates: [] });
    fake.failPreviewReady = false;

    // successful generate: job queued, candidate not yet archived; project.json and old video untouched
    const previewsBefore = fake.previewCalls;
    const gen = (await bench.app.handle('frame.generate', {
      shotId: bench.shotId,
      prompt: '雨夜码头，黄色雨衣的少女提着灯回头，灯塔亮起',
      promptNeg: '文字水印',
      aspect: '16:9',
    })) as { ok: true } & FrameJobsResult;
    assert.equal(gen.ok, true);
    assert.equal(gen.jobs.length, 1);
    assert.equal(gen.jobs[0].stage, 'queued');
    assert.equal(gen.jobs[0].taskId, fake.taskId);
    assert.equal(gen.jobs[0].studioVersion, '0.5.0');
    assert.equal(gen.jobs[0].modelLabel, 'H3-Image 原生生图 · INT4');
    assert.equal(gen.candidates.length, 0);
    assert.equal(fake.generateCalls, 1);
    assert.equal(fake.previewCalls, previewsBefore + 1);
    const previewParams = fake.previewBodies.at(-1);
    const genParams = fake.generateBodies[0];
    assert.deepEqual(previewParams, genParams, 'preview-cmd and generate/image share the exact same frozen params');
    assert.equal(genParams.image_submode, 'standard');
    assert.equal(genParams.checkpoint, 'auto');
    assert.equal(genParams.lora, 'none');
    assert.equal(genParams.prompt, '雨夜码头，黄色雨衣的少女提着灯回头，灯塔亮起');
    assert.equal(genParams.prompt_neg, '文字水印');
    assert.equal(genParams.aspect, '16:9');
    assert.equal(genParams.megapixels, '4mp');
    assert.equal(genParams.batch_count, 1);
    assert.equal(genParams.seed, -1);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore, 'generation never edits project.json');
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore, 'old video take ledger untouched');

    // queued → generating → saving → ready (candidate archived once, idempotently)
    fake.taskStatus = 'running';
    let view = await jobsOf(bench.app);
    assert.equal(view.jobs[0].stage, 'generating');
    fake.taskStatus = 'done';
    view = await jobsOf(bench.app);
    assert.equal(view.jobs[0].stage, 'saving');
    assert.equal(view.candidates.length, 0);
    view = await jobsOf(bench.app);
    assert.equal(view.jobs[0].stage, 'ready');
    assert.equal(view.candidates.length, 1);
    const cand = view.candidates[0];
    assert.match(cand.id, /^fc_/);
    assert.equal(cand.shotId, bench.shotId);
    assert.equal(cand.prompt, '雨夜码头，黄色雨衣的少女提着灯回头，灯塔亮起');
    assert.equal(cand.promptNeg, '文字水印');
    assert.equal(cand.aspect, '16:9');
    assert.equal(cand.megapixels, '4mp');
    assert.equal(cand.seed, fake.taskSeed);
    assert.equal(cand.taskId, fake.taskId);
    assert.equal(cand.modelLabel, 'H3-Image 原生生图 · INT4');
    assert.equal(cand.width, 1);
    assert.equal(cand.height, 1);
    assert.equal(cand.available, true);
    assert.match(cand.file, /^frames\/fc_.*\.png$/);
    assert.ok(existsSync(join(bench.projectDir, cand.file)));
    assert.equal(fake.taskStatus === 'done' ? view.jobs.length : 0, 1);
    // second poll creates no duplicate candidate
    const again = await jobsOf(bench.app);
    assert.equal(again.candidates.length, 1);
    assert.equal(again.jobs[0].stage, 'ready');
    // still not bound: project.json firstFrame unchanged, old video take unchanged
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore);
    // view payload never leaks paths, keys, or raw commands
    const json = JSON.stringify(gen) + JSON.stringify(view);
    for (const bad of FORBIDDEN) assert.equal(json.includes(bad), false, `frame view leaked ${bad}`);
    assert.equal(json.includes('studioBaseUrl'), false);

    // reading the candidate image via the controlled RPC works
    const read = (await bench.app.handle('frame.read', { id: cand.id })) as { ok: true; dataBase64: string; mime: string };
    assert.equal(read.ok, true);
    assert.equal(read.mime, 'image/png');
    assert.deepEqual(Buffer.from(read.dataBase64, 'base64'), PNG_1X1);

    // binding requires an explicit materialize + project commit: not automatic, wrong shot refused
    await assert.rejects(
      () => bench.app.handle('frame.materialize', { shotId: bench.otherShotId, id: cand.id }),
      (e: { code?: string }) => e.code === 'params',
    );
    const mat = (await bench.app.handle('frame.materialize', { shotId: bench.shotId, id: cand.id })) as { ok: true; asset: Asset };
    assert.equal(mat.ok, true);
    const asset = mat.asset;
    assert.equal(asset.id, `a_${cand.id}`);
    assert.equal(asset.kind, 'image');
    assert.match(asset.file, /^assets\/fc_.*\.png$/);
    assert.ok(existsSync(join(bench.projectDir, asset.file)));
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore, 'materialize alone still does not bind');
    const committed = (await bench.app.handle('project.commit', {
      ops: [
        { op: 'add_asset', asset },
        { op: 'update_shot', id: bench.shotId, patch: { firstFrame: asset.id } },
      ],
    })) as { ok: true; project: Project };
    assert.equal(committed.ok, true);
    assert.equal(committed.project.shots[bench.shotId].firstFrame, asset.id);
    assert.ok(committed.project.assets[asset.id]);
    assert.ok(committed.project.assets[bench.oldAsset.id], 'old first-frame asset is kept');
    // old video take and file unchanged; its frozen input still points at the OLD first frame
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore);
    assert.deepEqual(readFileSync(join(bench.projectDir, 'takes', 'tk_old.mp4')), bench.videoBytes);
    const renderJobs = (await bench.app.handle('render.jobs', {})) as { ok: true } & RenderJobsResult;
    assert.equal(renderJobs.takes.length, 1);
    assert.equal(renderJobs.takes[0].input.firstFrame?.assetId, bench.oldAsset.id);
    assert.equal(renderJobs.takes[0].available, true);
    assert.ok(renderJobs.takes[0].inputDiff.some((d) => d.field === 'firstFrame'));
    assert.equal(renderJobs.takes[0].inputStale, true);

    // a second candidate: earlier candidate stays queryable with its own frozen input; binding V2 works
    fake.taskId = 'task_img_002';
    fake.taskSeed = 777002;
    fake.taskStatus = 'queued';
    const gen2 = (await bench.app.handle('frame.generate', {
      shotId: bench.shotId,
      prompt: '第二版：雨停后的码头，灯塔光束扫过海面',
      promptNeg: '',
      aspect: '9:16',
    })) as { ok: true } & FrameJobsResult;
    assert.equal(gen2.jobs.filter((j) => j.active).length, 1);
    fake.taskStatus = 'done';
    await jobsOf(bench.app);
    view = await jobsOf(bench.app);
    assert.equal(view.candidates.length, 2);
    const cand2 = view.candidates.find((c) => c.id !== cand.id)!;
    assert.equal(cand2.aspect, '9:16');
    assert.equal(cand2.prompt, '第二版：雨停后的码头，灯塔光束扫过海面');
    const firstStill = view.candidates.find((c) => c.id === cand.id)!;
    assert.equal(firstStill.prompt, '雨夜码头，黄色雨衣的少女提着灯回头，灯塔亮起');
    assert.equal(firstStill.aspect, '16:9');

    const mat2 = (await bench.app.handle('frame.materialize', { shotId: bench.shotId, id: cand2.id })) as { ok: true; asset: Asset };
    const committed2 = (await bench.app.handle('project.commit', {
      ops: [
        { op: 'add_asset', asset: mat2.asset },
        { op: 'update_shot', id: bench.shotId, patch: { firstFrame: mat2.asset.id } },
      ],
    })) as { ok: true; project: Project };
    assert.equal(committed2.project.shots[bench.shotId].firstFrame, mat2.asset.id);
    assert.ok(committed2.project.assets[asset.id]);
    // both frame candidates still exist; old video still intact with old frozen input
    const after2 = await jobsOf(bench.app);
    assert.equal(after2.candidates.length, 2);
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore);
    assert.deepEqual(readFileSync(join(bench.projectDir, 'takes', 'tk_old.mp4')), bench.videoBytes);
    // existing image asset can still be attached directly by the normal op (已有图仍可直接挂)
    const direct = (await bench.app.handle('project.commit', {
      ops: [{ op: 'update_shot', id: bench.shotId, patch: { firstFrame: bench.oldAsset.id } }],
    })) as { ok: true; project: Project };
    assert.equal(direct.project.shots[bench.shotId].firstFrame, bench.oldAsset.id);
    // add_asset path validation refuses escaping the assets folder
    await assert.rejects(
      () => bench.app.handle('project.commit', { ops: [{ op: 'add_asset', asset: { ...asset, id: 'a_evil', file: '../project.json', kind: 'image', name: 'x', label: '', tags: [], bytes: 1 } }] }),
      (e: { code?: string }) => e.code === 'params',
    );
  } finally {
    await fake.close();
  }
});

test('frame.generate: Studio rejection leaves a failed job and never creates a candidate or binds', async () => {
  const fake = await fakeImageStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    fake.failGenerate = true;
    await assert.rejects(
      () => bench.app.handle('frame.generate', { shotId: bench.shotId, prompt: '雨夜码头', aspect: '16:9' }),
      (e: { code?: string; message?: string }) => e.code === 'studio' && /拒绝了这次提交/.test(e.message ?? ''),
    );
    const view = await jobsOf(bench.app);
    assert.equal(view.jobs.length, 1);
    assert.equal(view.jobs[0].stage, 'failed');
    assert.ok(view.jobs[0].error);
    assert.equal(view.candidates.length, 0);
    assert.equal(existsSync(join(bench.projectDir, 'frames')), false);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore);
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore);
    // failure message must not leak Studio paths/secrets
    for (const bad of FORBIDDEN) assert.equal(JSON.stringify(view).includes(bad), false, `failed job leaked ${bad}`);
  } finally {
    await fake.close();
  }
});

test('frame.generate: task failure from Studio history is shown as 生成失败 without candidate', async () => {
  const fake = await fakeImageStudio();
  try {
    const bench = await makeBench(fake.baseUrl);
    await bench.app.handle('frame.generate', { shotId: bench.shotId, prompt: '雨夜码头', aspect: '16:9' });
    fake.taskStatus = 'failed';
    const view = await jobsOf(bench.app);
    assert.equal(view.jobs[0].stage, 'failed');
    assert.equal(view.jobs[0].error, '生图失败（模拟）');
    assert.equal(view.candidates.length, 0);
  } finally {
    await fake.close();
  }
});
