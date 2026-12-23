// Shot ops: add / update / move / remove / split_shot. Durations are clamped between the global
// minimum / maximum; split_shot returns the first-half → second-half id map through ctx.splits.
import { newId } from '../ids';
import { isRenderMode } from '../refs';
import { round1 } from '../selectors';
import { MAX_SHOT_SECONDS, MIN_SHOT_SECONDS } from '../types';
import type { Shot } from '../types';
import { normalizeShot, normalizeShotRefItems } from './normalize';
import { clamp, fail, filterIds, isKnownRef, num, SHOT_TEXT_FIELDS, STATUSES, str } from './shared';
import type { OpContext, ShotInput } from './shared';

export function addShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, taken, warn, sceneOf, anchorPos, insertAt, label } = ctx;
  const scene = sceneOf(index, o.sceneId);
  const shot = normalizeShot(p, scene.id, (o.shot ?? {}) as ShotInput, taken, warn);
  p.shots[shot.id] = shot;
  insertAt(scene.shots, shot.id, anchorPos(index, scene.shots, o.afterShotId, '镜头锚点'));
  changes.push(`在${label(scene)}新增一个 ${shot.duration} 秒的镜头`);
}

export function updateShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, warn, shotSceneLabel } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const patch = (o.patch ?? {}) as Partial<Shot>;
  if (patch.duration != null) shot.duration = round1(clamp(num(patch.duration) || shot.duration, MIN_SHOT_SECONDS, MAX_SHOT_SECONDS));
  for (const key of SHOT_TEXT_FIELDS) {
    if (patch[key] != null) shot[key] = str(patch[key]);
  }
  if (patch.refs !== undefined) shot.refs = filterIds('refs', patch.refs, (id) => isKnownRef(p, id), warn);
  // Round 19: multi-reference mode + ordered ordinary reference images (never the exact frames)
  if (patch.renderMode !== undefined) {
    const mode = str(patch.renderMode).trim();
    if (!mode) delete shot.renderMode;
    else if (isRenderMode(mode)) shot.renderMode = mode;
    else warn?.('renderMode', mode);
  }
  if (patch.refItems !== undefined) {
    const items = normalizeShotRefItems(p, patch.refItems, warn);
    if (items.length) shot.refItems = items;
    else delete shot.refItems;
  }
  // Round 21: per-shot sound mode; null / empty clears the override (follow local preference)
  if (patch.audioMode !== undefined) {
    const audioMode = patch.audioMode === null ? '' : str(patch.audioMode).trim();
    if (!audioMode) delete shot.audioMode;
    else if (audioMode === 'generate' || audioMode === 'none') shot.audioMode = audioMode;
    else warn?.('audioMode', audioMode);
  }
  if (patch.firstFrame !== undefined) {
    if (patch.firstFrame && p.assets[str(patch.firstFrame)]) shot.firstFrame = str(patch.firstFrame);
    else {
      delete shot.firstFrame;
      if (str(patch.firstFrame)) warn?.('firstFrame', str(patch.firstFrame));
    }
  }
  if (patch.lastFrame !== undefined) {
    if (patch.lastFrame && p.assets[str(patch.lastFrame)]) shot.lastFrame = str(patch.lastFrame);
    else {
      delete shot.lastFrame;
      if (str(patch.lastFrame)) warn?.('lastFrame', str(patch.lastFrame));
    }
  }
  if (patch.dialogueBlockId !== undefined) shot.dialogueBlockId = str(patch.dialogueBlockId) || undefined;
  // Round 14: selectedTakeId is deliberately NOT patchable here — selection goes through select_take,
  // which the server validates against this shot's archived takes and original files.
  if (patch.status != null && STATUSES.has(str(patch.status))) shot.status = patch.status;
  changes.push(`修改了${shotSceneLabel(shot.sceneId)}的一个镜头（${shot.duration} 秒）`);
}

/** Round 14: choose (or clear) this shot's archived render take; undoable through the normal op log. */
export function selectTake(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, shotSceneLabel } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const raw = o.takeId;
  if (raw === null || raw === undefined || raw === '') {
    if (shot.selectedTakeId) {
      delete shot.selectedTakeId;
      changes.push(`取消选用了${shotSceneLabel(shot.sceneId)}的一个镜头候选`);
    }
    return;
  }
  const takeId = str(raw).trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(takeId)) fail(index, `候选编号无效：${takeId}`);
  if (shot.selectedTakeId === takeId) return;
  shot.selectedTakeId = takeId;
  changes.push(`为${shotSceneLabel(shot.sceneId)}的镜头选用了候选 ${takeId}`);
}

export function moveShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, sceneOf, anchorPos, insertAt, label } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const from = p.scenes[shot.sceneId] ?? fail(index, `镜头 ${shot.id} 没有所属场景`);
  from.shots = from.shots.filter((id) => id !== shot.id);
  const target = o.toSceneId ? sceneOf(index, o.toSceneId) : from;
  shot.sceneId = target.id;
  insertAt(target.shots, shot.id, anchorPos(index, target.shots, o.afterShotId, '镜头锚点'));
  changes.push(`移动了一个镜头${target !== from ? `到${label(target)}` : ''}`);
}

export function removeShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, label } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const scene = p.scenes[shot.sceneId];
  if (scene) scene.shots = scene.shots.filter((id) => id !== shot.id);
  delete p.shots[shot.id];
  changes.push(`删除了${scene ? label(scene) : ''}的一个镜头`);
}

export function splitShot(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, splits, shotSceneLabel, insertAt } = ctx;
  const shot = p.shots[str(o.id)];
  if (!shot) fail(index, `找不到镜头 ${str(o.id)}`);
  const at = num(o.atSeconds);
  if (!(at >= 0.5 && at <= shot.duration - 0.5)) {
    fail(index, `拆分点要在 0.5 秒到 ${round1(shot.duration - 0.5)} 秒之间（当前 ${shot.duration} 秒）`);
  }
  const rest = round1(shot.duration - at);
  const second: Shot = { ...structuredClone(shot), id: newId('shot'), duration: rest, status: 'draft', dialogueBlockId: undefined, dialogue: '' };
  // Round 14: the second half does not inherit the first half's selected take
  delete second.selectedTakeId;
  second.visual = shot.visual ? `（承接上一镜）${shot.visual}` : '';
  shot.duration = round1(at);
  p.shots[second.id] = second;
  const scene = p.scenes[shot.sceneId];
  if (scene) insertAt(scene.shots, second.id, scene.shots.indexOf(shot.id) + 1);
  splits[shot.id] = second.id;
  changes.push(`把${shotSceneLabel(shot.sceneId)}的一个镜头拆成 ${shot.duration} 秒 + ${rest} 秒`);
}
