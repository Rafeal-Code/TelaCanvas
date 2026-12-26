import { describe, expect, it } from 'vitest';
import { PLACE_GAP, mediaNodeSize, spotBeside } from './place';

const target = { x: 900, y: 200, w: 440, h: 520 };
const pic = { w: 320, h: 260 };

describe('a new node placed beside the node it was dropped on', () => {
  it('goes to the left, top-aligned, when that space is free', () => {
    expect(spotBeside(target, pic, [])).toEqual({ x: target.x - pic.w - PLACE_GAP, y: target.y });
  });

  it('steps aside when something already sits on the left', () => {
    const leftTaken = [{ x: 200, y: 150, w: 320, h: 280 }];
    const spot = spotBeside(target, pic, leftTaken);
    // bottom-aligned on the left
    expect(spot).toEqual({ x: target.x - pic.w - PLACE_GAP, y: target.y + target.h - pic.h });
    expect(spot.y).toBeGreaterThan(leftTaken[0].y + leftTaken[0].h);
  });

  it('goes below when the left side and the space above are both crowded, and never on top of anyone', () => {
    const crowd = [
      { x: 200, y: 0, w: 320, h: 420 },
      { x: 200, y: 440, w: 320, h: 420 },
      { x: 900, y: 0, w: 440, h: 130 },
    ];
    const spot = spotBeside(target, pic, crowd);
    expect(spot).toEqual({ x: target.x, y: target.y + target.h + PLACE_GAP });
  });

  it('keeps the first spot even when everything is taken, so the node is still created next to its target', () => {
    const everywhere = [{ x: -5000, y: -5000, w: 10000, h: 10000 }];
    expect(spotBeside(target, pic, everywhere)).toEqual({ x: target.x - pic.w - PLACE_GAP, y: target.y });
  });

  it('prefers a spot the user can actually see: the left is free in the world but off-screen, so it goes below', () => {
    const view = { x: 700, y: 0, w: 1200, h: 1400 };
    const spot = spotBeside(target, pic, [], view);
    expect(spot).toEqual({ x: target.x, y: target.y + target.h + PLACE_GAP });
    // and with the left on screen it stays on the left
    expect(spotBeside(target, pic, [], { x: -5000, y: -5000, w: 10000, h: 10000 })).toEqual({ x: target.x - pic.w - PLACE_GAP, y: target.y });
  });
});

describe('how big a source node will be', () => {
  it('a landscape picture is capped by width, and both sides are pinned', () => {
    expect(mediaNodeSize({ width: 1920, height: 1080 })).toEqual({ w: 320, h: Math.round(180) + 44 });
    expect(mediaNodeSize({ width: 4000, height: 1000 })).toEqual({ w: 320, h: 120 + 44 });
  });

  it('a portrait picture is capped by height, so a tall one is tall and narrow', () => {
    expect(mediaNodeSize({ width: 768, height: 1024 })).toEqual({ w: 255, h: 384 });
    expect(mediaNodeSize({ width: 1080, height: 1920 })).toEqual({ w: 191, h: 384 });
  });

  it('a square picture is a square node', () => {
    expect(mediaNodeSize({ width: 1, height: 1 })).toEqual({ w: 320, h: 364 });
  });

  it('a picture with no known shape gets the placeholder box', () => {
    expect(mediaNodeSize(undefined)).toEqual({ w: 320, h: 244 });
    expect(mediaNodeSize({ width: 0, height: 0 })).toEqual({ w: 320, h: 244 });
  });
});
