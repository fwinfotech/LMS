import { describe, expect, it } from 'vitest';

import {
  clampCell,
  collides,
  COLUMNS,
  type GridCell,
  move,
  normalize,
  place,
  resize,
} from './dashboard-layout';

describe('dashboard-layout (049 T006)', () => {
  it('clampCell keeps a cell inside the grid', () => {
    expect(clampCell({ x: -2, y: -1, w: 99, h: 0 })).toEqual({ x: 0, y: 0, w: COLUMNS, h: 1 });
    expect(clampCell({ x: 10, y: 2, w: 6, h: 3 })).toEqual({ x: COLUMNS - 6, y: 2, w: 6, h: 3 });
    // Non-finite/fractional inputs are truncated/floored to safe values.
    expect(clampCell({ x: 1.9, y: 2.9, w: 3.9, h: 1.1 })).toEqual({ x: 1, y: 2, w: 3, h: 1 });
  });

  it('collides detects rectangle overlap on both axes only', () => {
    const a: GridCell = { x: 0, y: 0, w: 4, h: 3 };
    expect(collides(a, { x: 2, y: 1, w: 4, h: 3 })).toBe(true);
    expect(collides(a, { x: 4, y: 0, w: 4, h: 3 })).toBe(false); // touching on x, not overlapping
    expect(collides(a, { x: 0, y: 3, w: 4, h: 3 })).toBe(false); // touching on y, not overlapping
  });

  it('place pushes a colliding new widget straight down to the first free row', () => {
    const l0 = place({}, 'a', { x: 0, y: 0, w: 4, h: 3 });
    expect(l0['a']).toEqual({ x: 0, y: 0, w: 4, h: 3 });
    const l1 = place(l0, 'b', { x: 0, y: 0, w: 4, h: 3 }); // would overlap a
    expect(l1['b']).toEqual({ x: 0, y: 3, w: 4, h: 3 });
  });

  it('move relocates an existing widget, resolving collisions', () => {
    let l = place({}, 'a', { x: 0, y: 0, w: 4, h: 3 });
    l = place(l, 'b', { x: 4, y: 0, w: 4, h: 3 });
    const moved = move(l, 'b', { x: 0, y: 0 }); // onto a → pushed down
    expect(moved['b']).toEqual({ x: 0, y: 3, w: 4, h: 3 });
    expect(moved['a']).toEqual({ x: 0, y: 0, w: 4, h: 3 });
  });

  it('move is a no-op for an unknown id', () => {
    const l = place({}, 'a', { x: 0, y: 0, w: 4, h: 3 });
    expect(move(l, 'ghost', { x: 1, y: 1 })).toBe(l);
  });

  it('resize keeps position, clamps width, resolves collisions', () => {
    let l = place({}, 'a', { x: 0, y: 0, w: 4, h: 3 });
    l = place(l, 'b', { x: 0, y: 3, w: 4, h: 3 });
    const resized = resize(l, 'a', { w: 99, h: 4 });
    expect(resized['a']!.w).toBe(COLUMNS);
    expect(resized['a']!.x).toBe(0);
    // b stays where it was placed (resize only re-places the resized cell).
    expect(resized['b']).toEqual({ x: 0, y: 3, w: 4, h: 3 });
  });

  it('normalize is idempotent and collision-free', () => {
    const messy = {
      a: { x: 0, y: 0, w: 6, h: 3 },
      b: { x: 0, y: 0, w: 6, h: 3 }, // overlaps a
      c: { x: 0, y: 1, w: 6, h: 3 }, // overlaps both
    };
    const once = normalize(messy);
    const twice = normalize(once);
    expect(twice).toEqual(once);
    // No two normalized cells overlap.
    const cells = Object.values(once);
    for (let i = 0; i < cells.length; i += 1)
      for (let j = i + 1; j < cells.length; j += 1) expect(collides(cells[i]!, cells[j]!)).toBe(false);
  });
});
