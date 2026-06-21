import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { z } from '@repo/conferencing-domain';

import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import type { CompletionRule } from './completion-rule.evaluator.js';

/**
 * T028 — reads the completion rule for a meeting (US2; FR-009/FR-012). The rule VALUE is
 * sourced from the meeting's 011 template snapshot (appliedTemplateConfig) / org default;
 * the EVALUATION is owned here (Article X). Precedence: TEMPLATE → ORG_DEFAULT →
 * SAFE_DEFAULT_ANY_PRESENCE. The snapshot is an external/serialized payload, so it is
 * parsed with Zod (Article XVII) — a malformed/absent attendance slice falls back to the
 * safe default, never throws.
 *
 * 011's template config does not yet carry an attendance slice; this reader looks for an
 * optional `attendance: { minMinutes?, minPercent? }` block in the snapshot (forward
 * compatible) so the rule can be configured without reshaping 011, and applies the env
 * org-default minimum otherwise.
 */

const AttendanceRuleSchema = z
  .object({
    minMinutes: z.number().int().min(0).optional(),
    minPercent: z.number().int().min(0).max(100).optional(),
  })
  .strict()
  .partial();

const SnapshotSchema = z
  .object({
    attendance: AttendanceRuleSchema.optional(),
  })
  .passthrough();

export type AppliedRuleSource = 'TEMPLATE' | 'ORG_DEFAULT' | 'SAFE_DEFAULT_ANY_PRESENCE';

export interface ResolvedCompletionRule {
  rule: CompletionRule;
  appliedRuleSource: AppliedRuleSource;
}

@Injectable()
export class CompletionRuleReader {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async resolveForMeeting(meetingId: string): Promise<ResolvedCompletionRule> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { appliedTemplateConfig: true },
    });

    // 1) TEMPLATE — an attendance slice on the meeting's template snapshot.
    const templateRule = this.parseSnapshot(meeting?.appliedTemplateConfig ?? null);
    if (templateRule !== null) {
      return { rule: templateRule, appliedRuleSource: 'TEMPLATE' };
    }

    // 2) ORG_DEFAULT — the env-configured org default minimum (when > 0).
    if (this.env.attendanceDefaultMinMinutes > 0) {
      return {
        rule: { minMinutes: this.env.attendanceDefaultMinMinutes },
        appliedRuleSource: 'ORG_DEFAULT',
      };
    }

    // 3) SAFE_DEFAULT_ANY_PRESENCE — present if any presence (no positive minimum).
    return { rule: {}, appliedRuleSource: 'SAFE_DEFAULT_ANY_PRESENCE' };
  }

  /** Extract a configured attendance rule from the snapshot, or null when absent/empty. */
  private parseSnapshot(snapshot: unknown): CompletionRule | null {
    if (snapshot === null || typeof snapshot !== 'object') return null;
    const parsed = SnapshotSchema.safeParse(snapshot);
    if (!parsed.success) return null;
    const att = parsed.data.attendance;
    if (att === undefined) return null;
    const minMinutes = typeof att.minMinutes === 'number' ? att.minMinutes : 0;
    const minPercent = typeof att.minPercent === 'number' ? att.minPercent : 0;
    const hasMin = minMinutes > 0;
    const hasPct = minPercent > 0;
    if (!hasMin && !hasPct) return null;
    return {
      ...(hasMin ? { minMinutes } : {}),
      ...(hasPct ? { minPercent } : {}),
    };
  }
}
