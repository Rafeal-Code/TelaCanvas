import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StoryDeskApp } from './api';
import {
  MEDIA_CHUNK_MAX,
  MediaGrants,
  parseRangeHeader,
  posterPath,
  prepareAssetMedia,
  proxyPath,
  readMediaChunk,
  resolveAssetSource,
  resolveMediaFile,
} from './media';
import type { MediaRun } from './media';
import { startWeb } from './web';
import type { Asset } from '../core/types';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'storydesk-media-'));
}

function fakeDeps(calls: { args: string[]; timeoutMs: number }[] = [], mode: 'ok' | 'fail' | 'missing' = 'ok') {
  const run: MediaRun = async (_cmd, args, timeoutMs) => {
    calls.push({ args, timeoutMs });
    if (mode === 'missing') return { code: -1, stderr: '', unavailable: true };
    if (mode === 'fail') return { code: 1, stderr: 'decode error for C:\\secret\\clip.mp4' };
    const target = args[args.length - 1];
    const poster = args.includes('poster') || target.endsWith('.jpg');
    const payload = poster ? Buffer.from([0xff, 0xd8, 0xff, 0xd9, 1, 2, 3, 4]) : Buffer.alloc(1500, 0x41);
    writeFileSync(target, payload);
    return { code: 0, stderr: '' };
  };
  return { run };
}

function mediaDeps(calls: { args: string[]; timeoutMs: number }[] = [], mode: 'ok' | 'fail' | 'missing' = 'ok'): { mediaRun: MediaRun } {
  return { mediaRun: fakeDeps(calls, mode).run };
}

function makeAsset(dir: string, id = 'asset_media_test', kind: Asset['kind'] = 'video'): Asset {
  const file = `assets/${id}.mp4`;
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, file), Buffer.alloc(2048, 0x42));
  return { id, file, name: 'clip.mp4', kind, label: '', tags: [], bytes: 2048 };
}

test('media: parseRangeHeader handles open, bounded, suffix, invalid and out-of-range requests', () => {
  assert.deepEqual(parseRangeHeader(undefined, 100), { kind: 'none' });
  assert.deepEqual(parseRangeHeader('bytes=0-9', 100), { kind: 'range', start: 0, end: 9 });
  assert.deepEqual(parseRangeHeader('bytes=90-', 100), { kind: 'range', start: 90, end: 99 });
  assert.deepEqual(parseRangeHeader('bytes=90-500', 100), { kind: 'range', start: 90, end: 99 });
  assert.deepEqual(parseRangeHeader('bytes=-10', 100), { kind: 'range', start: 90, end: 99 });
  assert.deepEqual(parseRangeHeader('bytes=-500', 100), { kind: 'range', start: 0, end: 99 });
  assert.deepEqual(parseRangeHeader('bytes=100-', 100), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRangeHeader('bytes=9-2', 100), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRangeHeader('bytes=-0', 100), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRangeHeader('items=0-1', 100), { kind: 'none' });
  assert.deepEqual(parseRangeHeader('bytes=0-1', 0), { kind: 'none' });
});

test('media: grants are random, bound to a project and expire', () => {
  let now = 1_000;
  const grants = new MediaGrants({ now: () => now, ttlMs: 500 });
  const first = grants.issue('asset_a', 'original', 'C:\\p\\project.json');
  const second = grants.issue('asset_a', 'original', 'C:\\p\\project.json');
  assert.notEqual(first.token, second.token);
  assert.ok(first.token.length >= 24);
  assert.equal(grants.resolve(first.token)?.assetId, 'asset_a');
  assert.equal(grants.resolve(first.token)?.projectPath, 'C:\\p\\project.json');
  now += 501;
  assert.equal(grants.resolve(first.token), null);
  const third = grants.issue('asset_b', 'poster', 'C:\\p\\project.json');
  grants.clear();
  assert.equal(grants.resolve(third.token), null);
});

