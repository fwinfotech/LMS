/**
 * Data-lifecycle policy (026, Art. VI/IX). Declares, per data class, how long a soft-deleted row is
 * retained before scheduled purge. Two hard rules live here as data, not prose:
 *   1. Only soft-deletable tables are purgeable — each lists its `deleted_at` column.
 *   2. Append-only stores (audit_log, consent_record) are NEVER purged, so erasure and retention
 *      coexist with the tamper-evident trail (Art. II/VI ↔ IX reconciliation).
 * The purge worker and the offboarding export both read this single source of truth.
 */
export type RetentionClass = 'tenant' | 'identity' | 'profile' | 'media' | 'authoring';

/** A soft-deletable table and the window (days) its tombstoned rows survive before purge. */
export interface PurgeableTable {
  /** Physical table name (used in the generated, allow-listed purge SQL — never user input). */
  readonly table: string;
  readonly dataClass: RetentionClass;
  readonly windowDays: number;
}

/**
 * The purge plan, ordered leaf → root so a hard delete never trips an inbound FK. Windows are the
 * defaults from the data-class catalogue; identity/profile sit longest because they may be needed to
 * answer a late data-subject request before the window closes.
 */
export const PURGEABLE_TABLES: readonly PurgeableTable[] = [
  { table: 'media_asset', dataClass: 'media', windowDays: 30 },
  { table: 'lesson', dataClass: 'authoring', windowDays: 90 },
  { table: 'assessment', dataClass: 'authoring', windowDays: 90 },
  { table: 'course', dataClass: 'authoring', windowDays: 90 },
  { table: 'user_profile', dataClass: 'profile', windowDays: 180 },
  { table: 'accounts', dataClass: 'identity', windowDays: 180 },
  { table: 'departments', dataClass: 'tenant', windowDays: 365 },
  { table: 'tenants', dataClass: 'tenant', windowDays: 365 },
];

/** Append-only stores that retention must never touch — enforced in code and by the 002 DB triggers. */
export const APPEND_ONLY_TABLES: readonly string[] = ['audit_log', 'consent_record'];

/** The instant before which a soft-deleted row of this window is eligible for purge. */
export const purgeCutoff = (now: Date, windowDays: number): Date =>
  new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);

/** A soft-deleted row is purge-eligible once its tombstone is older than the retention window. */
export const isPurgeEligible = (deletedAt: Date | null, now: Date, windowDays: number): boolean =>
  deletedAt !== null && deletedAt.getTime() < purgeCutoff(now, windowDays).getTime();
