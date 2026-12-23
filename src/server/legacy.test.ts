import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { StoryDeskApp } from './api';
import { parseLegacyBackup, parseLegacyStoryboard } from '../core/legacyImport';
import type { LegacyImportResult, LegacyLedgerView, LegacyScanView } from '../core/legacyImport';
import { loadRenderTakes } from './render';
import { MOCK_VIDEO_BASE64 } from '../ui/dev/mockMedia';
import type { Project } from '../core/types';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4_BYTES = Buffer.from(MOCK_VIDEO_BASE64, 'base64');

interface Bench {
  app: StoryDeskApp;
  dir: string;
  projectDir: string;
  projectFile: string;
  backupPath: string;
  backupBytes: Buffer;
  media: { png1: string; png2: string; png3: string; clip1: string; clip2: string; missing: string };
}

function makeBackup(media: Bench['media'], opts: { includeDuplicate?: boolean } = {}): unknown {
  const shot1 = '## 镜头 1\n- 时长：6 秒\n- 画幅：16:9\n- 素材：角色·甲；场景·仓库\n\n画面一：雨夜码头，甲点亮一盏灯。Approx. 6 seconds.';
  const storyNode = (sid: string, links: string[]) => ({ id: sid, k: 'story', md: shot1, notes: { img1: '甲参考图' }, links, p: {} });
  const board1 = {
    title: '旧作测试画布',
    nodes: [
      storyNode('s1', ['img1']),
      { id: 'img1', k: 'file', path: media.png1, links: [], p: {} },
      { id: 'ss1', k: 'shotset', owner: 's1', links: [], p: {}, ports: [{ id: 'p1', key: 'S1' }] },
      {
        id: 'vid1',
        k: 'video',
        links: ['ss1', 'txt1', 'img2'],
        sbSource: 'ss1',
        sbKey: 'S1',
        port: 'p1',
        p: { video_submode: 'fl2va', seconds: 6, aspect: '16:9', mp: '0.5', seed: 123, steps: 6, sampler: 'pika_6' },
        takes: [{ path: media.clip1 }],
        take: 0,
      },
      { id: 'txt1', k: 'text', text: '画面一：雨夜码头，甲点亮一盏灯。', links: [], p: {} },
      { id: 'img2', k: 'file', path: media.png2, links: [], p: {} },
      { id: 'unbound', k: 'file', path: media.png3, links: [], p: {} },
      { id: 'missing', k: 'file', path: media.missing, links: [], p: {} },
      { id: 'loose', k: 'text', text: '没有绑定到镜头的备注文本', links: [], p: {} },
      {
        id: 'vid2',
        k: 'video',
        links: ['txt2', 'img3', 'img4'],
        p: { video_submode: 'multiref', seconds: 4, aspect: '9:16', seed: -1, steps: 8 },
        takes: [{ path: media.clip2 }],
        take: 0,
      },
      { id: 'txt2', k: 'text', text: '独立节点：两个人在仓库门口对峙。', links: [], p: {} },
      { id: 'img3', k: 'file', path: media.png2, links: [], p: {} },
      { id: 'img4', k: 'file', path: media.missing, links: [], p: {} },
    ],
  };
  const boards = [board1];
  if (opts.includeDuplicate) {
    // same title + same shot content + same media → duplicate in the same scan
    const dup = structuredClone(board1) as { title: string; nodes: Record<string, unknown>[] };
    dup.nodes = dup.nodes.map((n) => ({ ...n, id: `dup_${String(n.id)}`, ...(Array.isArray(n.links) ? { links: n.links.map((x: unknown) => `dup_${String(x)}`) } : {}) }));
    // keep the story/shotset owner links consistent
    const find = (id: string) => dup.nodes.find((n) => n.id === id)!;
    find('dup_ss1').owner = 'dup_s1';
    find('dup_vid1').sbSource = 'dup_ss1';
    boards.push(dup as never);
  }
  return {
    app: 'TelaCanvas',
    kind: 'tela-canvas-backup',
    version: 1,
    exportedAt: '2026-12-18T03:29:23.930Z',
    note: '测试备份',
    boards,
  };
}

