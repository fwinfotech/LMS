/**
 * Pure board-move logic. Computing the target column separately from the React handler keeps it
 * deterministic and testable: a move resolves to exactly one target status (or null at a boundary /
 * for an off-board card), so a card can never be sent to two columns or off the ends.
 */
import { reorderRank } from '@novaflow/view-blocks';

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

export interface DropResult {
  /** The single target column the card lands in. */
  status: string;
  /** The new fractional rank placing the card among the target column's cards. */
  rank: string;
}

/** A neighbor card in the drop target column, with its current rank (if any). */
export interface RankedCard {
  id: string;
  rank: string | null;
}

/**
 * Resolve a drop to EXACTLY ONE `{ status, rank }` (DROP-SINGLE-TARGET). Given the target column's
 * declared status and the ordered list of cards already in that column (excluding the dragged card),
 * plus the index the card is dropped at, compute the single status + a fractional rank strictly
 * between the neighbors at that index. A card can never resolve to two columns or two ranks.
 *
 * `targetStatus` must be a declared column; otherwise the drop is rejected (returns null) so the card
 * reverts to origin rather than landing off-board.
 */
export function dropTarget(
  targetStatus: string,
  columnCards: readonly RankedCard[],
  dropIndex: number,
  statuses: readonly string[],
): DropResult | null {
  if (!statuses.includes(targetStatus)) return null;
  const clamped = Math.max(0, Math.min(dropIndex, columnCards.length));
  const prev = clamped > 0 ? (columnCards[clamped - 1]?.rank ?? null) : null;
  const next = clamped < columnCards.length ? (columnCards[clamped]?.rank ?? null) : null;
  return { status: targetStatus, rank: reorderRank(prev, next) };
}
