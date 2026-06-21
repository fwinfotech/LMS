import { randomUUID } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { BrandingSettings, Prisma, PrismaClient } from '@repo/conferencing-db';
import {
  type AppliedTheme,
  type BrandPalette,
  correlationId as newCorrelationId,
  deriveAppliedTheme,
  starterThemeFor,
  type StarterThemeKey,
} from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { EntitlementService } from '../billing/entitlement.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  BRAND_ASSET_STORAGE_PORT,
  brandAssetKey,
  type BrandAssetStoragePort,
} from './brand-asset-storage.port.js';
import {
  ALLOWED_BRAND_ASSET_CONTENT_TYPES,
  DEFAULT_PALETTE,
  WHITE_LABEL_FEATURE_KEY,
} from './branding.constants.js';
import { BrandingEvents } from './branding-events.js';
import {
  type BrandStarterThemeValue,
  type LogoUploadResultDto,
  ROOM_NAME_TOKENS,
  type UpdateBrandingDto,
} from './dto/branding.dto.js';
import { sanitizeSvg } from './svg-sanitize.js';

// Re-export the constants for existing importers (resolver/controller/adapters).
export { DEFAULT_PALETTE, WHITE_LABEL_FEATURE_KEY } from './branding.constants.js';

/** A structured view of the resolved branding (used by the resolver + adapters). */
export interface ResolvedBrandingRow {
  readonly row: BrandingSettings | null;
  readonly palette: BrandPalette;
  readonly appliedTheme: AppliedTheme;
}

/**
 * Feature 017 — the branding read/upsert service (US1/US2/US5). `get()` returns the saved
 * row or the safe DEFAULT (FR-017). `upsert()` validates the palette via the engine
 * (rejecting BRANDING_PALETTE_UNSAFE when no AA derivation exists), validates the
 * room-name pattern (BRANDING_PATTERN_INVALID), gates white-label via 015
 * (BRANDING_NOT_ENTITLED), bumps `version`, and emits the audit event(s) IN THE SAME
 * TRANSACTION through AuditRecorder (a failed audit rolls back the write — no unaudited
 * path, FR-018). The logo-upload path validates type/size, sanitizes SVG, stores bytes
 * via the port, and records the BrandAsset row + the in-tx audit.
 */
