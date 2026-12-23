import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSampleProject } from './sample';
import {
  adjacentShots,
  episodeShotSequence,
  incomingContinuityLink,
  outgoingContinuityLink,
  shotDisplayNo,
  takeVersionOf,
} from './continuity';
import { diffRenderInputsBetween } from './render';
import type { RenderInputStored } from './render';
import type { Asset } from './types';

const takes = [
  { id: 'tk_a1', shotId: 'sh_a', archivedAt: '2026-12-22T00:01:00.000Z' },
  { id: 'tk_a2', shotId: 'sh_a', archivedAt: '2026-12-22T00:03:00.000Z' },
  { id: 'tk_b1', shotId: 'sh_b', archivedAt: '2026-12-22T00:05:00.000Z' },
];

test('continuity order: canonical sequence across scenes, adjacent shots and version numbers', () => {
  const p = createSampleProject();
  const ep = p.episodes[0];
  const seq = episodeShotSequence(p, ep.id);
  assert.equal(seq.length, 6);
  assert.deepEqual(seq.map((s) => s.displayNo), ['1-1', '1-2', '2-1', '2-2', '3-1', '3-2']);
  assert.equal(adjacentShots(p, ep.id, seq[0].shotId).prev, null);
  assert.equal(adjacentShots(p, ep.id, seq[0].shotId).next?.shotId, seq[1].shotId);
  // crossing a scene boundary still finds the next shot
  assert.equal(adjacentShots(p, ep.id, seq[1].shotId).next?.shotId, seq[2].shotId);
  assert.equal(adjacentShots(p, ep.id, seq[2].shotId).prev?.shotId, seq[1].shotId);
  assert.equal(adjacentShots(p, ep.id, seq[5].shotId).next, null);
  assert.equal(shotDisplayNo(p, ep.id, seq[4].shotId), '3-1');
  assert.equal(takeVersionOf(takes, 'tk_a1'), 1);
  assert.equal(takeVersionOf(takes, 'tk_a2'), 2);
  assert.equal(takeVersionOf(takes, 'tk_b1'), 1);
  assert.equal(takeVersionOf(takes, 'tk_missing'), null);
});

test('continuity hints: previous shot version change only marks the next shot outdated', () => {
  const p = createSampleProject();
  const ep = p.episodes[0];
  const seq = episodeShotSequence(p, ep.id);
  const first = seq[0].shot;
  const second = seq[1].shot;
  const tailAsset: Asset = {
    id: 'a_tc_a1',
    file: 'assets/tc_a1.png',
    name: 'tc_a1.png',
    kind: 'image',
    label: '尾帧 1-1 · V1',
    tags: ['尾帧续接'],
    bytes: 10,
    width: 320,
    height: 180,
    sourceShotId: first.id,
    sourceTakeId: 'tk_a1',
  };
  p.assets[tailAsset.id] = tailAsset;
  second.firstFrame = tailAsset.id;
  first.selectedTakeId = 'tk_a1';

  let link = incomingContinuityLink(p, ep.id, second.id, takes);
  assert.ok(link);
  assert.equal(link.outdated, false);
  assert.equal(link.noSelection, false);
  assert.equal(link.sourceTakeVersion, 1);
  assert.equal(link.currentTakeVersion, 1);
  assert.equal(outgoingContinuityLink(p, ep.id, first.id, takes)?.outdated, false);

  // select V2 on the previous shot: next shot's firstFrame is untouched, only hint says outdated
  first.selectedTakeId = 'tk_a2';
  const firstFrameBefore = second.firstFrame;
  link = incomingContinuityLink(p, ep.id, second.id, takes);
  assert.equal(second.firstFrame, firstFrameBefore, 'hint never rewrites the next shot');
  assert.equal(link?.outdated, true);
  assert.equal(link?.sourceTakeVersion, 1);
  assert.equal(link?.currentTakeVersion, 2);
  const out = outgoingContinuityLink(p, ep.id, first.id, takes);
  assert.equal(out?.outdated, true);
  assert.equal(out?.currentTakeId, 'tk_a2');

  // unselecting only reports noSelection, still not applying anything
  delete first.selectedTakeId;
  link = incomingContinuityLink(p, ep.id, second.id, takes);
  assert.equal(link?.outdated, true);
  assert.equal(link?.noSelection, true);

  // manually picking an image without provenance has no continuity link
  second.firstFrame = 'a_plain';
  p.assets['a_plain'] = { id: 'a_plain', file: 'assets/plain.png', name: 'plain.png', kind: 'image', label: '普通图', tags: [], bytes: 5 };
  assert.equal(incomingContinuityLink(p, ep.id, second.id, takes), null);
  assert.equal(outgoingContinuityLink(p, ep.id, first.id, takes), null);
});

test('render input diff reports separate first-frame and optional last-frame changes', () => {
  const base: RenderInputStored = {
    shotId: 's', sceneId: 'sc', episodeId: 'ep', displayNo: '1-1', projectId: 'p',
    prompt: 'p', promptNeg: '', promptSource: 'manual', duration: 5, aspect: '16:9', audioMode: 'none',
    mp: '0.98', size: null, frames: 125, model: null, firstFrame: null, versionCount: 1,
  };
  const withLast: RenderInputStored = {
    ...base,
    lastFrame: { assetId: 'a_last', name: 'last.png', bytes: 10, file: 'assets/last.png', sha256: 'bbb' },
  };
  let diff = diffRenderInputsBetween(base, withLast);
  assert.deepEqual(diff.map((d) => d.field), ['lastFrame']);
  assert.equal(diff[0].after, 'last.png');
  diff = diffRenderInputsBetween(withLast, { ...withLast, lastFrame: { ...withLast.lastFrame!, assetId: 'a_last2', name: 'last2.png', sha256: 'ccc' } });
  assert.deepEqual(diff.map((d) => d.field), ['lastFrame']);
  assert.equal(diff[0].before, 'last.png');
  assert.equal(diff[0].after, 'last2.png');
});
