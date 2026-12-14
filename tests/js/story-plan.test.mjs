import test from "node:test";
import assert from "node:assert/strict";

import {
  ACT_RATIO,
  SHOT_SECONDS,
  planLongVideo,
  storyboardBriefing,
  storyboardBudgetClause,
} from "../../js/story-plan.js";

test("planLongVideo splits 10 minutes into three acts, shot count and batches", () => {
  const plan = planLongVideo({ targetSeconds: 600 });
  assert.equal(ACT_RATIO.length, 3);
  assert.equal(plan.shots, 120);
  assert.deepEqual(
    plan.acts.map((a) => a.seconds),
    [150, 360, 90],
  );
  assert.deepEqual(
    plan.acts.map((a) => a.shots),
    [30, 72, 18],
  );
  assert.equal(
    plan.acts.reduce((sum, a) => sum + a.shots, 0),
    plan.shots,
  );
  assert.equal(plan.storyboardBatches, 15);
  assert.equal(plan.renderSegments, 4);
  assert.equal(plan.manualBatches, 4);
  assert.equal(plan.plannedSeconds, 600);
  assert.equal(plan.driftSeconds, 0);
  assert.equal(plan.fitsOneStoryboard, false);
});

test("planLongVideo accepts strings, keeps every act non-empty and reports drift", () => {
  const plan = planLongVideo({ targetSeconds: "90", shotSeconds: "4" });
  assert.equal(plan.shots, 23);
  assert.equal(plan.plannedSeconds, 92);
  assert.equal(plan.driftSeconds, 2);
  assert.equal(
    plan.acts.reduce((sum, a) => sum + a.shots, 0),
    23,
  );

  const tiny = planLongVideo({ targetSeconds: 60, shotSeconds: 10 });
  assert.equal(tiny.shots, 6);
  assert.ok(tiny.acts.every((a) => a.shots >= 1 && a.seconds >= 1));

  const exact = planLongVideo({ targetSeconds: 60, shotSeconds: 5 });
  assert.equal(exact.fitsOneStoryboard, false);
  assert.equal(exact.shots, 12);
});

test("planLongVideo returns null for unusable budgets so callers can hide the summary", () => {
  assert.equal(planLongVideo(), null);
  assert.equal(planLongVideo({ targetSeconds: 30 }), null);
  assert.equal(planLongVideo({ targetSeconds: "abc" }), null);
  assert.equal(planLongVideo({ targetSeconds: 600, shotSeconds: SHOT_SECONDS.min - 1 }), null);
  assert.equal(planLongVideo({ targetSeconds: 600, shotSeconds: SHOT_SECONDS.max + 1 }), null);
  assert.equal(planLongVideo({ targetSeconds: 5 * 3600 }), null);
});

test("storyboardBriefing and storyboardBudgetClause state the hard limits", () => {
  const plan = planLongVideo({ targetSeconds: 600 });
  const text = storyboardBriefing(plan);
  assert.match(text, /600 秒/);
  assert.match(text, /120 镜/);
  assert.match(text, /15 批/);
  assert.match(text, /4 段/);
  assert.match(text, /相差 0 秒/);

  const clause = storyboardBudgetClause(plan);
  assert.match(clause, /最多 8 镜/);
  assert.match(clause, /可续写的落点/);

  assert.equal(storyboardBriefing(null), "");
  assert.equal(storyboardBudgetClause(null), "");
});