test('media: prepareAssetMedia only touches project-local videos and reuses/rebuilds caches', async () => {
  const dir = tempDir();
  const asset = makeAsset(dir);
  const calls: { args: string[]; timeoutMs: number }[] = [];
  const deps = fakeDeps(calls);

  const first = await prepareAssetMedia(dir, asset, ['poster', 'proxy'], { deps });
  assert.equal(first.poster?.ok, true);
  assert.equal(first.poster?.cached, false);
  assert.ok(first.poster!.bytes! > 0);
  assert.equal(first.proxy?.ok, true);
  assert.equal(first.proxy?.bytes, 1500);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].args.includes(asset.file.split('/').pop()!) === false); // only absolute source is passed
  assert.ok(calls[0].args.includes('-threads'));
  assert.ok(calls[0].args.includes('2'));
  assert.ok(existsSync(posterPath(dir, asset.id)));
  assert.ok(existsSync(proxyPath(dir, asset.id)));

  const cached = await prepareAssetMedia(dir, asset, ['poster', 'proxy'], { deps });
  assert.equal(cached.poster?.cached, true);
  assert.equal(cached.proxy?.cached, true);
  assert.equal(calls.length, 2);

  const rebuilt = await prepareAssetMedia(dir, asset, ['poster'], { rebuild: true, deps });
  assert.equal(rebuilt.poster?.cached, false);
  assert.equal(calls.length, 3);

  const missing = await prepareAssetMedia(dir, asset, ['poster'], { rebuild: true, deps: fakeDeps(calls, 'missing') });
  assert.equal(missing.poster?.ok, false);
  assert.equal(missing.poster?.code, 'ffmpeg_unavailable');

  const failed = await prepareAssetMedia(dir, asset, ['proxy'], { rebuild: true, deps: fakeDeps(calls, 'fail') });
  assert.equal(failed.proxy?.ok, false);
  assert.equal(failed.proxy?.code, 'ffmpeg_failed');
  assert.ok(!failed.proxy?.error?.includes('secret'), 'error text must not leak local paths');

  const notVideo = await prepareAssetMedia(dir, { ...asset, kind: 'image' }, ['poster'], { deps });
  assert.equal(notVideo.poster?.code, 'not_video');

  const gone = await prepareAssetMedia(dir, { ...asset, file: 'assets/missing.mp4' }, ['poster'], { deps });
  assert.equal(gone.poster?.code, 'source_missing');
});

test('media: asset paths cannot escape the project directory', () => {
  const dir = tempDir();
  const outside = join(dir, '..', 'storydesk-outside-video.mp4');
  writeFileSync(outside, Buffer.from('outside'));
  const asset: Asset = { id: 'asset_escape', file: '..\\storydesk-outside-video.mp4', name: 'x.mp4', kind: 'video', label: '', tags: [], bytes: 7 };
  assert.equal(resolveAssetSource(dir, asset), null);
  assert.equal(resolveMediaFile(dir, asset, 'original'), null);
  const nested: Asset = { ...asset, file: 'assets/sub/../ok.mp4' };
  assert.ok(resolveAssetSource(dir, nested)?.startsWith(join(dir, 'assets')));
});

test('media: readMediaChunk reads bounded slices of poster/proxy and refuses originals', () => {
  const dir = tempDir();
  const asset = makeAsset(dir);
  mkdirSync(join(dir, '.previews'), { recursive: true });
  writeFileSync(proxyPath(dir, asset.id), Buffer.alloc(1_000_000, 0x43));
  const original = readMediaChunk(dir, asset, 'original' as unknown as 'proxy', 0);
  assert.equal(original.ok, false);
  const first = readMediaChunk(dir, asset, 'proxy', 0);
  assert.equal(first.ok, true);
  assert.equal(first.total, 1_000_000);
  assert.equal(first.eof, false);
  assert.equal(Buffer.from(first.dataBase64!, 'base64').length, MEDIA_CHUNK_MAX);
  assert.equal(first.nextOffset, MEDIA_CHUNK_MAX);
  const big = readMediaChunk(dir, asset, 'proxy', 0, 100);
  assert.equal(Buffer.from(big.dataBase64!, 'base64').length, 100);
  assert.equal(big.nextOffset, 100);
  const capped = readMediaChunk(dir, asset, 'proxy', 0, MEDIA_CHUNK_MAX * 4);
  assert.equal(Buffer.from(capped.dataBase64!, 'base64').length, MEDIA_CHUNK_MAX);
  const tail = readMediaChunk(dir, asset, 'proxy', 999_900);
  assert.equal(tail.eof, true);
  assert.equal(Buffer.from(tail.dataBase64!, 'base64').length, 100);
  const missing = readMediaChunk(dir, asset, 'poster', 0);
  assert.equal(missing.ok, false);
});

