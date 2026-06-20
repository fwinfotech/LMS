import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import {
  LegalHoldService,
  type LiftedHoldView,
  type PlacedHoldView,
} from '../../legal-hold/application/legal-hold.service';
import {
  InvalidRecoveryStateError,
  RecoveryForbiddenError,
  RecoveryNotFoundError,
} from '../domain/errors';
import type {
  DeadLetterSource,
  OperatorGrantRepository,
  Page,
  PageParams,
  ParkedDeliverySource,
  RecoverableRequestSource,
  RecoveryConfig,
  RecoveryResolutionRepository,
  ReplayResendPort,
  RequestRetryPort,
} from '../domain/ports';
import {
  BulkCeiling,
  type BulkOutcome,
  type DeadLetterEntry,
  isRetryableRequestState,
  mapRequestState,
  type ParkedDelivery,
  type RecoverableRequest,
  ResendPace,
  type ResolutionKind,
} from '../domain/recovery';
import {
  DEAD_LETTER_SOURCE,
  OPERATOR_GRANT_REPOSITORY,
  PARKED_DELIVERY_SOURCE,
  RECOVERABLE_REQUEST_SOURCE,
  RECOVERY_CONFIG,
  RECOVERY_RESOLUTION_REPOSITORY,
  REPLAY_RESEND_PORT,
  REQUEST_RETRY_PORT,
} from '../operator-recovery.tokens';

/**
 * Operator recovery console use cases (053). Pure application layer — no HTTP/SQL/cache. Every recovery
 * view and action:
 *   1. asserts the platform-operator authority (`canOperateRecovery`, fail-closed, FR-014/SC-007);
 *   2. scopes strictly to the actor's tenant (FR-012) — the repos/sources are tenant-filtered;
 *   3. performs the status reset / resume / hold mutation against the EXISTING dispatch/drain/executor
 *      paths (no new queue, Art. VII/XIV — effectively-once via the subscriber's `runOnce`);
 *   4. writes a redacted, attributed `AuditRecord` (ids/counts only — no PII, payload, or signature,
 *      FR-011/SC-006).
 * Legal-hold place/lift delegate to the already-built 037 `LegalHoldService` (the single gate the erasure
 * executor consults) but are additionally gated to the operator authority here.
 */
@Injectable()
export class OperatorRecoveryService {
  constructor(
    @Inject(OPERATOR_GRANT_REPOSITORY) private readonly grants: OperatorGrantRepository,
    @Inject(RECOVERY_RESOLUTION_REPOSITORY)
    private readonly resolutions: RecoveryResolutionRepository,
    @Inject(DEAD_LETTER_SOURCE) private readonly deadLetters: DeadLetterSource,
    @Inject(PARKED_DELIVERY_SOURCE) private readonly deliveries: ParkedDeliverySource,
    @Inject(RECOVERABLE_REQUEST_SOURCE) private readonly requests: RecoverableRequestSource,
    @Inject(REPLAY_RESEND_PORT) private readonly replayResend: ReplayResendPort,
    @Inject(REQUEST_RETRY_PORT) private readonly requestRetry: RequestRetryPort,
    @Inject(RECOVERY_CONFIG) private readonly config: RecoveryConfig,
    private readonly legalHolds: LegalHoldService,
    private readonly policy: PolicyService,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
  ) {}

  // ── Authority ─────────────────────────────────────────────────────────────────────────────────────

  /** Fail-closed authority gate (FR-014). super_admin OR a non-revoked operator grant; else refuse. */
  async assertOperator(actor: Principal): Promise<void> {
    let hasGrant = false;
    if (actor.role !== 'super_admin') {
      hasGrant = (await this.grants.findLiveGrant(actor.tenantId, actor.accountId)) !== null;
    }
    if (!this.policy.canOperateRecovery(actor, hasGrant)) {
      throw new RecoveryForbiddenError();
    }
  }

  // ── P1: dead-letter (events & jobs) ────────────────────────────────────────────────────────────────

