import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';
import {
  buildMeetingTemplateConfigSchema,
  type MeetingTemplateConfig,
  type TemplateVerticalValue,
} from '@repo/shared';
import { ZodError } from 'zod';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TemplateEvents } from '../audit/template-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  toTemplateDetailDto,
  toTemplateSummaryDto,
} from './templates.mappers.js';
import type {
  CloneTemplateDto,
  CreateTemplateDto,
  ListTemplatesQueryDto,
  TemplateDetailDto,
  TemplateSummaryDto,
  TemplateVerticalDto,
  UpdateTemplateDto,
} from './dto/templates.dto.js';

/**
 * T051 — the admin catalog service (feature 011): list / get / create / clone /
 * edit / archive via TenantPrismaService (org-scoped at the data-access layer,
 * Article VII), Zod validate-on-write (the 422 boundary — an invalid template can
 * never be selected), and audit (template.created/cloned/updated/archived). The
 * config body is validated by the VERTICAL-AWARE MeetingTemplateConfigSchema so the
 * contradictory-posture rules apply (FR-002/SC-009).
 */
@Injectable()
export class TemplatesAdminService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
  ) {}

  async list(query: ListTemplatesQueryDto): Promise<TemplateSummaryDto[]> {
    const selectable = query.selectable === 'true';
    const where: Prisma.MeetingTemplateWhereInput = {
      ...(selectable ? { status: 'ACTIVE' } : {}),
      ...(query.status !== undefined && !selectable ? { status: query.status } : {}),
      ...(query.vertical !== undefined ? { vertical: query.vertical } : {}),
    };
    const rows = await this.tenantPrisma.tenant.meetingTemplate.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    return rows.map(toTemplateSummaryDto);
  }

  async get(id: string): Promise<TemplateDetailDto> {
    const row = await this.tenantPrisma.tenant.meetingTemplate.findUnique({
      where: { id },
    });
    if (row === null) throw this.notFound();
    return toTemplateDetailDto(row);
  }

  async create(
    actor: RequestActor,
    dto: CreateTemplateDto,
  ): Promise<TemplateDetailDto> {
    const config = this.validateConfig(dto.vertical, dto.config);
    const row = await this.insert(actor, {
      vertical: dto.vertical,
      name: dto.name,
      description: dto.description ?? null,
      config,
      clonedFromId: null,
    });
    await this.audit.record(
      TemplateEvents.created({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        templateId: row.id,
        vertical: row.vertical,
        name: row.name,
        correlationId: actor.correlationId,
      }),
    );
    return toTemplateDetailDto(row);
  }

  async clone(
    actor: RequestActor,
    id: string,
    dto: CloneTemplateDto,
  ): Promise<TemplateDetailDto> {
    const source = await this.tenantPrisma.tenant.meetingTemplate.findUnique({
      where: { id },
    });
    if (source === null) throw this.notFound();
    // Re-validate the copied config (a name override never invalidates config, but
    // re-validate defensively so a clone of a legacy row can't carry an invalid config).
    const config = this.validateConfig(
      source.vertical as TemplateVerticalDto,
      source.config as Record<string, unknown>,
    );
    const row = await this.insert(actor, {
      vertical: source.vertical as TemplateVerticalDto,
      name: dto.name ?? `${source.name} (copy)`,
      description: dto.description ?? source.description,
      config,
      clonedFromId: source.id,
    });
    await this.audit.record(
      TemplateEvents.cloned({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        templateId: row.id,
        clonedFromId: source.id,
        vertical: row.vertical,
        name: row.name,
        correlationId: actor.correlationId,
      }),
    );
    return toTemplateDetailDto(row);
  }

  async update(
    actor: RequestActor,
    id: string,
    dto: UpdateTemplateDto,
  ): Promise<TemplateDetailDto> {
    const existing = await this.tenantPrisma.tenant.meetingTemplate.findUnique({
      where: { id },
    });
    if (existing === null) throw this.notFound();

    const changedFields: string[] = [];
    const data: Prisma.MeetingTemplateUpdateInput = {};
    if (dto.name !== undefined && dto.name !== existing.name) {
      data.name = dto.name;
      changedFields.push('name');
    }
    if (dto.description !== undefined && dto.description !== existing.description) {
      data.description = dto.description;
      changedFields.push('description');
    }
    if (dto.config !== undefined) {
      // Re-validate the FULL config (an invalid edit is rejected — FR-002/SC-009).
      const config = this.validateConfig(
        existing.vertical as TemplateVerticalDto,
        dto.config,
      );
      data.config = config as unknown as Prisma.InputJsonValue;
      changedFields.push('config');
    }

    if (changedFields.length === 0) {
      return toTemplateDetailDto(existing);
    }

    const row = await this.tenantPrisma.tenant.meetingTemplate.update({
      where: { id },
      data,
    });
    await this.audit.record(
      TemplateEvents.updated({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        templateId: row.id,
        changedFields,
        correlationId: actor.correlationId,
      }),
    );
    return toTemplateDetailDto(row);
  }

  async archive(actor: RequestActor, id: string): Promise<TemplateDetailDto> {
    const existing = await this.tenantPrisma.tenant.meetingTemplate.findUnique({
      where: { id },
    });
    if (existing === null) throw this.notFound();
    if (existing.status === 'ARCHIVED') {
      return toTemplateDetailDto(existing); // idempotent no-op (Article XII).
    }
    const row = await this.tenantPrisma.tenant.meetingTemplate.update({
      where: { id },
      data: { status: 'ARCHIVED' },
    });
    await this.audit.record(
      TemplateEvents.archived({
        organizationId: this.tenantPrisma.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
        templateId: row.id,
        correlationId: actor.correlationId,
      }),
    );
    return toTemplateDetailDto(row);
  }

  // --- helpers ---------------------------------------------------------------

  private validateConfig(
    vertical: TemplateVerticalDto,
    config: unknown,
  ): MeetingTemplateConfig {
    try {
      return buildMeetingTemplateConfigSchema(vertical as TemplateVerticalValue).parse(
        config,
      );
    } catch (error) {
      if (error instanceof ZodError) {
        const first = error.issues[0];
        const path = first?.path.join('.') ?? '';
        throw new AppException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TEMPLATE_CONFIG_INVALID',
          `Invalid template config${path !== '' ? ` at ${path}` : ''}: ${first?.message ?? 'malformed'}`,
          { details: { path, issues: error.issues.map((i) => ({ path: i.path, message: i.message })) } },
        );
      }
      throw error;
    }
  }

  private async insert(
    actor: RequestActor,
    input: {
      vertical: TemplateVerticalDto;
      name: string;
      description: string | null;
      config: MeetingTemplateConfig;
      clonedFromId: string | null;
    },
  ) {
    try {
      return await this.tenantPrisma.tenant.meetingTemplate.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          vertical: input.vertical,
          name: input.name,
          description: input.description,
          status: 'ACTIVE',
          config: input.config as unknown as Prisma.InputJsonValue,
          createdByAccountId: actor.accountId,
          clonedFromId: input.clonedFromId,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'VALIDATION_FAILED',
          'A template with that vertical + name already exists',
        );
      }
      throw error;
    }
  }

  private notFound(): AppException {
    return new AppException(
      HttpStatus.NOT_FOUND,
      'TEMPLATE_NOT_FOUND',
      'Template not found',
    );
  }
}