test('media RPC + /media endpoint: Range/206, HEAD, short-lived grants, no service key in URL', async () => {
  const dir = tempDir();
  const app = new StoryDeskApp({ dataDir: join(dir, 'data'), pluginRoot: dir, workspace: dir }, mediaDeps());
  await app.handle('sample.load', {});
  const clip = join(dir, 'clip.mp4');
  writeFileSync(clip, Buffer.alloc(4096, 0x44));
  const imported = (await app.handle('assets.importPaths', { paths: [clip] })) as { ok: true; assets: Asset[] };
  const asset = imported.assets[0];
  assert.equal(asset.kind, 'video');

  const web = await startWeb(app, 0);
  app.setWebUrl(web.url);
  const serviceKey = new URL(web.url).hash.slice(3);
  try {
    const prepared = (await app.handle('media.prepare', { assetId: asset.id, kinds: ['poster', 'proxy'] })) as {
      ok: true;
      preview: { poster: { ok: boolean }; proxy: { ok: boolean; bytes: number } };
    };
    assert.equal(prepared.preview.poster.ok, true);
    assert.equal(prepared.preview.proxy.ok, true);

    const granted = (await app.handle('media.grant', { assetId: asset.id, variant: 'original' })) as {
      ok: true;
      url: string;
      token: string;
      expiresAt: number;
    };
    const parsed = new URL(granted.url);
    assert.equal(parsed.origin, `http://127.0.0.1:${web.port}`);
    assert.ok(parsed.pathname.startsWith('/media/'));
    assert.ok(!granted.url.includes(serviceKey), 'service key must never appear in a media URL');
    assert.equal(parsed.search, '');
    assert.ok(granted.expiresAt > Date.now());

    const full = await fetch(granted.url);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.equal(full.headers.get('content-type'), 'video/mp4');
    assert.equal(full.headers.get('access-control-allow-origin'), '*');
    assert.equal((await full.arrayBuffer()).byteLength, 4096);

    const ranged = await fetch(granted.url, { headers: { range: 'bytes=100-199' } });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('content-range'), 'bytes 100-199/4096');
    assert.equal(ranged.headers.get('content-length'), '100');
    assert.equal((await ranged.arrayBuffer()).byteLength, 100);

    const head = await fetch(granted.url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), '4096');
    assert.equal((await head.arrayBuffer()).byteLength, 0);

    const bad = await fetch(granted.url, { headers: { range: 'bytes=99999-' } });
    assert.equal(bad.status, 416);
    assert.equal(bad.headers.get('content-range'), 'bytes */4096');

    const forge = await fetch(`http://127.0.0.1:${web.port}/media/not-a-token`);
    assert.equal(forge.status, 403);
    const slash = await fetch(`http://127.0.0.1:${web.port}/media/..%2Fproject.json`);
    assert.equal(slash.status, 403);
    const withKeyAsQuery = await fetch(`http://127.0.0.1:${web.port}/media/not-a-token?k=${encodeURIComponent(serviceKey)}`);
    assert.equal(withKeyAsQuery.status, 403);

    const posterGrant = (await app.handle('media.grant', { assetId: asset.id, variant: 'poster' })) as { ok: true; url: string; token: string };
    const poster = await fetch(posterGrant.url);
    assert.equal(poster.status, 200);
    assert.equal(poster.headers.get('content-type'), 'image/jpeg');

    const proxyGrant = (await app.handle('media.grant', { assetId: asset.id, variant: 'proxy' })) as { ok: true; url: string; token: string };
    const chunk = (await app.handle('media.readChunk', { token: proxyGrant.token, offset: 0, length: 100 })) as {
      ok: true;
      dataBase64: string;
      total: number;
      nextOffset: number;
      eof: boolean;
    };
    assert.equal(Buffer.from(chunk.dataBase64, 'base64').length, 100);
    assert.equal(chunk.total, 1500);
    assert.equal(chunk.eof, false);
    await assert.rejects(() => app.handle('media.readChunk', { token: granted.token, offset: 0 }), /原片不能整段传给面板/);
    await assert.rejects(() => app.handle('media.readChunk', { token: 'nope', offset: 0 }), /媒体凭据无效/);
    await assert.rejects(() => app.handle('media.grant', { assetId: asset.id, variant: '../poster' }), /variant/);
    await assert.rejects(() => app.handle('media.grant', { assetId: 'asset_missing', variant: 'original' }), /找不到素材/);
    await assert.rejects(() => app.handle('media.prepare', { assetId: 'asset_missing', kinds: ['poster'] }), /找不到素材/);
    await assert.rejects(() => app.handle('media.prepare', { assetId: asset.id, kinds: ['original'] }), /kinds/);

    // a grant from before a project switch is no longer valid
    const other = (await app.handle('projects.create', { name: 'other-project' })) as { ok: true };
    assert.equal(other.ok, true);
    const afterSwitch = await fetch(granted.url);
    assert.equal(afterSwitch.status, 403);
  } finally {
    await new Promise<void>((resolve) => web.server.close(() => resolve()));
  }
});

test('media: removing a video asset clears its cached previews', async () => {
  const dir = tempDir();
  const app = new StoryDeskApp({ dataDir: join(dir, 'data'), pluginRoot: dir, workspace: dir }, mediaDeps());
  const loaded = (await app.handle('sample.load', {})) as { ok: true; path: string };
  const projectDir = join(loaded.path, '..');
  const clip = join(dir, 'clip.mp4');
  writeFileSync(clip, Buffer.alloc(512, 0x45));
  const imported = (await app.handle('assets.importPaths', { paths: [clip] })) as { ok: true; assets: Asset[] };
  const asset = imported.assets[0];
  await app.handle('media.prepare', { assetId: asset.id, kinds: ['poster', 'proxy'] });
  assert.ok(existsSync(posterPath(projectDir, asset.id)));
  assert.ok(existsSync(proxyPath(projectDir, asset.id)));
  await app.handle('assets.remove', { id: asset.id });
  assert.equal(existsSync(posterPath(projectDir, asset.id)), false);
  assert.equal(existsSync(proxyPath(projectDir, asset.id)), false);
  assert.ok(readFileSync(clip).length === 512, 'the user source file is untouched');
});
