// Round 19 多参考 real-server browser check (temporary project + fake Studio + real Edge).
// 1) three ordinary-reference slots (人物 / 服饰 / 场景) + generation mode; default stays FL2VA.
// 2) adding the first reference switches the shot to 多参考生成; first/last frames stay in the project
//    but are explicitly NOT sent in multiref, and FL2VA ignores ordinary references.
// 3) 10 refs: canonical order 人物 → 服饰 → 场景; the 10th (场景-灯塔) is named as unused in both
//    the shot panel and preflight; review shows only the first 9.
// 4) swapping two 人物 refs changes project order, preflight order and review order together; undo
//    restores it; the dropped 10th is unchanged.
// 5) generating sends multiref preview + generate with 9 ordered ref_items, no first/last frame;
//    archived take records 多参考 9 张; project.json is untouched; deleting a sent ref is refused.
// 6) screenshots (1600, dark, narrow 420) + no horizontal overflow + clean console.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/real-round19.mjs
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const base = mkdtempSync(join(tmpdir(), 'storydesk-round19-'));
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

const REFS = [
  ['ref_char_1.png', 'character', '人物-小满', 'red'],
  ['ref_char_2.png', 'character', '人物-老陈', 'orange'],
  ['ref_char_3.png', 'character', '人物-师父', 'gold'],
  ['ref_char_4.png', 'character', '人物-路人', 'green'],
  ['ref_costume_1.png', 'costume', '服饰-雨衣', 'teal'],
  ['ref_costume_2.png', 'costume', '服饰-斗笠', 'blue'],
  ['ref_costume_3.png', 'costume', '服饰-围裙', 'purple'],
  ['ref_scene_1.png', 'scene', '场景-码头', 'magenta'],
  ['ref_scene_2.png', 'scene', '场景-渔船', 'pink'],
  ['ref_scene_3.png', 'scene', '场景-灯塔', 'gray'],
];
const FRAMES = [
  ['frame_first.png', '精确首帧', 'white'],
  ['frame_last.png', '精确尾帧', 'black'],
];

function makePng(name, color) {
  const dest = join(base, name);
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-y', '-threads', '1', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=0.1`, '-frames:v', '1', dest],
    { stdio: 'pipe' },
  );
  return dest;
}

const clip = (() => {
  const dest = join(base, 'clip.mp4');
  execFileSync(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin', '-y', '-threads', '1',
      '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:d=0.9:r=24',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-an',
      '-movflags', '+faststart', dest,
    ],
    { stdio: 'pipe' },
  );
  return dest;
})();

fake = await createFakeStudio({ clipPath: clip, stepMs: 450 });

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
const project = loaded.project;
const ep = project.episodes[0];
const scene1 = project.scenes[ep.scenes[0]];
const shotA = scene1.shots[0];
if (!shotA) throw new Error('sample project shape changed');
const projectFile = loaded.path;
const projectDir = dirname(projectFile);
const takesFile = join(projectDir, '.storydesk', 'takes.json');
const readProject = () => readJson(projectFile);
const readTakes = () => {
  try {
    return readJson(takesFile).takes ?? [];
  } catch {
    return [];
  }
};

const files = [...FRAMES.map(([n, , c]) => makePng(n, c)), ...REFS.map(([n, , , c]) => makePng(n, c))];
const imported = await rpc('assets.importPaths', { paths: files });
if (!imported.ok) throw new Error(`import failed: ${JSON.stringify(imported).slice(0, 300)}`);
const byName = new Map(imported.assets.map((a) => [a.name, a]));
for (const [name] of [...FRAMES, ...REFS]) {
  if (!byName.has(name)) throw new Error(`imported asset missing: ${name}; got ${[...byName.keys()].join(', ')}`);
}
const idOf = (name) => byName.get(name).id;
const asset = (name) => byName.get(name);
const labelOps = [
  ...FRAMES.map(([name, label]) => ({ op: 'update_asset', id: idOf(name), patch: { label } })),
  ...REFS.map(([name, , label]) => ({ op: 'update_asset', id: idOf(name), patch: { label } })),
];
const labelled = await rpc('project.commit', { ops: labelOps });
if (!labelled.ok) throw new Error(`label commit failed: ${JSON.stringify(labelled).slice(0, 300)}`);
const frameCommit = await rpc('project.commit', {
  ops: [{ op: 'update_shot', id: shotA, patch: { firstFrame: idOf('frame_first.png'), lastFrame: idOf('frame_last.png') } }],
});
if (!frameCommit.ok) throw new Error(`frame commit failed: ${JSON.stringify(frameCommit).slice(0, 300)}`);

const refId = (i) => idOf(REFS[i][0]);
const refIds = REFS.map((_, i) => refId(i));
const char1 = refId(0);
const char2 = refId(1);
const dropped10 = refId(9);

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
const shot = async (name) => {
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.click())).catch(() => undefined);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(shotsDir, name) });
};
const scrollToSel = (sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return;
    const sc = document.querySelector('.shot-panel-body');
    if (sc && sc.contains(el)) {
      const top = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 10;
      sc.scrollTop = Math.max(0, top);
    } else {
      el.scrollIntoView({ block: 'start' });
    }
  }, sel);
