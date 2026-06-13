import { Inject, Injectable } from '@nestjs/common';
import type { BrandAsset, BrandingSettings, PrismaClient } from '@repo/database';
import {
  deriveAppliedTheme,
  type AppliedTheme,
  type BrandPalette,
  type StarterThemeKey,
} from '@repo/shared';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { DEFAULT_PALETTE, WHITE_LABEL_FEATURE_KEY } from './branding.constants.js';

/** The fully-resolved effective branding for an org (server-authoritative, FR-022). */
export interface EffectiveBranding {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly logoUrl: string | null;
  readonly palette: BrandPalette;
  readonly appliedTheme: AppliedTheme;
  readonly roomNamePattern: string | null;
  readonly emailBranding: Record<string, unknown>;
  readonly joinPageConfig: Record<string, unknown>;
  readonly starterTheme: string;
  readonly whiteLabel: boolean;
  readonly effectiveWhiteLabel: boolean;
  readonly version: number;
  readonly source: 'DEFAULT' | 'ORG';
}

/**
 * Feature 017 — the effective-branding resolver (US1/US4/US5). Computes the
 * accessibility-safe applied theme (via the shared engine) + the EFFECTIVE white-label
 * state (`stored.whiteLabel && isEntitled(...)`, recomputed on every resolve so a 015
 * downgrade takes effect immediately, US5-AS3) + the logo URL from a row-or-default.
 * Uses the GLOBAL prisma + explicit org filter so it is callable from the public
 * (un-@OrgScoped) resolve path and the seam adapters as well as the authenticated GET.
 */
@Injectable()
export class BrandingResolverService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /**
   * Read whether the org is entitled to white-label (research R3 / FR-015). This is a
   * faithful, read-only re-derivation of feature-015 EntitlementService's per-feature
   * answer for `branding.whiteLabel`, scoped to the single key — used HERE (not the full
   * EntitlementService) so the resolver + seam adapters stay a dependency-light leaf
   * (BillingModule imports NotificationsModule, so the notification-branding seam cannot
   * import BillingModule without a cycle). A parity test asserts it agrees with 015.
   */
  private async isWhiteLabelEntitled(organizationId: string): Promise<boolean> {
    const subscription = await this.prisma.subscription.findUnique({
      where: { organizationId },
      include: { plan: true },
    });
    if (subscription === null || subscription.plan === null) {
      // Even without a plan, an ENABLED add-on can grant the feature.
      return this.addOnGrantsWhiteLabel(organizationId, subscription !== null);
    }
    const paidActive = this.paidEntitlementsActive(
      subscription.status,
      subscription.pastDueSince,
    );
    if (!paidActive) {
      return this.addOnGrantsWhiteLabel(organizationId, true);
    }
    const planFeatures = this.featuresOf(subscription.plan.entitlements);
    if (planFeatures.has(WHITE_LABEL_FEATURE_KEY)) return true;
    return this.addOnGrantsWhiteLabel(organizationId, true);
  }

  /** ENABLED add-ons that grant branding.whiteLabel (add-ons grant regardless of plan). */
  private async addOnGrantsWhiteLabel(
    organizationId: string,
    paidActive: boolean,
  ): Promise<boolean> {
    if (!paidActive) return false;
    const enabled = await this.prisma.subscriptionAddOn.findMany({
      where: { organizationId, status: 'ENABLED' },
      include: { addOn: true },
    });
    return enabled.some((link) =>
      this.featuresOf(link.addOn.entitlements).has(WHITE_LABEL_FEATURE_KEY),
    );
  }

  /** The status policy (mirrors 015): TRIALING/ACTIVE → paid; PAST_DUE within grace → paid. */
  private paidEntitlementsActive(status: string, pastDueSince: Date | null): boolean {
    if (status === 'TRIALING' || status === 'ACTIVE') return true;
    if (status === 'PAST_DUE') {
      if (pastDueSince === null) return true;
      const graceMs = this.env.pastDueGraceDays * 86_400_000;
      return Date.now() <= pastDueSince.getTime() + graceMs;
    }
    return false; // LAPSED / CANCELLED
  }

  /** Coerce an entitlements JSON blob into its feature-key set (safe default empty). */
  private featuresOf(raw: unknown): ReadonlySet<string> {
    if (raw === null || typeof raw !== 'object') return new Set();
    const features = (raw as Record<string, unknown>)['features'];
    if (!Array.isArray(features)) return new Set();
    return new Set(features.filter((f): f is string => typeof f === 'string'));
  }

  /** Resolve the effective branding for an org from the global client (org-filtered). */
  async resolve(organizationId: string): Promise<EffectiveBranding> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });
    const row = await this.prisma.brandingSettings.findUnique({
      where: { organizationId },
      include: { logo: true },
    });
    return this.build(organizationId, org?.name ?? '', row);
  }

  /** Build the effective branding from a (possibly null) row — the single source. */
  async build(
    organizationId: string,
    organizationName: string,
    row: (BrandingSettings & { logo?: BrandAsset | null }) | null,
  ): Promise<EffectiveBranding> {
    const palette = this.paletteOf(row);
    const starter = (row?.starterTheme ?? 'NONE') as StarterThemeKey;
    const appliedTheme = deriveAppliedTheme(palette, starter);

    const storedWhiteLabel = row?.whiteLabel ?? false;
    const effectiveWhiteLabel =
      storedWhiteLabel && (await this.isWhiteLabelEntitled(organizationId));

    const logoUrl =
      row?.logoAssetId !== undefined && row?.logoAssetId !== null
        ? `/branding/assets/${row.logoAssetId}`
        : null;

    return {
      organizationId,
      organizationName,
      logoUrl,
      palette,
      appliedTheme,
      roomNamePattern: row?.roomNamePattern ?? null,
      emailBranding: this.objOf(row?.emailBranding),
      joinPageConfig: this.objOf(row?.joinPageConfig),
      starterTheme: row?.starterTheme ?? 'NONE',
      whiteLabel: storedWhiteLabel,
      effectiveWhiteLabel,
      version: row?.version ?? 0,
      source: row === null ? 'DEFAULT' : 'ORG',
    };
  }

  /** Resolve the room-name label for a meeting given the org pattern (R11). */
  resolveRoomNameLabel(
    pattern: string | null,
    tokens: { orgName: string; meetingTitle: string; hostName?: string; date?: string },
  ): string {
    if (pattern === null || pattern.trim().length === 0) return tokens.meetingTitle;
    return pattern
      .replace(/\{\{orgName\}\}/g, tokens.orgName)
      .replace(/\{\{meetingTitle\}\}/g, tokens.meetingTitle)
      .replace(/\{\{hostName\}\}/g, tokens.hostName ?? '')
      .replace(/\{\{date\}\}/g, tokens.date ?? '');
  }

  private paletteOf(row: BrandingSettings | null): BrandPalette {
    if (row === null) return DEFAULT_PALETTE;
    const raw = row.palette;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return DEFAULT_PALETTE;
    }
    const obj = raw as Record<string, unknown>;
    const primary =
      typeof obj['primary'] === 'string' ? obj['primary'] : DEFAULT_PALETTE.primary;
    return {
      primary,
      ...(typeof obj['accent'] === 'string' ? { accent: obj['accent'] } : {}),
      ...(typeof obj['surface'] === 'string' ? { surface: obj['surface'] } : {}),
    };
  }

  private objOf(raw: unknown): Record<string, unknown> {
    if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
      return {};
    }
    return raw as Record<string, unknown>;
  }
}