async function makeBench(opts: { includeDuplicate?: boolean } = {}): Promise<Bench> {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-legacy-'));
  const app = new StoryDeskApp({ dataDir: dir, pluginRoot: dir, workspace: dir });
  const created = (await app.handle('projects.create', { name: 'legacy-target', title: '迁入目标工程' })) as { ok: true; project: Project; path: string };
  const mediaDir = join(dir, 'old-media');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(mediaDir, { recursive: true });
  const png1 = join(mediaDir, 'frame-one.png');
  const png2 = join(mediaDir, 'ref-two.png');
  const png3 = join(mediaDir, 'unbound-three.png');
  const clip1 = join(mediaDir, 'clip-one.mp4');
  const clip2 = join(mediaDir, 'clip-two.mp4');
  writeFileSync(png1, PNG_1X1);
  writeFileSync(png2, PNG_1X1);
  writeFileSync(png3, PNG_1X1);
  writeFileSync(clip1, MP4_BYTES);
  writeFileSync(clip2, MP4_BYTES);
  const missing = join(mediaDir, 'gone.png');
  const media = { png1, png2, png3, clip1, clip2, missing };
  const backupPath = join(mediaDir, 'old-backup.json');
  const backupBytes = Buffer.from(JSON.stringify(makeBackup(media, opts), null, 2), 'utf8');
  writeFileSync(backupPath, backupBytes);
  return { app, dir, projectDir: dirname(created.path), projectFile: created.path, backupPath, backupBytes, media };
}

test('legacy parser: parses shot markdown headers/body and maps only confirmed fields', () => {
  const shots = parseLegacyStoryboard('## 镜头 1\n- 时长：7 秒\n- 画幅：16:9\n- 素材：角色·甲\n\n第一镜画面。\n\n## 镜头 2\n\n第二镜约 4 秒。');
  assert.equal(shots.length, 2);
  assert.equal(shots[0].no, 1);
  assert.equal(shots[0].duration, 7);
  assert.equal(shots[0].aspect, '16:9');
  assert.equal(shots[0].refsText, '角色·甲');
  assert.equal(shots[0].prompt, '第一镜画面。');
  assert.equal(shots[1].duration, 4);
  const parsed = parseLegacyBackup({ kind: 'not-a-backup', boards: [] });
  assert.equal(parsed.ok, false);
  const missing = parseLegacyBackup({ kind: 'tela-canvas-backup', boards: [] });
  assert.equal(missing.ok, false);
});

