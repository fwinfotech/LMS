import { Injectable, type NestMiddleware } from '@nestjs/common';
import { correlationId } from '@repo/conferencing-domain';
import type { NextFunction, Request, Response } from 'express';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

/**
 * Reads the incoming `x-correlation-id` header (or generates a fresh id),
 * attaches it to the request headers (so downstream consumers, including the
 * pino-http `genReqId` hook, see a stable value) and mirrors it onto the
 * response so callers can correlate logs across services.
 */
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.header(CORRELATION_ID_HEADER);
    const id = incoming !== undefined && incoming.length > 0 ? incoming : correlationId();

    req.headers[CORRELATION_ID_HEADER] = id;
    if (res.getHeader(CORRELATION_ID_HEADER) === undefined) {
      res.setHeader(CORRELATION_ID_HEADER, id);
    }

    next();
  }
}