  async listDeadLetter(
    actor: Principal,
    params: PageParams,
    opts: { resolved: boolean },
  ): Promise<Page<DeadLetterEntry>> {
    await this.assertOperator(actor);
    return this.deadLetters.list(actor.tenantId, params, opts);
  }

  /**
   * Replay one parked entry (FR-002/003). On a missing originating aggregate, refuse with
   * `origin_missing` and mark the entry unresolvable (FR-013) — never silently discarded. Otherwise reset
   * the dead row to pending/due-now so the existing `OutboxDispatcher` redelivers it; the subscriber's
   * `runOnce`/`ProcessedMessage` makes the underlying effect happen at most once (effectively-once).
   */
  async replay(actor: Principal, id: string): Promise<BulkOutcome> {
    await this.assertOperator(actor);
    return this.replayOne(actor, id);
  }

  private async replayOne(actor: Principal, id: string): Promise<BulkOutcome> {
    const tenantId = actor.tenantId;
    // Already terminally resolved → 409 / refused (FR-015): no re-entry into the active queue.
    const existing = await this.resolutions.find(tenantId, 'outbox_event', id);
    if (existing) {
      return { id, outcome: 'refused', reasonCode: `already_${existing.resolution}` };
    }
    const dead = await this.deadLetters.findDeadById(tenantId, id);
    if (!dead) {
      // Not a dead row in this tenant (gone, wrong tenant, or not parked) → refuse + mark unresolvable.
      await this.recordResolution(actor, 'outbox_event', id, 'unresolvable', 'origin_missing');
      return { id, outcome: 'refused', reasonCode: 'origin_missing' };
    }
    const changed = await this.replayResend.resetDeadEvent(tenantId, id);
    if (!changed) {
      return { id, outcome: 'refused', reasonCode: 'not_parked' };
    }
    await this.recordAudit(actor, 'recovery.replayed', 'outbox_event', id, {
      aggregateType: dead.aggregateType,
    });
    return { id, outcome: 'requeued' };
  }

  /** Bulk replay (FR-004/016): enforce the ceiling BEFORE any work, then per-item outcomes. */
  async bulkReplay(actor: Principal, ids: readonly string[]): Promise<BulkOutcome[]> {
    await this.assertOperator(actor);
    BulkCeiling.assertWithinCeiling(ids.length, this.config.bulkMax);
    const results: BulkOutcome[] = [];
    for (const id of ids) {
      try {
        results.push(await this.replayOne(actor, id));
      } catch (e) {
        results.push({
          id,
          outcome: 'failed',
          reasonCode: e instanceof Error ? e.message.slice(0, 200) : 'error',
        });
      }
    }
    return results;
  }

  /** Mark a parked entry unresolvable / dismissed (FR-013): retained, leaves the active queue, audited. */
  async resolveUnresolvable(
    actor: Principal,
    id: string,
    resolution: ResolutionKind,
    reasonCode: string,
  ): Promise<{ id: string; resolution: ResolutionKind; reasonCode: string }> {
    await this.assertOperator(actor);
    await this.recordResolution(actor, 'outbox_event', id, resolution, reasonCode);
    return { id, resolution, reasonCode };
  }

  // ── P2: webhook re-send ──────────────────────────────────────────────────────────────────────────

  async listParkedDeliveries(
    actor: Principal,
    params: PageParams,
    opts: { endpointId?: string },
  ): Promise<Page<ParkedDelivery>> {
    await this.assertOperator(actor);
    return this.deliveries.list(actor.tenantId, params, opts);
  }

  /**
   * Re-send one parked delivery (FR-006/007). Resets the dead `WebhookDelivery` to pending with
   * `nextAttemptAt` offset by the per-destination pace; the existing `deliverDue` drains it carrying the
   * ORIGINAL stored payload + signature (never altered, SC-003).
   */
  async resend(actor: Principal, id: string): Promise<BulkOutcome> {
    await this.assertOperator(actor);
    return this.resendOne(actor, id, 0);
  }

