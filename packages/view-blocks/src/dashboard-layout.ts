/**
 * Pure dashboard grid-layout helpers (049 T005, FR-005). A fixed-column grid of `{x,y,w,h}` cells;
 * `place`, `move`, and `resize` produce a NEW layout map with deterministic collision resolution and
 * an idempotent `normalize`. No infra, no React — drops into the server route (layout persistence) and
 * the web canvas (drag/resize) alike. The grid is `COLUMNS` wide; widgets never overflow horizontally.
 */

export interface GridCell {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The fixed grid width. Widgets are clamped so `x + w <= COLUMNS`. */
export const COLUMNS = 12;

const clampInt = (n: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Math.trunc(Number.isFinite(n) ? n : min)));

/** Clamp a cell into the grid: positive sizes, width ≤ COLUMNS, x within bounds, y ≥ 0. */
export function clampCell(cell: GridCell): GridCell {
  const w = clampInt(cell.w, 1, COLUMNS);
  const h = clampInt(cell.h, 1, Number.MAX_SAFE_INTEGER);
  const x = clampInt(cell.x, 0, COLUMNS - w);
  const y = clampInt(cell.y, 0, Number.MAX_SAFE_INTEGER);
  return { x, y, w, h };
}

/** Two cells overlap when their rectangles intersect on both axes. */
export function collides(a: GridCell, b: GridCell): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Does `cell` collide with any cell in `others`? */
function collidesAny(cell: GridCell, others: Iterable<GridCell>): boolean {
  for (const o of others) if (collides(cell, o)) return true;
  return false;
}

/**
 * Find the first non-colliding y for a cell at its x/w, scanning downward from its current y. This is
 * the deterministic collision resolution: a placed/moved widget that would overlap is pushed straight
 * down to the first free row, never silently dropped or randomly relocated.
 */
function firstFreeY(cell: GridCell, others: GridCell[]): number {
  let y = Math.max(0, cell.y);
  for (;;) {
    if (!collidesAny({ ...cell, y }, others)) return y;
    y += 1;
  }
}

type LayoutMap = Record<string, GridCell>;

/** All cells in the map except `exceptId`. */
function othersOf(layout: LayoutMap, exceptId: string): GridCell[] {
  return Object.entries(layout)
    .filter(([id]) => id !== exceptId)
    .map(([, cell]) => cell);
}

/**
 * Place a NEW widget on the grid, resolving collisions by pushing it down. Returns a new layout map.
 * If `id` already exists it is treated as a move (its old cell does not block itself).
 */
export function place(layout: LayoutMap, id: string, cell: GridCell): LayoutMap {
  const clamped = clampCell(cell);
  const others = othersOf(layout, id);
  const y = firstFreeY(clamped, others);
  return { ...layout, [id]: { ...clamped, y } };
}

/** Move an existing widget to a new x/y (keeping its size), resolving collisions downward. */
export function move(layout: LayoutMap, id: string, to: { x: number; y: number }): LayoutMap {
  const current = layout[id];
  if (!current) return layout;
  return place(layout, id, { ...current, x: to.x, y: to.y });
}

/** Resize an existing widget (keeping its x/y), clamped to the grid, resolving collisions downward. */
export function resize(layout: LayoutMap, id: string, size: { w: number; h: number }): LayoutMap {
  const current = layout[id];
  if (!current) return layout;
  return place(layout, id, { ...current, w: size.w, h: size.h });
}

/**
 * Deterministically normalize a whole layout: clamp every cell, then re-place each (in a stable order
 * — by y, then x, then id) so no two overlap. Idempotent: normalize(normalize(L)) === normalize(L).
 */
export function normalize(layout: LayoutMap): LayoutMap {
  const ordered = Object.entries(layout)
    .map(([id, cell]) => [id, clampCell(cell)] as const)
    .sort(([ai, a], [bi, b]) => a.y - b.y || a.x - b.x || ai.localeCompare(bi));
  const out: LayoutMap = {};
  for (const [id, cell] of ordered) {
    const y = firstFreeY(cell, Object.values(out));
    out[id] = { ...cell, y };
  }
  return out;
}
