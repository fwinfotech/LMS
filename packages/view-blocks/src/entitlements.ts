/**
 * 060 T042 — entitlements/usage read-model (US2/US3). Projects the granted flags + per-limit
 * consumption-vs-limit into a display list (with a percentage + at-limit flag), and the usage totals
 * into a sorted display list. Pure (web + mobile share it).
 */
export interface EntitlementsInput {
  tier: string;
  flags: Record<string, boolean>;
  limits: Record<string, { limit: number; current: number }>;
}

export interface LimitRow {
  key: string;
  limit: number;
  current: number;
  percent: number;
  atLimit: boolean;
}

export interface FlagRow {
  key: string;
  granted: boolean;
}

export interface EntitlementsView {
  tier: string;
  flags: FlagRow[];
  limits: LimitRow[];
}

export function buildEntitlementsView(input: EntitlementsInput): EntitlementsView {
  const flags = Object.entries(input.flags)
    .map(([key, granted]) => ({ key, granted }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const limits = Object.entries(input.limits)
    .map(([key, { limit, current }]) => ({
      key,
      limit,
      current,
      percent: limit > 0 ? Math.min(100, Math.round((current / limit) * 100)) : current > 0 ? 100 : 0,
      atLimit: current >= limit,
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
  return { tier: input.tier, flags, limits };
}

export interface UsageTotalInput {
  metric: string;
  period: string;
  total: number;
}

/** Sort usage totals by metric for stable display. */
export function buildUsageView(totals: UsageTotalInput[]): UsageTotalInput[] {
  return [...totals].sort((a, b) => a.metric.localeCompare(b.metric));
}
