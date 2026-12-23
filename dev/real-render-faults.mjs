// Round 12 multi-process drill: TWO real dist/server.mjs processes (separate data dirs) sharing one
// real project copy, plus a second real copy of that project. Fake Studio provides faults.
// Covers: cross-process reconcile archives exactly once; lost generate response → 提交待核对 on the
// other process, read-only queue + manual link; cross-process edit conflict; archive failure retry
// from the other process without re-render; project-copy isolation; and no cancel/DELETE calls.
// Usage: node dev/real-render-faults.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeStudio } from './fake-studio.mjs';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const shotsDir = join(root, 'dev', 'shots');
mkdirSync(shotsDir, { recursive: true });
const base = mkdtempSync(join(tmpdir(), 'storydesk-multiproc-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const checks = [];
const check = (name, ok, extra = {}) => {
  checks.push({ name, ok: !!ok, ...extra });
  console.log(JSON.stringify({ check: name, ok: !!ok, ...extra }));
};
const throwIf = (cond, msg) => {
  if (cond) throw new Error(msg);
};

const servers = [];
const cleanup = () => {
  for (const s of servers) {
    try {
      s.kill();
    } catch {
      /* gone */
    }
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
};
process.on('exit', cleanup);

async function startServer(label) {
  const dataDir = join(base, label === 'P1' ? 'data1' : 'data2');
  const wsDir = join(base, 'ws');
  const child = spawn(process.execPath, [join(root, 'dist', 'server.mjs'), '--web=0'], {
    env: { ...process.env, STORYDESK_WORKSPACE: wsDir, STORYDESK_DATA: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push(child);
  let log = '';
  const url = await new Promise((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => rejectUrl(new Error(`${label} did not start: ${log.slice(-400)}`)), 15000);
    const onData = (d) => {
      log += d;
      const m = log.match(/panel ready at (\S+)/);
      if (m) {
        clearTimeout(timer);
        resolveUrl(m[1]);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => rejectUrl(new Error(`${label} exited ${code}: ${log.slice(-400)}`)));
  });
  const panel = new URL(url);
  const key = panel.hash.slice(3);
  const rpc = async (method, params = {}) => {
    const res = await fetch(`${panel.origin}/api/${method}`, {
      method: 'POST',
      headers: { 'x-storydesk-key': key, 'content-type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.json();
  };
  return { label, child, rpc, origin: panel.origin, key };
}

async function ok(rpcPromise, what) {
  const res = await rpcPromise;
  if (!res || res.ok !== true) throw new Error(`${what} failed: ${JSON.stringify(res).slice(0, 300)}`);
  return res;
}

async function expectError(rpcPromise, code, re, what) {
  const res = await rpcPromise;
  const gotCode = res?.error?.code;
  const gotMessage = res?.error?.message ?? '';
  check(`${what}: rejected with clear error`, res?.ok === false && gotCode === code && re.test(gotMessage), { code: gotCode, message: gotMessage });
}

const clipPath = join(base, 'clip.mp4');
const fake = await createFakeStudio({ stepMs: 600000, clipPath: '' });
const fakeAdmin = async (body) => {
  const res = await fetch(`${fake.url}/__fake/admin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return res.json();
};
const fakeState = async () => (await fetch(`${fake.url}/__fake/state`)).json();

try {
  const P1 = await startServer('P1');
  const P2 = await startServer('P2');
  for (const p of [P1, P2]) await ok(p.rpc('env.studio.save', { baseUrl: fake.url, installDir: '' }), `${p.label} env.studio.save`);
  const loaded = await ok(P1.rpc('sample.load', {}), 'P1 sample.load');
  const projectFileA = loaded.path;
  const projectDirA = dirname(projectFileA);
  const projectBefore = readFileSync(projectFileA, 'utf8');
  const ep = loaded.project.episodes[0];
  const scene = loaded.project.scenes[ep.scenes[0]];
  const shot1 = scene.shots[0];
  const shot2 = scene.shots[1];
  const framePath = join(base, 'frame.png');
  writeFileSync(framePath, PNG);
  const imported = await ok(P1.rpc('assets.importPaths', { paths: [framePath] }), 'import frame');
  const frameId = imported.assets[0].id;
  await ok(P1.rpc('project.commit', { ops: [{ op: 'update_shot', id: shot1, patch: { firstFrame: frameId } }] }), 'set firstFrame');
  const projectWithFrame = readFileSync(projectFileA, 'utf8');

  // second real project copy (clean, before any jobs)
  const projectDirB = join(base, 'copyB');
  cpSync(projectDirA, projectDirB, { recursive: true });
  const projectFileB = join(projectDirB, 'project.json');

  await ok(P2.rpc('projects.open', { path: projectFileA }), 'P2 open project A');

  // ---- 1. two processes reconcile the same task concurrently: archived exactly once -------------
  const prep1 = await ok(P1.rpc('render.prepare', { shotId: shot1 }), 'P1 prepare 1');
  const sub1 = await ok(P1.rpc('render.submit', { prepareId: prep1.prepare.prepareId }), 'P1 submit 1');
  const task1 = sub1.job.taskId;
  check('task 1 submitted once', !!task1 && fake.state.generateCalls === 1, { task1 });
  await fakeAdmin({ action: 'setStatus', taskId: task1, status: 'done' });
  // both processes poll at the same time: first poll persists 正在保存, later polls race to archive
  const s1 = await P2.rpc('render.jobs', {});
  check('P2 sees the same job/task from the shared ledger', s1.ok && s1.jobs.some((j) => j.id === sub1.job.id && j.taskId === task1));
  const polls = await Promise.all([
    P1.rpc('render.jobs', {}),
    P2.rpc('render.jobs', {}),
    P1.rpc('render.jobs', {}),
    P2.rpc('render.jobs', {}),
  ]);
  const lastA = await P1.rpc('render.jobs', {});
  const lastB = await P2.rpc('render.jobs', {});
  check('cross-process reconcile archived exactly one take', lastA.takes.length === 1 && lastB.takes.length === 1, { takesA: lastA.takes.length, takesB: lastB.takes.length, polls: polls.length });
  const takeFiles1 = readdirSync(join(projectDirA, 'takes')).filter((n) => n.endsWith('.mp4'));
  check('exactly one take file on disk', takeFiles1.length === 1, { files: takeFiles1 });

  // ---- 2. lost response: P1 gets 提交待核对; P2 reads queue and links the task --------------------
  const genBeforeLost = fake.state.generateCalls;
  const prep2 = await ok(P1.rpc('render.prepare', { shotId: shot1 }), 'P1 prepare 2');
  await fakeAdmin({ action: 'fault', name: 'dropNextGenerateResponse', value: true });
  const sub2 = await ok(P1.rpc('render.submit', { prepareId: prep2.prepare.prepareId }), 'P1 submit 2');
  check('lost response → 提交待核对 with no task id', sub2.job.stage === 'unknown' && sub2.job.taskId === null && sub2.job.problem === 'submission_unknown', { stage: sub2.job.stage });
  check('no automatic resend', fake.state.generateCalls === genBeforeLost + 1, { generateCalls: fake.state.generateCalls });
  const seenByP2 = await P2.rpc('render.jobs', {});
  const unknownOnP2 = seenByP2.jobs.find((j) => j.id === sub2.job.id);
  check('P2 sees the same 待核对 job and does not resend/link by itself', !!unknownOnP2 && unknownOnP2.stage === 'unknown' && unknownOnP2.taskId === null && fake.state.generateCalls === genBeforeLost + 1);
  const stateNow = await fakeState();
  const droppedTask = stateNow.tasks[stateNow.tasks.length - 1];
  const q = await P2.rpc('render.queue', { jobId: sub2.job.id });
  check('P2 can read the Studio queue (read-only) and sees the dropped task', q.ok && q.queue.reachable && q.queue.tasks.some((t) => t.id === droppedTask.id), { tasks: q.queue.tasks.map((t) => t.id) });
  const linked = await ok(P2.rpc('render.link', { jobId: sub2.job.id, taskId: droppedTask.id }), 'P2 link');
  const linkedJob = linked.jobs.find((j) => j.id === sub2.job.id);
  check('manual link on P2 binds the task on the shared ledger', linkedJob?.taskId === droppedTask.id && linkedJob?.stage === 'queued');
  const p1SeesLink = await P1.rpc('render.jobs', {});
  check('P1 sees the linked task id', p1SeesLink.jobs.find((j) => j.id === sub2.job.id)?.taskId === droppedTask.id);
  await fakeAdmin({ action: 'setStatus', taskId: droppedTask.id, status: 'done' });
  await P1.rpc('render.jobs', {});
  await P2.rpc('render.jobs', {});
  const afterLink = await P1.rpc('render.jobs', {});
  check('linked task archives normally, still only 2 generates total', afterLink.takes.length === 2 && fake.state.generateCalls === genBeforeLost + 1, { takes: afterLink.takes.length, generateCalls: fake.state.generateCalls });

  // ---- 3. two processes editing: explicit conflict, no silent overwrite --------------------------
  const p1Proj = await ok(P1.rpc('project.load', {}), 'P1 project.load');
  const rev = p1Proj.project.revision;
  const p1Edit = await ok(P1.rpc('project.commit', { ops: [{ op: 'update_shot', id: shot2, patch: { dialogue: 'P1 先写入' } }], expectedRevision: rev }), 'P1 edit');
  await expectError(P2.rpc('project.commit', { ops: [{ op: 'update_shot', id: shot2, patch: { dialogue: 'P2 想覆盖' } }], expectedRevision: rev }), 'conflict', /没有覆盖对方/, 'P2 stale edit');
  const diskAfterConflict = JSON.parse(readFileSync(projectFileA, 'utf8'));
  check('conflict did not overwrite P1 edit', diskAfterConflict.shots[shot2].dialogue === 'P1 先写入', { dialogue: diskAfterConflict.shots[shot2].dialogue });
  const p2Reload = await ok(P2.rpc('projects.open', { path: projectFileA }), 'P2 reload');
  await ok(P2.rpc('project.commit', { ops: [{ op: 'update_shot', id: shot2, patch: { notes: 'P2 reload 后追加' } }], expectedRevision: p2Reload.project.revision }), 'P2 edit after reload');
  const diskBoth = JSON.parse(readFileSync(projectFileA, 'utf8'));
  check('after reload both edits exist (no lost update)', diskBoth.shots[shot2].dialogue === 'P1 先写入' && diskBoth.shots[shot2].notes === 'P2 reload 后追加');

  // ---- 4. archive failure (output 500) → retry archive from the OTHER process, no re-render -----
  const prep3 = await ok(P1.rpc('render.prepare', { shotId: shot1 }), 'P1 prepare 3');
  const sub3 = await ok(P1.rpc('render.submit', { prepareId: prep3.prepare.prepareId }), 'P1 submit 3');
  const task3 = sub3.job.taskId;
  const genBeforeArchive = fake.state.generateCalls;
  await fakeAdmin({ action: 'setStatus', taskId: task3, status: 'done' });
  await P1.rpc('render.jobs', {});
  await fakeAdmin({ action: 'fault', name: 'failNextOutput', value: true });
  const failedArchive = await P1.rpc('render.jobs', {});
  const failedJob = failedArchive.jobs.find((j) => j.id === sub3.job.id);
  check('archive failure is its own state (视频已生成但归档失败)', failedJob?.stage === 'archive_failed' && /视频已生成，但归档失败/.test(failedJob?.error ?? ''), { stage: failedJob?.stage });
  await ok(P2.rpc('projects.open', { path: projectFileA }), 'P2 back to A');
  const retried = await ok(P2.rpc('render.retryArchive', { jobId: sub3.job.id }), 'P2 retryArchive');
  const retriedJob = retried.jobs.find((j) => j.id === sub3.job.id);
  check('retry archive from P2 succeeds without re-render', retriedJob?.stage === 'ready' && fake.state.generateCalls === genBeforeArchive, { stage: retriedJob?.stage, generateCalls: fake.state.generateCalls });
  check('only one take added after retry', retried.takes.length === 3, { takes: retried.takes.length });
  const takeFiles = readdirSync(join(projectDirA, 'takes')).filter((n) => n.endsWith('.mp4'));
  check('take files match take records (no duplicates)', takeFiles.length === 3, { files: takeFiles.length });

  // ---- 5. second real project copy is isolated (never receives A's ledger) ----------------------
  const openedB = await ok(P2.rpc('projects.open', { path: projectFileB }), 'P2 open copyB');
  const bJobs = await P2.rpc('render.jobs', {});
  check('project copy B sees no jobs/takes from A', bJobs.ok && bJobs.jobs.length === 0 && bJobs.takes.length === 0, { bPath: openedB.path });
  check('project copy B got no ledger files written', !existsSync(join(projectDirB, '.storydesk', 'takes.json')) && !existsSync(join(projectDirB, '.storydesk', 'render-jobs.json')));
  await ok(P2.rpc('projects.open', { path: projectFileA }), 'P2 back to A');
  const aAgain = await P2.rpc('render.jobs', {});
  check('project A ledger intact after switching back', aAgain.takes.length === 3);

  // ---- 6. no cancel endpoints were called; project.json bookkeeping untouched -------------------
  const fsState = await fakeState();
  const methods = fsState.requests.map((r) => `${r.method} ${r.url}`);
  check('no DELETE / cancel / queue-clear request ever reached Studio', !methods.some((m) => m.startsWith('DELETE ') || /\/api\/task\/cancel|\/api\/queue\/clear/.test(m)), { requests: methods.slice(-12) });
  const cancelRpc = await P1.rpc('render.cancel', { jobId: sub1.job.id });
  check('no cancel RPC exists', cancelRpc.ok === false && cancelRpc.error?.code === 'params' && /未知方法/.test(cancelRpc.error?.message ?? ''));
  const diskEnd = JSON.parse(readFileSync(projectFileA, 'utf8'));
  check('archive never changed shot status / assets', diskEnd.shots[shot1].status === 'draft' && !Object.keys(diskEnd.assets).some((id) => id.startsWith('tk_')), { projBeforeJobs: projectWithFrame.length, projNow: readFileSync(projectFileA, 'utf8').length, projectBefore: projectBefore.length });

  const summary = { at: new Date().toISOString(), base, total: checks.length, failed: checks.filter((c) => !c.ok).length, checks };
  const reportPath = join(shotsDir, 'round12-multiprocess-report.json');
  writeFileSync(reportPath, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ report: reportPath, total: summary.total, failed: summary.failed }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  const summary = { at: new Date().toISOString(), base, total: checks.length, failed: checks.filter((c) => !c.ok).length + 1, error: String(error?.message ?? error), checks };
  writeFileSync(join(shotsDir, 'round12-multiprocess-report.json'), JSON.stringify(summary, null, 2));
  process.exitCode = 1;
} finally {
  for (const s of servers) {
    try {
      s.kill();
    } catch {
      /* gone */
    }
  }
  await fake.close().catch(() => undefined);
}
