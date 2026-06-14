import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Envelope, ResponseMeta } from '@repo/shared-kernel';
import type { Request } from 'express';
import { map, type Observable } from 'rxjs';

import { getRequestContext } from '../correlation/correlation';

const RAW = Symbol.for('lumen.raw-response');

/** Marks a handler's return value to bypass enveloping (e.g. health, file streams). */
export const raw = <T>(value: T): { [RAW]: true; value: T } => ({ [RAW]: true, value });

const isRaw = (v: unknown): v is { [RAW]: true; value: unknown } =>
  typeof v === 'object' && v !== null && (v as Record<symbol, unknown>)[RAW] === true;

const isEnvelope = (v: unknown): v is Envelope<unknown> =>
  typeof v === 'object' && v !== null && 'data' in v && 'meta' in v;

/** Wraps successful responses as { data, meta:{ requestId } } (Art. X). */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const meta: ResponseMeta = { requestId: getRequestContext(req).correlationId };
    return next.handle().pipe(
      map((payload: unknown) => {
        if (isRaw(payload)) return payload.value;
        if (isEnvelope(payload)) return payload;
        return { data: payload, meta } satisfies Envelope<unknown>;
      }),
    );
  }
}
