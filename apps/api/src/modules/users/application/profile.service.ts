import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';
import { ConsentRequiredError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { ConsentService } from '../../consent/application/consent.service';
import { CRYPTO_SHRED } from '../../consent/consent.tokens';
import type { CryptoShredPort } from '../../consent/domain/ports';
import { ProfileNotFoundError } from '../domain/errors';
import type { MemberQueryRepository, UserProfileRepository } from '../domain/ports';
import {
  assertAvatarUrl,
  assertDateOfBirth,
  assertDisplayName,
  assertLocale,
  assertPhone,
  assertTimezone,
  type NotificationPrefs,
  type ProfileSnapshot,
} from '../domain/profile';
import { MEMBER_QUERY_REPOSITORY, USER_PROFILE_REPOSITORY } from '../users.tokens';
import type { ProfileView } from './dto';

/** The purpose whose consent gates storing contact PII like a phone number (FR-003). */
const CONTACT_PURPOSE = 'contact_details';
/** The purpose whose consent gates storing date of birth (036, mirrors the contact_details gate). */
const DOB_PURPOSE = 'date_of_birth';

const toDateString = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

const toView = (p: ProfileSnapshot): ProfileView => ({
  displayName: p.displayName,
  avatarUrl: p.avatarUrl,
  phone: p.phone,
  dateOfBirth: toDateString(p.dateOfBirth),
  locale: p.locale,
  timezone: p.timezone,
  notifications: p.notifications,
});

export interface ProfilePatch {
  displayName?: string;
  avatarUrl?: string | null;
  phone?: string | null;
  dateOfBirth?: string | null;
}

export interface PreferencesPatch {
  locale?: string;
  timezone?: string;
  notifications?: Partial<NotificationPrefs>;
}

/** Member self-service profile + preferences (FR-001/002/004). PII writes pass the 009 consent gate. */
@Injectable()
export class ProfileService {
  constructor(
    @Inject(USER_PROFILE_REPOSITORY) private readonly profiles: UserProfileRepository,
    @Inject(MEMBER_QUERY_REPOSITORY) private readonly members: MemberQueryRepository,
    private readonly consent: ConsentService,
    @Inject(CRYPTO_SHRED) private readonly shred: CryptoShredPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async getMyProfile(principal: Principal): Promise<ProfileView> {
    await this.assertNotErased(principal);
    const existing = await this.profiles.findByAccountId(principal.tenantId, principal.accountId);
    if (existing) return toView(existing);
    const created = await this.defaultProfile(principal);
    await this.profiles.upsert(created);
    return toView(created);
  }

  async updateMyProfile(principal: Principal, patch: ProfilePatch): Promise<ProfileView> {
    await this.assertNotErased(principal);
    const before = await this.loadOrDefault(principal);
    const next = { ...before };
    if (patch.displayName !== undefined) next.displayName = assertDisplayName(patch.displayName);
    if (patch.avatarUrl !== undefined) {
      next.avatarUrl = patch.avatarUrl === null ? null : assertAvatarUrl(patch.avatarUrl);
    }
    if (patch.phone !== undefined) {
      if (patch.phone === null) {
        next.phone = null;
      } else {
        if (!(await this.contactConsent(principal))) {
          throw new ConsentRequiredError(`Consent required for "${CONTACT_PURPOSE}"`, [
            { field: 'phone', message: CONTACT_PURPOSE },
          ]);
        }
        next.phone = assertPhone(patch.phone);
      }
    }
    let dobChanged = false;
    if (patch.dateOfBirth !== undefined) {
      if (patch.dateOfBirth === null) {
        next.dateOfBirth = null;
        dobChanged = before.dateOfBirth !== null;
      } else {
        // DOB is gated by the date_of_birth consent purpose exactly as phone is by contact_details.
        if (!(await this.consent.isGranted(principal.tenantId, principal.accountId, DOB_PURPOSE))) {
          throw new ConsentRequiredError(`Consent required for "${DOB_PURPOSE}"`, [
            { field: 'dateOfBirth', message: DOB_PURPOSE },
          ]);
        }
        next.dateOfBirth = assertDateOfBirth(patch.dateOfBirth, this.clock.now());
        dobChanged = before.dateOfBirth === null;
      }
    }
    const view = await this.persist(principal, next);
    if (dobChanged) {
      // Audit carries refs only — never the DOB value itself (FR-012, no PII in audit).
      await this.audit.record({
        action: before.dateOfBirth === null ? 'minor.dob_recorded' : 'minor.dob_changed',
        tenantId: principal.tenantId,
        actorId: principal.accountId,
        resource: 'user_profile',
        resourceId: principal.accountId,
        occurredAt: this.clock.now(),
      });
    }
    return view;
  }

  async updateMyPreferences(principal: Principal, patch: PreferencesPatch): Promise<ProfileView> {
    await this.assertNotErased(principal);
    const next = { ...(await this.loadOrDefault(principal)) };
    if (patch.locale !== undefined) next.locale = assertLocale(patch.locale);
    if (patch.timezone !== undefined) next.timezone = assertTimezone(patch.timezone);
    if (patch.notifications) next.notifications = { ...next.notifications, ...patch.notifications };
    return this.persist(principal, next);
  }

  /** Persist a profile, dropping a stored phone/DOB if its consent is no longer held (FR-003/036). */
  private async persist(principal: Principal, next: ProfileSnapshot): Promise<ProfileView> {
    if (next.phone !== null && !(await this.contactConsent(principal))) next.phone = null;
    if (
      next.dateOfBirth !== null &&
      !(await this.consent.isGranted(principal.tenantId, principal.accountId, DOB_PURPOSE))
    ) {
      next.dateOfBirth = null;
    }
    await this.profiles.upsert(next);
    return toView(next);
  }

  private contactConsent(principal: Principal): Promise<boolean> {
    return this.consent.isGranted(principal.tenantId, principal.accountId, CONTACT_PURPOSE);
  }

  private async assertNotErased(principal: Principal): Promise<void> {
    if (await this.shred.isErased(principal.tenantId, principal.accountId)) {
      throw new ProfileNotFoundError();
    }
  }

  private async loadOrDefault(principal: Principal): Promise<ProfileSnapshot> {
    return (
      (await this.profiles.findByAccountId(principal.tenantId, principal.accountId)) ??
      (await this.defaultProfile(principal))
    );
  }

  private async defaultProfile(principal: Principal): Promise<ProfileSnapshot> {
    const member = await this.members.findByAccountId(principal.tenantId, principal.accountId);
    return {
      accountId: principal.accountId,
      tenantId: principal.tenantId,
      displayName: member?.email ?? '',
      avatarUrl: null,
      phone: null,
      dateOfBirth: null,
      locale: 'en',
      timezone: 'Asia/Kolkata',
      notifications: { email: true, push: true, inApp: true },
    };
  }
}
