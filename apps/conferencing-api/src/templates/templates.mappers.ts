import type { MeetingRequiredStep, MeetingTemplate } from '@repo/conferencing-db';
import type { MeetingTemplateConfig } from '@repo/conferencing-domain';

import type {
  MeetingRequiredStepDto,
  RequiredStepStatusDto,
  RequiredStepTypeDto,
  TemplateDetailDto,
  TemplateStatusDto,
  TemplateSummaryDto,
  TemplateVerticalDto,
} from './dto/templates.dto.js';

/**
 * The single DTO projection point for template / catalog-summary / required-step
 * views (feature 011). The only place a template/step row becomes a DTO — no
 * handler hand-rolls a shape. A summary NEVER projects the full config body (only
 * the requiredSteps list, read from the validated config).
 */

export function toMeetingRequiredStepDto(row: MeetingRequiredStep): MeetingRequiredStepDto {
  return {
    meetingId: row.meetingId,
    stepType: row.stepType as RequiredStepTypeDto,
    status: row.status as RequiredStepStatusDto,
    satisfiedAt: row.satisfiedAt?.toISOString() ?? null,
    satisfactionSource: row.satisfactionSource,
  };
}

/** A catalog summary — projects the requiredSteps from the validated config, never the body. */
export function toTemplateSummaryDto(row: MeetingTemplate): TemplateSummaryDto {
  const config = row.config as unknown as MeetingTemplateConfig;
  const requiredSteps = Array.isArray(config.requiredSteps)
    ? (config.requiredSteps as RequiredStepTypeDto[])
    : [];
  return {
    id: row.id,
    vertical: row.vertical as TemplateVerticalDto,
    name: row.name,
    description: row.description,
    status: row.status as TemplateStatusDto,
    requiredSteps,
    clonedFromId: row.clonedFromId,
    createdByAccountId: row.createdByAccountId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The full template incl. the validated config (the editor / single-get). */
export function toTemplateDetailDto(row: MeetingTemplate): TemplateDetailDto {
  return {
    id: row.id,
    vertical: row.vertical as TemplateVerticalDto,
    name: row.name,
    description: row.description,
    status: row.status as TemplateStatusDto,
    config: row.config as Record<string, unknown>,
    clonedFromId: row.clonedFromId,
    createdByAccountId: row.createdByAccountId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
