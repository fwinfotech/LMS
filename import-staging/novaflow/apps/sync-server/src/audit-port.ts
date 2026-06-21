import type {
  AuditInput,
  AuditListOptions,
  AuditPage,
  AuditRecord,
  AuditService,
  ChainHead,
  VerifyResult,
} from '@novaflow/audit';
import type { Queryable } from '@novaflow/database';

/**
 * The audit port the sync-server depends on (Art. X). Route handlers reach the append-only ledger
 * through this interface — never through `pg` wiring or the concrete `@novaflow/audit` package
 * directly — so the composition root is the only place that names the adapter. `append` is
 * transaction-scoped: it takes the caller's {@link Queryable} executor so the append shares the
 * mutation's transaction (042 FR-008 atomicity). The read methods (`list`/`head`/`verify`) are
 * workspace-scoped read surfaces backing `GET /v1/audit`, `/v1/audit/head`, `/v1/audit/verify`, and
 * the activity projection.
 */
export interface AuditPort {
  /** Append exactly one chained entry inside the caller's transaction (atomic with the mutation). */
  append(executor: Queryable, input: AuditInput): Promise<AuditRecord>;
  /** A filtered, seq-cursor page of entries for `GET /v1/audit` (ascending). */
  list(workspaceId: string, opts?: AuditListOptions): Promise<AuditPage>;
  /** A newest-first seq-cursor page (older-item paging) for the activity feed. */
  listDesc(workspaceId: string, opts?: AuditListOptions): Promise<AuditPage>;
  /** Every entry in seq order (used by the activity projection + verify). */
  listAll(workspaceId: string): Promise<AuditRecord[]>;
  /** The chain head-hash + entry count. */
  head(workspaceId: string): Promise<ChainHead>;
  /** Recompute + verify the chain; report the first broken seq. */
  verify(workspaceId: string, opts?: { maxEntries?: number }): Promise<VerifyResult>;
}

/** Adapter wrapping the domain {@link AuditService} (042). The only place that knows the concrete ledger. */
export class AuditServiceAdapter implements AuditPort {
  constructor(private readonly audit: AuditService) {}

  append(executor: Queryable, input: AuditInput): Promise<AuditRecord> {
    return this.audit.append(input, executor);
  }

  list(workspaceId: string, opts?: AuditListOptions): Promise<AuditPage> {
    return this.audit.listPage(workspaceId, opts);
  }

  listDesc(workspaceId: string, opts?: AuditListOptions): Promise<AuditPage> {
    return this.audit.listPageDesc(workspaceId, opts);
  }

  listAll(workspaceId: string): Promise<AuditRecord[]> {
    return this.audit.list(workspaceId);
  }

  head(workspaceId: string): Promise<ChainHead> {
    return this.audit.head(workspaceId);
  }

  verify(workspaceId: string, opts?: { maxEntries?: number }): Promise<VerifyResult> {
    return this.audit.verify(workspaceId, opts ?? {});
  }
}
