import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSampleProject } from '../core/sample';
import { createProject } from '../core/defaults';
import type { RenderInputStored } from '../core/render';
import { buildRoughcutPlan, exportRoughcut, RoughcutError } from './roughcut';
import type { VideoProbeMeta } from './roughcut';
import type { StoredRenderTake } from './render';
import type { MediaRun } from './media';

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-roughcut-'));
  return dir;
}

function inputFor(project: { id: string }, shotId: string, sceneId: string, episodeId: string): RenderInputStored {
  const shot = (project as unknown as { shots: Record<string, { duration: number }> }).shots[shotId];
  return {
    shotId,
    sceneId,
    episodeId,
    displayNo: '1-1',
    projectId: project.id,
    prompt: '测试',
    promptNeg: '',
    promptSource: 'manual',
    duration: shot?.duration ?? 3,
    aspect: '16:9',
    audioMode: 'none',
    mp: '0.4',
    size: null,
    frames: 24,
    model: null,
    firstFrame: null,
    versionCount: 1,
  };
}

function makeTake(
  p: ReturnType<typeof createSampleProject>,
  dir: string,
  id: string,
  shotId: string,
  opts: { width: number; height: number; duration: number; archivedAt: string; bytes?: string },
): StoredRenderTake {
  const sceneId = p.shots[shotId].sceneId;
  const ep = p.episodes.find((e) => e.scenes.includes(sceneId))!;
  mkdirSync(join(dir, 'takes'), { recursive: true });
  const content = Buffer.from(opts.bytes ?? `video-${id}`);
  writeFileSync(join(dir, 'takes', `${id}.mp4`), content);
  return {
    id,
    jobId: `job_${id}`,
    taskId: null,
    shotId,
    projectId: p.id,
    file: `takes/${id}.mp4`,
    bytes: content.length,
    width: opts.width,
    height: opts.height,
    duration: opts.duration,
    seed: 1,
    modelLabel: '测试模型',
    studioVersion: '0.5.0',
    outputRel: null,
    input: inputFor(p, shotId, sceneId, ep.id),
    needsReview: false,
    reviewNote: null,
    createdAt: opts.archivedAt,
    archivedAt: opts.archivedAt,
  };
}

const META_BY_FILE: Record<string, VideoProbeMeta> = {
  'tk_a.mp4': { ok: true, width: 320, height: 180, duration: 2, fps: 24, hasAudio: true, videoCodec: 'h264', audioCodec: 'aac' },
  'tk_b.mp4': { ok: true, width: 180, height: 320, duration: 1.5, fps: 30, hasAudio: false, videoCodec: 'h264', audioCodec: null },
  'tk_c.mp4': { ok: true, width: 320, height: 180, duration: 2, fps: 24, hasAudio: true, videoCodec: 'h264', audioCodec: 'aac' },
  'tk_only.mp4': { ok: true, width: 320, height: 180, duration: 4, fps: 24, hasAudio: true, videoCodec: 'h264', audioCodec: 'aac' },
};

const probeByFile = (abs: string): VideoProbeMeta => META_BY_FILE[abs.split(/[\\/]/).pop() ?? ''] ?? { ok: false, width: null, height: null, duration: null, fps: null, hasAudio: null, videoCodec: null, audioCodec: null };

