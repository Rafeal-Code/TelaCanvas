import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSampleProject } from './sample';
import { buildReviewPlan } from './review';
import type { RenderTakeView } from './render';

function take(over: Partial<RenderTakeView> & { id: string; shotId: string }): RenderTakeView {
  return {
    jobId: 'job_x',
    taskId: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    archivedAt: '2026-12-22T00:00:00.000Z',
    bytes: 10,
    duration: 2,
    seed: 7,
    modelLabel: '测试模型',
    studioVersion: '0.5.0',
    input: {
      shotId: over.shotId,
      sceneId: 'sc',
      episodeId: 'ep',
      displayNo: '1-1',
      projectId: 'p',
      prompt: '',
      promptNeg: '',
      promptSource: 'manual',
      duration: 2,
      aspect: '16:9',
      audioMode: 'none',
      mp: '0.4',
      size: null,
      frames: 24,
      model: null,
      firstFrame: null,
      versionCount: 1,
    },
    file: `takes/${over.id}.mp4`,
    available: true,
    inputStale: false,
    inputDiff: [],
    orphan: false,
    needsReview: false,
    reviewNote: null,
    ...over,
  };
}

test('review plan: episode order, placeholders for missing/not selected, selected take durations', () => {
  const p = createSampleProject();
  const ep = p.episodes[0];
  const scene1 = p.scenes[ep.scenes[0]];
  const scene2 = p.scenes[ep.scenes[1]];
  const first = scene1.shots[0];
  const second = scene1.shots[1];
  const third = scene2.shots[0];
  assert.ok(first && second && third);

  let plan = buildReviewPlan(p, ep.id, []);
  assert.equal(plan.items.length, 6);
  assert.equal(plan.missingCount, 6);
  assert.equal(plan.videoCount, 0);
  assert.ok(plan.items.every((it) => it.kind === 'placeholder' && it.missingReason === 'no_take'));
  assert.equal(plan.items[0].shotId, first);
  assert.equal(plan.items[0].shotNo, '1-1');
  assert.equal(plan.items[2].shotNo, '2-1');
  const plannedAll = p.episodes[0].scenes.flatMap((id) => p.scenes[id].shots).reduce((n, id) => n + p.shots[id].duration, 0);
  assert.equal(plan.plannedSeconds, plannedAll);
  assert.equal(plan.timelineSeconds, plannedAll);

  // take exists but isn't selected -> still a placeholder (not_selected)
  p.shots[second].selectedTakeId = undefined;
  plan = buildReviewPlan(p, ep.id, [take({ id: 'tk_second', shotId: second, duration: 1.2 })]);
  assert.equal(plan.items[1].kind, 'placeholder');
  assert.equal(plan.items[1].missingReason, 'not_selected');
  assert.equal(plan.items[1].takeCount, 1);
  assert.equal(plan.items[1].takeLabel, 'V1');

  // selected V2: video item with actual duration, plan totals use actual for the timeline
  p.shots[first].selectedTakeId = 'tk_first_v2';
  const v1 = take({ id: 'tk_first_v1', shotId: first, archivedAt: '2026-12-22T00:00:01.000Z', duration: 1.8 });
  const v2 = take({ id: 'tk_first_v2', shotId: first, archivedAt: '2026-12-22T00:00:02.000Z', duration: 1.8 });
  plan = buildReviewPlan(p, ep.id, [v1, v2, take({ id: 'tk_second', shotId: second })]);
  const item = plan.items[0];
  assert.equal(item.kind, 'video');
  assert.equal(item.take?.id, 'tk_first_v2');
  assert.equal(item.takeLabel, 'V2');
  assert.equal(item.actualSeconds, 1.8);
  assert.equal(item.timelineSeconds, 1.8);
  assert.equal(plan.videoCount, 1);
  assert.equal(plan.missingCount, 5);
  assert.equal(plan.actualSeconds, 1.8);
  const plannedFirst = p.shots[first].duration;
  assert.notEqual(plannedFirst, 1.8);

  // selected take whose original file is gone -> source_missing placeholder
  plan = buildReviewPlan(p, ep.id, [take({ id: 'tk_first_v2', shotId: first, available: false })]);
  assert.equal(plan.items[0].kind, 'placeholder');
  assert.equal(plan.items[0].missingReason, 'source_missing');

  // selectedTakeId points at a take that no longer exists -> selected_missing placeholder
  plan = buildReviewPlan(p, ep.id, []);
  assert.equal(plan.items[0].kind, 'placeholder');
  assert.equal(plan.items[0].missingReason, 'selected_missing');

  // changing selection for one shot only changes that item's key; reordering follows scene.shots
  p.shots[first].selectedTakeId = 'tk_first_v1';
  const before = buildReviewPlan(p, ep.id, [v1, v2]);
  assert.equal(before.items[0].take?.id, 'tk_first_v1');
  assert.equal(before.items[0].key, before.items[0].key);
  p.shots[first].selectedTakeId = 'tk_first_v2';
  const after = buildReviewPlan(p, ep.id, [v1, v2]);
  assert.equal(after.items[0].take?.id, 'tk_first_v2');
  assert.notEqual(after.items[0].key, before.items[0].key);
  assert.deepEqual(
    after.items.slice(1).map((it) => it.shotId),
    before.items.slice(1).map((it) => it.shotId),
  );
  scene1.shots = [second, first];
  const reordered = buildReviewPlan(p, ep.id, [v1, v2]);
  assert.equal(reordered.items[0].shotId, second);
  assert.equal(reordered.items[1].shotId, first);
  assert.equal(reordered.items[1].shotNo, '1-2');
});