const openShot = async (no) => {
  await page.click('.dock-btn[title="画布"]');
  await page.waitForSelector(`.shot-row[data-shot-no="${no}"]`, { timeout: 10000 });
  await page.evaluate((n) => document.querySelector(`.shot-row[data-shot-no="${n}"]`)?.click(), no);
  await page.waitForSelector(`.shot-panel[data-shot-panel-no="${no}"]`, { timeout: 10000 });
};

const pfSnap = () =>
  page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const el = document.querySelector('[data-preflight]');
    const checks = {};
    for (const li of el?.querySelectorAll('[data-preflight-check]') ?? []) {
      checks[li.getAttribute('data-preflight-check') ?? ''] = {
        state: li.getAttribute('data-check-state') ?? '',
        short: li.querySelector('[data-check-short]')?.getAttribute('data-check-short') ?? '',
        msg: norm(li.querySelector('[data-check-message]')?.textContent ?? ''),
        detail: norm(li.querySelector('[data-check-detail]')?.textContent ?? ''),
        action: li.querySelector('[data-preflight-row-action]')?.getAttribute('data-preflight-row-action') ?? '',
        actionText: norm(li.querySelector('[data-preflight-row-action]')?.textContent ?? ''),
      };
    }
    const block = document.querySelector('[data-preflight-refs]');
    const rows = [...(block?.querySelectorAll('[data-preflight-ref-row]') ?? [])].map((li) => ({
      order: li.getAttribute('data-ref-order') ?? '',
      asset: li.getAttribute('data-ref-asset') ?? '',
      slot: li.getAttribute('data-ref-slot') ?? '',
      sent: li.getAttribute('data-ref-sent') ?? '',
      dropped: li.getAttribute('data-ref-dropped') ?? '',
      name: norm(li.querySelector('.preflight-ref-name')?.textContent ?? ''),
      unused: norm(li.querySelector('[data-ref-unused]')?.textContent ?? ''),
    }));
    return {
      ready: el?.getAttribute('data-preflight-ready') ?? '',
      headline: norm(el?.querySelector('[data-preflight-headline]')?.textContent ?? ''),
      nextTitle: norm(el?.querySelector('[data-preflight-next-title]')?.textContent ?? ''),
      nextDetail: norm(el?.querySelector('[data-preflight-next-detail]')?.textContent ?? ''),
      nextAction: el?.querySelector('[data-preflight-next-action]')?.getAttribute('data-preflight-next-action') ?? '',
      nextActionText: norm(el?.querySelector('[data-preflight-next-action]')?.textContent ?? ''),
      checks,
      refsBlock: block
        ? {
            mode: block.getAttribute('data-preflight-refs-mode') ?? '',
            total: block.getAttribute('data-preflight-refs-total') ?? '',
            dropped: block.getAttribute('data-preflight-refs-dropped') ?? '',
            title: norm(block.querySelector('.preflight-refs-title')?.textContent ?? ''),
            head: norm(block.querySelector('.preflight-refs-head')?.textContent ?? ''),
            rows,
          }
        : null,
    };
  });

const waitPreflightRefs = async (mode, total) => {
  await waitUntil(
    () =>
      page.evaluate(
        ({ mode, total }) => {
          const pf = document.querySelector('[data-preflight]');
          if (!pf || pf.getAttribute('data-preflight-ready') !== 'true') return false;
          const block = document.querySelector('[data-preflight-refs]');
          return (
            !!block &&
            block.getAttribute('data-preflight-refs-mode') === mode &&
            block.querySelectorAll('[data-preflight-ref-row]').length === total
          );
        },
        { mode, total },
      ),
    20000,
  );
};

const reviewSnap = () =>
  page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const r = document.querySelector('[data-render-review]');
    if (!r) return null;
    const rows = [...r.querySelectorAll('[data-review-ref-row]')].map((li) => ({
      order: li.getAttribute('data-ref-order') ?? '',
      asset: li.getAttribute('data-ref-asset') ?? '',
      text: norm(li.textContent ?? ''),
    }));
    return {
      mode: r.querySelector('[data-review-mode]')?.getAttribute('data-review-mode') ?? '',
      modeBadge: norm(r.querySelector('[data-review-mode]')?.textContent ?? ''),
      modeLabel: norm(r.querySelector('[data-review-mode-label]')?.textContent ?? ''),
      frame: !!r.querySelector('[data-review-frame-img]'),
      lastFrame: !!r.querySelector('[data-review-last-frame]'),
      noFrame: norm(r.querySelector('[data-review-no-frame]')?.textContent ?? ''),
      refsBlock: !!r.querySelector('[data-review-refs]'),
      rows,
      model: norm(r.querySelector('[data-review-model]')?.textContent ?? ''),
      prompt: norm(r.querySelector('[data-review-prompt]')?.textContent ?? ''),
      digest: r.getAttribute('data-render-digest') ?? '',
    };
  });

const waitReview = async (mode, refsCount) => {
  await waitUntil(
    () =>
      page.evaluate(
        ({ mode, refsCount }) => {
          const r = document.querySelector('[data-render-review]');
          if (!r) return false;
          if (r.querySelector('[data-review-mode]')?.getAttribute('data-review-mode') !== mode) return false;
          if (refsCount == null) return true;
          return r.querySelectorAll('[data-review-ref-row]').length === refsCount;
        },
        { mode, refsCount },
      ),
    20000,
  );
};

