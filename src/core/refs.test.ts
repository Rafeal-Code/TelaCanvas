import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSampleProject } from './sample';
import { applyOps } from './ops';
import { DEFAULT_BLOCK_TYPES } from './defaults';
import {
  addRefItem,
  buildRefPlan,
  canonicalRefItems,
  formatRefOrder,
  formatRefPositions,
  moveRefItem,
  MULTIREF_IMAGE_LIMIT,
  normalizeRefItems,
  REF_SLOTS,
  refItemsOf,
  removeRefItem,
  renderModeOf,
} from './refs';
import { buildRenderStudioParams, diffRenderInputs, renderInputAsDiffCurrent, renderInputView } from './render';
import type { RenderInputStored } from './render';

function projectWithRefs(n = 10) {
  const project = createSampleProject();
  const ep = project.episodes[0];
  const scene = project.scenes[ep.scenes[0]];
  const shotId = scene.shots[0];
  for (let i = 1; i <= n; i++) {
    const id = `a_ref${String(i).padStart(2, '0')}`;
    project.assets[id] = {
      id,
      file: `assets/${id}.png`,
      name: `${id}.png`,
      kind: 'image',
      label: `参考 ${i}`,
      tags: [],
      bytes: 120 + i,
      width: 64,
      height: 36,
    };
  }
  return { project, shotId };
}

const minimalInput = (over: Partial<RenderInputStored> = {}): RenderInputStored => ({
  shotId: 'sh_1',
  sceneId: 'sc_1',
  episodeId: 'ep_1',
  displayNo: '1-1',
  projectId: 'p_1',
  prompt: '测试',
  promptNeg: '',
  promptSource: 'manual',
  duration: 5,
  aspect: '16:9',
  audioMode: 'generate',
  mp: '0.98',
  size: '1312x736',
  frames: 124,
  model: { checkpoint: 'minimax-h3-fl2va-int4.safetensors', lora: 'lora.safetensors', label: 'FL2VA INT4', size: '1312x736', frames: 124 },
  firstFrame: null,
  versionCount: 1,
  ...over,
});

test('ref slots: canonical order 人物 → 服饰 → 场景, dedupe, add / remove / swap within slot', () => {
  assert.deepEqual(REF_SLOTS.map((s) => s.id), ['character', 'costume', 'scene']);
  let items = normalizeRefItems([
    { assetId: 'a3', slot: 'scene' },
    { assetId: 'a1', slot: 'character' },
    { assetId: 'a2', slot: 'costume' },
    { assetId: 'a1', slot: 'costume' }, // duplicate asset ignored
    { assetId: '', slot: 'character' }, // invalid ignored
    { assetId: 'a4', slot: 'bogus' }, // invalid slot ignored
  ]);
  assert.deepEqual(items, [
    { assetId: 'a1', slot: 'character' },
    { assetId: 'a2', slot: 'costume' },
    { assetId: 'a3', slot: 'scene' },
  ]);

  // adding to an existing slot appends after that slot's items, keeping slot order
  items = addRefItem(items, 'character', 'a5');
  assert.deepEqual(items.map((x) => `${x.slot}:${x.assetId}`), ['character:a1', 'character:a5', 'costume:a2', 'scene:a3']);
  // adding the same asset again is a no-op
  assert.deepEqual(addRefItem(items, 'scene', 'a1'), items);

  // moving swaps only inside its own slot
  items = moveRefItem(items, 'a1', 1);
  assert.deepEqual(items.map((x) => `${x.slot}:${x.assetId}`), ['character:a5', 'character:a1', 'costume:a2', 'scene:a3']);
  assert.deepEqual(moveRefItem(items, 'a1', 1), items); // already at the end of 人物
  assert.deepEqual(moveRefItem(items, 'a2', -1), items); // already at the start of 服饰

  items = removeRefItem(items, 'a5');
  assert.deepEqual(items.map((x) => x.assetId), ['a1', 'a2', 'a3']);
  assert.deepEqual(canonicalRefItems(items), items);
});