test('legacy scan: read-only preview maps prompt/frame/clip/params, unclaimed items, duplicates and never writes project or backup', async () => {
  const bench = await makeBench({ includeDuplicate: true });
  const beforeProject = readFileSync(bench.projectFile, 'utf8');
  const beforeBackup = readFileSync(bench.backupPath);
  const view = (await bench.app.handle('legacy.scan', { path: bench.backupPath })) as { ok: true } & LegacyScanView;
  assert.equal(view.ok, true);
  assert.equal(view.sourceName, 'old-backup.json');
  // unchanged after scan — scan is strictly read-only
  assert.equal(readFileSync(bench.projectFile, 'utf8'), beforeProject);
  assert.deepEqual(readFileSync(bench.backupPath), beforeBackup);
  assert.equal(existsSync(join(bench.projectDir, '.storydesk', 'legacy.json')), false);

  const mapped = view.shots.find((s) => s.shotNo === 1)!;
  assert.ok(mapped);
  assert.equal(mapped.duration, 6);
  assert.equal(mapped.aspect, '16:9');
  assert.equal(mapped.renderMode, 'fl2va');
  assert.equal(mapped.firstFrame?.exists, true);
  assert.equal(mapped.clips.length, 1);
  assert.equal(mapped.clips[0].exists, true);
  assert.equal(mapped.clips[0].isCurrent, true);
  assert.ok(mapped.params.some((p) => p.label === 'seed' && p.value === '123'));
  assert.ok(mapped.params.some((p) => p.label === 'sampler' && p.value === 'pika_6'));
  assert.match(mapped.notes, /旧作迁入/);
  assert.match(mapped.notes, /旧作参数：.*seed=123/);
  assert.match(mapped.notes, /旧作画幅：16:9/);
  assert.equal(mapped.selectable, true);
  assert.equal(mapped.defaultSelected, true);

  const standalone = view.shots.find((s) => s.shotNo == null)!;
  assert.ok(standalone);
  assert.equal(standalone.prompt, '独立节点：两个人在仓库门口对峙。');
  assert.equal(standalone.duration, 4);
  assert.equal(standalone.aspect, '9:16');
  assert.equal(standalone.renderMode, 'multiref');
  assert.equal(standalone.clips.length, 1);

  // duplicate copy of the board is marked duplicate and not selected by default
  assert.ok(view.summary.duplicates >= 1);
  const dup = view.shots.find((s) => s.skipReason === 'duplicate')!;
  assert.ok(dup);
  assert.equal(dup.selectable, false);
  assert.equal(dup.defaultSelected, false);

  // unclaimed: story-only image, unbound extra image, missing files, loose text
  const kinds = new Set(view.unclaimed.map((u) => u.kind));
  assert.ok(kinds.has('unbound-file'));
  assert.ok(kinds.has('unbound-text'));
  assert.ok(kinds.has('missing-media'));
  assert.ok(view.unclaimed.some((u) => u.filePath === bench.media.png1 || u.filePath === bench.media.png3 || u.filePath?.endsWith('unbound-three.png')));
  assert.ok(view.unclaimed.some((u) => u.kind === 'missing-media' && u.exists === false));

  // readable direct preview only; no project mutation
  assert.equal(view.shots.filter((s) => s.shotNo === 1).length, 2);
  const parsed = JSON.parse(beforeProject) as Project;
  assert.equal((JSON.parse(readFileSync(bench.projectFile, 'utf8')) as Project).revision, parsed.revision);
});