  private async resendOne(actor: Principal, id: string, offsetMs: number): Promise<BulkOutcome> {
    const tenantId = actor.tenantId;
    const dead = await this.deliveries.findDeadById(tenantId, id);
    if (!dead) {
      return { id, outcome: 'refused', reasonCode: 'not_parked' };
    }
    const changed = await this.replayResend.resetDeadDelivery(tenantId, id, offsetMs);
    if (!changed) {
      return { id, outcome: 'refused', reasonCode: 'not_parked' };
    }
    await this.recordAudit(actor, 'recovery.resent', 'webhook_delivery', id, {
      endpointId: dead.endpointId,
    });
    return { id, outcome: 'resent' };
  }

  /**
   * Bulk re-send (FR-007/016): ceiling-guarded, paced PER DESTINATION at `RECOVERY_RESEND_RATE` so a
   * re-drive never floods a partner. The pace is applied as an increasing `nextAttemptAt` offset per
   * endpoint, so the existing drain spreads the deliveries without a busy-wait.
   */
  async bulkResend(actor: Principal, ids: readonly string[]): Promise<BulkOutcome[]> {
    await this.assertOperator(actor);
    BulkCeiling.assertWithinCeiling(ids.length, this.config.bulkMax);
    const intervalMs = ResendPace.intervalMs(this.config.resendRate);
    const perEndpointCount = new Map<string, number>();
    const results: BulkOutcome[] = [];
    for (const id of ids) {
      try {
        const dead = await this.deliveries.findDeadById(actor.tenantId, id);
        if (!dead) {
          results.push({ id, outcome: 'refused', reasonCode: 'not_parked' });
          continue;
        }
        const seen = perEndpointCount.get(dead.endpointId) ?? 0;
        perEndpointCount.set(dead.endpointId, seen + 1);
        results.push(await this.resendOne(actor, id, seen * intervalMs));
      } catch (e) {
        results.push({
          id,
          outcome: 'failed',
          reasonCode: e instanceof Error ? e.message.slice(0, 200) : 'error',
        });
      }
    }
    return results;
  }

  // ── P3: recoverable requests & legal holds ───────────────────────────────────────────────────────

  async listRequests(
    actor: Principal,
    params: PageParams,
    opts: { kind?: 'export' | 'erasure'; state?: string },
  ): Promise<Page<RecoverableRequest>> {
    await this.assertOperator(actor);
    return this.requests.list(actor.tenantId, params, opts);
  }

  /**
   * Retry a set-aside export/erasure request (FR-009). Only a `set_aside` request is retryable — a
   * `complete`/`held`/in-flight request is refused with 409. Resumes the idempotent 037 executor inline,
   * so it completes exactly once: no second copy, no partial re-erase (SC-004).
   */
  async retryRequest(
    actor: Principal,
    id: string,
  ): Promise<{ id: string; state: 'in_progress' | 'complete' | 'held' | 'set_aside' }> {
    await this.assertOperator(actor);
    const req = await this.requests.findById(actor.tenantId, id);
    if (!req) throw new RecoveryNotFoundError('Recovery request not found.');
    if (!isRetryableRequestState(req.status)) {
      throw new InvalidRecoveryStateError('Only a set-aside request can be retried.');
    }
    await this.requestRetry.retry(actor.tenantId, req.kind, id);
    await this.recordAudit(actor, 'recovery.request_retried', `${req.kind}_request`, id, {
      kind: req.kind,
    });
    // Re-read the mapped state after the idempotent resume.
    const after = await this.requests.findById(actor.tenantId, id);
    return { id, state: after ? mapRequestState(after.status) : 'set_aside' };
  }

  /**
   * Place a legal hold (FR-010). Gated to the operator authority here AND delegated to the 037
   * `LegalHoldService` (which is the single gate the erasure executor consults). The hold suspends any
   * erasure for the subject.
   */
  async placeHold(
    actor: Principal,
    subjectId: string,
    reasonCode: string,
  ): Promise<PlacedHoldView> {
    await this.assertOperator(actor);
    const view = await this.legalHolds.place(actor, subjectId, reasonCode);
    await this.recordAudit(actor, 'recovery.hold_placed', 'legal_hold', view.id, { subjectId });
    return view;
  }

