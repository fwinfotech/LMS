import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError, ValidationFailedError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { ConsentService } from '../../consent/application/consent.service';
import { GuardianLinkStateError, GuardianVerificationFailedError } from '../domain/errors';
import type {
  GuardianChallengeRepository,
  GuardianChallengeSender,
  GuardianLinkRepository,
  MinorDirectoryPort,
} from '../domain/ports';
import { generateChallengeToken, hashChallengeToken } from '../domain/token';
import {
  GUARDIAN_CHALLENGE_REPOSITORY,
  GUARDIAN_CHALLENGE_SENDER,
  GUARDIAN_LINK_REPOSITORY,
  MINOR_DIRECTORY,
} from '../minor-guardian.tokens';
import type {
  ConfirmLinkResult,
  GuardianWardView,
  RequestLinkResult,
  RevokeLinkResult,
  WardConsentStatus,
} from './dto';
import { MinorPolicyReader } from './minor-policy.reader';
import { MinorStatusService } from './minor-status.service';

const RELATIONSHIPS = new Set(['parent', 'guardian', 'other']);
const CHALLENGE_TTL_MS = 15 * 60 * 1000;
/** Purposes whose guardian-consent state is surfaced in the ward view. */
const WARD_VIEW_PURPOSES = ['account_essentials', 'contact_details', 'third_party_sharing'];

