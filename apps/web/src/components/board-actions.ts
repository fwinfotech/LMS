/**
 * Pure board-move logic. Computing the target column separately from the React handler keeps it
 * deterministic and testable: a move resolves to exactly one target status (or null at a boundary /
 * for an off-board card), so a card can never be sent to two columns or off the ends.
 */
export function moveTarget(
  current: string,
  dir: -1 | 1,
  statuses: readonly string[],
): string | null {
  const i = statuses.indexOf(current);
  if (i === -1) return null; // card isn't in a declared status column → not movable
  const j = i + dir;
  if (j < 0 || j >= statuses.length) return null; // at a boundary
  return statuses[j] ?? null;
}

export function canMove(current: string, dir: -1 | 1, statuses: readonly string[]): boolean {
  return moveTarget(current, dir, statuses) !== null;
}
