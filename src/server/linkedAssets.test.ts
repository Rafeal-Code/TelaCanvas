import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { StoryDeskApp } from './api';
import { assetFileAvailable } from './assets';
import type { Asset, Project } from '../core/types';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function linkBench() {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-linked-'));
  const app = new StoryDeskApp({ dataDir: base, pluginRoot: base, workspace: base });
  app.setWebUrl('http://127.0.0.1:17900');
  const loaded = (await app.handle('sample.load', {})) as { ok: true; project: Project; path: string };
  const projectDir = dirname(loaded.path);
  const ep = loaded.project.episodes[0];
  const shotId = loaded.project.scenes[ep.scenes[0]].shots[0];
  const external = join(base, 'external');
  mkdirSync(join(external, 'folder'), { recursive: true });
  const loose = join(external, 'loose-ref.png');
  writeFileSync(loose, PNG_1X1);
  const folderPng = join(external, 'folder', 'a.png');
  writeFileSync(folderPng, Buffer.concat([PNG_1X1, Buffer.from('folder-png')]));
  const folderTxt = join(external, 'folder', 'b.txt');
  writeFileSync(folderTxt, '这是一个文本素材');
  writeFileSync(join(external, 'folder', 'skip.xyz'), 'not supported');
  writeFileSync(join(external, 'folder', '.hidden.png'), PNG_1X1);
  return { app, base, projectDir, shotId, external, loose, folderPng, folderTxt };
}

test('linked assets: referencePaths records originals in place without copying; folder scan, dedupe and reload keep linked', async () => {
  const bench = await linkBench();
  try {
    const res = (await bench.app.handle('assets.referencePaths', { paths: [bench.loose, join(bench.external, 'folder')] })) as {
      ok: true;
      assets: Asset[];
      errors: { path: string; message: string }[];
      duplicates: number;
      project: Project;
    };
    assert.equal(res.errors.length, 0);
    assert.equal(res.assets.length, 3);
    assert.equal(res.duplicates, 0);
    const loose = res.assets.find((a) => a.name === 'loose-ref.png')!;
    assert.equal(loose.linked, true);
    assert.equal(resolve(loose.file), resolve(bench.loose));
    assert.equal(loose.bytes, PNG_1X1.length);
    assert.equal(loose.width, 1);
    assert.equal(loose.height, 1);
    const txt = res.assets.find((a) => a.name === 'b.txt')!;
    assert.equal(txt.linked, true);
    assert.match(txt.text ?? '', /这是一个文本素材/);
    assert.equal(res.assets.some((a) => a.name === 'skip.xyz' || a.name.startsWith('.')), false);

    // nothing was copied into the project's assets folder
    const projectFiles = existsSync(join(bench.projectDir, 'assets')) ? readdirSync(join(bench.projectDir, 'assets')) : [];
    assert.deepEqual(projectFiles, []);

    // the same paths again are deduped by original path
    const again = (await bench.app.handle('assets.referencePaths', { paths: [bench.loose, join(bench.external, 'folder')] })) as {
      ok: true;
      assets: Asset[];
      duplicates: number;
    };
    assert.equal(again.assets.length, 0);
    assert.equal(again.duplicates, 3);

    // linked flag + absolute path survive a project reload
    const saved = JSON.parse(readFileSync(join(bench.projectDir, 'project.json'), 'utf8')) as Project;
    assert.equal(saved.assets[loose.id].linked, true);
    const reopened = (await bench.app.handle('projects.open', { path: join(bench.projectDir, 'project.json') })) as { ok: true; project: Project };
    assert.equal(reopened.project.assets[loose.id].linked, true);
    assert.equal(resolve(reopened.project.assets[loose.id].file), resolve(bench.loose));

    // assets.read reads the original bytes; .trash has no copy
    const read = (await bench.app.handle('assets.read', { id: loose.id })) as { ok: true; dataBase64: string };
    assert.equal(read.dataBase64, PNG_1X1.toString('base64'));
  } finally {
    rmSync(bench.base, { recursive: true, force: true });
  }
});