/** Guardian linkage lifecycle (FR-003/007/009). Issues + confirms the verified-contact challenge. */
@Injectable()
export class GuardianLinkService {
  constructor(
    @Inject(GUARDIAN_LINK_REPOSITORY) private readonly links: GuardianLinkRepository,
    @Inject(GUARDIAN_CHALLENGE_REPOSITORY) private readonly challenges: GuardianChallengeRepository,
    @Inject(GUARDIAN_CHALLENGE_SENDER) private readonly sender: GuardianChallengeSender,
    @Inject(MINOR_DIRECTORY) private readonly directory: MinorDirectoryPort,
    private readonly minorStatus: MinorStatusService,
    private readonly policy: MinorPolicyReader,
    private readonly consent: ConsentService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  /** A guardian requests to link a minor; creates a pending link and issues a contact challenge. */
  async requestLink(
    principal: Principal,
    minorAccountId: string,
    relationship: string,
  ): Promise<RequestLinkResult> {
    const tenantId = principal.tenantId;
    const guardianAccountId = principal.accountId;
    if (!RELATIONSHIPS.has(relationship)) {
      throw new ValidationFailedError('Unknown relationship', [
        { field: 'relationship', message: 'expected parent|guardian|other' },
      ]);
    }
    if (minorAccountId === guardianAccountId) {
      throw new ValidationFailedError('Cannot link yourself as your own guardian', [
        { field: 'minorAccountId', message: 'self_link' },
      ]);
    }
    // The target must exist in this org (tenant isolation — never leak a foreign account's existence).
    const identity = await this.directory.findIdentity(tenantId, minorAccountId);
    if (!identity) throw new NotFoundError('Minor account not found');
    if (!(await this.minorStatus.isMinorAccount(tenantId, minorAccountId))) {
      throw new ValidationFailedError('Target account is not a minor', [
        { field: 'minorAccountId', message: 'not_a_minor' },
      ]);
    }

    const existing = await this.links.findLive(tenantId, guardianAccountId, minorAccountId);
    if (existing?.status === 'active') {
      throw new GuardianLinkStateError('An active link already exists for this ward');
    }

    const linkId = existing?.id ?? this.ids.uuid();
    if (!existing) {
      await this.links.create({
        id: linkId,
        tenantId,
        guardianAccountId,
        minorAccountId,
        relationship,
      });
    }
    await this.issueChallenge(tenantId, guardianAccountId, minorAccountId, null);

    await this.audit.record({
      action: 'guardian.linked',
      tenantId,
      actorId: guardianAccountId,
      resource: 'guardian_link',
      resourceId: linkId,
      occurredAt: this.clock.now(),
    });
    return { linkId, status: 'pending', challengeIssued: true };
  }

  /** Confirms the verified-contact challenge, activating the link (FR-009). */
  async confirmLink(
    principal: Principal,
    linkId: string,
    token: string,
  ): Promise<ConfirmLinkResult> {
    const tenantId = principal.tenantId;
    const link = await this.links.findById(tenantId, linkId);
    if (!link || link.guardianAccountId !== principal.accountId) {
      throw new NotFoundError('Guardian link not found');
    }
    if (link.status !== 'pending') {
      throw new GuardianLinkStateError(`Link is already ${link.status}`);
    }
    const now = this.clock.now();
    const challenge = await this.challenges.findOpenByToken(
      tenantId,
      link.guardianAccountId,
      link.minorAccountId,
      null,
      hashChallengeToken(token),
      now,
    );
    if (!challenge) throw new GuardianVerificationFailedError();
    await this.challenges.markUsed(tenantId, challenge.id, now);
    await this.links.activate(tenantId, linkId, challenge.assuranceLevel, now);
    return { linkId, status: 'active', verifiedVia: challenge.assuranceLevel };
  }

  async revokeLink(principal: Principal, linkId: string): Promise<RevokeLinkResult> {
    const tenantId = principal.tenantId;
    const link = await this.links.findById(tenantId, linkId);
    if (!link || link.guardianAccountId !== principal.accountId) {
      throw new NotFoundError('Guardian link not found');
    }
    if (link.status === 'revoked') throw new GuardianLinkStateError('Link is already revoked');
    const now = this.clock.now();
    await this.links.revoke(tenantId, linkId, now);
    await this.audit.record({
      action: 'guardian.link_revoked',
      tenantId,
      actorId: principal.accountId,
      resource: 'guardian_link',
      resourceId: linkId,
      occurredAt: now,
    });
    return { linkId, status: 'revoked' };
  }

  /** Only the caller's actively-linked wards (FR-011, SC-005). */
  async listMyWards(principal: Principal): Promise<GuardianWardView[]> {
    const tenantId = principal.tenantId;
    const active = await this.links.listActiveByGuardian(tenantId, principal.accountId);
    return Promise.all(
      active.map(async (link): Promise<GuardianWardView> => {
        const identity = await this.directory.findIdentity(tenantId, link.minorAccountId);
        const consents = await this.wardConsents(tenantId, link.minorAccountId);
        return {
          minorAccountId: link.minorAccountId,
          displayName: identity?.displayName ?? null,
          linkStatus: link.status,
          verifiedAt: link.verifiedAt?.toISOString() ?? null,
          relationship: link.relationship,
          consents,
        };
      }),
    );
  }

  /** Issues a one-time verified-contact challenge for (guardian, minor, purpose) and delivers it. */
  async issueChallenge(
    tenantId: string,
    guardianAccountId: string,
    minorAccountId: string,
    purpose: string | null,
  ): Promise<void> {
    const raw = generateChallengeToken();
    // Issue at the TENANT'S configured floor (>= verified_contact), not the platform constant — a tenant
    // requiring identity_check gets a challenge at that tier, so a verified_contact-only grant is refused.
    const assuranceLevel = await this.policy.assuranceFloor(tenantId);
    await this.challenges.create({
      id: this.ids.uuid(),
      tenantId,
      guardianAccountId,
      minorAccountId,
      purpose,
      assuranceLevel,
      tokenHash: hashChallengeToken(raw),
      expiresAt: new Date(this.clock.now().getTime() + CHALLENGE_TTL_MS),
    });
    await this.sender.send(tenantId, { guardianAccountId, minorAccountId, purpose, token: raw });
  }

  private async wardConsents(
    tenantId: string,
    minorAccountId: string,
  ): Promise<WardConsentStatus[]> {
    const mine = await this.consent.listMine(tenantId, minorAccountId);
    return WARD_VIEW_PURPOSES.map((purpose) => {
      const s = mine.status.find((x) => x.purpose === purpose);
      return { purpose, granted: s?.granted ?? false, since: s?.since ?? null };
    });
  }
}
