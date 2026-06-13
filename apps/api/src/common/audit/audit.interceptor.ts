import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuditRecordPort, Clock } from '@repo/shared-kernel';
import type { Request } from 'express';
import { type Observable, tap } from 'rxjs';

import { getRequestContext } from '../correlation/correlation';
import { AUDIT_RECORD, CLOCK } from '../tokens';
import { AUDIT_ACTION } from './audit.decorator';

/** Writes an AuditRecord after a successful `@Audit`-marked handler (Art. II/IX). */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const action = this.reflector.get<string | undefined>(AUDIT_ACTION, context.getHandler());
    if (!action) return next.handle();

    const ctx = getRequestContext(context.switchToHttp().getRequest<Request>());
    return next.handle().pipe(
      tap(() => {
        void this.audit.record({
          action,
          correlationId: ctx.correlationId,
          tenantId: ctx.tenantId,
          actorId: ctx.principalId,
          occurredAt: this.clock.now(),
        });
      }),
    );
  }
}
