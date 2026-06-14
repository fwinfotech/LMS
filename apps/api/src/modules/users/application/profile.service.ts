import { Inject, Injectable } from '@nestjs/common';
import { ConsentRequiredError } from '@repo/shared-kernel';

import type { Principal } from '../../auth/application/policy.service';
import { ConsentService } from '../../consent/application/consent.service';
import { CRYPTO_SHRED } from '../../consent/consent.tokens';
import type { CryptoShredPort } from '../../consent/domain/ports';
import { ProfileNotFoundError } from '../domain/errors';
import type { MemberQueryRepository, UserProfileRepository } from '../domain/ports';
import {
  assertAvatarUrl,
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

const toView = (p: ProfileSnapshot): ProfileView => ({
  displayName: p.displayName,
  avatarUrl: p.avatarUrl,
  phone: p.phone,
  locale: p.locale,
  timezone: p.timezone,
  notifications: p.notifications,
});

export interface ProfilePatch {
  displayName?: string;
  avatarUrl?: string | null;
  phone?: string | null;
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
    const next = { ...(await this.loadOrDefault(principal)) };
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
    return this.persist(principal, next);
  }

  async updateMyPreferences(principal: Principal, patch: PreferencesPatch): Promise<ProfileView> {
    await this.assertNotErased(principal);
    const next = { ...(await this.loadOrDefault(principal)) };
    if (patch.locale !== undefined) next.locale = assertLocale(patch.locale);
    if (patch.timezone !== undefined) next.timezone = assertTimezone(patch.timezone);
    if (patch.notifications) next.notifications = { ...next.notifications, ...patch.notifications };
    return this.persist(principal, next);
  }

  /** Persist a profile, dropping a stored phone if contact consent is no longer held (FR-003). */
  private async persist(principal: Principal, next: ProfileSnapshot): Promise<ProfileView> {
    if (next.phone !== null && !(await this.contactConsent(principal))) next.phone = null;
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
      locale: 'en',
      timezone: 'Asia/Kolkata',
      notifications: { email: true, push: true, inApp: true },
    };
  }
}
