import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type { Observable } from 'rxjs';
import { from, switchMap } from 'rxjs';

import { isConferencingRoute } from '../common/is-conferencing-route';
import type { ActorRequest } from '../common/request-actor';
import { MeetingSelectionRegistry } from './meeting-selection.registry';
import { TemplatesSelectionService } from './templates-selection.service';

/**
 * T022 — the post-create hook (keeps meetings.service.ts UNCHANGED). After the
 * meeting-create handler returns successfully (the meeting is committed), if the
 * MeetingTemplateResolver recorded a template selection for this request, write the
 * per-meeting required-step rows + emit `template.selected`. Reading the created
 * meeting id from the response avoids any 002 change; the writes are idempotent.
 *
 * It is a no-op for every request that did NOT create a meeting from a template:
 * the registry is empty (no template / a plain create) OR the response carries no
 * meeting id (any other route). Registered app-wide (APP_INTERCEPTOR).
 *
 * The interceptor is a SINGLETON (APP_INTERCEPTOR useClass) while the
 * MeetingSelectionRegistry is request-scoped, so it cannot be constructor-injected
 * (a singleton cannot hold a request-scoped instance — it would be `undefined`).
 * Instead the per-request registry is resolved from the request's DI context via
 * ModuleRef + the request's contextId — the SAME instance the (request-scoped)
 * MeetingTemplateResolver recorded into during the create handler.
 */
@Injectable()
export class TemplateSelectionInterceptor implements NestInterceptor {
  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly selection: TemplatesSelectionService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    // M4 fold: this VideoMeet interceptor is global in the merged process but only
    // applies to conferencing routes; skip Lumen requests entirely.
    if (!isConferencingRoute(request)) return next.handle();
    return next
      .handle()
      .pipe(switchMap((response: unknown) => from(this.afterHandler(request, response))));
  }

  private async afterHandler(request: ActorRequest, response: unknown): Promise<unknown> {
    // Resolve the per-request registry instance (the same contextId the request-
    // scoped resolver used). `resolve` returns a fresh instance per UNKNOWN
    // contextId, so we bind to the request's contextId to share state.
    const contextId = ContextIdFactory.getByRequest(request);
    const registry = await this.moduleRef.resolve(MeetingSelectionRegistry, contextId, {
      strict: false,
    });
    const pending = registry.take();
    if (pending === null) return response;

    const meetingId = this.extractMeetingId(response);
    const actor = request.actor;
    if (meetingId === null || actor === undefined) return response;

    await this.selection.applyFromActor(
      actor,
      pending.organizationId,
      meetingId,
      pending.templateId,
      pending.resolved,
    );
    return response;
  }

  /** Pull the created meeting id from the 002 CreateMeetingResponseDto shape. */
  private extractMeetingId(response: unknown): string | null {
    if (response === null || typeof response !== 'object') return null;
    const meeting = (response as Record<string, unknown>)['meeting'];
    if (meeting === null || typeof meeting !== 'object') return null;
    const id = (meeting as Record<string, unknown>)['id'];
    return typeof id === 'string' ? id : null;
  }
}
