import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { ERASURE_REPOSITORY } from '../../consent/consent.tokens';
import type { ErasureRepository } from '../../consent/domain/ports';
import {
  isActive,
  LegalHoldForbiddenError,
  LegalHoldNotActiveError,
  LegalHoldNotFoundError,
  type LegalHoldPort,
  type LegalHoldRow,
  type PagedHolds,
} from '../domain/legal-hold';
import { LEGAL_HOLD_PORT } from '../legal-hold.tokens';

export interface PlacedHoldView {
  readonly id: string;
  readonly subjectId: string;
  readonly reason: string;
  readonly placedAt: string;
  readonly active: boolean;
}

export interface LiftedHoldView extends PlacedHoldView {
  readonly liftedAt: string | null;
  readonly liftedById: string | null;
  readonly resumedErasureId?: string;
}

const toView = (r: LegalHoldRow): PlacedHoldView => ({
  id: r.id,
  subjectId: r.subjectId,
  reason: r.reason,
  placedAt: r.placedAt.toISOString(),
  active: isActive(r),
});

/**
 * Legal-hold use cases (037, FR-010/011/016). Only an org-scoped compliance/legal authority (008:
 * `org_admin`+ in the org, or `super_admin`) may place or lift a hold. Lifting an active hold resumes any
 * `held` erasure for the subject without a new request. Clock + IdGenerator injected; audit redacted.
 */
@Injectable()
export class LegalHoldService {
  constructor(
    @Inject(LEGAL_HOLD_PORT) private readonly holds: LegalHoldPort,
    @Inject(ERASURE_REPOSITORY) private readonly erasures: ErasureRepository,
    private readonly policy: PolicyService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async place(actor: Principal, subjectId: string, reason: string): Promise<PlacedHoldView> {
    this.assertAuthority(actor);
    const id = this.ids.uuid();
    const placedAt = this.clock.now();
    // place() trips the partial-unique active-hold index → LegalHoldAlreadyActiveError on a second hold.
    const row = await this.holds.place({
      id,
      tenantId: actor.tenantId,
      subjectId,
      reason,
      placedById: actor.accountId,
      placedAt,
    });
    await this.audit.record({
      action: 'legal_hold.placed',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'legal_hold',
      resourceId: id,
      occurredAt: placedAt,
    });
    return toView(row);
  }

  async lift(actor: Principal, id: string): Promise<LiftedHoldView> {
    this.assertAuthority(actor);
    const existing = await this.holds.findById(actor.tenantId, id);
    if (!existing) throw new LegalHoldNotFoundError();
    if (!isActive(existing)) throw new LegalHoldNotActiveError();

    const now = this.clock.now();
    const lifted = await this.holds.lift(actor.tenantId, id, actor.accountId, now);
    await this.audit.record({
      action: 'legal_hold.lifted',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'legal_hold',
      resourceId: id,
      occurredAt: now,
    });

    // Resume any erasure this hold was suspending (FR-011) — only if no OTHER active hold remains.
    let resumedErasureId: string | undefined;
    const stillHeld = await this.holds.findActiveForSubject(actor.tenantId, lifted.subjectId);
    if (!stillHeld) {
      const heldErasure = await this.erasures.findHeldForSubject(actor.tenantId, lifted.subjectId);
      if (heldErasure) {
        await this.erasures.resume(actor.tenantId, heldErasure.id);
        resumedErasureId = heldErasure.id;
      }
    }

    return {
      ...toView(lifted),
      liftedAt: lifted.liftedAt?.toISOString() ?? null,
      liftedById: lifted.liftedById,
      ...(resumedErasureId !== undefined ? { resumedErasureId } : {}),
    };
  }

  async list(
    actor: Principal,
    filter: { subjectId?: string; active?: boolean; page: number; pageSize: number },
  ): Promise<{ items: PlacedHoldView[]; total: number; page: number; pageSize: number }> {
    this.assertAuthority(actor);
    const paged: PagedHolds = await this.holds.list(actor.tenantId, filter);
    return {
      items: paged.items.map(toView),
      total: paged.total,
      page: paged.page,
      pageSize: paged.pageSize,
    };
  }

  /** Org-scoped compliance/legal authority (008): super_admin anywhere, org_admin+ within the org. */
  private assertAuthority(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new LegalHoldForbiddenError();
    }
  }
}