const addRef = async (slot, label, expected) => {
  await page.click(`[data-ref-add="${slot}"]`);
  await page.waitForSelector('.picker .menu-item', { timeout: 6000 });
  const picked = await page.evaluate((lb) => {
    const items = [...document.querySelectorAll('.picker .menu-item')];
    const hit = items.find((el) => (el.textContent ?? '').includes(lb));
    if (hit) hit.click();
    return { found: !!hit, options: items.length };
  }, label);
  if (!picked.found) throw new Error(`picker option not found: ${label}`);
  await waitUntil(() => readProject().shots[shotA]?.refItems?.length === expected, 8000);
  await waitUntil(
    () =>
      page.evaluate(
        (n) => document.querySelectorAll('[data-ref-item]').length === n && !document.querySelector('.picker'),
        expected,
      ),
    8000,
  );
};

try {
  await page.goto(panelUrl);
  await page.waitForSelector('.shot-row[data-shot-no="1-1"]', { timeout: 15000 });
  await openShot('1-1');
  await page.waitForSelector('[data-preflight][data-preflight-ready="true"]', { timeout: 15000 });
  await waitReview('fl2va', null);
  await waitUntil(
    () =>
      page.evaluate(() => {
        const img = document.querySelector('[data-review-frame-img]');
        return !!img && img.complete && img.naturalWidth > 0;
      }),
    10000,
  );

  // ---- 1. initial FL2VA state: separate frames + empty slots + no refs sent ----------------------
  const initial = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const sec = document.querySelector('[data-shot-refs-section]');
    return {
      refsMode: sec?.getAttribute('data-refs-mode') ?? '',
      slots: [...document.querySelectorAll('[data-ref-slot]')].map((s) => s.getAttribute('data-ref-slot')),
      slotTitles: [...document.querySelectorAll('[data-ref-slot] .ref-slot-title')].map((s) => norm(s.textContent ?? '')),
      addButtons: ['character', 'costume', 'scene'].every((s) => !!document.querySelector(`[data-ref-add="${s}"]`)),
      items: document.querySelectorAll('[data-ref-item]').length,
      fl2vaHint: norm(document.querySelector('[data-ref-mode-hint="fl2va"]')?.textContent ?? ''),
      framePicker: !!document.querySelector('[data-shot-frame-picker]'),
      lastFramePicker: !!document.querySelector('[data-shot-last-frame-picker]'),
      frameLabels: [...document.querySelectorAll('[data-shot-frames-label], .shot-panel-label')]
        .map((x) => norm(x.textContent ?? ''))
        .filter((t) => /首帧|尾帧/.test(t))
        .slice(0, 4),
    };
  });
  const pf0 = await pfSnap();
  const rv0 = await reviewSnap();
  await shot('round-19-initial-fl2va-1600.png');
  check(
    'R19 initial: FL2VA default, three empty ref slots (人物/服饰/场景), first and last frames stay separate; no refs sent',
    initial.refsMode === 'fl2va' &&
      JSON.stringify(initial.slots) === JSON.stringify(['character', 'costume', 'scene']) &&
      JSON.stringify(initial.slotTitles) === JSON.stringify(['人物', '服饰', '场景']) &&
      initial.addButtons &&
      initial.items === 0 &&
      /当前按首帧开始/.test(initial.fl2vaHint) &&
      /不会送进这一版/.test(initial.fl2vaHint) &&
      initial.framePicker &&
      initial.lastFramePicker &&
      initial.frameLabels.some((t) => /首帧\s*（精确起始帧/.test(t)) &&
      initial.frameLabels.some((t) => /尾帧\s*（精确结束帧/.test(t)) &&
      pf0.checks.refs?.state === 'ok' &&
      /按首帧开始：使用精确起始帧，不使用普通参考图/.test(pf0.checks.refs?.msg ?? '') &&
      !pf0.refsBlock &&
      /首帧：精确首帧 · 尾帧：精确尾帧/.test(pf0.checks.files?.msg ?? '') &&
      rv0?.mode === 'fl2va' &&
      rv0?.frame === true &&
      rv0?.lastFrame === true &&
      rv0?.refsBlock === false,
    { initial, pfRefs: pf0.checks.refs, files: pf0.checks.files?.msg, rv0 },
  );

  // ---- 2. adding the first ref switches to multiref; frames kept but not sent -------------------
  await addRef('character', '人物-小满', 1);
  const p1 = readProject();
  await waitPreflightRefs('multiref', 1);
  await waitReview('multiref', 1);
  const pf1 = await pfSnap();
  const rv1 = await reviewSnap();
  const ui1 = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    return {
      mode: document.querySelector('[data-shot-refs-section]')?.getAttribute('data-refs-mode') ?? '',
      frameSeparate: norm(document.querySelector('[data-ref-frame-separate]')?.textContent ?? ''),
      orderSummary: norm(document.querySelector('[data-refs-order-summary]')?.textContent ?? ''),
      rowText: norm(document.querySelector(`[data-ref-item="${document.querySelector('[data-ref-item]')?.getAttribute('data-ref-item')}"]`)?.textContent ?? ''),
    };
  });
  await scrollToSel('[data-shot-refs-section]');
  await shot('round-19-first-ref-1600.png');
  check(
    'R19 first ref: adding to 人物 switches to 多参考生成; frames stay in project but are explicitly not sent; preflight and review show 1 ordered ref',
    p1.shots[shotA]?.renderMode === 'multiref' &&
      p1.shots[shotA]?.refItems?.length === 1 &&
      p1.shots[shotA].refItems[0].assetId === char1 &&
      p1.shots[shotA].refItems[0].slot === 'character' &&
      p1.shots[shotA]?.firstFrame === idOf('frame_first.png') &&
      p1.shots[shotA]?.lastFrame === idOf('frame_last.png') &&
      ui1.mode === 'multiref' &&
      /多参考生成不发送首帧\/尾帧/.test(ui1.frameSeparate) &&
      /保留在工程里/.test(ui1.frameSeparate) &&
      /送出顺序：1\. 人物-小满（人物）/.test(ui1.orderSummary) &&
      pf1.checks.files?.state === 'ok' &&
      /多参考生成：不发送首帧\/尾帧/.test(pf1.checks.files?.msg ?? '') &&
      pf1.checks.refs?.state === 'ok' &&
      /多参考：共 1 张，按顺序全部送出/.test(pf1.checks.refs?.msg ?? '') &&
      pf1.refsBlock?.mode === 'multiref' &&
      pf1.refsBlock.rows.length === 1 &&
      pf1.refsBlock.rows[0].sent === '1' &&
      rv1?.mode === 'multiref' &&
      rv1?.frame === false &&
      rv1?.lastFrame === false &&
      /不使用首帧\/尾帧/.test(rv1?.noFrame ?? '') &&
      rv1?.rows.length === 1 &&
      rv1?.rows[0].asset === char1 &&
      /多参考生成 · 1 张普通参考/.test(rv1?.modeLabel ?? ''),
    { ui1, pf: { files: pf1.checks.files, refs: pf1.checks.refs, refsBlock: pf1.refsBlock }, rv1 },
  );

  // ---- 3. add 9 more refs across all slots; 10th is clearly named as unused ----------------------
  const additions = [
    ['character', '人物-老陈', 2],
    ['character', '人物-师父', 3],
    ['character', '人物-路人', 4],
    ['costume', '服饰-雨衣', 5],
    ['costume', '服饰-斗笠', 6],
    ['costume', '服饰-围裙', 7],
    ['scene', '场景-码头', 8],
    ['scene', '场景-渔船', 9],
    ['scene', '场景-灯塔', 10],
  ];
  for (const [slot, label, expected] of additions) await addRef(slot, label, expected);
  await waitPreflightRefs('multiref', 10);
  await waitReview('multiref', 9);
  const pf10 = await pfSnap();
  const rv10 = await reviewSnap();
  const over = await page.evaluate((d10) => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const overBox = document.querySelector('[data-refs-over-limit]');
    const d10Row = document.querySelector(`[data-ref-item="${d10}"]`);
    return {
      mode: document.querySelector('[data-shot-refs-section]')?.getAttribute('data-refs-mode') ?? '',
      slotCounts: ['character', 'costume', 'scene'].map((s) => document.querySelectorAll(`[data-ref-list="${s}"] [data-ref-item]`).length),
      slotOrders: ['character', 'costume', 'scene'].map((s) =>
        [...document.querySelectorAll(`[data-ref-list="${s}"] [data-ref-item]`)].map((li) => li.getAttribute('data-ref-order')),
      ),
      overText: norm(overBox?.textContent ?? ''),
      item10Dropped: d10Row?.getAttribute('data-ref-dropped') ?? '',
      item10Badge: norm(d10Row?.querySelector('[data-ref-unused]')?.textContent ?? ''),
      orderSummary: norm(document.querySelector('[data-refs-order-summary]')?.textContent ?? ''),
      firstItemDropped: document.querySelector(`[data-ref-item="${document.querySelector('[data-ref-item]')?.getAttribute('data-ref-item')}"]`)?.getAttribute('data-ref-dropped') ?? '',
    };
  }, dropped10);
  await scrollToSel('.ref-slot[data-ref-slot="scene"]');
  await shot('round-19-refs-over-limit-1600.png');
  await scrollToSel('[data-preflight]');
  await shot('round-19-preflight-over-limit-1600.png');
  await scrollToSel('[data-preflight-refs]');
  await shot('round-19-preflight-refs-1600.png');
  check(
    'R19 10 refs: order is 人物→服饰→场景; the 10th「场景-灯塔」is explicitly marked unused in the panel and preflight; review sends only the first 9',
    JSON.stringify(over.slotCounts) === JSON.stringify([4, 3, 3]) &&
      JSON.stringify(over.slotOrders) === JSON.stringify([['1', '2', '3', '4'], ['5', '6', '7'], ['8', '9', '10']]) &&
      over.item10Dropped === '1' &&
      /不会送出/.test(over.item10Badge) &&
      /超出上限/.test(over.overText) &&
      /第 10 张「场景-灯塔」（场景）/.test(over.overText) &&
      /前 9 张会按顺序送出/.test(over.overText) &&
      /送出顺序：1\. 人物-小满（人物） → 2\. 人物-老陈（人物）/.test(over.orderSummary) &&
      /第 10 张起不会送出/.test(over.orderSummary) &&
      over.firstItemDropped === '' &&
      pf10.checks.refs?.state === 'warn' &&
      /普通参考共 10 张，超出 9 张上限；1 张不会送出/.test(pf10.checks.refs?.msg ?? '') &&
      /不会送出：第 10 张「场景-灯塔」（场景）/.test(pf10.nextDetail) &&
      /前 9 张按顺序送出/.test(pf10.nextDetail) &&
      pf10.nextAction === 'open-refs' &&
      /调整参考/.test(pf10.nextActionText) &&
      pf10.refsBlock?.dropped === '1' &&
      pf10.refsBlock.rows.length === 10 &&
      pf10.refsBlock.rows[9].asset === dropped10 &&
      pf10.refsBlock.rows[9].sent === '0' &&
      pf10.refsBlock.rows[9].dropped === '1' &&
      /超出上限 · 不会送出/.test(pf10.refsBlock.rows[9].unused) &&
      pf10.refsBlock.rows.filter((r) => r.dropped === '1').length === 1 &&
      rv10?.mode === 'multiref' &&
      rv10?.rows.length === 9 &&
      rv10?.rows[0].asset === char1 &&
      rv10?.rows[8].asset === refId(8) &&
      !rv10?.rows.some((r) => r.asset === dropped10) &&
      /9 张普通参考/.test(rv10?.modeLabel ?? ''),
    { over, pfRefs: pf10.checks.refs, pfRows: pf10.refsBlock?.rows, rv10 },
  );

  // ---- 4. swap first two 人物 refs: preflight + review follow; undo restores ---------------------
  await scrollToSel('[data-shot-refs-section]');
  await page.click(`[data-ref-down="${char1}"]`);
  await waitUntil(
    () => {
      const items = readProject().shots[shotA]?.refItems ?? [];
      return items[0]?.assetId === char2 && items[1]?.assetId === char1;
    },
    8000,
  );
  await waitPreflightRefs('multiref', 10);
  await waitUntil(
    () =>
      page.evaluate(
        ({ c1, c2 }) => {
          const rows = [...document.querySelectorAll('[data-preflight-ref-row]')];
          return rows[0]?.getAttribute('data-ref-asset') === c2 && rows[1]?.getAttribute('data-ref-asset') === c1;
        },
        { c1: char1, c2: char2 },
      ),
    20000,
  );
  await waitReview('multiref', 9);
  await waitUntil(
    () =>
      page.evaluate(
        ({ c1, c2 }) => {
          const rows = [...document.querySelectorAll('[data-review-ref-row]')];
          return rows[0]?.getAttribute('data-ref-asset') === c2 && rows[1]?.getAttribute('data-ref-asset') === c1;
        },
        { c1: char1, c2: char2 },
      ),
    15000,
  );
  const pfSwap = await pfSnap();
  const rvSwap = await reviewSnap();
  const swapUi = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    return {
      orderSummary: norm(document.querySelector('[data-refs-order-summary]')?.textContent ?? ''),
      rowOrders: [...document.querySelectorAll('[data-ref-list="character"] [data-ref-item]')].map((li) => ({
        asset: li.getAttribute('data-ref-item'),
        order: li.getAttribute('data-ref-order'),
        text: norm(li.textContent ?? ''),
      })),
      overText: norm(document.querySelector('[data-refs-over-limit]')?.textContent ?? ''),
    };
  });
  await scrollToSel('[data-preflight]');
  await shot('round-19-preflight-swapped-1600.png');
  const swapConds = {
    pfRow0: pfSwap.refsBlock?.rows[0].asset === char2,
    pfRow1: pfSwap.refsBlock?.rows[1].asset === char1,
    pfName0: pfSwap.refsBlock?.rows[0].name === '人物-老陈',
    pfName1: pfSwap.refsBlock?.rows[1].name === '人物-小满',
    nextOrder: /前 9 张按顺序送出（1\. 人物-老陈（人物） → 2\. 人物-小满（人物） → 3\. 人物-师父（人物）/.test(pfSwap.nextDetail),
    nextDropped: /不会送出：第 10 张「场景-灯塔」（场景）/.test(pfSwap.nextDetail),
    row9Asset: pfSwap.refsBlock?.rows[9].asset === dropped10,
    row9Dropped: pfSwap.refsBlock?.rows[9].dropped === '1',
    rv0: rvSwap?.rows[0].asset === char2,
    rv1: rvSwap?.rows[1].asset === char1,
    summary: /1\. 人物-老陈（人物） → 2\. 人物-小满（人物）/.test(swapUi.orderSummary),
    uiRow0Asset: swapUi.rowOrders[0].asset === char2,
    uiRow0Order: swapUi.rowOrders[0].order === '1',
    uiRow1Asset: swapUi.rowOrders[1].asset === char1,
    uiRow1Order: swapUi.rowOrders[1].order === '2',
    overText: /第 10 张「场景-灯塔」（场景）/.test(swapUi.overText),
  };
  check(
    'R19 swap: moving 小满 down swaps the two 人物 refs; preflight order, review order and dropped 10th all follow',
    Object.values(swapConds).every(Boolean),
    {
      swapConds,
      swapUi,
      rows: pfSwap.refsBlock?.rows.slice(0, 3),
      rows9: pfSwap.refsBlock?.rows[9],
      nextDetail: pfSwap.nextDetail,
      rvFirst: rvSwap?.rows.slice(0, 2),
    },
  );

  // undo restores the original order
  await page.keyboard.press('Control+z');
  await waitUntil(
    () => {
      const items = readProject().shots[shotA]?.refItems ?? [];
      return items[0]?.assetId === char1 && items[1]?.assetId === char2;
    },
    8000,
  );
  await waitPreflightRefs('multiref', 10);
  await waitUntil(
    () =>
      page.evaluate(
        ({ c1, c2 }) => {
          const rows = [...document.querySelectorAll('[data-preflight-ref-row]')];
          return rows[0]?.getAttribute('data-ref-asset') === c1 && rows[1]?.getAttribute('data-ref-asset') === c2;
        },
        { c1: char1, c2: char2 },
      ),
    20000,
  );
  await waitReview('multiref', 9);
  await waitUntil(
    () =>
      page.evaluate(
        ({ c1, c2 }) => {
          const rows = [...document.querySelectorAll('[data-review-ref-row]')];
          return rows[0]?.getAttribute('data-ref-asset') === c1 && rows[1]?.getAttribute('data-ref-asset') === c2;
        },
        { c1: char1, c2: char2 },
      ),
    15000,
  );
  check(
    'R19 undo swap: Ctrl+Z restores original order in project, preflight and review; no render started',
    readProject().shots[shotA]?.refItems?.[0]?.assetId === char1 &&
      (await page.evaluate((c1) => document.querySelector('[data-preflight-ref-row]')?.getAttribute('data-ref-asset') === c1, char1)) &&
      fake.state.generateCalls === 0,
    { firstTwo: readProject().shots[shotA]?.refItems?.slice(0, 2) },
  );
  // swap again for the render test
  await scrollToSel('[data-shot-refs-section]');
  await page.click(`[data-ref-down="${char1}"]`);
  await waitUntil(
    () => {
      const items = readProject().shots[shotA]?.refItems ?? [];
      return items[0]?.assetId === char2 && items[1]?.assetId === char1;
    },
    8000,
  );
  await waitPreflightRefs('multiref', 10);
  await waitUntil(
    () =>
      page.evaluate(
        ({ c1, c2 }) => {
          const rows = [...document.querySelectorAll('[data-preflight-ref-row]')];
          return rows[0]?.getAttribute('data-ref-asset') === c2 && rows[1]?.getAttribute('data-ref-asset') === c1;
        },
        { c1: char1, c2: char2 },
      ),
    20000,
  );
  await waitReview('multiref', 9);
  await waitUntil(
    () =>
      page.evaluate(
        ({ c1, c2 }) => {
          const rows = [...document.querySelectorAll('[data-review-ref-row]')];
          return rows[0]?.getAttribute('data-ref-asset') === c2 && rows[1]?.getAttribute('data-ref-asset') === c1;
        },
        { c1: char1, c2: char2 },
      ),
    15000,
  );

  // ---- 5. switch mode back to FL2VA and return: refs kept, mode separation clear -----------------
  await scrollToSel('[data-shot-refs-section]');
  await page.click('[data-ref-mode="fl2va"]');
  await waitUntil(() => readProject().shots[shotA]?.renderMode === 'fl2va', 8000);
  await waitPreflightRefs('fl2va', 10);
  await waitReview('fl2va', 0);
  const pfFl = await pfSnap();
  const rvFl = await reviewSnap();
  const uiFl = await page.evaluate(() => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    return {
      mode: document.querySelector('[data-shot-refs-section]')?.getAttribute('data-refs-mode') ?? '',
      overBox: !!document.querySelector('[data-refs-over-limit]'),
      item10Badge: !!document.querySelector(`[data-ref-item="${document.querySelector('[data-ref-item]')?.getAttribute('data-ref-item')}"] [data-ref-unused]`),
      summary: norm(document.querySelector('[data-refs-order-summary]')?.textContent ?? ''),
    };
  });
  await scrollToSel('[data-preflight]');
  await shot('round-19-fl2va-mode-1600.png');
  check(
    'R19 FL2VA switch: ordinary refs are kept but reported as not sent (10 preserved); first/last frames are used again and review shows them',
      pfFl.checks.refs?.state === 'warn' &&
      /当前按首帧开始：10 张普通参考图不会送出/.test(pfFl.checks.refs?.msg ?? '') &&
      pfFl.nextAction === 'open-refs' &&
      /去参考图/.test(pfFl.nextActionText) &&
      /当前按首帧开始：10 张普通参考图不会送出/.test(pfFl.nextTitle) &&
      pfFl.checks.files?.state === 'ok' &&
      /首帧：精确首帧 · 尾帧：精确尾帧/.test(pfFl.checks.files?.msg ?? '') &&
      pfFl.refsBlock?.mode === 'fl2va' &&
      pfFl.refsBlock?.rows.length === 10 &&
      pfFl.refsBlock?.rows.every((r) => r.sent === '0' && r.dropped === '') &&
      /当前不送出/.test(pfFl.refsBlock?.title ?? '') &&
      rvFl?.mode === 'fl2va' &&
      rvFl?.frame === true &&
      rvFl?.lastFrame === true &&
      rvFl?.refsBlock === false &&
      rvFl?.modeLabel === '按首帧开始 · 精确起始帧' &&
      uiFl.mode === 'fl2va' &&
      uiFl.overBox === false &&
      uiFl.item10Badge === false &&
      /参考顺序（多参考生成时按此顺序送出）：/.test(uiFl.summary),
    { pfFl, rvFl, uiFl },
  );

  // switch back to multiref for rendering
  await scrollToSel('[data-shot-refs-section]');
  await page.click('[data-ref-mode="multiref"]');
  await waitUntil(() => readProject().shots[shotA]?.renderMode === 'multiref', 8000);
  await waitPreflightRefs('multiref', 10);
  await waitReview('multiref', 9);
  await waitUntil(
    () =>
      page.evaluate(
        ({ c1, c2 }) => {
          const rows = [...document.querySelectorAll('[data-review-ref-row]')];
          return rows[0]?.getAttribute('data-ref-asset') === c2 && rows[1]?.getAttribute('data-ref-asset') === c1;
        },
        { c1: char1, c2: char2 },
      ),
    15000,
  );

  // ---- 6. generate via UI: fake Studio gets multiref ref_items in order, no frames --------------
  const pfReady = await pfSnap();
  const rvReady = await reviewSnap();
  const uploadsBefore = fake.state.uploads.size;
  const previewBefore = fake.state.previewBodies[fake.state.previewBodies.length - 1];
  const projectBytesBefore = readFileSync(projectFile);
  const takesBefore = readTakes().length;
  await waitUntil(
    () => page.evaluate(() => !document.querySelector('[data-render-generate]')?.disabled),
    15000,
  );
  await scrollToSel('[data-render-review]');
  await shot('round-19-review-multiref-1600.png');
  await page.click('[data-render-generate]');
  await waitUntil(() => fake.state.generateCalls === 1, 15000);
  await waitUntil(() => readTakes().length === takesBefore + 1, 25000);
  const take = readTakes()[takesBefore];
  await page.waitForSelector(`[data-take-card="${take.id}"]`, { timeout: 15000 });
  await page.waitForFunction(() => !!document.querySelector('[data-render-job][data-render-stage="ready"]'), null, { timeout: 15000 });
  await page.waitForTimeout(400);
  const projectBytesAfter = readFileSync(projectFile);
  const gen = fake.state.lastGenerate;
  const uploadedPaths = [...fake.state.uploads.keys()].slice(uploadsBefore);
  const takeUi = await page.evaluate((tid) => {
    const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const card = document.querySelector(`[data-take-card="${tid}"]`);
    return {
      exists: !!card,
      refsText: norm(card?.querySelector('[data-take-refs]')?.textContent ?? ''),
      refsTitle: card?.querySelector('[data-take-refs]')?.getAttribute('title') ?? '',
      hasFrame: !!card?.querySelector('[data-take-frame]'),
      hasLastFrame: !!card?.querySelector('[data-take-last-frame]'),
      saved: norm(card?.querySelector('[data-take-saved]')?.textContent ?? ''),
    };
  }, take.id);
  await scrollToSel(`[data-take-card="${take.id}"]`);
  await shot('round-19-take-1600.png');
  const expectedSent = [char2, char1, refId(2), refId(3), refId(4), refId(5), refId(6), refId(7), refId(8)];
  check(
    'R19 generate: multiref preview then generate send the 9 ref_items in swapped order with no first/last frame; take records 多参考 9 张 and project.json is untouched',
    pfReady.checks.model?.state === 'ok' &&
      /多参考模型已就绪/.test(pfReady.checks.model?.msg ?? '') &&
      /Ref2VA 多参考 INT4 \+ Pika 6 步加速/.test(pfReady.checks.model?.msg ?? '') &&
      rvReady?.mode === 'multiref' &&
      rvReady?.frame === false &&
      rvReady?.lastFrame === false &&
      rvReady?.rows.length === 9 &&
      rvReady?.rows.map((r) => r.asset).join(',') === expectedSent.join(',') &&
      /多参考生成 · 9 张普通参考（按顺序；首帧\/尾帧不送）/.test(rvReady?.modeLabel ?? '') &&
      previewBefore?.video_submode === 'multiref' &&
      Array.isArray(previewBefore?.ref_items) &&
      previewBefore.ref_items.length === 9 &&
      gen?.video_submode === 'multiref' &&
      Array.isArray(gen?.ref_items) &&
      gen.ref_items.length === 9 &&
      gen.ref_items.every((p) => uploadedPaths.includes(p)) &&
      gen.first_frame === '' &&
      gen.last_frame === '' &&
      uploadedPaths.length === 9 &&
      take.input?.renderMode === 'multiref' &&
      take.input?.firstFrame === null &&
      !take.input?.lastFrame &&
      take.input?.refs?.length === 9 &&
      take.input.refs.map((r) => r.assetId).join(',') === expectedSent.join(',') &&
      take.input.refs.map((r) => r.slot).join(',') === 'character,character,character,character,costume,costume,costume,scene,scene' &&
      takeUi.exists &&
      takeUi.refsText === '多参考 9 张' &&
      /人物·ref_char_2\.png → 人物·ref_char_1\.png → 人物·ref_char_3\.png/.test(takeUi.refsTitle) &&
      takeUi.hasFrame === false &&
      takeUi.hasLastFrame === false &&
      /takes[\\/]/i.test(takeUi.saved) &&
      existsSync(join(projectDir, take.file)) &&
      projectBytesBefore.equals(projectBytesAfter),
    {
      model: pfReady.checks.model,
      preview: { sub: previewBefore?.video_submode, refs: previewBefore?.ref_items?.length },
      gen: { sub: gen?.video_submode, refs: gen?.ref_items?.length, first: gen?.first_frame, last: gen?.last_frame },
      uploads: uploadedPaths.length,
      takeInput: { mode: take.input?.renderMode, refs: take.input?.refs?.map((r) => r.assetId), first: take.input?.firstFrame },
      takeUi,
    },
  );

  // deleting a reference frozen by the archived take is refused with a clear reason
  const assetFile = join(projectDir, asset('ref_char_1.png').file);
  const removed = await rpc('assets.remove', { id: char1 });
  const removedText = JSON.stringify(removed);
  const afterRemove = readProject();
  check(
    'R19 delete protection: removing a sent ref that an archived take froze is refused; asset, file and shot refs stay',
    !removed.ok &&
      /参考图/.test(removedText) &&
      /小满/.test(removedText) &&
      !!afterRemove.assets[char1] &&
      existsSync(assetFile) &&
      afterRemove.shots[shotA]?.refItems?.some((r) => r.assetId === char1),
    { removed: removedText.slice(0, 240), kept: !!afterRemove.assets[char1] },
  );

  // ---- 7. dark + narrow 420 screenshots; no horizontal overflow ---------------------------------
  await page.emulateMedia({ colorScheme: 'dark' });
  await scrollToSel('[data-shot-refs-section]');
  await page.waitForTimeout(250);
  const darkBg = await page.evaluate(
    () => getComputedStyle(document.querySelector('[data-shot-refs-section]') ?? document.body).backgroundColor,
  );
  await shot('round-19-dark-1600.png');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(350);
  await scrollToSel('[data-shot-refs-section]');
  const narrowRefs = await page.evaluate(() => {
    const el = document.querySelector('[data-shot-refs-section]');
    const panel = document.querySelector('.shot-panel');
    return {
      innerW: window.innerWidth,
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      refsOverflow: el ? el.scrollWidth - el.clientWidth : 0,
      panelOverflow: panel ? panel.scrollWidth - panel.clientWidth : 0,
      refsRight: el ? el.getBoundingClientRect().right : 0,
    };
  });
  await shot('round-19-refs-narrow-420.png');
  await scrollToSel('[data-preflight]');
  await page.waitForTimeout(150);
  const narrowPf = await page.evaluate(() => {
    const el = document.querySelector('[data-preflight-refs]');
    return {
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      pfRefsOverflow: el ? el.scrollWidth - el.clientWidth : 0,
      rows: el?.querySelectorAll('[data-preflight-ref-row]').length ?? 0,
    };
  });
  await shot('round-19-preflight-narrow-420.png');
  await scrollToSel('[data-preflight-refs]');
  await page.waitForTimeout(150);
  await shot('round-19-preflight-refs-narrow-420.png');
  check(
    'R19 dark + narrow 420: refs section and preflight render in dark mode and fit 420px without horizontal overflow',
    /^rgb/.test(darkBg) &&
      darkBg !== 'rgb(255, 255, 255)' &&
      narrowRefs.docOverflow <= 1 &&
      narrowRefs.refsOverflow <= 1 &&
      narrowRefs.panelOverflow <= 1 &&
      narrowRefs.refsRight <= narrowRefs.innerW + 1 &&
      narrowPf.docOverflow <= 1 &&
      narrowPf.pfRefsOverflow <= 1 &&
      narrowPf.rows === 10,
    { darkBg, narrowRefs, narrowPf },
  );

  check('R19 console: no page errors or console errors', errors.length === 0, { errors });
} catch (e) {
  check('script completed without throwing', false, { error: e instanceof Error ? e.message : String(e) });
} finally {
  writeFileSync(join(shotsDir, 'round19-report.json'), JSON.stringify({ report, errors }, null, 2));
  const failed = report.filter((r) => !r.ok);
  console.log(JSON.stringify({ summary: `${report.length - failed.length}/${report.length}`, failed: failed.map((r) => r.step), errors }));
  await browser?.close().catch(() => undefined);
  try {
    server?.kill();
  } catch {
    /* gone */
  }
  try {
    fake?.close();
  } catch {
    /* gone */
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  process.exit(failed.length || errors.length ? 1 : 0);
}
