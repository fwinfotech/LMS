import { randomUUID } from 'node:crypto';

import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export const CORRELATION_HEADER = 'x-correlation-id';

export interface RequestContext {
  correlationId: string;
  tenantId?: string;
  principalId?: string;
  locale?: string;
}

type WithContext = Request & { context?: RequestContext };

export const getRequestContext = (req: Request): RequestContext => {
  const r = req as WithContext;
  if (!r.context) {
    r.context = { correlationId: randomUUID() };
  }
  return r.context;
};

/** Ensures every request carries a correlation id, echoed on the response (Art. XIII). Idempotent. */
export const correlationMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const r = req as WithContext;
  if (!r.context) {
    const incoming = req.headers[CORRELATION_HEADER];
    const id = (Array.isArray(incoming) ? incoming[0] : incoming) || randomUUID();
    r.context = { correlationId: id };
  }
  res.setHeader(CORRELATION_HEADER, r.context.correlationId);
  next();
};

/** `@CorrelationId()` controller param. */
export const CorrelationId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const req = ctx.switchToHttp().getRequest<Request>();
    return getRequestContext(req).correlationId;
  },
);
