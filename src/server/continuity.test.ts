import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { StoryDeskApp } from './api';
import { episodeShotSequence } from '../core/continuity';
import type { TailFrameApplyResult, TailFrameCandidateView } from '../core/continuity';
import type { RenderInputStored, RenderJobsResult } from '../core/render';
import type { Asset, Project } from '../core/types';

const PNG_A = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PNG_B = Buffer.concat([PNG_A, Buffer.from('tail-frame-v2')]);

interface Bench {
  app: StoryDeskApp;
  dir: string;
  projectDir: string;
  projectFile: string;
  episodeId: string;
  shotA: string;
  shotB: string;
  lastShot: string;
  candidateId: string;
  calls: string[][];
  failSseof: boolean;
  unavailable: boolean;
  takesFile: string;
  takesBefore: string;
}

async function makeBench(): Promise<Bench> {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-continuity-'));
  const calls: string[][] = [];
  const bench = {
    dir,
    calls,
    failSseof: true,
    unavailable: false,
  } as unknown as Bench;
  const deps = {
    mediaFfmpeg: 'fake-ffmpeg',
    mediaRun: async (_cmd: string, args: string[]) => {
      calls.push(args);
      if (bench.unavailable) return { code: -1, stderr: '', unavailable: true };
      if (bench.failSseof && args.includes('-sseof')) {
        bench.failSseof = false;
        return { code: 1, stderr: 'seek failed' };
      }
      const src = args[args.indexOf('-i') + 1] ?? '';
      const dest = args[args.length - 1];
      writeFileSync(dest, src.includes('tk_a2') ? PNG_B : PNG_A);
      return { code: 0, stderr: '' };
    },
  };
  const app = new StoryDeskApp({ dataDir: dir, pluginRoot: dir, workspace: dir }, deps);
  const loaded = (await app.handle('sample.load', {})) as { ok: true; project: Project; path: string };
  const ep = loaded.project.episodes[0];
  const seq = episodeShotSequence(loaded.project, ep.id);
  const shotA = seq[0].shotId;
  const shotB = seq[1].shotId;
  const lastShot = seq[seq.length - 1].shotId;
  const projectDir = dirname(loaded.path);
  const input = (shotId: string, sceneId: string, displayNo: string): RenderInputStored => ({
    shotId,
    sceneId,
    episodeId: ep.id,
    displayNo,
    projectId: loaded.project.id,
    prompt: '旧视频',
    promptNeg: '',
    promptSource: 'manual',
    duration: 5,
    aspect: '16:9',
    audioMode: 'generate',
    mp: '0.98',
    size: '320x180',
    frames: 125,
    model: null,
    firstFrame: null,
    versionCount: 1,
  });
  mkdirSync(join(projectDir, 'takes'), { recursive: true });
  mkdirSync(join(projectDir, '.storydesk'), { recursive: true });
  const take = (id: string, shotId: string, sceneId: string, displayNo: string, at: string) => {
    writeFileSync(join(projectDir, 'takes', `${id}.mp4`), Buffer.from(`video-${id}`));
    return {
      id,
      jobId: `job_${id}`,
      taskId: `task_${id}`,
      shotId,
      projectId: loaded.project.id,
      file: `takes/${id}.mp4`,
      bytes: statSync(join(projectDir, 'takes', `${id}.mp4`)).size,
      width: 320,
      height: 180,
      duration: 1.5,
      seed: 1,
      modelLabel: 'FL2VA',
      studioVersion: '0.5.0',
      outputRel: `${id}.mp4`,
      input: input(shotId, sceneId, displayNo),
      needsReview: false,
      reviewNote: null,
      createdAt: at,
      archivedAt: at,
    };
  };
  const takes = [
    take('tk_a1', shotA, seq[0].sceneId, '1-1', '2026-12-22T00:01:00.000Z'),
    take('tk_a2', shotA, seq[0].sceneId, '1-1', '2026-12-22T00:03:00.000Z'),
    take('tk_b1', shotB, seq[1].sceneId, '1-2', '2026-12-22T00:05:00.000Z'),
  ];
  const takesFile = join(projectDir, '.storydesk', 'takes.json');
  writeFileSync(takesFile, JSON.stringify({ version: 2, takes }, null, 2));
  await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a1' }] });
  await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotB, takeId: 'tk_b1' }] });
  bench.app = app;
  bench.projectDir = projectDir;
  bench.projectFile = loaded.path;
  bench.episodeId = ep.id;
  bench.shotA = shotA;
  bench.shotB = shotB;
  bench.lastShot = lastShot;
  bench.candidateId = 'tc_a1';
  bench.takesFile = takesFile;
  bench.takesBefore = readFileSync(takesFile, 'utf8');
  return bench;
}

