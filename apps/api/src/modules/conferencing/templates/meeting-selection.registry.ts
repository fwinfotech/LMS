import { Injectable, Scope } from '@nestjs/common';
import type { ResolvedTemplateConfig } from '@repo/conferencing-domain';

/**
 * T021/T022 — the request-scoped bridge that keeps meetings.service.ts UNCHANGED.
 *
 * The MeetingTemplateResolver (the 002 MEETING_TEMPLATE_PORT) runs DURING the
 * meeting-create handler, BEFORE the meeting row exists. When it resolves a
 * non-null template it records the resolution here (request-scoped). The
 * TemplateSelectionInterceptor reads it AFTER the handler commits — when the
 * created meeting id is in the response — and the TemplatesSelectionService then
 * writes the per-meeting required-step rows + emits `template.selected` in its own
 * transaction (the meeting is already committed, so the FK is satisfied; the writes
 * are idempotent — Article XII). This is the "post-create hook invoked from the
 * create flow" approach (T021) that needs NO change to 002's service.
 */
@Injectable({ scope: Scope.REQUEST })
export class MeetingSelectionRegistry {
  private pending: {
    organizationId: string;
    templateId: string;
    resolved: ResolvedTemplateConfig;
  } | null = null;

  /** Called by the resolver when a non-null template is resolved for a create. */
  record(input: {
    organizationId: string;
    templateId: string;
    resolved: ResolvedTemplateConfig;
  }): void {
    this.pending = input;
  }

  /** Consumed once by the interceptor after the handler returns (null = no template). */
  take(): {
    organizationId: string;
    templateId: string;
    resolved: ResolvedTemplateConfig;
  } | null {
    const value = this.pending;
    this.pending = null;
    return value;
  }
}
