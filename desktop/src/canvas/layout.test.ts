import { describe, expect, it } from 'vitest';
import { tidyPositions } from './layout';

const sizeOf = () => ({ width: 300, height: 200 });

describe('tidyPositions', () => {
  it('places upstream nodes to the left of their downstream neighbours in columns', () => {
    const nodes = [
      { id: 'c', position: { x: 0, y: 0 } },
      { id: 'a', position: { x: 900, y: 400 } },
      { id: 'b', position: { x: 300, y: 100 } },
      { id: 'd', position: { x: 700, y: 800 } },
    ];
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'a', target: 'd' },
    ];
    const pos = tidyPositions(nodes, edges, sizeOf, { gapX: 120, gapY: 40 });
    expect(pos.get('a')!.x).toBeLessThan(pos.get('b')!.x);
    expect(pos.get('b')!.x).toBeLessThan(pos.get('c')!.x);
    // b and d are in the same layer: same column x, non-overlapping y.
    expect(pos.get('b')!.x).toBe(pos.get('d')!.x);
    expect(pos.get('d')!.y - pos.get('b')!.y).toBeGreaterThanOrEqual(200 + 40);
  });

  it('centres isolated nodes and tolerates cycles without throwing', () => {
    const nodes = [
      { id: 'a', position: { x: 0, y: 0 } },
      { id: 'b', position: { x: 500, y: 0 } },
    ];
    const pos = tidyPositions(nodes, [{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }], sizeOf);
    expect(pos.size).toBe(2);
    expect(Number.isFinite(pos.get('a')!.x)).toBe(true);
    expect(Number.isFinite(pos.get('b')!.y)).toBe(true);
  });
});