test('roughcut plan: selection list, missing shots, mixed orientation/size/fps/audio checks, no absolute paths', () => {
  const dir = tempDir();
  try {
    const p = createSampleProject();
    const ep = p.episodes[0];
    const scene1 = p.scenes[ep.scenes[0]];
    const [shotA, shotB] = scene1.shots;
    assert.ok(shotA && shotB);
    const takeA = makeTake(p, dir, 'tk_a', shotA, { width: 320, height: 180, duration: 2, archivedAt: '2026-12-22T00:00:01.000Z' });
    const takeB = makeTake(p, dir, 'tk_b', shotB, { width: 180, height: 320, duration: 1.5, archivedAt: '2026-12-22T00:00:02.000Z' });
    p.shots[shotA].selectedTakeId = 'tk_a';
    p.shots[shotB].selectedTakeId = 'tk_b';

    const plan = buildRoughcutPlan(p, ep.id, dir, [takeA, takeB], { probe: probeByFile });
    assert.equal(plan.clips.length, 2);
    assert.equal(plan.clips[0].takeLabel, 'V1');
    assert.equal(plan.clips[0].orientation, 'landscape');
    assert.equal(plan.clips[1].orientation, 'portrait');
    assert.equal(plan.clips[0].fps, 24);
    assert.equal(plan.clips[1].hasAudio, false);
    assert.equal(plan.missing.length, 4);
    assert.equal(plan.singleClip, false);
    assert.equal(plan.hasWarnings, true);
    assert.equal(plan.canExport, true);
    assert.equal(plan.targetWidth, 320);
    assert.equal(plan.targetHeight, 180);
    assert.equal(plan.targetFps, 24);
    const codes = plan.issues.map((i) => i.code);
    assert.ok(codes.includes('missing_shots'));
    assert.ok(codes.includes('mixed_orientation'));
    assert.ok(codes.includes('mixed_size'));
    assert.ok(codes.includes('mixed_fps'));
    assert.ok(codes.includes('mixed_audio'));
    const orientation = plan.issues.find((i) => i.code === 'mixed_orientation')!;
    assert.match(orientation.message, /混横竖屏/);
    assert.deepEqual(orientation.shotIds, [shotB]);
    const serialized = JSON.stringify(plan);
    assert.equal(serialized.includes(dir), false, 'plan must not expose local absolute paths');
    assert.equal(serialized.includes(dir.replace(/\\/g, '\\\\')), false);

    // changing shotB's selected take to V1 after V2 changes only shotB's label (same plan shape)
    const takeB2 = { ...makeTake(p, dir, 'tk_c', shotB, { width: 320, height: 180, duration: 2, archivedAt: '2026-12-22T00:00:03.000Z' }), id: 'tk_c' };
    p.shots[shotB].selectedTakeId = 'tk_c';
    const plan2 = buildRoughcutPlan(p, ep.id, dir, [takeA, takeB, takeB2], { probe: probeByFile });
    assert.equal(plan2.clips[1].takeId, 'tk_c');
    assert.equal(plan2.clips[1].takeLabel, 'V2');
    assert.equal(plan2.issues.some((i) => i.code === 'mixed_orientation'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('roughcut export: warnings need confirmation; multi-clip builds concat args, writes list first, originals untouched', async () => {
  const dir = tempDir();
  try {
    const p = createSampleProject();
    const ep = p.episodes[0];
    const scene1 = p.scenes[ep.scenes[0]];
    const [shotA, shotB] = scene1.shots;
    assert.ok(shotA && shotB);
    const takeA = makeTake(p, dir, 'tk_a', shotA, { width: 320, height: 180, duration: 2, archivedAt: '2026-12-22T00:00:01.000Z' });
    const takeB = makeTake(p, dir, 'tk_b', shotB, { width: 180, height: 320, duration: 1.5, archivedAt: '2026-12-22T00:00:02.000Z' });
    p.shots[shotA].selectedTakeId = 'tk_a';
    p.shots[shotB].selectedTakeId = 'tk_b';
    const origA = readFileSync(join(dir, takeA.file));
    const origB = readFileSync(join(dir, takeB.file));

    await assert.rejects(
      () => exportRoughcut(p, ep.id, dir, [takeA, takeB], { acknowledgeWarnings: false }, { probe: probeByFile, now: () => Date.parse('2026-12-22T10:20:30.000Z') }),
      (e: unknown) => e instanceof RoughcutError && e.code === 'needs_confirm',
    );
    assert.equal(existsSync(join(dir, 'exports')), false, 'no files when confirmation is missing');

    let ffmpegArgs: string[] = [];
    const fakeRun: MediaRun = async (_cmd, args) => {
      ffmpegArgs = args;
      const target = args[args.length - 1];
      writeFileSync(target, Buffer.from('concatenated-video'));
      return { code: 0, stderr: '' };
    };
    const result = await exportRoughcut(
      p,
      ep.id,
      dir,
      [takeA, takeB],
      { acknowledgeWarnings: true },
      { probe: probeByFile, run: fakeRun, now: () => Date.parse('2026-12-22T10:20:30.000Z') },
    );
    assert.equal(result.copied, false);
    assert.equal(result.files.length, 2);
    assert.equal(result.files[0].format, 'roughcut-list');
    assert.equal(result.files[1].format, 'roughcut');
    assert.match(result.files[1].name, /^\d{8}-\d{6}_.*-ep1_roughcut\.mp4$/);
    assert.ok(existsSync(join(dir, 'exports', result.files[0].name)));
    assert.ok(existsSync(join(dir, 'exports', result.files[1].name)));
    const list = readFileSync(join(dir, 'exports', result.files[0].name), 'utf8');
    assert.match(list, /粗剪选版清单/);
    assert.match(list, /缺镜/);
    assert.match(list, /混横竖屏/);
    assert.match(list, /单镜直接复制原片|多镜拼接/);
    assert.match(list, /第 1-1 镜/);
    assert.equal(list.includes(dir), false, 'checklist must not expose local absolute paths');

    assert.ok(ffmpegArgs.includes('-filter_complex'));
    const filter = ffmpegArgs[ffmpegArgs.indexOf('-filter_complex') + 1];
    assert.match(filter, /scale=320:180/);
    assert.match(filter, /fps=24/);
    assert.ok(ffmpegArgs.includes('anullsrc=r=48000:cl=stereo'));
    assert.match(filter, /concat=n=2:v=1:a=1/);
    assert.ok(ffmpegArgs.includes('-map'));
    assert.ok(ffmpegArgs.includes('[vout]'));
    assert.ok(ffmpegArgs.includes('[aout]'));
    assert.deepEqual(readFileSync(join(dir, takeA.file)), origA, 'original take A unchanged');
    assert.deepEqual(readFileSync(join(dir, takeB.file)), origB, 'original take B unchanged');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('roughcut export: single clip copies original bytes directly and needs no confirmation when clean', async () => {
  const dir = tempDir();
  try {
    // project/episode with exactly one shot, selected take matches its plan duration
    const p = createProject('单镜测试');
    const ep = p.episodes[0];
    const scene = p.scenes[ep.scenes[0]];
    const shot = {
      id: 'shot_only_0001',
      sceneId: scene.id,
      duration: 4,
      size: '中景',
      angle: '平拍',
      movement: '固定',
      visual: '雨中的灯塔',
      dialogue: '',
      sfx: '',
      music: '',
      transition: '',
      prompt: '',
      negative: '',
      refs: [],
      status: 'draft' as const,
      notes: '',
    };
    p.shots[shot.id] = shot;
    scene.shots = [shot.id];
    const take = makeTake(p as unknown as ReturnType<typeof createSampleProject>, dir, 'tk_only', shot.id, {
      width: 320,
      height: 180,
      duration: 4,
      archivedAt: '2026-12-22T00:00:01.000Z',
      bytes: 'single-original-bytes',
    });
    p.shots[shot.id].selectedTakeId = take.id;
    const plan = buildRoughcutPlan(p, ep.id, dir, [take], { probe: probeByFile });
    assert.equal(plan.singleClip, true);
    assert.equal(plan.missing.length, 0);
    assert.equal(plan.hasWarnings, false);
    assert.equal(plan.issues.length, 0);

    let ran = false;
    const result = await exportRoughcut(
      p,
      ep.id,
      dir,
      [take],
      {},
      {
        probe: probeByFile,
        run: async () => {
          ran = true;
          return { code: 0, stderr: '' };
        },
        now: () => Date.parse('2026-12-22T11:00:00.000Z'),
      },
    );
    assert.equal(ran, false, 'single clip never calls FFmpeg');
    assert.equal(result.copied, true);
    assert.equal(result.files[1].format, 'roughcut');
    const exported = readFileSync(join(dir, 'exports', result.files[1].name));
    assert.deepEqual(exported, Buffer.from('single-original-bytes'));
    assert.deepEqual(readFileSync(join(dir, take.file)), Buffer.from('single-original-bytes'));
    const list = readFileSync(join(dir, 'exports', result.files[0].name), 'utf8');
    assert.match(list, /单镜直接复制原片/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('roughcut export: zero selected clips refuses with empty and creates nothing', async () => {
  const dir = tempDir();
  try {
    const p = createSampleProject();
    const ep = p.episodes[0];
    const plan = buildRoughcutPlan(p, ep.id, dir, [], { probe: probeByFile });
    assert.equal(plan.canExport, false);
    assert.equal(plan.clips.length, 0);
    assert.ok(plan.issues.some((i) => i.code === 'empty'));
    await assert.rejects(
      () => exportRoughcut(p, ep.id, dir, [], { acknowledgeWarnings: true }, { probe: probeByFile }),
      (e: unknown) => e instanceof RoughcutError && e.code === 'empty',
    );
    assert.equal(existsSync(join(dir, 'exports')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
