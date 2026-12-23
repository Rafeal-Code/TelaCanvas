// Asset ops: update_asset (label / tags) and remove_asset, which also scrubs every dangling
// reference — characters, locations, scenes, shot refs and shot first / last frames.
import type { Asset } from '../types';
import { fail, listOf, str } from './shared';
import type { OpContext } from './shared';

export function updateAsset(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const asset = p.assets[str(o.id)];
  if (!asset) fail(index, `找不到素材 ${str(o.id)}`);
  const patch = (o.patch ?? {}) as Partial<Asset>;
  if (patch.label != null) asset.label = str(patch.label);
  if (patch.tags !== undefined) asset.tags = listOf(patch.tags);
  changes.push(`更新了素材「${asset.label || asset.name}」`);
}


/** Round 17: add a materialized image asset (e.g. a confirmed first-frame candidate) as an op. */
export function addAsset(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const raw = o.asset;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(index, 'add_asset 缺少素材内容（asset）');
  const a = raw as Record<string, unknown>;
  const id = str(a.id).trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) fail(index, `素材编号无效：${id || '(空)'}`);
  if (p.assets[id]) fail(index, `素材 ${id} 已存在`);
  const kind = str(a.kind);
  if (kind !== 'image' && kind !== 'video' && kind !== 'audio' && kind !== 'text') fail(index, `素材类型无效：${kind || '(空)'}`);
  const file = str(a.file).trim();
  if (!/^assets\/[A-Za-z0-9._-]+$/.test(file)) fail(index, `素材文件路径无效：${file || '(空)'}`);
  const bytes = Math.max(0, Math.round(Number(a.bytes) || 0));
  const asset: Asset = {
    id,
    file,
    name: str(a.name) || file.split('/').pop() || id,
    kind,
    label: str(a.label),
    tags: listOf(a.tags),
    bytes,
  };
  for (const key of ['width', 'height', 'duration'] as const) {
    const n = Number(a[key]);
    if (Number.isFinite(n) && n > 0) asset[key] = Math.round(n * 1000) / 1000;
  }
  if (typeof a.text === 'string') asset.text = a.text.slice(0, 4000);
  // Round 18: optional provenance for a first-frame image materialized from a take's tail frame
  const sourceShotId = str(a.sourceShotId).trim();
  const sourceTakeId = str(a.sourceTakeId).trim();
  if (sourceShotId || sourceTakeId) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(sourceShotId) || !/^[A-Za-z0-9_-]{1,80}$/.test(sourceTakeId)) {
      fail(index, '尾帧素材来源信息无效');
    }
    asset.sourceShotId = sourceShotId;
    asset.sourceTakeId = sourceTakeId;
  }
  p.assets[id] = asset;
  changes.push(`新增了素材「${asset.label || asset.name}」`);
}

export function removeAsset(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const asset = p.assets[str(o.id)];
  if (!asset) fail(index, `找不到素材 ${str(o.id)}`);
  delete p.assets[asset.id];
  for (const c of Object.values(p.characters)) c.refs = c.refs.filter((id) => id !== asset.id);
  for (const l of Object.values(p.locations)) l.refs = l.refs.filter((id) => id !== asset.id);
  for (const scene of Object.values(p.scenes)) scene.refs = scene.refs?.filter((id) => id !== asset.id);
  for (const s of Object.values(p.shots)) {
    s.refs = s.refs.filter((id) => id !== asset.id);
    if (s.refItems) {
      const left = s.refItems.filter((it) => it.assetId !== asset.id);
      if (left.length) s.refItems = left;
      else delete s.refItems;
    }
    if (s.firstFrame === asset.id) delete s.firstFrame;
    if (s.lastFrame === asset.id) delete s.lastFrame;
  }
  changes.push(`删除了素材「${asset.label || asset.name}」`);
}
