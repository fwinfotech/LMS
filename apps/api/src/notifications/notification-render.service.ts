import { Inject, Injectable } from '@nestjs/common';
import type { NotificationKind, PrismaClient } from '@repo/database';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import {
  builtinTemplate,
  DEFAULT_LOCALE,
  DEFAULT_STATE,
  type NotificationLocale,
} from './builtin-templates.js';

/**
 * T023 — template resolution + bounded-placeholder fill + reminder-state selection.
 *
 * Resolution order (R3, never unrenderable — FR-005/FR-015): the org row for the
 * recipient locale → the built-in for that locale → the built-in English default.
 * The reminder STATE is selected from the offset vs `JOIN_NOW_THRESHOLD_MIN`.
 *
 * Placeholders are filled from a bounded, fixed map only — no free-form
 * interpolation, no nested expressions (injection-safe, deterministic).
 */
export interface RenderRequest {
  readonly organizationId: string;
  readonly kind: NotificationKind;
  readonly locale: NotificationLocale;
  /** For MEETING_REMINDER only — selects STARTING_SOON vs JOIN_NOW. */
  readonly offsetMinutes?: number | undefined;
  readonly placeholders: Readonly<Partial<Record<string, string>>>;
}

export interface RenderedNotification {
  readonly subject: string;
  readonly body: string;
  readonly state: string;
  readonly locale: NotificationLocale;
  /** Where the chosen template came from (for the admin "source" column). */
  readonly source: 'ORG' | 'DEFAULT';
}

@Injectable()
export class NotificationRenderService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** The reminder state for an offset (≤ threshold ⇒ JOIN_NOW, else STARTING_SOON). */
  reminderState(offsetMinutes: number): 'STARTING_SOON' | 'JOIN_NOW' {
    return offsetMinutes <= this.env.joinNowThresholdMin
      ? 'JOIN_NOW'
      : 'STARTING_SOON';
  }

  /** The state for a (kind, offset): reminders pick by offset, others are DEFAULT. */
  stateFor(kind: NotificationKind, offsetMinutes?: number | undefined): string {
    if (kind === 'MEETING_REMINDER' && offsetMinutes !== undefined) {
      return this.reminderState(offsetMinutes);
    }
    return DEFAULT_STATE;
  }

  async render(request: RenderRequest): Promise<RenderedNotification> {
    const state = this.stateFor(request.kind, request.offsetMinutes);

    // 1) Org override for the recipient locale (raw client — org from the intent).
    const orgRow = await this.prisma.notificationTemplate.findUnique({
      where: {
        organizationId_kind_state_locale: {
          organizationId: request.organizationId,
          kind: request.kind,
          state,
          locale: request.locale,
        },
      },
    });

    if (orgRow !== null) {
      return {
        subject: this.fill(orgRow.subject, request.placeholders),
        body: this.fill(orgRow.body, request.placeholders),
        state,
        locale: request.locale,
        source: 'ORG',
      };
    }

    // 2) Built-in for the recipient locale → 3) built-in English (the total fallback).
    const builtin =
      builtinTemplate(request.kind, state, request.locale) ??
      builtinTemplate(request.kind, state, DEFAULT_LOCALE);
    if (builtin === undefined) {
      // Unknown (kind, state) — a programming error; never reached for valid inputs.
      throw new Error(
        `No built-in template for ${request.kind}:${state} (locale ${request.locale})`,
      );
    }
    const usedLocale =
      builtinTemplate(request.kind, state, request.locale) !== undefined
        ? request.locale
        : DEFAULT_LOCALE;
    return {
      subject: this.fill(builtin.subject, request.placeholders),
      body: this.fill(builtin.body, request.placeholders),
      state,
      locale: usedLocale,
      source: 'DEFAULT',
    };
  }

  /** Replace each `{{placeholder}}` from the bounded map; unknowns are left literal. */
  private fill(
    template: string,
    placeholders: Readonly<Partial<Record<string, string>>>,
  ): string {
    return template.replace(/\{\{(\w+)\}\}/g, (match, token: string) => {
      const value = placeholders[token];
      return value ?? match;
    });
  }
}