test('legacy import: creates scene/shots, maps fields + linked assets + candidate takes, keeps source untouched, dedupes repeat import', async () => {
  const bench = await makeBench();
  const beforeBackup = readFileSync(bench.backupPath);
  const beforeClip1 = readFileSync(bench.media.clip1);
  const scan = (await bench.app.handle('legacy.scan', { path: bench.backupPath })) as { ok: true } & LegacyScanView;
  const shot1 = scan.shots.find((s) => s.shotNo === 1)!;
  const standalone = scan.shots.find((s) => s.shotNo == null)!;
  const result = (await bench.app.handle('legacy.import', { scanId: scan.scanId, shotIds: [shot1.id, standalone.id] })) as { ok: true } & LegacyImportResult;
  assert.equal(result.ok, true);
  assert.equal(result.imported.length, 2);
  assert.equal(result.sceneIds.length, 1);
  assert.equal(result.assetsAdded, 1); // png2 is shared by first frame + ref; missing image not created
  assert.equal(result.takesAdded, 2);
  assert.deepEqual(readFileSync(bench.backupPath), beforeBackup);
  assert.deepEqual(readFileSync(bench.media.clip1), beforeClip1);
  assert.equal(existsSync(bench.media.clip1), true);

  const project = result.project;
  const scene = project.scenes[result.sceneIds[0]];
  assert.ok(scene);
  assert.equal(scene.title, '旧作测试画布');
  assert.equal(scene.shots.length, 2);
  const s1 = project.shots[result.imported[0].shotId];
  assert.ok(s1);
  assert.equal(s1.duration, 6);
  assert.equal(s1.renderMode, 'fl2va');
  assert.match(s1.prompt, /雨夜码头/);
  assert.ok(s1.firstFrame);
  const ff = project.assets[s1.firstFrame!];
  assert.equal(ff.linked, true);
  assert.equal(ff.file, bench.media.png2);
  assert.match(s1.notes, /旧作迁入/);
  assert.match(s1.notes, /旧作参数：.*seed=123/);
  assert.equal(s1.selectedTakeId, undefined);
  const s2 = project.shots[result.imported[1].shotId];
  assert.ok(s2);
  assert.equal(s2.duration, 4);
  assert.equal(s2.renderMode, 'multiref');
  assert.equal(s2.prompt, '独立节点：两个人在仓库门口对峙。');
  // ref image kept as a linked asset; missing image was not attached
  assert.equal(s2.refs.length, 1);
  assert.equal(project.assets[s2.refs[0]].linked, true);

  const takes = loadRenderTakes(bench.projectDir);
  assert.equal(takes.length, 2);
  for (const t of takes) {
    assert.match(t.id, /^tk_legacy_/);
    assert.equal(t.shotId === s1.id || t.shotId === s2.id, true);
    assert.equal(t.modelLabel.includes('旧作迁入'), true);
    assert.equal(existsSync(join(bench.projectDir, t.file)), true);
    assert.equal(t.file.startsWith('takes/'), true);
    assert.equal(t.input.prompt.length > 0, true);
  }
  assert.ok(takes.some((t) => t.seed === 123));
  // project.json has no auto-selected take
  assert.equal(s1.selectedTakeId ?? null, null);

  // ledger: imported + unclaimed persisted
  const status = (await bench.app.handle('legacy.status', {})) as { ok: true } & LegacyLedgerView;
  assert.equal(status.ok, true);
  assert.equal(status.imported.length, 2);
  assert.ok(status.pendingUnclaimed.length >= 2);
  assert.ok(status.pendingUnclaimed.some((u) => u.filePath?.endsWith('unbound-three.png') && u.exists));
  assert.ok(status.pendingUnclaimed.some((u) => u.kind === 'missing-media' && !u.exists));

  // rescan the same source: shots are marked already imported and cannot be selected
  const rescan = (await bench.app.handle('legacy.scan', { path: bench.backupPath })) as { ok: true } & LegacyScanView;
  assert.ok(rescan.shots.every((s) => s.selectable === false));
  assert.equal(rescan.summary.alreadyImported, 2);
  await assert.rejects(
    () => bench.app.handle('legacy.import', { scanId: rescan.scanId, shotIds: rescan.shots.map((s) => s.id) }),
    /都已经导入过|重复/,
  );
  const takesAfter = loadRenderTakes(bench.projectDir);
  assert.equal(takesAfter.length, 2);
  const pnow = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
  assert.equal(Object.keys(pnow.project.scenes).length, 2); // original scene + one imported scene
});