test('continuity: extract tail frame from selected take, preview, apply to next shot; old versions and files stay', async () => {
  const bench = await makeBench();
  try {
    const { app, shotA, shotB, projectDir } = bench;
    const projectBefore = readFileSync(bench.projectFile, 'utf8');
    // first extraction: stage1 fails, fallback stage2 succeeds; real args are local read-only FFmpeg
    const ext = (await app.handle('continuity.extract', { shotId: shotA })) as { ok: true; candidate: TailFrameCandidateView };
    assert.equal(ext.ok, true);
    const c = ext.candidate;
    assert.equal(c.id, 'tc_a1');
    assert.equal(c.shotId, shotA);
    assert.equal(c.displayNo, '1-1');
    assert.equal(c.takeId, 'tk_a1');
    assert.equal(c.takeVersion, 1);
    assert.equal(c.file, 'frames/tc_a1.png');
    assert.equal(c.available, true);
    assert.equal(c.targetShotId, shotB);
    assert.equal(c.targetDisplayNo, '1-2');
    assert.equal(c.targetHasFirstFrame, false);
    assert.deepEqual(
      bench.calls.map((a) => a.includes('-sseof')),
      [true, false],
      'falls back from tail seek to full-clip reverse',
    );
    const secondCall = bench.calls[1];
    assert.equal(secondCall[secondCall.indexOf('-i') + 1], join(projectDir, 'takes', 'tk_a1.mp4'));
    assert.ok(secondCall.includes('reverse'));
    assert.equal(secondCall[secondCall.indexOf('-frames:v') + 1], '1');
    assert.equal(readFileSync(join(projectDir, c.file)).length, PNG_A.length);
    assert.equal(readFileSync(bench.projectFile, 'utf8'), projectBefore, 'extract is read-only on project.json');
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore);
    const extJson = JSON.stringify(ext);
    assert.equal(extJson.includes(projectDir), false, 'view never exposes local paths');
    assert.equal(extJson.includes('secret'), false);

    // same take extracts idempotently without running FFmpeg again
    const again = (await app.handle('continuity.extract', { shotId: shotA })) as { ok: true; candidate: TailFrameCandidateView };
    assert.equal(again.candidate.id, 'tc_a1');
    assert.equal(bench.calls.length, 2);

    const read = (await app.handle('continuity.read', { id: 'tc_a1' })) as { ok: true; dataBase64: string; mime: string };
    assert.equal(read.mime, 'image/png');
    assert.equal(Buffer.from(read.dataBase64, 'base64').equals(PNG_A), true);
    await assert.rejects(
      () => app.handle('continuity.read', { id: '../evil' }),
      (e: { code?: string }) => e.code === 'params',
    );

    // apply materializes into assets and returns provenance; project only changes when committed
    const applied = (await app.handle('continuity.apply', { id: 'tc_a1' })) as { ok: true } & TailFrameApplyResult;
    assert.equal(applied.ok, true);
    assert.equal(applied.targetShotId, shotB);
    assert.equal(applied.targetDisplayNo, '1-2');
    assert.equal(applied.asset.id, 'a_tc_a1');
    assert.equal(applied.asset.file, 'assets/tc_a1.png');
    assert.equal(applied.asset.kind, 'image');
    assert.match(applied.asset.label, /尾帧 1-1 · V1/);
    assert.equal(applied.asset.sourceShotId, shotA);
    assert.equal(applied.asset.sourceTakeId, 'tk_a1');
    assert.equal(readFileSync(join(projectDir, applied.asset.file)).equals(PNG_A), true);
    let loaded = (await app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.shots[shotB].firstFrame, undefined, 'apply alone does not write project.json');

    // normal undoable commit puts the tail frame on the next shot's firstFrame
    await app.handle('project.commit', { ops: [{ op: 'add_asset', asset: applied.asset }, { op: 'update_shot', id: shotB, patch: { firstFrame: applied.asset.id } }] });
    loaded = (await app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.shots[shotB].firstFrame, 'a_tc_a1');
    assert.equal(loaded.project.shots[shotB].selectedTakeId, 'tk_b1', 'next shot selected version is untouched');
    assert.equal(loaded.project.assets['a_tc_a1'].sourceShotId, shotA);
    assert.equal(loaded.project.assets['a_tc_a1'].sourceTakeId, 'tk_a1');
    const jobs = (await app.handle('render.jobs', {})) as { ok: true } & RenderJobsResult;
    assert.equal(jobs.jobs.length, 0, 'applying a tail frame never starts a render');
    assert.equal(jobs.takes.length, 3, 'no take is added by continuity');
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore, 'takes ledger untouched');

    // switching the previous shot to V2 only creates a new candidate; next shot keeps old firstFrame
    await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a2' }] });
    const ext2 = (await app.handle('continuity.extract', { shotId: shotA })) as { ok: true; candidate: TailFrameCandidateView };
    assert.equal(ext2.candidate.id, 'tc_a2');
    assert.equal(ext2.candidate.takeId, 'tk_a2');
    assert.equal(ext2.candidate.takeVersion, 2);
    assert.equal(ext2.candidate.targetHasFirstFrame, true);
    assert.match(ext2.candidate.targetFirstFrameLabel ?? '', /尾帧 1-1 · V1/);
    assert.equal(readFileSync(join(projectDir, ext2.candidate.file)).equals(PNG_B), true);
    loaded = (await app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.shots[shotB].firstFrame, 'a_tc_a1', 'changing the previous version does not rewrite the next shot');
    const jobs2 = (await app.handle('render.jobs', {})) as { ok: true } & RenderJobsResult;
    assert.equal(jobs2.jobs.length, 0);

    // applying the newer candidate replaces firstFrame; old asset and file still exist
    const applied2 = (await app.handle('continuity.apply', { id: 'tc_a2' })) as { ok: true } & TailFrameApplyResult;
    await app.handle('project.commit', { ops: [{ op: 'add_asset', asset: applied2.asset }, { op: 'update_shot', id: shotB, patch: { firstFrame: applied2.asset.id } }] });
    loaded = (await app.handle('project.load', {})) as { ok: true; project: Project };
    assert.equal(loaded.project.shots[shotB].firstFrame, 'a_tc_a2');
    assert.equal(loaded.project.assets['a_tc_a1'].sourceTakeId, 'tk_a1');
    assert.equal(existsSync(join(projectDir, 'assets/tc_a1.png')), true);
    assert.equal(readFileSync(bench.takesFile, 'utf8'), bench.takesBefore);
  } finally {
    rmSync(bench.dir, { recursive: true, force: true });
  }
});