test('linked assets: image media grant serves the original; copyToProject copies on demand; removing a link never deletes the original', async () => {
  const bench = await linkBench();
  try {
    const res = (await bench.app.handle('assets.referencePaths', { paths: [bench.loose] })) as { ok: true; assets: Asset[] };
    const linked = res.assets[0];

    const grant = (await bench.app.handle('media.grant', { assetId: linked.id, variant: 'original' })) as {
      ok: true;
      url: string;
      token: string;
      bytes: number;
    };
    assert.match(grant.url, /\/media\//);
    assert.equal(grant.bytes, PNG_1X1.length);
    assert.equal(grant.url.includes('Nl5izd') && grant.url.includes('?k='), false);
    const resolved = bench.app.resolveMediaToken(grant.token);
    assert.equal('file' in resolved, true);
    if ('file' in resolved) {
      assert.equal(resolve(resolved.file.absolute), resolve(bench.loose));
      assert.equal(resolved.file.mime, 'image/png');
    }
    await assert.rejects(
      () => bench.app.handle('media.grant', { assetId: linked.id, variant: 'poster' }),
      (e: { code?: string }) => e.code === 'params',
    );

    // copy on demand: project gets its own file, link flag disappears, original stays
    const copiedRes = (await bench.app.handle('assets.copyToProject', { id: linked.id })) as { ok: true; asset: Asset; project: Project };
    assert.equal(copiedRes.asset.linked, undefined);
    assert.equal(copiedRes.asset.id, linked.id);
    assert.match(copiedRes.asset.file, /^assets\//);
    const copiedAbs = join(bench.projectDir, copiedRes.asset.file);
    assert.equal(existsSync(copiedAbs), true);
    assert.deepEqual(readFileSync(copiedAbs), PNG_1X1);
    assert.equal(existsSync(bench.loose), true);
    assert.equal(copiedRes.project.assets[linked.id].linked, undefined);
    const grant2 = (await bench.app.handle('media.grant', { assetId: linked.id, variant: 'original' })) as { ok: true; token: string };
    const resolved2 = bench.app.resolveMediaToken(grant2.token);
    assert.equal('file' in resolved2 && resolve(resolved2.file.absolute), resolve(copiedAbs));

    // a linked asset removed from the project only drops the reference
    const res2 = (await bench.app.handle('assets.referencePaths', { paths: [bench.folderPng] })) as { ok: true; assets: Asset[] };
    const linked2 = res2.assets[0];
    const removed = (await bench.app.handle('assets.remove', { id: linked2.id })) as { ok: true; project: Project };
    assert.equal(!!removed.project.assets[linked2.id], false);
    assert.equal(existsSync(bench.folderPng), true);
    assert.equal(existsSync(join(bench.projectDir, '.trash')), false);
  } finally {
    rmSync(bench.base, { recursive: true, force: true });
  }
});

test('linked assets: missing original is reported by preflight and read-back', async () => {
  const bench = await linkBench();
  try {
    const res = (await bench.app.handle('assets.referencePaths', { paths: [bench.loose] })) as { ok: true; assets: Asset[] };
    const linked = res.assets[0];
    await bench.app.handle('project.commit', {
      ops: [{ op: 'update_shot', id: bench.shotId, patch: { firstFrame: linked.id, renderMode: 'fl2va' } }],
    });
    let pfOk = ((await bench.app.handle('shot.preflight', { shotId: bench.shotId })) as { ok: true; preflight: { checks: { id: string; state: string; message: string }[] } }).preflight;
    assert.equal(pfOk.checks.find((c) => c.id === 'files')!.state, 'ok');

    rmSync(bench.loose);
    assert.equal(assetFileAvailable(bench.projectDir, linked), false);
    await assert.rejects(
      () => bench.app.handle('assets.read', { id: linked.id }),
      (e: { message?: string }) => /原文件已不在/.test(e.message ?? ''),
    );
    const pfMissing = ((await bench.app.handle('shot.preflight', { shotId: bench.shotId })) as { ok: true; preflight: { checks: { id: string; state: string; message: string }[] } }).preflight;
    const files = pfMissing.checks.find((c) => c.id === 'files')!;
    assert.equal(files.state, 'fix');
    assert.match(files.message, /首帧图片文件找不到了/);
  } finally {
    rmSync(bench.base, { recursive: true, force: true });
  }
});