test('legacy import: stale scan is refused without writing; claim/dismiss handle unclaimed items', async () => {
  const bench = await makeBench();
  const scan = (await bench.app.handle('legacy.scan', { path: bench.backupPath })) as { ok: true } & LegacyScanView;
  const p = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
  // edit project after scan → import must refuse (no scene added)
  const sceneId = p.project.episodes[0].scenes[0];
  await bench.app.handle('project.commit', { ops: [{ op: 'update_scene', id: sceneId, patch: { title: '扫描后改名' } }] });
  await assert.rejects(
    () => bench.app.handle('legacy.import', { scanId: scan.scanId, shotIds: [scan.shots[0].id] }),
    /扫描后改动过|重新扫描/,
  );
  const p2 = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
  assert.equal(Object.keys(p2.project.scenes).length, 1);

  // source changed after scan → refused
  const scan2 = (await bench.app.handle('legacy.scan', { path: bench.backupPath })) as { ok: true } & LegacyScanView;
  const mutated = JSON.parse(readFileSync(bench.backupPath, 'utf8'));
  mutated.exportedAt = '2026-12-19T00:00:00.000Z';
  writeFileSync(bench.backupPath, JSON.stringify(mutated));
  await assert.rejects(
    () => bench.app.handle('legacy.import', { scanId: scan2.scanId, shotIds: [scan2.shots[0].id] }),
    /发生了变化|重新扫描/,
  );

  // fresh scan + import one shot to persist pending unclaimed
  const scan3 = (await bench.app.handle('legacy.scan', { path: bench.backupPath })) as { ok: true } & LegacyScanView;
  const res = (await bench.app.handle('legacy.import', { scanId: scan3.scanId, shotIds: [scan3.shots.find((s) => s.shotNo === 1)!.id] })) as { ok: true } & LegacyImportResult;
  assert.equal(res.ok, true);
  const ledger = (await bench.app.handle('legacy.status', {})) as { ok: true } & LegacyLedgerView;
  const claimable = ledger.pendingUnclaimed.find((u) => u.kind === 'unbound-file' && u.filePath?.endsWith('unbound-three.png'))!;
  assert.ok(claimable);
  const claimed = (await bench.app.handle('legacy.claim', { id: claimable.id })) as { ok: true; asset: { id: string; linked?: boolean; file: string }; ledger: LegacyLedgerView };
  assert.equal(claimed.ok, true);
  assert.equal(claimed.asset.linked, true);
  assert.equal(claimed.asset.file, bench.media.png3);
  assert.ok(claimed.ledger.pendingUnclaimed.every((u) => u.id !== claimable.id));
  assert.ok(claimed.ledger.claimedUnclaimed.some((u) => u.id === claimable.id && u.status === 'imported'));

  const missing = ledger.pendingUnclaimed.find((u) => !u.exists && u.filePath)!;
  assert.ok(missing);
  await assert.rejects(() => bench.app.handle('legacy.claim', { id: missing.id }), /原文件已不在/);

  const other = ledger.pendingUnclaimed.find((u) => u.id !== claimable.id && u.id !== missing.id)!;
  assert.ok(other);
  const dismissed = (await bench.app.handle('legacy.dismiss', { id: other.id })) as { ok: true; ledger: LegacyLedgerView };
  assert.equal(dismissed.ok, true);
  assert.ok(dismissed.ledger.pendingUnclaimed.every((u) => u.id !== other.id));
});

test('legacy scan/import: invalid sources, project switch and missing media are handled without guessing', async () => {
  const bench = await makeBench();
  const notJson = join(bench.dir, 'not.json');
  writeFileSync(notJson, '{oops');
  await assert.rejects(() => bench.app.handle('legacy.scan', { path: notJson }), /不是有效的 JSON/);
  const wrong = join(bench.dir, 'wrong.json');
  writeFileSync(wrong, JSON.stringify({ hello: 'world' }));
  await assert.rejects(() => bench.app.handle('legacy.scan', { path: wrong }), /没有画布/);
  await assert.rejects(() => bench.app.handle('legacy.scan', { path: join(bench.dir, 'nope.json') }), /找不到/);

  const scan = (await bench.app.handle('legacy.scan', { path: bench.backupPath })) as { ok: true } & LegacyScanView;
  // missing media is not mapped as firstFrame; it is visible in unclaimed + warnings
  const shotWithMissing = scan.shots.find((s) => s.shotNo == null)!;
  assert.equal(shotWithMissing.firstFrame, undefined);
  assert.ok(scan.unclaimed.some((u) => u.kind === 'missing-media'));
  // switching project invalidates a pending scan
  const created2 = (await bench.app.handle('projects.create', { name: 'other-project', title: '另一个工程' })) as { ok: true; path: string };
  await assert.rejects(
    () => bench.app.handle('legacy.import', { scanId: scan.scanId, shotIds: [scan.shots[0].id] }),
    /过期|不存在|重新扫描/,
  );
  const pOther = (await bench.app.handle('project.load', {})) as { ok: true; project: Project };
  assert.equal(Object.keys(pOther.project.scenes).length, 1);
  void created2;
});