test('continuity: errors and stale guards (no next shot, no selection, missing source, selection changed, bad provenance)', async () => {
  const bench = await makeBench();
  try {
    const { app, shotA, shotB, lastShot, projectDir } = bench;
    // last shot of the episode
    await assert.rejects(
      () => app.handle('continuity.extract', { shotId: lastShot }),
      (e: { code?: string; message?: string }) => e.code === 'no_next_shot' && /最后一镜/.test(e.message ?? ''),
    );
    // no selected take
    await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: null }] });
    await assert.rejects(
      () => app.handle('continuity.extract', { shotId: shotA }),
      (e: { code?: string; message?: string }) => e.code === 'no_selection' && /还没有选用版本/.test(e.message ?? ''),
    );
    // source file missing
    await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a1' }] });
    rmSync(join(projectDir, 'takes', 'tk_a1.mp4'), { force: true });
    await assert.rejects(
      () => app.handle('continuity.extract', { shotId: shotA }),
      (e: { code?: string }) => e.code === 'source_missing',
    );
    writeFileSync(join(projectDir, 'takes', 'tk_a1.mp4'), Buffer.from('video-tk_a1'));

    // FFmpeg unavailable is explicit
    bench.unavailable = true;
    await assert.rejects(
      () => app.handle('continuity.extract', { shotId: shotA }),
      (e: { code?: string; message?: string }) => e.code === 'ffmpeg_unavailable' && /FFmpeg/.test(e.message ?? ''),
    );
    bench.unavailable = false;

    // extract with V2, then switch back to V1 before applying: old preview must be refused
    await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a2' }] });
    const ext2 = (await app.handle('continuity.extract', { shotId: shotA })) as { ok: true; candidate: TailFrameCandidateView };
    await app.handle('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a1' }] });
    await assert.rejects(
      () => app.handle('continuity.apply', { id: ext2.candidate.id }),
      (e: { code?: string; message?: string }) => e.code === 'stale' && /已换版/.test(e.message ?? ''),
    );

    // add_asset provenance is validated against real shot/take
    mkdirSync(join(projectDir, 'assets'), { recursive: true });
    writeFileSync(join(projectDir, 'assets', 'tc_a1.png'), PNG_A);
    const fakeAsset: Asset = {
      id: 'a_tc_fake',
      file: 'assets/tc_a1.png',
      name: 'tc_a1.png',
      kind: 'image',
      label: '假来源',
      tags: [],
      bytes: 10,
      sourceShotId: shotA,
      sourceTakeId: 'tk_b1',
    };
    await assert.rejects(
      () => app.handle('project.commit', { ops: [{ op: 'add_asset', asset: fakeAsset }] }),
      (e: { code?: string; message?: string }) => e.code === 'params' && /尾帧来源/.test(e.message ?? ''),
    );
    assert.equal(readFileSync(bench.projectFile, 'utf8').includes('a_tc_fake'), false);
    void shotB;
  } finally {
    rmSync(bench.dir, { recursive: true, force: true });
  }
});