@Injectable()
export class BrandingService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly entitlements: EntitlementService,
    @Inject(BRAND_ASSET_STORAGE_PORT)
    private readonly storage: BrandAssetStoragePort,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Read the org's branding row (or null) through the tenant client. */
  async getRow(): Promise<BrandingSettings | null> {
    return this.tenantPrisma.tenant.brandingSettings.findUnique({
      where: { organizationId: this.tenantPrisma.organizationId },
    });
  }

  /** Validate + derive the applied theme for a candidate palette (used by GET/preview). */
  deriveTheme(palette: BrandPalette, starter?: StarterThemeKey): AppliedTheme {
    return deriveAppliedTheme(palette, starter);
  }

  /** Coerce a stored Json palette into a typed BrandPalette (safe default on garbage). */
  paletteOf(row: BrandingSettings | null): BrandPalette {
    if (row === null) return DEFAULT_PALETTE;
    const raw = row.palette;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return DEFAULT_PALETTE;
    }
    const obj = raw as Record<string, unknown>;
    const primary = typeof obj['primary'] === 'string' ? obj['primary'] : DEFAULT_PALETTE.primary;
    const palette: BrandPalette = {
      primary,
      ...(typeof obj['accent'] === 'string' ? { accent: obj['accent'] } : {}),
      ...(typeof obj['surface'] === 'string' ? { surface: obj['surface'] } : {}),
    };
    return palette;
  }

  /**
   * PUT — upsert + audit in one transaction. Validates palette (AA), room-name pattern,
   * white-label entitlement (US5); base fields always save even when white-label is gated.
   */
  async upsert(dto: UpdateBrandingDto, actorAccountId: string): Promise<BrandingSettings> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = newCorrelationId();

    // 1) Resolve the candidate palette: a starter adoption seeds it; an explicit palette
    //    overrides; otherwise the existing/default palette is kept.
    const existing = await this.getRow();
    const starterChange =
      dto.starterTheme !== undefined && dto.starterTheme !== existing?.starterTheme;

    let candidatePalette: BrandPalette;
    if (dto.palette !== undefined) {
      candidatePalette = {
        primary: dto.palette.primary,
        ...(dto.palette.accent !== undefined ? { accent: dto.palette.accent } : {}),
        ...(dto.palette.surface !== undefined ? { surface: dto.palette.surface } : {}),
      };
    } else if (dto.starterTheme !== undefined && dto.starterTheme !== 'NONE') {
      const starter = starterThemeFor(dto.starterTheme as StarterThemeKey);
      candidatePalette = starter?.palette ?? this.paletteOf(existing);
    } else {
      candidatePalette = this.paletteOf(existing);
    }

    // 2) Validate accessibility — reject a palette with no AA derivation (FR-005).
    const applied = this.deriveTheme(
      candidatePalette,
      (dto.starterTheme ?? existing?.starterTheme ?? 'NONE') as StarterThemeKey,
    );
    if (!applied.safe) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BRANDING_PALETTE_UNSAFE',
        'The chosen palette has no accessible (WCAG 2.2 AA) derivation',
        { details: { unsafeToken: applied.unsafeToken } },
      );
    }

    // 3) Validate the room-name pattern (bounded {{token}} set, R11).
    if (dto.roomNamePattern !== undefined && dto.roomNamePattern !== null) {
      this.assertValidPattern(dto.roomNamePattern);
    }

    // 4) Resolve a logo asset reference, if supplied — must be owned by this org.
    if (dto.logoAssetId !== undefined && dto.logoAssetId !== null) {
      const asset = await this.tenantPrisma.tenant.brandAsset.findUnique({
        where: { id: dto.logoAssetId },
      });
      if (asset === null) {
        throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Logo asset not found');
      }
    }

    // 5) White-label entitlement gate (US5). Enabling white-label requires the 015
    //    entitlement; if not entitled, reject 403 — but the rest of the body still saves.
    let whiteLabelToPersist = existing?.whiteLabel ?? false;
    let whiteLabelDenied = false;
    if (dto.whiteLabel !== undefined) {
      if (dto.whiteLabel === true) {
        const entitled = await this.entitlements.isEntitled(orgId, WHITE_LABEL_FEATURE_KEY);
        if (!entitled) {
          whiteLabelDenied = true;
        } else {
          whiteLabelToPersist = true;
        }
      } else {
        whiteLabelToPersist = false;
      }
    }

    const paletteJson = candidatePalette as unknown as Prisma.InputJsonValue;
    const emailBrandingJson = (dto.emailBranding ??
      (existing?.emailBranding as Prisma.InputJsonValue | undefined) ??
      {}) as Prisma.InputJsonValue;
    const joinPageConfigJson = (dto.joinPageConfig ??
      (existing?.joinPageConfig as Prisma.InputJsonValue | undefined) ??
      {}) as Prisma.InputJsonValue;

    const saved = await this.prisma.$transaction(async (tx) => {
      const data = {
        ...(dto.logoAssetId !== undefined ? { logoAssetId: dto.logoAssetId } : {}),
        palette: paletteJson,
        ...(dto.roomNamePattern !== undefined ? { roomNamePattern: dto.roomNamePattern } : {}),
        emailBranding: emailBrandingJson,
        joinPageConfig: joinPageConfigJson,
        ...(dto.starterTheme !== undefined
          ? { starterTheme: dto.starterTheme as BrandStarterThemeValue }
          : {}),
        whiteLabel: whiteLabelToPersist,
        updatedByAccountId: actorAccountId,
      };

      const row = await tx.brandingSettings.upsert({
        where: { organizationId: orgId },
        create: {
          organizationId: orgId,
          palette: paletteJson,
          emailBranding: emailBrandingJson,
          joinPageConfig: joinPageConfigJson,
          roomNamePattern: dto.roomNamePattern ?? null,
          logoAssetId: dto.logoAssetId ?? null,
          starterTheme: (dto.starterTheme ?? 'NONE') as BrandStarterThemeValue,
          whiteLabel: whiteLabelToPersist,
          updatedByAccountId: actorAccountId,
        },
        update: { ...data, version: { increment: 1 } },
      });

      const { oldValue, newValue } = this.diff(existing, row, dto);
      await this.audit.record(
        BrandingEvents.settingsUpdated({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          oldValue,
          newValue,
        }),
        tx,
      );

      if (starterChange) {
        await this.audit.record(
          BrandingEvents.starterThemeAdopted({
            organizationId: orgId,
            actorAccountId,
            correlationId: cid,
            oldStarter: existing?.starterTheme ?? 'NONE',
            newStarter: dto.starterTheme as string,
          }),
          tx,
        );
      }

      const whiteLabelChanged =
        dto.whiteLabel !== undefined && whiteLabelToPersist !== (existing?.whiteLabel ?? false);
      if (whiteLabelChanged) {
        await this.audit.record(
          BrandingEvents.whiteLabelToggled({
            organizationId: orgId,
            actorAccountId,
            correlationId: cid,
            oldValue: existing?.whiteLabel ?? false,
            newValue: whiteLabelToPersist,
            effective: whiteLabelToPersist,
          }),
          tx,
        );
      }

      if (applied.adjustments.length > 0) {
        await this.audit.record(
          BrandingEvents.paletteClamped({
            organizationId: orgId,
            actorAccountId,
            correlationId: cid,
            adjustments: applied.adjustments.map((a) => ({
              token: a.token,
              from: a.from,
              to: a.to,
            })),
          }),
          tx,
        );
      }

      return row;
    });

    // The base body persisted; only NOW surface the white-label gate (US5-AS2).
    if (whiteLabelDenied) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'BRANDING_NOT_ENTITLED',
        'White-label requires a higher-tier entitlement; base branding was saved',
      );
    }

    return saved;
  }

  /**
   * Upload a logo asset: validate type/size, sanitize SVG, store bytes via the port,
   * create the BrandAsset row, set it as the current logo, and audit in-tx (US1).
   */
  async uploadLogo(
    input: { bytes: Uint8Array; contentType: string },
    actorAccountId: string,
  ): Promise<LogoUploadResultDto> {
    const orgId = this.tenantPrisma.organizationId;
    const cid = newCorrelationId();

    if (!ALLOWED_BRAND_ASSET_CONTENT_TYPES.has(input.contentType)) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BRAND_ASSET_TYPE_NOT_ALLOWED',
        `Content type ${input.contentType} is not an allowed brand-asset type`,
      );
    }
    if (input.bytes.byteLength > this.env.brandAssetMaxSizeBytes) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'BRAND_ASSET_TOO_LARGE',
        `The asset exceeds the ${this.env.brandAssetMaxSizeBytes}-byte ceiling`,
      );
    }

    // Sanitize SVG before it is ever stored (served to public pages — XSS guard, R16).
    let storedBytes = input.bytes;
    if (input.contentType === 'image/svg+xml') {
      const text = Buffer.from(input.bytes).toString('utf8');
      storedBytes = new Uint8Array(Buffer.from(sanitizeSvg(text), 'utf8'));
    }

    const assetId = randomUUID();
    const key = brandAssetKey(orgId, assetId);
    const putResult = await this.storage.put({ key, bytes: storedBytes });

    const saved = await this.prisma.$transaction(async (tx) => {
      const asset = await tx.brandAsset.create({
        data: {
          id: assetId,
          organizationId: orgId,
          storageKey: key,
          contentType: input.contentType,
          sizeBytes: putResult.sizeBytes,
          kind: 'LOGO',
          uploadedByAccountId: actorAccountId,
        },
      });

      // Set it as the current logo (upsert the settings row so a first upload works).
      await tx.brandingSettings.upsert({
        where: { organizationId: orgId },
        create: {
          organizationId: orgId,
          logoAssetId: asset.id,
          palette: DEFAULT_PALETTE as unknown as Prisma.InputJsonValue,
          emailBranding: {},
          joinPageConfig: {},
          updatedByAccountId: actorAccountId,
        },
        update: { logoAssetId: asset.id, updatedByAccountId: actorAccountId },
      });

      await this.audit.record(
        BrandingEvents.logoUploaded({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          assetId: asset.id,
          contentType: asset.contentType,
          sizeBytes: asset.sizeBytes,
        }),
        tx,
      );

      return asset;
    });

    return {
      assetId: saved.id,
      url: `/branding/assets/${saved.id}`,
      contentType: saved.contentType,
      sizeBytes: saved.sizeBytes,
      kind: saved.kind,
    };
  }

  /** Validate a room-name pattern: non-empty, only known tokens, bounded length (R11). */
  private assertValidPattern(pattern: string): void {
    const trimmed = pattern.trim();
    if (trimmed.length === 0) {
      throw this.patternInvalid('the pattern is empty');
    }
    // Every {{token}} occurrence must be a known token.
    const tokens = pattern.match(/\{\{[^}]*\}\}/g) ?? [];
    for (const token of tokens) {
      if (!ROOM_NAME_TOKENS.includes(token as (typeof ROOM_NAME_TOKENS)[number])) {
        throw this.patternInvalid(`unknown token ${token}`);
      }
    }
  }

  private patternInvalid(reason: string): AppException {
    return new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'BRANDING_PATTERN_INVALID',
      `Invalid room-name pattern: ${reason}`,
    );
  }

  /** The changed-field old/new (the audit diff — never the whole row). */
  private diff(
    before: BrandingSettings | null,
    after: BrandingSettings,
    dto: UpdateBrandingDto,
  ): { oldValue: Record<string, unknown> | null; newValue: Record<string, unknown> } {
    const newValue: Record<string, unknown> = {};
    const oldValue: Record<string, unknown> = {};
    const touch = (key: string, oldV: unknown, newV: unknown): void => {
      newValue[key] = newV;
      if (before !== null) oldValue[key] = oldV;
    };
    if (dto.palette !== undefined) touch('palette', before?.palette, after.palette);
    if (dto.roomNamePattern !== undefined) {
      touch('roomNamePattern', before?.roomNamePattern, after.roomNamePattern);
    }
    if (dto.logoAssetId !== undefined) touch('logoAssetId', before?.logoAssetId, after.logoAssetId);
    if (dto.emailBranding !== undefined)
      touch('emailBranding', before?.emailBranding, after.emailBranding);
    if (dto.joinPageConfig !== undefined)
      touch('joinPageConfig', before?.joinPageConfig, after.joinPageConfig);
    if (dto.starterTheme !== undefined)
      touch('starterTheme', before?.starterTheme, after.starterTheme);
    if (dto.whiteLabel !== undefined) touch('whiteLabel', before?.whiteLabel, after.whiteLabel);
    return { oldValue: before === null ? null : oldValue, newValue };
  }
}
