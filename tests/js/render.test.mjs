import test from "node:test";
import assert from "node:assert/strict";
import { wirePath } from "../../js/wires.js";
import { visiblePoll } from "../../js/api.js";

test("wire geometry keeps horizontal tangents and a minimum bend", () => {
  assert.equal(wirePath(10,20,150,40), "M10 20 C80 20 80 40 150 40");
  assert.equal(wirePath(10,20,0,70), "M10 20 C65 20 -55 70 0 70");
});

test("monitoring pauses in a hidden tab, coalesces refreshes and resumes once", async (t) => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const page = Object.assign(new EventTarget(), {hidden:false});
  let calls = 0;
  const run = visiblePoll(async () => {calls++;}, 2200, page);
  await Promise.all([run(),run()]);
  assert.equal(calls, 1);
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(60000);
  assert.equal(calls, 1);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  await run();
  assert.equal(calls, 2);
  t.mock.timers.tick(2200);
  assert.equal(calls, 3);
});

test("a rejected monitoring cycle retries instead of stopping", async (t) => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const page = Object.assign(new EventTarget(), {hidden:false});
  let calls = 0;
  const run = visiblePoll(async () => {calls++; throw Error("boom");}, 1000, page);
  await run();
  t.mock.timers.tick(1000);
  await run();
  assert.equal(calls, 2);
});