test('ref plan: first 9 are sent, the 10th+ is explicitly named as unused; missing / wrong / absent files flagged', () => {
  const { project, shotId } = projectWithRefs(11);
  const shot = project.shots[shotId];
  shot.renderMode = 'multiref';
  shot.refItems = [
    ...Array.from({ length: 5 }, (_, i) => ({ assetId: `a_ref${String(i + 1).padStart(2, '0')}`, slot: 'character' as const })),
    ...Array.from({ length: 4 }, (_, i) => ({ assetId: `a_ref${String(i + 6).padStart(2, '0')}`, slot: 'costume' as const })),
    ...Array.from({ length: 2 }, (_, i) => ({ assetId: `a_ref${String(i + 10).padStart(2, '0')}`, slot: 'scene' as const })),
  ];
  const exists: Record<string, boolean> = {};
  for (const id of Object.keys(project.assets)) exists[id] = true;
  let plan = buildRefPlan(project, shot, exists);
  assert.equal(plan.limit, MULTIREF_IMAGE_LIMIT);
  assert.equal(plan.total, 11);
  assert.equal(plan.sent.length, 9);
  assert.deepEqual(plan.dropped.map((x) => [x.order, x.assetId, x.slotLabel]), [
    [10, 'a_ref10', '场景'],
    [11, 'a_ref11', '场景'],
  ]);
  assert.match(formatRefPositions(plan.dropped), /第 10 张「参考 10」（场景）、第 11 张「参考 11」（场景）/);
  assert.match(formatRefOrder(plan.sent), /^1\. 参考 1（人物） → 2\. 参考 2（人物）/);

  // reorder: swapping two character refs changes the sent order
  shot.refItems = moveRefItem(shot.refItems, 'a_ref01', 1);
  plan = buildRefPlan(project, shot, exists);
  assert.deepEqual(plan.sent.slice(0, 2).map((x) => x.assetId), ['a_ref02', 'a_ref01']);

  // file missing / not image / asset gone
  const p2 = projectWithRefs(3);
  const s2 = p2.project.shots[p2.shotId];
  s2.renderMode = 'multiref';
  s2.refItems = [
    { assetId: 'a_ref01', slot: 'character' },
    { assetId: 'a_ref02', slot: 'character' },
    { assetId: 'a_ref03', slot: 'character' },
    { assetId: 'ghost', slot: 'scene' },
  ];
  p2.project.assets.a_ref03.kind = 'video';
  const plan2 = buildRefPlan(p2.project, s2, { a_ref01: true, a_ref02: false, a_ref03: true });
  assert.deepEqual(plan2.invalid.map((x) => [x.order, x.problem]), [
    [2, 'file-missing'],
    [3, 'not-image'],
    [4, 'missing'],
  ]);

  // FL2VA sends no ordinary refs at all: nothing is marked sent or dropped in that mode
  const fl = buildRefPlan(p2.project, { ...s2, renderMode: 'fl2va' }, { a_ref01: true, a_ref02: true, a_ref03: true });
  assert.equal(fl.total, 4);
  assert.equal(fl.sent.length, 0);
  assert.equal(fl.dropped.length, 0);
  assert.deepEqual(fl.items.map((x) => x.order), [1, 2, 3, 4]);
});

