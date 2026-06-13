import { Injectable } from '@nestjs/common';

/**
 * T021 — the brandable notification shell seam (build-order forward dep on 017
 * white-label). Notifications render into a brandable shell; the safe-default
 * adapter returns the plain VideoMeet shell (org name only). 017 will repoint the
 * binding later; the interface is unchanged.
 */
export interface BrandingQuery {
  readonly organizationId: string;
  readonly organizationName: string;
}

export interface NotificationBranding {
  /** The org name shown in the shell (plain default = the org's name). */
  readonly organizationName: string;
  // Feature 017 (R13) — additive optional brand fields. 016's default adapter and
  // existing render path stay valid (all optional); the OrgBrandingNotificationAdapter
  // (BrandingModule) fills them from BrandingSettings + applied theme + effective WL.
  /** The public logo URL (the asset-serve route), or undefined = no logo. */
  readonly logoUrl?: string;
  /** The applied brand primary token (AA-safe). */
  readonly primaryColor?: string;
  /** The applied on-primary text token (AA-safe). */
  readonly onPrimaryColor?: string;
  /** A brand footer line for the email shell. */
  readonly footerText?: string;
  /** The effective white-label state (stored && entitled) — removes default marks where true. */
  readonly whiteLabel?: boolean;
}

export interface NotificationBrandingPort {
  resolve(query: BrandingQuery): Promise<NotificationBranding>;
}

export const NOTIFICATION_BRANDING_PORT = Symbol('NOTIFICATION_BRANDING_PORT');

/** Safe default: plain shell — org name only, no logo/colours (017 repoints later). */
@Injectable()
export class DefaultNotificationBrandingAdapter
  implements NotificationBrandingPort
{
  async resolve(query: BrandingQuery): Promise<NotificationBranding> {
    return { organizationName: query.organizationName };
  }
}