  /** Release a legal hold (FR-010); any erasure it suspended resumes via 037's lift-resume path. */
  async releaseHold(actor: Principal, id: string): Promise<LiftedHoldView> {
    await this.assertOperator(actor);
    const view = await this.legalHolds.lift(actor, id);
    await this.recordAudit(actor, 'recovery.hold_released', 'legal_hold', id, {});
    return view;
  }

  async listHolds(
    actor: Principal,
    filter: { subjectId?: string; active?: boolean; page: number; pageSize: number },
  ): Promise<{ items: PlacedHoldView[]; total: number; page: number; pageSize: number }> {
    await this.assertOperator(actor);
    return this.legalHolds.list(actor, filter);
  }

  // ── Operator-grant administration (super_admin / org_owner via canManageMembers) ─────────────────

  /** Grant operator authority. NOT an operator action — gated to member-managers so it can bootstrap. */
  async grantOperator(
    actor: Principal,
    accountId: string,
  ): Promise<{ id: string; accountId: string }> {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new RecoveryForbiddenError('Granting operator authority requires member management.');
    }
    const live = await this.grants.findLiveGrant(actor.tenantId, accountId);
    if (live) {
      throw new InvalidRecoveryStateError('A live operator grant already exists for this account.');
    }
    const now = this.clock.now();
    const row = await this.grants.grant({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      accountId,
      grantedBy: actor.accountId,
      grantedAt: now,
    });
    await this.audit.record({
      action: 'recovery.operator_granted',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'operator_grant',
      resourceId: row.id,
      metadata: { accountId },
      occurredAt: now,
    });
    return { id: row.id, accountId };
  }

  async revokeOperator(actor: Principal, id: string): Promise<{ id: string; revoked: true }> {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new RecoveryForbiddenError('Revoking operator authority requires member management.');
    }
    const existing = await this.grants.findById(actor.tenantId, id);
    if (!existing || existing.revokedAt !== null) {
      throw new RecoveryNotFoundError('No live operator grant with that id.');
    }
    const now = this.clock.now();
    await this.grants.revoke(actor.tenantId, id, now);
    await this.audit.record({
      action: 'recovery.operator_revoked',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'operator_grant',
      resourceId: id,
      metadata: { accountId: existing.accountId },
      occurredAt: now,
    });
    return { id, revoked: true };
  }

  async listOperators(
    actor: Principal,
  ): Promise<{ items: { id: string; accountId: string; grantedAt: string }[] }> {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new RecoveryForbiddenError('Listing operators requires member management.');
    }
    const rows = await this.grants.listActive(actor.tenantId);
    return {
      items: rows.map((r) => ({
        id: r.id,
        accountId: r.accountId,
        grantedAt: r.grantedAt.toISOString(),
      })),
    };
  }

  // ── Shared helpers ────────────────────────────────────────────────────────────────────────────────

  private async recordResolution(
    actor: Principal,
    sourceKind: 'outbox_event' | 'webhook_delivery' | 'export_request' | 'erasure_request',
    sourceId: string,
    resolution: ResolutionKind,
    reasonCode: string,
  ): Promise<void> {
    const now = this.clock.now();
    await this.resolutions.record({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      sourceKind,
      sourceId,
      resolution,
      reasonCode,
      resolvedBy: actor.accountId,
      resolvedAt: now,
    });
    await this.recordAudit(actor, 'recovery.marked_unresolvable', sourceKind, sourceId, {
      resolution,
      reasonCode,
    });
  }

  /** Append-only attributed audit with ids/counts only — never PII, payload, or signature (FR-011). */
  private async recordAudit(
    actor: Principal,
    action: string,
    resource: string,
    resourceId: string,
    metadata: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.audit.record({
      action,
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource,
      resourceId,
      metadata,
      occurredAt: this.clock.now(),
    });
  }
}
