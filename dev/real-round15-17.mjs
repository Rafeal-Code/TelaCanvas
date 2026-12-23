// Rounds 15–17 real-server browser check (temporary project + fake Studio + real FFmpeg/Edge).
// 15 整场审片: script order, selected takes + timed placeholders, plan vs real durations, continuous
//    playback advance, swapping V2 only changes that shot, drag reorder follows, missing can locate.
// 16 粗剪导出: checklist + checks (missing/mixed orientation/size/fps/audio), confirmation, real
//    FFmpeg concatenation of a horizontal+portrait+sound/silent pair, originals untouched.
// 17 首帧生成: Studio image candidate flow via fake Studio, separate candidates, confirm-only
//    binding, existing image picker still there, changing first frame leaves old video takes and
//    their frozen input intact, old candidates keep queryable input after reload.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-round15-17.mjs
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createFakeStudio } from './fake-studio.mjs';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};
const base = mkdtempSync(join(tmpdir(), 'storydesk-round1517-'));
const shotsDir = join(root, 'dev', 'shots');
mkdirSync(shotsDir, { recursive: true });

let server;
let fake;
let browser;
const cleanup = () => {
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  try {
    browser?.close();
  } catch {
    /* gone */
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
};
process.on('exit', cleanup);

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const waitUntil = async (fn, timeout = 20000, step = 120) => {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error('waitUntil timeout');
    await new Promise((r) => setTimeout(r, step));
  }
};

