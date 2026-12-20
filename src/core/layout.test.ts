import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NODE_H, NODE_W, freeSpot, nextNumber, placeNode, tidyLayout } from './layout';
import type { Layout } from './types';

function dims(layout: Layout, id: string): { x: number; y: number; w: number; h: number } {
  const kind = id.slice(0, id.indexOf(':'));
  const box = layout.nodes[id];
  return {
    x: box.x,
    y: box.y,
    w: box.w ?? NODE_W[kind] ?? 400,
    h: box.h ?? NODE_H[kind] ?? 320,
  };
}

function assertNoOverlap(layout: Layout): void {
  const ids = Object.keys(layout.nodes);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = dims(layout, ids[i]);
      const b = dims(layout, ids[j]);
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(apart, `${ids[i]} and ${ids[j]} overlap: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }
}

test('nextNumber: lowest free number per kind', () => {
  const layout: Layout = { nodes: { 'console:1': { x: 0, y: 0 } } };
  assert.equal(nextNumber(layout, 'console'), 2);
  layout.nodes['console:2'] = { x: 600, y: 0 };
  assert.equal(nextNumber(layout, 'console'), 3);
  layout.nodes['note:1'] = { x: 0, y: 500 };
  layout.nodes['note:3'] = { x: 300, y: 500 };
  assert.equal(nextNumber(layout, 'note'), 2);
  const empty: Layout = { nodes: {} };
  assert.equal(nextNumber(empty, 'console'), 1);
});

test('placeNode prefers the slot right of prev', () => {
  const layout: Layout = { nodes: {} };
  layout.nodes['scene:a'] = { x: 60, y: 40, w: 400 };
  const b = placeNode(layout, 'scene:b', 400, 'scene:a');
  assert.deepEqual(b, { x: 540, y: 40, w: 400 });
});

test('placeNode falls back below prev when the right slot is taken', () => {
  const layout: Layout = { nodes: {} };
  layout.nodes['scene:a'] = { x: 60, y: 40, w: 400 };
  layout.nodes['scene:b'] = { x: 540, y: 40, w: 400 }; // occupies the right slot
  const c = placeNode(layout, 'scene:c', 400, 'scene:a');
  assert.deepEqual(c, { x: 60, y: 400, w: 400 }); // below a: 40 + 320 + 40
});

test('placeNode opens a fresh row under everything when right and below are blocked', () => {
  const layout: Layout = { nodes: {} };
  layout.nodes['scene:a'] = { x: 60, y: 40, w: 400 };
  layout.nodes['scene:b'] = { x: 540, y: 40, w: 400 };
  layout.nodes['scene:d'] = { x: 60, y: 400, w: 400 }; // blocks the below-a slot
  const e = placeNode(layout, 'scene:e', 400, 'scene:a');
  // content bottom = 400 + 320 = 720 → new row at 780
  assert.deepEqual(e, { x: 60, y: 780, w: 400 });
  assertNoOverlap(layout);
});

test('placeNode chains never overlap', () => {
  const layout: Layout = { nodes: {} };
  let prev: string | undefined;
  for (const id of ['s1', 's2', 's3', 's4', 's5', 's6']) {
    placeNode(layout, `scene:${id}`, 400, prev);
    prev = `scene:${id}`;
  }
  assert.equal(Object.keys(layout.nodes).length, 6);
  assertNoOverlap(layout);
});

test('tidyLayout keeps every node, orders scenes, attaches related cards below', () => {
  const layout: Layout = { nodes: {
    'scene:s1': { x: 2000, y: 2000, w: 400 },
    'scene:s2': { x: 3000, y: 0, w: 400 },
    'scene:s3': { x: -500, y: 100, w: 400 },
    'board:s1': { x: 100, y: 100, w: 660 },
    'note:1': { x: 50, y: 50 },
  } };
  tidyLayout(layout, ['s1', 's2', 's3'], { s1: ['board:s1'] });
  assert.deepEqual(
    Object.keys(layout.nodes).sort(),
    ['board:s1', 'note:1', 'scene:s1', 'scene:s2', 'scene:s3'],
    'tidy keeps every node',
  );
  assert.deepEqual(layout.nodes['scene:s1'], { x: 60, y: 40, w: 400 });
  assert.deepEqual(layout.nodes['scene:s2'], { x: 540, y: 40, w: 400 });
  assert.deepEqual(layout.nodes['scene:s3'], { x: 1020, y: 40, w: 400 });
  assert.deepEqual(layout.nodes['board:s1'], { x: 60, y: 400, w: 660 }); // under s1: 40 + 320 + 40
  assert.ok(layout.nodes['note:1'].y >= 400, 'leftover cards move below the scene grid');
  assertNoOverlap(layout);
});

test('freeSpot keeps a free anchor point untouched', () => {
  const layout: Layout = { nodes: {} };
  layout.nodes['scene:a'] = { x: 60, y: 40, w: 400 };
  assert.deepEqual(freeSpot(layout, 700, 300, 300, 260), { x: 700, y: 300 });
  assert.deepEqual(freeSpot({ nodes: {} }, 123.4, 45.6, 300, 260), { x: 123, y: 46 });
});

test('freeSpot nudges a colliding card to the nearest free rectangle', () => {
  const layout: Layout = { nodes: {} };
  layout.nodes['scene:a'] = { x: 60, y: 40, w: 400 };
  // the intended point (100..400 × 100..360) is inside scene:a (60..460 × 40..360) → one step right clears it
  const nudged = freeSpot(layout, 100, 100, 300, 260);
  assert.deepEqual(nudged, { x: 480, y: 100 });
  assert.ok(nudged.x >= 460, 'lands right of scene:a');
});

test('placing every new card through freeSpot never overlaps', () => {
  const layout: Layout = { nodes: {} };
  // four cards dropped on exactly the same point, like double-clicking one spot twice
  for (const id of ['a', 'b', 'c', 'd']) {
    const spot = freeSpot(layout, 300, 200, 400, 320);
    layout.nodes[`scene:${id}`] = { x: spot.x, y: spot.y, w: 400 };
  }
  assert.equal(Object.keys(layout.nodes).length, 4);
  assert.equal(layout.nodes['scene:a'].x, 300);
  assert.ok(layout.nodes['scene:b'].x > 300 || layout.nodes['scene:b'].y > 200, 'the second card moved away from the anchor');
  assertNoOverlap(layout);
});
