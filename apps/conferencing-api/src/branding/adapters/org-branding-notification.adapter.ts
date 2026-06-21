import { Injectable } from '@nestjs/common';

import type {
  BrandingQuery,
  NotificationBranding,
  NotificationBrandingPort,
} from '../../notifications/ports/notification-branding.port.js';
import { BrandingResolverService } from '../branding-resolver.service.js';

/**
 * Feature 017 (T046, R13) — the real notification-branding adapter that fills 016's
 * NOTIFICATION_BRANDING_PORT seam. Resolves the org's BrandingSettings + applied theme
 * + effective white-label and returns the brand fields for the email shell. Safe default
 * (org name only) when no branding is configured. BrandingModule rebinds the port to this
 * via useExisting (T048); 016 still owns delivery (NO-LIVE-SEND).
 */
@Injectable()
export class OrgBrandingNotificationAdapter implements NotificationBrandingPort {
  constructor(private readonly resolver: BrandingResolverService) {}

  async resolve(query: BrandingQuery): Promise<NotificationBranding> {
    const eff = await this.resolver.resolve(query.organizationId);
    const footerText =
      typeof eff.emailBranding['footerText'] === 'string'
        ? eff.emailBranding['footerText']
        : undefined;
    const brandName =
      typeof eff.emailBranding['brandName'] === 'string' && eff.emailBranding['brandName'] !== ''
        ? eff.emailBranding['brandName']
        : query.organizationName;
    return {
      organizationName: brandName,
      ...(eff.logoUrl !== null ? { logoUrl: eff.logoUrl } : {}),
      primaryColor: eff.appliedTheme.tokens.primary,
      onPrimaryColor: eff.appliedTheme.tokens.onPrimary,
      ...(footerText !== undefined ? { footerText } : {}),
      whiteLabel: eff.effectiveWhiteLabel,
    };
  }
}
