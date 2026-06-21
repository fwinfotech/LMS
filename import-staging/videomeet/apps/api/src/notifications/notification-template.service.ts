import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type NotificationKind,
  type PrismaClient,
} from '@repo/database';
import { correlationId } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  BOUNDED_PLACEHOLDERS,
  builtinTemplate,
  NOTIFICATION_LOCALES,
  validStatesForKind,
  type BoundedPlaceholder,
} from './builtin-templates.js';
import { NotificationEvents } from './notification-events.js';
import {
  NOTIFICATION_KINDS,
  type NotificationKindValue,
  type NotificationTemplateDto,
  type NotificationTemplateListDto,
  type UpdateNotificationTemplateDto,
} from './dto/notification-template.dto.js';

/**
 * T035 — org template CRUD over the built-in defaults. `list` returns every
 * (kind,state,locale) resolved (org override → built-in). `upsert` validates the
 * state-for-kind + locale + bounded placeholders (else 422
 * NOTIFICATION_TEMPLATE_INVALID), writes the org override, and audits
 * `notification.template_updated` IN THE SAME TRANSACTION. `delete` reverts to the
 * built-in (idempotent). All org-scoped via TenantPrismaService (another org is
 * NOT_FOUND by construction).
 */
@Injectable()
export class NotificationTemplateService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** Every (kind, state, locale) resolved: org override → built-in default. */
  async list(): Promise<NotificationTemplateListDto> {
    const orgRows = await this.tenantPrisma.tenant.notificationTemplate.findMany({
      where: { organizationId: this.tenantPrisma.organizationId },
    });
    const byKey = new Map<string, { subject: string; body: string }>();
    for (const row of orgRows) {
      byKey.set(`${row.kind}:${row.state}:${row.locale}`, {
        subject: row.subject,
        body: row.body,
      });
    }

    const items: NotificationTemplateDto[] = [];
    for (const kind of NOTIFICATION_KINDS) {
      for (const state of validStatesForKind(kind as NotificationKind)) {
        for (const locale of NOTIFICATION_LOCALES) {
          items.push(this.resolveItem(kind, state, locale, byKey));
        }
      }
    }
    return { items };
  }

  /** One resolved template (org override → built-in). */
  async getOne(
    kind: NotificationKindValue,
    state: string,
    locale: string,
  ): Promise<NotificationTemplateDto> {
    this.requireValidKey(kind, state, locale);
    const orgRow = await this.tenantPrisma.tenant.notificationTemplate.findFirst({
      where: {
        organizationId: this.tenantPrisma.organizationId,
        kind: kind as NotificationKind,
        state,
        locale,
      },
    });
    const byKey = new Map<string, { subject: string; body: string }>();
    if (orgRow !== null) {
      byKey.set(`${kind}:${state}:${locale}`, {
        subject: orgRow.subject,
        body: orgRow.body,
      });
    }
    return this.resolveItem(kind, state, locale, byKey);
  }

  /** Upsert an org override (validated + audited in one transaction). */
  async upsert(
    kind: NotificationKindValue,
    state: string,
    locale: string,
    dto: UpdateNotificationTemplateDto,
    actorAccountId: string,
  ): Promise<NotificationTemplateDto> {
    this.requireValidKey(kind, state, locale);
    this.requireBoundedPlaceholders(dto.subject);
    this.requireBoundedPlaceholders(dto.body);

    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();
    const templateKey = `${kind}:${state}:${locale}`;

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.notificationTemplate.findUnique({
        where: {
          organizationId_kind_state_locale: {
            organizationId: orgId,
            kind: kind as NotificationKind,
            state,
            locale,
          },
        },
      });
      const data = {
        subject: dto.subject,
        body: dto.body,
        updatedByAccountId: actorAccountId,
      };
      await tx.notificationTemplate.upsert({
        where: {
          organizationId_kind_state_locale: {
            organizationId: orgId,
            kind: kind as NotificationKind,
            state,
            locale,
          },
        },
        create: {
          organizationId: orgId,
          kind: kind as NotificationKind,
          state,
          locale,
          ...data,
        },
        update: data,
      });
      await this.audit.record(
        NotificationEvents.templateUpdated({
          organizationId: orgId,
          actorAccountId,
          templateKey,
          oldValue:
            existing === null ? null : { subject: existing.subject, body: existing.body },
          newValue: { subject: dto.subject, body: dto.body },
          correlationId: cid,
        }),
        tx,
      );
    });

    return {
      kind,
      state,
      locale,
      subject: dto.subject,
      body: dto.body,
      source: 'ORG',
    };
  }

  /** Revert to the built-in default (idempotent — deleting a non-existent override is a no-op). */
  async delete(
    kind: NotificationKindValue,
    state: string,
    locale: string,
    actorAccountId: string,
  ): Promise<NotificationTemplateDto> {
    this.requireValidKey(kind, state, locale);
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();
    const templateKey = `${kind}:${state}:${locale}`;

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.notificationTemplate.findUnique({
        where: {
          organizationId_kind_state_locale: {
            organizationId: orgId,
            kind: kind as NotificationKind,
            state,
            locale,
          },
        },
      });
      if (existing === null) return; // idempotent no-op
      await tx.notificationTemplate.delete({ where: { id: existing.id } });
      await this.audit.record(
        NotificationEvents.templateUpdated({
          organizationId: orgId,
          actorAccountId,
          templateKey,
          oldValue: { subject: existing.subject, body: existing.body },
          newValue: null, // reverted to built-in default
          correlationId: cid,
        }),
        tx,
      );
    });

    // After deletion the resolved template is the built-in.
    return this.resolveItem(kind, state, locale, new Map());
  }

  private resolveItem(
    kind: NotificationKindValue,
    state: string,
    locale: string,
    byKey: Map<string, { subject: string; body: string }>,
  ): NotificationTemplateDto {
    const override = byKey.get(`${kind}:${state}:${locale}`);
    if (override !== undefined) {
      return { kind, state, locale, ...override, source: 'ORG' };
    }
    const builtin =
      builtinTemplate(kind as NotificationKind, state, locale) ??
      builtinTemplate(kind as NotificationKind, state, 'en');
    return {
      kind,
      state,
      locale,
      subject: builtin?.subject ?? '',
      body: builtin?.body ?? '',
      source: 'DEFAULT',
    };
  }

  private requireValidKey(
    kind: NotificationKindValue,
    state: string,
    locale: string,
  ): void {
    if (!(NOTIFICATION_KINDS as readonly string[]).includes(kind)) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOTIFICATION_NOT_FOUND',
        'Unknown notification kind',
      );
    }
    if (!(NOTIFICATION_LOCALES as readonly string[]).includes(locale)) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'NOTIFICATION_TEMPLATE_INVALID',
        `locale must be one of ${NOTIFICATION_LOCALES.join(', ')}`,
      );
    }
    if (!validStatesForKind(kind as NotificationKind).includes(state)) {
      throw new AppException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'NOTIFICATION_TEMPLATE_INVALID',
        `state "${state}" is not valid for kind ${kind}`,
      );
    }
  }

  /** Reject any `{{placeholder}}` not in the bounded set (FR-015). */
  private requireBoundedPlaceholders(text: string): void {
    const allowed = new Set<string>(BOUNDED_PLACEHOLDERS as readonly BoundedPlaceholder[]);
    const tokens = text.match(/\{\{(\w+)\}\}/g) ?? [];
    for (const token of tokens) {
      const name = token.slice(2, -2);
      if (!allowed.has(name)) {
        throw new AppException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'NOTIFICATION_TEMPLATE_INVALID',
          `Unknown placeholder "${token}"`,
          { details: { placeholder: token, allowed: [...allowed] } },
        );
      }
    }
  }
}
