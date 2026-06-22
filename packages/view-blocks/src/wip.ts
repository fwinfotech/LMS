import { readString, type ViewNode } from './types';

/**
 * WIP-limit configuration the derivation consumes: a status→limit map plus the owner field used to scope
 * counts to the caller's own tasks. Mirrors the persisted `WipLimitConfig` (status→limit), resolved
 * (workspace default + optional per-user override) by the caller before evaluation.
 */
export interface WipConfig {
  /** status → maximum allowed owned in-progress count. Absent/zero/negative ⇒ no limit (silent). */
  limits: Record<string, number>;
  /** The node property identifying the owner/assignee (default `assignee`). */
  ownerField?: string;
  /** The node property carrying status (default `status`). */
  statusField?: string;
}

/** One over-limit warning: a configured status whose owned count strictly exceeds its limit. */
export interface WipWarning {
  status: string;
  count: number;
  limit: number;
}

/**
 * Pure WIP evaluation (FR-013..FR-016): for each CONFIGURED status, count only the tasks the given
 * `ownerId` owns (in the already-workspace-scoped input set) and emit a warning iff that count STRICTLY
 * exceeds the limit (inclusive boundary — at-limit shows nothing). A limit that is absent, zero, or
 * negative is treated as "no limit configured" and never warns. Only configured statuses are evaluated;
 * unconfigured statuses are silent. Tenant isolation is the caller's responsibility: pass only tasks
 * from the current workspace (the derivation never reaches beyond its input → INV-TENANT-ISO read side).
 */
export function evaluateWip(
  tasks: readonly ViewNode[],
  ownerId: string,
  config: WipConfig,
): WipWarning[] {
  const ownerField = config.ownerField ?? 'assignee';
  const statusField = config.statusField ?? 'status';

  // Count owned tasks per status (only for statuses that have a positive limit).
  const counts = new Map<string, number>();
  for (const [status, limit] of Object.entries(config.limits)) {
    if (limit > 0) counts.set(status, 0);
  }
  if (counts.size === 0) return [];

  for (const task of tasks) {
    if (readString(task, ownerField) !== ownerId) continue;
    const status = readString(task, statusField);
    if (status === undefined) continue;
    const current = counts.get(status);
    if (current !== undefined) counts.set(status, current + 1);
  }

  const warnings: WipWarning[] = [];
  for (const [status, count] of counts) {
    const limit = config.limits[status]!;
    if (count > limit) warnings.push({ status, count, limit });
  }
  // Deterministic order for stable rendering.
  warnings.sort((a, b) => a.status.localeCompare(b.status));
  return warnings;
}