test('ops: update_shot stores refItems only for existing image assets; remove_asset scrubs references', () => {
  const { project, shotId } = projectWithRefs(3);
  project.assets.a_ref03.kind = 'video';
  const opts = { blockTypes: DEFAULT_BLOCK_TYPES };
  const res = applyOps(
    project,
    [
      {
        op: 'update_shot',
        id: shotId,
        patch: {
          renderMode: 'multiref',
          refItems: [
            { assetId: 'a_ref03', slot: 'character' }, // video asset rejected
            { assetId: 'a_ref01', slot: 'costume' },
            { assetId: 'a_ref02', slot: 'character' },
            { assetId: 'nope', slot: 'scene' },
          ],
        },
      },
    ],
    opts,
  );
  assert.equal(res.project.shots[shotId].renderMode, 'multiref');
  // canonical slot order wins on save
  assert.deepEqual(res.project.shots[shotId].refItems, [
    { assetId: 'a_ref02', slot: 'character' },
    { assetId: 'a_ref01', slot: 'costume' },
  ]);
  assert.ok(res.warnings.some((w) => /不存在/.test(w)));
  assert.equal(res.project.shots[shotId].renderMode === 'multiref', true);

  const removed = applyOps(res.project, [{ op: 'remove_asset', id: 'a_ref02' }], opts);
  assert.deepEqual(removed.project.shots[shotId].refItems, [{ assetId: 'a_ref01', slot: 'costume' }]);
  // old projects without renderMode / refItems stay on FL2VA
  assert.equal(renderModeOf({}), 'fl2va');
  assert.equal(renderModeOf({ renderMode: 'multiref' }), 'multiref');
  assert.deepEqual(refItemsOf({}), []);
});

test('render input/params: multiref sends ordered ref_items and no frames; FL2VA payload stays unchanged', () => {
  const { project, shotId } = projectWithRefs(2);
  const shot = project.shots[shotId];
  shot.renderMode = 'multiref';
  shot.refItems = [
    { assetId: 'a_ref01', slot: 'character' },
    { assetId: 'a_ref02', slot: 'scene' },
  ];
  const refs = [
    { assetId: 'a_ref01', name: 'a_ref01.png', slot: 'character' as const, bytes: 121, file: 'assets/a_ref01.png', sha256: 'sha-1' },
    { assetId: 'a_ref02', name: 'a_ref02.png', slot: 'scene' as const, bytes: 122, file: 'assets/a_ref02.png', sha256: 'sha-2' },
  ];
  const multi = minimalInput({ renderMode: 'multiref', firstFrame: null, refs });
  const params = buildRenderStudioParams(multi, '', '', ['upload/ref1.png', 'upload/ref2.png']);
  assert.equal(params.video_submode, 'multiref');
  assert.equal(params.first_frame, '');
  assert.equal(params.last_frame, '');
  assert.deepEqual(params.ref_items, ['upload/ref1.png', 'upload/ref2.png']);

  const fl2 = minimalInput({ renderMode: 'fl2va', firstFrame: { assetId: 'a_ref01', name: 'a_ref01.png', bytes: 121, file: 'assets/a_ref01.png', sha256: 'sha-1' } });
  const flParams = buildRenderStudioParams(fl2, 'upload/first.png', 'upload/last.png');
  assert.equal(flParams.video_submode, 'fl2va');
  assert.equal(flParams.first_frame, 'upload/first.png');
  assert.equal(flParams.last_frame, 'upload/last.png');
  assert.equal('ref_items' in flParams, false);

  // view strips file/hash; swapping refs shows a refs diff
  const view = renderInputView(multi);
  assert.equal(view.renderMode, 'multiref');
  assert.equal(view.refs?.length, 2);
  assert.equal(JSON.stringify(view).includes('sha256'), false);
  const swapped = renderInputAsDiffCurrent({
    ...multi,
    refs: [refs[1], refs[0]],
  });
  const diffs = diffRenderInputs(multi, swapped);
  const refDiff = diffs.find((d) => d.field === 'refs')!;
  assert.match(refDiff.before, /1\. 人物·a_ref01\.png → 2\. 场景·a_ref02\.png/);
  assert.match(refDiff.after, /1\. 场景·a_ref02\.png → 2\. 人物·a_ref01\.png/);
  // mode change is its own diff row
  const modeDiffs = diffRenderInputs(multi, renderInputAsDiffCurrent(fl2));
  assert.equal(modeDiffs.find((d) => d.field === 'renderMode')?.before, '多参考生成');
  assert.equal(modeDiffs.find((d) => d.field === 'renderMode')?.after, '按首帧开始');
  assert.ok(modeDiffs.some((d) => d.field === 'firstFrame'));
});