function makeClip(dest, { size, fps, duration, audio, color }) {
  const args = ['-v', 'error', '-nostdin', '-y', '-threads', '1'];
  if (audio) {
    args.push('-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${fps}:duration=${duration}`, '-f', 'lavfi', '-i', `sine=frequency=${audio}:duration=${duration}`);
  } else {
    args.push('-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${fps}:duration=${duration}`);
  }
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p');
  if (color) args.push('-vf', `hue=h=${color}`);
  if (audio) args.push('-c:a', 'aac', '-b:a', '48k');
  else args.push('-an');
  args.push('-movflags', '+faststart', dest);
  execFileSync('ffmpeg', args, { stdio: 'pipe' });
  return dest;
}

const clipA = makeClip(join(base, 'clipA.mp4'), { size: '320x180', fps: 24, duration: 1.2, audio: 440 });
const clipB = makeClip(join(base, 'clipB.mp4'), { size: '180x320', fps: 30, duration: 1.0, audio: 0, color: 120 });
const clipC = makeClip(join(base, 'clipC.mp4'), { size: '320x180', fps: 24, duration: 1.5, audio: 660, color: 40 });
const oldFrame = join(base, 'old_frame.png');
execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=0.1', '-frames:v', '1', oldFrame], { stdio: 'pipe' });
const genImage = join(base, 'gen_frame.png');
execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1:duration=1', '-frames:v', '1', genImage], { stdio: 'pipe' });

fake = await createFakeStudio({ clipPath: clipA, imagePath: genImage, stepMs: 650 });

server = spawn(process.execPath, [join(root, 'dist', 'server.mjs'), '--web=0'], {
  env: { ...process.env, STORYDESK_WORKSPACE: join(base, 'ws'), STORYDESK_DATA: join(base, 'data') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
const panelUrl = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server did not start: ${serverLog.slice(-400)}`)), 15000);
  const onData = (d) => {
    serverLog += d;
    const m = serverLog.match(/panel ready at (\S+)/);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  };
  server.stdout.on('data', onData);
  server.stderr.on('data', onData);
  server.on('exit', (code) => reject(new Error(`server exited ${code}: ${serverLog.slice(-400)}`)));
});
const panel = new URL(panelUrl);
const serviceKey = panel.hash.slice(3);
const rpc = async (method, params = {}) => {
  const res = await fetch(`${panel.origin}/api/${method}`, {
    method: 'POST',
    headers: { 'x-storydesk-key': serviceKey, 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  return res.json();
};

const savedStudio = await rpc('env.studio.save', { baseUrl: fake.url, installDir: '' });
if (!savedStudio.ok) throw new Error(`env.studio.save failed: ${JSON.stringify(savedStudio).slice(0, 200)}`);
const loaded = await rpc('sample.load', {});
if (!loaded.ok) throw new Error(`sample.load failed: ${JSON.stringify(loaded).slice(0, 200)}`);
const ep = loaded.project.episodes[0];
const scene1 = loaded.project.scenes[ep.scenes[0]];
const scene2 = loaded.project.scenes[ep.scenes[1]];
const [shotA, shotB] = scene1.shots;
const shotC = scene2.shots[0];
const shotD = scene2.shots[1];
if (!shotA || !shotB || !shotC || !shotD) throw new Error('sample project shape changed');
const projectFile = loaded.path;
const projectDir = dirname(projectFile);
const takesFile = join(projectDir, '.storydesk', 'takes.json');
const exportsDir = join(projectDir, 'exports');
const framesDir = join(projectDir, 'frames');

// existing image asset (已有图) + old archived video take frozen with it as first frame
const imported = await rpc('assets.importPaths', { paths: [oldFrame] });
if (!imported.ok) throw new Error(`import failed: ${JSON.stringify(imported).slice(0, 200)}`);
const oldAsset = imported.assets[0];
const oldFrameSha = sha(join(projectDir, oldAsset.file));
const baseInput = (shotId, scene, displayNo, firstFrame) => ({
  shotId,
  sceneId: scene.id,
  episodeId: ep.id,
  displayNo,
  projectId: loaded.project.id,
  prompt: '旧视频提示词',
  promptNeg: '',
  promptSource: 'manual',
  duration: 5,
  aspect: '16:9',
  audioMode: 'generate',
  mp: '0.98',
  size: '320x180',
  frames: 125,
  model: null,
  firstFrame,
  versionCount: 1,
});
const oldFf = { assetId: oldAsset.id, name: oldAsset.name || 'old_frame.png', bytes: oldAsset.bytes, width: oldAsset.width, height: oldAsset.height, file: oldAsset.file, sha256: oldFrameSha };
// copy clip files into takes/ and write take ledger entries
mkdirSync(join(projectDir, 'takes'), { recursive: true });
mkdirSync(join(projectDir, '.storydesk'), { recursive: true });
const copyTake = (id, src) => {
  const dest = join(projectDir, 'takes', `${id}.mp4`);
  writeFileSync(dest, readFileSync(src));
  return dest;
};
const takeA1Path = copyTake('tk_a1', clipA);
const takeA2Path = copyTake('tk_a2', clipA);
const takeB1Path = copyTake('tk_b1', clipB);
const takes = [
  { id: 'tk_a1', jobId: 'job_a1', taskId: 'task_a1', shotId: shotA, projectId: loaded.project.id, file: 'takes/tk_a1.mp4', bytes: statSync(takeA1Path).size, width: 320, height: 180, duration: 1.2, seed: 101, modelLabel: 'FL2VA V1', studioVersion: '0.5.0', outputRel: 'a1.mp4', input: baseInput(shotA, scene1, '1-1', oldFf), needsReview: false, reviewNote: null, createdAt: '2026-12-22T00:00:00.000Z', archivedAt: '2026-12-22T00:01:00.000Z' },
  { id: 'tk_a2', jobId: 'job_a2', taskId: 'task_a2', shotId: shotA, projectId: loaded.project.id, file: 'takes/tk_a2.mp4', bytes: statSync(takeA2Path).size, width: 320, height: 180, duration: 1.5, seed: 102, modelLabel: 'FL2VA V2', studioVersion: '0.5.0', outputRel: 'a2.mp4', input: { ...baseInput(shotA, scene1, '1-1', oldFf), prompt: 'V2 的提示词' }, needsReview: false, reviewNote: null, createdAt: '2026-12-22T00:02:00.000Z', archivedAt: '2026-12-22T00:03:00.000Z' },
  { id: 'tk_b1', jobId: 'job_b1', taskId: 'task_b1', shotId: shotB, projectId: loaded.project.id, file: 'takes/tk_b1.mp4', bytes: statSync(takeB1Path).size, width: 180, height: 320, duration: 1.0, seed: 201, modelLabel: 'FL2VA B', studioVersion: '0.5.0', outputRel: 'b1.mp4', input: baseInput(shotB, scene1, '1-2', null), needsReview: false, reviewNote: null, createdAt: '2026-12-22T00:04:00.000Z', archivedAt: '2026-12-22T00:05:00.000Z' },
];
writeFileSync(takesFile, JSON.stringify({ version: 2, takes }, null, 2));
const takesBytesBefore = readFileSync(takesFile);
const videoHashA1 = sha(takeA1Path);
const videoHashA2 = sha(takeA2Path);
const videoHashB1 = sha(takeB1Path);
await rpc('project.commit', { ops: [{ op: 'update_shot', id: shotA, patch: { firstFrame: oldAsset.id, duration: 1.2 } }] });
await rpc('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a1' }] });
await rpc('project.commit', { ops: [{ op: 'select_take', id: shotB, takeId: 'tk_b1' }] });
// short placeholder duration for fast continuous-advance check
await rpc('project.commit', { ops: [{ op: 'update_shot', id: shotC, patch: { duration: 0.6 } }] });
const readProject = () => readJson(projectFile);

// ---- browser ---------------------------------------------------------------------------------------
browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
    localStorage.removeItem('storydesk:board-mode:v1');
    localStorage.removeItem('storydesk:canvas-prefs:v1');
  } catch {
    /* about:blank */
  }
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 240)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 240)}`));
page.setDefaultTimeout(20000);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });
const goReview = async () => {
  await page.click('.dock-btn[title="审片"]');
  await page.waitForSelector('[data-review-view]', { timeout: 10000 });
  await page.waitForSelector('[data-review-item]', { timeout: 10000 });
};
const reviewState = () =>
  page.evaluate(() => ({
    planned: document.querySelector('[data-review-planned]')?.textContent?.trim() ?? '',
    actual: document.querySelector('[data-review-actual]')?.textContent?.trim() ?? '',
    timeline: document.querySelector('[data-review-timeline]')?.textContent?.trim() ?? '',
    missing: document.querySelector('[data-review-missing-count]')?.textContent?.trim() ?? '',
    items: [...document.querySelectorAll('[data-review-item]')].map((el) => ({
      shot: el.getAttribute('data-review-shot') ?? '',
      kind: el.getAttribute('data-review-kind') ?? '',
      take: el.getAttribute('data-review-take') ?? '',
      active: el.getAttribute('data-review-active') ?? '',
      order: el.getAttribute('data-review-order') ?? '',
      planned: el.getAttribute('data-review-planned') ?? '',
      actual: el.getAttribute('data-review-actual') ?? '',
      reason: el.getAttribute('data-review-missing-reason') ?? '',
      badge: el.querySelector('[data-review-badge]')?.textContent?.trim() ?? '',
      locate: !!el.querySelector('[data-review-locate]'),
    })),
    stage: {
      shot: document.querySelector('[data-review-stage]')?.getAttribute('data-review-stage-shot') ?? '',
      kind: document.querySelector('[data-review-stage]')?.getAttribute('data-review-stage-kind') ?? '',
      take: document.querySelector('[data-review-stage]')?.getAttribute('data-review-stage-take') ?? '',
      playing: document.querySelector('[data-review-stage]')?.getAttribute('data-review-stage-playing') ?? '',
      placeholder: !!document.querySelector('[data-review-placeholder]'),
      playerState: document.querySelector('[data-review-player]')?.getAttribute('data-review-player-state') ?? '',
      playerTake: document.querySelector('[data-review-player]')?.getAttribute('data-review-player-take') ?? '',
      video: !!document.querySelector('[data-review-video]'),
    },
  }));

try {
  await page.goto(panelUrl);
  await page.waitForSelector('.shot-row[data-shot-no="1-1"]', { timeout: 15000 });
  await goReview();
  let st = await reviewState();
  check(
    'R15 start: 6 shots in script order; shot A/B selected (V1), 4 missing placeholders; plan/actual/missing summary',
    st.items.length === 6 &&
      st.items[0].shot === shotA &&
      st.items[0].kind === 'video' &&
      st.items[0].take === 'tk_a1' &&
      st.items[0].badge === '已选 V1' &&
      st.items[1].shot === shotB &&
      st.items[1].kind === 'video' &&
      st.items[1].take === 'tk_b1' &&
      st.items[1].badge === '已选 V1' &&
      st.items[2].shot === shotC &&
      st.items[2].kind === 'placeholder' &&
      st.items[2].reason === 'no_take' &&
      st.items[2].badge === '缺镜' &&
      st.items[2].planned === '0.6' &&
      st.items[3].kind === 'placeholder' &&
      st.items[5].kind === 'placeholder' &&
      st.missing === '4' &&
      st.actual === '2.2 秒' &&
      st.planned.endsWith('秒') &&
      st.timeline.endsWith('秒'),
    st,
  );
  await shot('round-15-review-1600.png');

  // continuous playback: placeholder with 0.6s plan advances to the next shot automatically
  await page.click(`[data-review-item][data-review-shot="${shotC}"]`);
  await page.waitForSelector('[data-review-placeholder]');
  st = await reviewState();
  check('R15 placeholder stage: shows 缺镜占位 and 去处理这一镜, timed by planned duration', st.stage.kind === 'placeholder' && st.stage.shot === shotC && st.stage.playing === '0', st.stage);
  await shot('round-15-placeholder-1600.png');
  const nextShot = st.items[3].shot;
  await page.click('[data-review-play-toggle]');
  await waitUntil(async () => {
    const s = await reviewState();
    return s.stage.shot === nextShot;
  }, 4000);
  await page.click('[data-review-play-toggle]');
  st = await reviewState();
  const itemOrder = st.items.map((i) => i.shot).join(',');
  check('R15 continuous playback: placeholder walks to the next shot in order; pause stops it', st.stage.shot === nextShot && st.stage.playing === '0' && itemOrder === [shotA, shotB, shotC, shotD, ...loaded.project.scenes[ep.scenes[2]].shots].join(','), { stage: st.stage, itemOrder });

  // real video playback in review (clip A)
  await page.click(`[data-review-item][data-review-shot="${shotA}"]`);
  await page.waitForSelector('[data-review-player]');
  await page.click('[data-review-play-toggle]');
  await waitUntil(async () => {
    const s = await reviewState();
    return s.stage.playerState === 'ready' && s.stage.video;
  }, 10000);
  st = await reviewState();
  check('R15 selected take plays as real video in the review stage', st.stage.kind === 'video' && st.stage.take === 'tk_a1' && st.stage.playerTake === 'tk_a1' && st.stage.video === true && st.stage.playing === '1', st.stage);
  await page.click('[data-review-play-toggle]');
  await page.waitForTimeout(200);

  // swap shot A to V2: only shot A's item changes
  const beforeSwap = await reviewState();
  const swap = await rpc('project.commit', { ops: [{ op: 'select_take', id: shotA, takeId: 'tk_a2' }] });
  if (!swap.ok) throw new Error(`select_take V2 failed: ${JSON.stringify(swap).slice(0, 160)}`);
  await page.waitForFunction((sid) => document.querySelector(`[data-review-item][data-review-shot="${sid}"]`)?.getAttribute('data-review-take') === 'tk_a2', shotA, { timeout: 8000 });
  st = await reviewState();
  const otherTakesBefore = beforeSwap.items.slice(1).map((i) => `${i.shot}:${i.kind}:${i.take}:${i.reason}`);
  const otherTakesAfter = st.items.slice(1).map((i) => `${i.shot}:${i.kind}:${i.take}:${i.reason}`);
  check(
    'R15 swap V1→V2: only shot A changes to 已选 V2 + real duration 1.5s; other items unchanged',
    st.items[0].take === 'tk_a2' &&
      st.items[0].badge === '已选 V2' &&
      st.items[0].actual === '1.5' &&
      JSON.stringify(otherTakesBefore) === JSON.stringify(otherTakesAfter) &&
      st.missing === '4' &&
      st.actual === '2.5 秒',
    { item0: st.items[0], actual: st.actual, missing: st.missing },
  );

  // drag reorder: drag shot B before shot A via HTML5 drag events; DOM + project follow new order
  // active shot A should stay active after the reorder
  await page.click(`[data-review-item][data-review-shot="${shotA}"]`);
  await page.evaluate(({ from, to }) => {
    const src = document.querySelector(`[data-review-item][data-review-shot="${from}"]`);
    const dst = document.querySelector(`[data-review-item][data-review-shot="${to}"]`);
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  }, { from: shotB, to: shotA });
  await waitUntil(() => readProject().scenes[scene1.id].shots[0] === shotB, 8000);
  await page.waitForFunction((b) => document.querySelector('[data-review-item]')?.getAttribute('data-review-shot') === b, shotB, { timeout: 6000 });
  st = await reviewState();
  check(
    'R15 drag reorder: shot B moves before shot A, list + project.json follow, active shot A stays current',
    st.items[0].shot === shotB &&
      st.items[1].shot === shotA &&
      st.items[1].active === '1' &&
      st.items[0].order === '1' &&
      st.items[1].order === '2' &&
      readProject().scenes[scene1.id].shots.join(',') === [shotB, shotA].join(','),
    { order: st.items.map((i) => i.shot), active: st.items.map((i) => i.active) },
  );
  // undo reorder with Ctrl+Z to restore script order
  await page.keyboard.press('Control+z');
  await waitUntil(() => readProject().scenes[scene1.id].shots[0] === shotA, 8000);
  await page.waitForFunction((a) => document.querySelector('[data-review-item]')?.getAttribute('data-review-shot') === a, shotA, { timeout: 6000 });

  // missing shot locate returns to the canvas with that shot selected
  await page.click(`[data-review-item][data-review-shot="${shotC}"] [data-review-locate]`);
  await page.waitForSelector('.shot-panel[data-shot-panel-no="2-1"]', { timeout: 8000 });
  const locatedShot = await page.evaluate(() => document.querySelector('.shot-panel')?.getAttribute('data-shot-panel') ?? '');
  check('R15 missing shot 去处理 locates the shot on the canvas', locatedShot === shotC, { locatedShot });

  // ---- Round 16 roughcut dialog ----------------------------------------------------------------
  await goReview();
  await page.waitForTimeout(900); // let any canvas viewport autosave settle from locateShot
  const exportsHashBefore = existsSync(exportsDir) ? readdirSync(exportsDir).sort().join('|') : '';
  const projectBeforeRough = readFileSync(projectFile);
  await page.click('[data-review-roughcut-open]');
  await page.waitForSelector('[data-roughcut-dialog]', { timeout: 10000 });
  await page.waitForSelector('[data-roughcut-clip]', { timeout: 10000 });
  const rc = await page.evaluate(() => ({
    method: document.querySelector('[data-roughcut-method]')?.textContent?.trim() ?? '',
    planned: document.querySelector('[data-roughcut-planned]')?.textContent?.trim() ?? '',
    actual: document.querySelector('[data-roughcut-actual]')?.textContent?.trim() ?? '',
    missing: document.querySelector('[data-roughcut-missing-count]')?.textContent?.trim() ?? '',
    clips: [...document.querySelectorAll('[data-roughcut-clip]')].map((el) => ({
      shot: el.getAttribute('data-roughcut-shot'),
      take: el.getAttribute('data-roughcut-take'),
      width: el.getAttribute('data-roughcut-width'),
      height: el.getAttribute('data-roughcut-height'),
      fps: el.getAttribute('data-roughcut-fps'),
      audio: el.getAttribute('data-roughcut-audio'),
      orientation: el.getAttribute('data-roughcut-orientation'),
    })),
    missingRows: [...document.querySelectorAll('[data-roughcut-missing]')].map((el) => el.getAttribute('data-roughcut-missing-shot')),
    issues: [...document.querySelectorAll('[data-roughcut-issue]')].map((el) => ({
      code: el.getAttribute('data-roughcut-issue-code'),
      severity: el.getAttribute('data-roughcut-issue-severity'),
      text: el.textContent?.trim() ?? '',
    })),
    ack: !!document.querySelector('[data-roughcut-ack]'),
    exportDisabled: document.querySelector('[data-roughcut-export]')?.disabled ?? null,
  }));
  const issueCodes = rc.issues.map((i) => i.code);
  check(
    'R16 checklist: probes frame/fps/audio per selected take, lists 4 missing shots, flags mixed orientation/size/fps/audio + missing',
    rc.clips.length === 2 &&
      rc.clips[0].shot === shotA &&
      rc.clips[0].take === 'tk_a2' &&
      rc.clips[0].width === '320' &&
      rc.clips[0].height === '180' &&
      rc.clips[0].orientation === 'landscape' &&
      rc.clips[0].fps === '24' &&
      rc.clips[0].audio === '1' &&
      rc.clips[1].shot === shotB &&
      rc.clips[1].width === '180' &&
      rc.clips[1].height === '320' &&
      rc.clips[1].orientation === 'portrait' &&
      rc.clips[1].audio === '0' &&
      rc.missingRows.length === 4 &&
      rc.missing === '4' &&
      rc.method.includes('多镜拼接') &&
      ['missing_shots', 'mixed_orientation', 'mixed_size', 'mixed_fps', 'mixed_audio'].every((c) => issueCodes.includes(c)) &&
      rc.issues.find((i) => i.code === 'mixed_orientation')?.text.includes('混横竖屏') &&
      rc.ack === true &&
      rc.exportDisabled === true,
    rc,
  );
  await shot('round-16-roughcut-dialog-1600.png');
  await page.click('[data-roughcut-ack]');
  await page.waitForFunction(() => document.querySelector('[data-roughcut-export]')?.disabled === false, null, { timeout: 5000 });
  await page.click('[data-roughcut-export]');
  await page.waitForSelector('[data-roughcut-result]', { timeout: 30000 });
  const result = await page.evaluate(() => ({
    copied: document.querySelector('[data-roughcut-result]')?.getAttribute('data-roughcut-copied'),
    files: [...document.querySelectorAll('[data-roughcut-file]')].map((el) => ({
      format: el.getAttribute('data-roughcut-file-format'),
      path: el.getAttribute('data-roughcut-file-path'),
    })),
  }));
  const listPath = result.files.find((f) => f.format === 'roughcut-list')?.path ?? '';
  const videoPath = result.files.find((f) => f.format === 'roughcut')?.path ?? '';
  check('R16 export writes checklist + roughcut files into exports/', result.copied === '0' && result.files.length === 2 && existsSync(listPath) && existsSync(videoPath) && dirname(videoPath) === exportsDir, { result, exportsDir });
  const probeOut = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', videoPath], { encoding: 'utf8' }),
  );
  const vstream = probeOut.streams?.find((s) => s.codec_type === 'video');
  const astream = probeOut.streams?.find((s) => s.codec_type === 'audio');
  const outDuration = Number(probeOut.format?.duration ?? 0);
  const listText = readFileSync(listPath, 'utf8');
  check(
    'R16 real FFmpeg concat: 320x180 output, silence added for silent clip, duration ≈ 2.7s, checklist lists warnings & both clips',
    vstream?.width === 320 &&
      vstream?.height === 180 &&
      !!astream &&
      outDuration > 2.2 &&
      outDuration < 3.3 &&
      /粗剪选版清单/.test(listText) &&
      /混横竖屏/.test(listText) &&
      /缺镜/.test(listText) &&
      /第 1-1 镜/.test(listText) &&
      /第 1-2 镜/.test(listText),
    { vstream: vstream ? { w: vstream.width, h: vstream.height } : null, hasAudio: !!astream, outDuration, files: result.files.map((f) => f.path) },
  );
  const untouched = {
    takeA1: sha(takeA1Path) === videoHashA1,
    takeA2: sha(takeA2Path) === videoHashA2,
    takeB1: sha(takeB1Path) === videoHashB1,
    takesLedger: readFileSync(takesFile).equals(takesBytesBefore),
    project: readFileSync(projectFile).equals(projectBeforeRough),
    exportsChanged: exportsHashBefore !== readdirSync(exportsDir).sort().join('|'),
  };
  check(
    'R16 originals untouched: take files keep hashes, takes.json and project.json unchanged by roughcut',
    Object.values(untouched).every(Boolean),
    { untouched, exports: readdirSync(exportsDir) },
  );
  await shot('round-16-roughcut-result-1600.png');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-roughcut-dialog]'), null, { timeout: 5000 });

  // ---- Round 17 首帧生成 ------------------------------------------------------------------------
  await page.click('.dock-btn[title="画布"]');
  await page.waitForSelector('.shot-row[data-shot-no="1-1"]', { timeout: 10000 });
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.click());
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 10000 });
  await page.waitForSelector(`[data-take-card="tk_a1"]`, { timeout: 10000 });
  const oldFrameOnDisk = () => readProject().shots[shotA]?.firstFrame ?? null;
  const genBtn = await page.locator('[data-shot-frame-generate]').count();
  const pickerBtn = await page.locator('[data-shot-frame-picker]').count();
  check('R17 首帧区: existing 选择/更换首帧 picker stays + new 生成首帧候选 button', genBtn === 1 && pickerBtn === 1 && oldFrameOnDisk() === oldAsset.id, { genBtn, pickerBtn, oldFrame: oldFrameOnDisk() });

  const prompt1 = '雨夜码头，黄色雨衣的少女提着灯回头，灯塔亮起（第一版）';
  await page.click('[data-shot-frame-generate]');
  await page.waitForSelector('[data-frame-gen-dialog]', { timeout: 8000 });
  await page.fill('[data-frame-gen-dialog] textarea', prompt1);
  await page.fill('[data-frame-gen-dialog] input.input', '文字水印');
  const imgCallsBefore = fake.state.imageGenerateCalls;
  await page.click('[data-frame-gen-submit]');
  await waitUntil(() => fake.state.imageGenerateCalls === imgCallsBefore + 1, 10000);
  await page.waitForFunction(() => !document.querySelector('[data-frame-gen-dialog]'), null, { timeout: 8000 });
  // job appears with a stage; then candidate arrives archived but NOT bound
  await page.waitForSelector('[data-frame-job]', { timeout: 8000 }).catch(() => undefined);
  await page.waitForSelector('[data-frame-candidate]', { timeout: 15000 });
  const cand1 = await page.evaluate(() => {
    const el = document.querySelector('[data-frame-candidate]');
    return {
      id: el?.getAttribute('data-frame-candidate') ?? '',
      bound: el?.getAttribute('data-frame-bound') ?? '',
      badge: el?.querySelector('[data-frame-candidate-badge]')?.textContent?.trim() ?? '',
      prompt: el?.querySelector('[data-frame-candidate-prompt]')?.textContent?.trim() ?? '',
      img: !!el?.querySelector('[data-frame-candidate-img]'),
    };
  });
  check(
    'R17 image generate: Studio received frozen image request, candidate archived in frames/, 新候选 not auto-bound',
    cand1.id.startsWith('fc_') &&
      cand1.bound === '0' &&
      cand1.badge === '新候选' &&
      cand1.prompt === prompt1 &&
      cand1.img === true &&
      oldFrameOnDisk() === oldAsset.id &&
      existsSync(join(projectDir, 'frames', `${cand1.id}.png`)) &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      sha(takeA1Path) === videoHashA1,
    { cand1, oldFrame: oldFrameOnDisk(), calls: fake.state.imageGenerateCalls },
  );
  check(
    'R17 frozen image params: preview-cmd and generate/image used the same prompt/aspect/megapixels/lora/none/batch 1',
    fake.state.imagePreviewBodies.at(-1)?.prompt === prompt1 &&
      fake.state.imageGenerateBodies.at(-1)?.prompt === prompt1 &&
      fake.state.imageGenerateBodies.at(-1)?.prompt_neg === '文字水印' &&
      fake.state.imageGenerateBodies.at(-1)?.aspect === '16:9' &&
      fake.state.imageGenerateBodies.at(-1)?.megapixels === '4mp' &&
      fake.state.imageGenerateBodies.at(-1)?.lora === 'none' &&
      fake.state.imageGenerateBodies.at(-1)?.batch_count === 1,
    { imageGen: fake.state.imageGenerateBodies.at(-1) },
  );
  // 查看输入 works for this candidate
  await page.click(`[data-frame-input-toggle="${cand1.id}"]`);
  await page.waitForSelector(`[data-frame-input="${cand1.id}"]`);
  const input1 = await page.evaluate((id) => {
    const box = document.querySelector(`[data-frame-input="${id}"]`);
    return {
      prompt: box?.querySelector('[data-frame-input-prompt]')?.textContent?.trim() ?? '',
      neg: box?.querySelector('[data-frame-input-neg]')?.textContent?.trim() ?? '',
      aspect: box?.querySelector('[data-frame-input-aspect]')?.textContent?.trim() ?? '',
      model: box?.querySelector('[data-frame-input-model]')?.textContent?.trim() ?? '',
      seed: box?.querySelector('[data-frame-input-seed]')?.textContent?.trim() ?? '',
      task: box?.querySelector('[data-frame-input-task]')?.textContent?.trim() ?? '',
    };
  }, cand1.id);
  check(
    'R17 候选可查输入: prompt / negative / aspect+size / model / seed / task all shown',
    input1.prompt === prompt1 && input1.neg === '文字水印' && input1.aspect.includes('16:9') && input1.aspect.includes('4mp') && /H3-Image/.test(input1.model) && input1.seed !== '—' && input1.task !== '—',
    input1,
  );
  await shot('round-17-frame-candidate-1600.png');

  // bind candidate 1 explicitly
  await page.click(`[data-frame-bind="${cand1.id}"]`);
  await waitUntil(() => oldFrameOnDisk() === `a_${cand1.id}`, 8000);
  await page.waitForFunction((id) => document.querySelector(`[data-frame-candidate="${id}"]`)?.getAttribute('data-frame-bound') === '1', cand1.id, { timeout: 6000 });
  const afterBind1 = await page.evaluate((id) => {
    const el = document.querySelector(`[data-frame-candidate="${id}"]`);
    return { bound: el?.getAttribute('data-frame-bound'), badge: el?.querySelector('[data-frame-candidate-badge]')?.textContent?.trim() };
  }, cand1.id);
  await page.waitForSelector(`[data-take-card="tk_a1"] [data-take-input-diff] [data-diff-field="firstFrame"]`, { timeout: 10000 });
  const takeCardStill = await page.evaluate(() => ({
    cards: [...document.querySelectorAll('[data-take-card]')].map((el) => el.getAttribute('data-take-card')),
    frameDiff: document.querySelector('[data-take-card="tk_a1"] [data-take-input-diff] [data-diff-field="firstFrame"]')?.textContent?.trim() ?? '',
  }));
  check(
    'R17 bind candidate 1: firstFrame becomes a_fc_*, badge 当前首帧; old video take stays, frozen input keeps old first frame (diff shown), files unchanged',
    afterBind1.bound === '1' &&
      afterBind1.badge === '当前首帧' &&
      takeCardStill.cards.includes('tk_a1') &&
      /首帧/.test(takeCardStill.frameDiff) &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      sha(takeA1Path) === videoHashA1 &&
      sha(takeA2Path) === videoHashA2 &&
      readProject().assets[`a_${cand1.id}`]?.kind === 'image' &&
      existsSync(join(projectDir, 'assets', `${cand1.id}.png`)),
    { afterBind1, takeCardStill, firstFrame: oldFrameOnDisk() },
  );

  // generate candidate 2: while archived it must not steal the bound frame; then bind it
  const prompt2 = '第二版：雨停后的码头，灯塔光束扫过海面';
  await page.click('[data-shot-frame-generate]');
  await page.waitForSelector('[data-frame-gen-dialog]', { timeout: 8000 });
  await page.fill('[data-frame-gen-dialog] textarea', prompt2);
  await page.fill('[data-frame-gen-dialog] input.input', '');
  await page.click('[data-frame-gen-submit]');
  await page.waitForFunction(() => document.querySelectorAll('[data-frame-candidate]').length >= 2, null, { timeout: 15000 });
  const beforeBind2 = await page.evaluate(() => [...document.querySelectorAll('[data-frame-candidate]')].map((el) => ({
    id: el.getAttribute('data-frame-candidate'),
    bound: el.getAttribute('data-frame-bound'),
    prompt: el.querySelector('[data-frame-candidate-prompt]')?.textContent?.trim(),
  })));
  const cand2 = beforeBind2.find((c) => c.id !== cand1.id);
  check(
    'R17 second candidate archives separately: V2 is 新候选, V1 stays 当前首帧 until confirmed',
    beforeBind2.length === 2 && cand2?.bound === '0' && cand2?.prompt === prompt2 && beforeBind2.find((c) => c.id === cand1.id)?.bound === '1' && oldFrameOnDisk() === `a_${cand1.id}`,
    beforeBind2,
  );
  await page.click(`[data-frame-bind="${cand2.id}"]`);
  await waitUntil(() => oldFrameOnDisk() === `a_${cand2.id}`, 8000);
  await page.waitForFunction((id) => document.querySelector(`[data-frame-candidate="${id}"]`)?.getAttribute('data-frame-bound') === '1', cand2.id, { timeout: 6000 });
  if ((await page.locator(`[data-frame-input="${cand1.id}"]`).count()) === 0) {
    await page.click(`[data-frame-input-toggle="${cand1.id}"]`);
    await page.waitForSelector(`[data-frame-input="${cand1.id}"]`);
  }
  const input1Again = await page.evaluate((id) => document.querySelector(`[data-frame-input="${id}"] [data-frame-input-prompt]`)?.textContent?.trim() ?? '', cand1.id);
  const refreshAfter2 = await page.evaluate(() => [...document.querySelectorAll('[data-frame-candidate]')].map((el) => ({
    id: el.getAttribute('data-frame-candidate'),
    bound: el.getAttribute('data-frame-bound'),
    badge: el.querySelector('[data-frame-candidate-badge]')?.textContent?.trim(),
  })));
  check(
    'R17 bind candidate 2: V2 becomes 当前首帧, V1 remains with its own input (旧候选可查输入); old video takes/files untouched',
    refreshAfter2.length === 2 &&
      refreshAfter2.find((c) => c.id === cand2.id)?.bound === '1' &&
      refreshAfter2.find((c) => c.id === cand1.id)?.bound === '0' &&
      refreshAfter2.find((c) => c.id === cand1.id)?.badge === '新候选' &&
      input1Again === prompt1 &&
      readFileSync(takesFile).equals(takesBytesBefore) &&
      sha(takeA1Path) === videoHashA1 &&
      readProject().assets[`a_${cand1.id}`]?.kind === 'image' &&
      readProject().assets[`a_${cand2.id}`]?.kind === 'image',
    { refreshAfter2, input1Again, firstFrame: oldFrameOnDisk() },
  );
  await shot('round-17-frame-bound-1600.png');

  // reload: bound selection, both candidates and their inputs, old video diff all persist
  await page.reload();
  await page.waitForSelector('.shot-row[data-shot-no="1-1"]', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.click());
  await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 10000 });
  await page.waitForSelector(`[data-frame-candidate="${cand2.id}"][data-frame-bound="1"]`, { timeout: 10000 });
  await page.waitForSelector(`[data-frame-candidate="${cand1.id}"][data-frame-bound="0"]`, { timeout: 10000 });
  await page.click(`[data-frame-input-toggle="${cand1.id}"]`);
  await page.waitForSelector(`[data-frame-input="${cand1.id}"]`);
  const reloadCheck = await page.evaluate(({ c1, c2, a1 }) => ({
    cands: document.querySelectorAll('[data-frame-candidate]').length,
    prompt1: document.querySelector(`[data-frame-input="${c1}"] [data-frame-input-prompt]`)?.textContent?.trim() ?? '',
    prompt2: document.querySelector(`[data-frame-candidate="${c2}"] [data-frame-candidate-prompt]`)?.textContent?.trim() ?? '',
    bad: document.querySelector(`[data-frame-candidate="${c2}"]`)?.getAttribute('data-frame-bound'),
    frameDiff: !!document.querySelector(`[data-take-card="${a1}"] [data-take-input-diff] [data-diff-field="firstFrame"]`),
  }), { c1: cand1.id, c2: cand2.id, a1: 'tk_a1' });
  check(
    'R17 reload: V2 stays bound as firstFrame, V1 candidate still listed with old input, old video keeps old input diff',
    reloadCheck.cands === 2 &&
      reloadCheck.prompt1 === prompt1 &&
      reloadCheck.prompt2 === prompt2 &&
      reloadCheck.bad === '1' &&
      reloadCheck.frameDiff === true &&
      oldFrameOnDisk() === `a_${cand2.id}` &&
      readFileSync(takesFile).equals(takesBytesBefore),
    reloadCheck,
  );

  // save a fresh candidate as a reusable asset without binding it as firstFrame
  const prompt3 = '第三版：只存为参考素材，不作首帧';
  await page.click('[data-shot-frame-generate]');
  await page.waitForSelector('[data-frame-gen-dialog]', { timeout: 8000 });
  await page.fill('[data-frame-gen-dialog] textarea', prompt3);
  await page.fill('[data-frame-gen-dialog] input.input', '');
  await page.click('[data-frame-gen-submit]');
  await page.waitForFunction(() => document.querySelectorAll('[data-frame-candidate]').length >= 3, null, { timeout: 15000 });
  const allCandIds = await page.evaluate(() => [...document.querySelectorAll('[data-frame-candidate]')].map((el) => el.getAttribute('data-frame-candidate')));
  const cand3Id = allCandIds.find((id) => id && id !== cand1.id && id !== cand2.id);
  await page.click(`[data-frame-save-asset="${cand3Id}"]`);
  await waitUntil(() => readProject().assets[`a_${cand3Id}`]?.kind === 'image', 8000);
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /存为素材/.test(t.textContent ?? '')), null, { timeout: 5000 });
  const toastText = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent?.trim() ?? '').find((t) => /存为素材/.test(t)) ?? '');
  const savedFrame = readProject();
  check(
    'R17 存为素材: candidate 3 added to assets without binding, firstFrame stays V2, toast explains it can be a reference',
    savedFrame.assets[`a_${cand3Id}`]?.kind === 'image' &&
      savedFrame.assets[`a_${cand3Id}`]?.linked !== true &&
      savedFrame.shots[shotA]?.firstFrame === `a_${cand2.id}` &&
      /存为素材/.test(toastText) &&
      /参考/.test(toastText),
    { toastText, asset: savedFrame.assets[`a_${cand3Id}`], firstFrame: savedFrame.shots[shotA]?.firstFrame },
  );
  check('browser console has no errors across rounds 15–17', errors.length === 0, { errors });
} catch (e) {
  errors.push(`script-error: ${e instanceof Error ? e.stack?.slice(0, 600) : String(e)}`);
  console.error('SCRIPT ERROR', e);
} finally {
  writeFileSync(join(shotsDir, 'round15-17-report.json'), JSON.stringify({ report, errors }, null, 2));
  const failed = report.filter((r) => !r.ok);
  console.log(JSON.stringify({ summary: `${report.length - failed.length}/${report.length}`, failed: failed.map((r) => r.step), errors }));
  await browser?.close().catch(() => undefined);
  server?.kill();
  await fake?.close().catch(() => undefined);
  cleanup();
  process.exit(failed.length || errors.length ? 1 : 0);
}
