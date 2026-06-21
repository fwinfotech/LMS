import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T011 — the OrgDefaultsPort seam (FR-002/FR-003; owned by 014). The org-wide
 * default meeting settings that sit at the BOTTOM of the precedence chain
 * `per-meeting > template > org default`. Feature 011's MeetingTemplateResolver
 * consumes this port for the `templateId === null` base + any field a template
 * leaves unset — WITHOUT changing `MeetingTemplatePort`/`ResolvedTemplateConfig`
 * (the binding is repointed; the interface is unchanged).
 *
 * The default {@link EnvBackedOrgDefaultsAdapter} returns the env-backed safe
 * baseline (the current `PLAIN_ORG_DEFAULTS` values + env chat/reminder defaults)
 * when NO `OrgMeetingDefaults` row exists — so behavior is IDENTICAL to today's
 * `PLAIN_ORG_DEFAULTS` until an Admin saves. 014's `OrgDefaultsService` provides
 * the real org-row-backed adapter (it extends this with the saved-row read,
 * falling back to this baseline when absent).
 */

/** The resolved org defaults a new meeting inherits at the bottom of precedence. */
export interface ResolvedOrgDefaults {
  readonly admissionPolicy: string;
  readonly recordingDefault: boolean;
  readonly layoutMode: string;
  readonly chatEnabled: boolean;
  readonly screenSharePolicy: string;
  /** The org default reminder offsets, or null when none set (use the env/002 default). */
  readonly reminderOffsetsMinutes: number[] | null;
}

export interface OrgDefaultsPort {
  defaultsFor(organizationId: string): Promise<ResolvedOrgDefaults>;
}

export const ORG_DEFAULTS_PORT = Symbol('ORG_DEFAULTS_PORT');

/**
 * The safe env-backed baseline (the no-row path, identical to today's
 * `PLAIN_ORG_DEFAULTS`). 014's real `OrgDefaultsService` supersedes this binding;
 * this remains the documented fallback for a never-configured org.
 */
@Injectable()
export class EnvBackedOrgDefaultsAdapter implements OrgDefaultsPort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async defaultsFor(organizationId: string): Promise<ResolvedOrgDefaults> {
    void organizationId;
    void this.env;
    return envBackedOrgDefaults();
  }
}

/**
 * The REAL org-row-backed adapter (the ORG_DEFAULTS_PORT binding 011's resolver consumes).
 * It injects ONLY the singleton PRISMA client (keyed by the meeting's org id), so the
 * resolver stays SINGLETON — it does NOT depend on the request-scoped TenantPrismaService.
 * Returns the saved row mapped to ResolvedOrgDefaults, or the env baseline when absent
 * (the no-row path is identical to today's PLAIN_ORG_DEFAULTS).
 */
@Injectable()
export class OrgRowDefaultsAdapter implements OrgDefaultsPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async defaultsFor(organizationId: string): Promise<ResolvedOrgDefaults> {
    const row = await this.prisma.orgMeetingDefaults.findUnique({
      where: { organizationId },
    });
    if (row === null) return envBackedOrgDefaults();
    return {
      admissionPolicy: row.admissionPolicy,
      recordingDefault: row.recordingDefault,
      layoutMode: row.layoutMode,
      chatEnabled: row.chatEnabled,
      screenSharePolicy: row.screenSharePolicy,
      reminderOffsetsMinutes:
        row.reminderOffsetsMinutes.length > 0 ? row.reminderOffsetsMinutes : null,
    };
  }
}

/**
 * The shared safe-baseline shape — the PLAIN_ORG_DEFAULTS safe values (waiting room ON,
 * recording OFF, host-only share). Used both by the env adapter and by the real org
 * adapter's no-row fallback so the "DEFAULT" source is one source of truth (FR-001).
 */
export function envBackedOrgDefaults(): ResolvedOrgDefaults {
  return {
    admissionPolicy: 'WAITING_ROOM',
    recordingDefault: false,
    layoutMode: 'DEFAULT',
    chatEnabled: true,
    screenSharePolicy: 'HOST_ONLY',
    // null = the resolver/002 uses the org/env reminder default (the today behavior:
    // PLAIN_ORG_DEFAULTS.reminderOffsetsMinutes is null). The env list is the 002 default.
    reminderOffsetsMinutes: null,
  };
}
