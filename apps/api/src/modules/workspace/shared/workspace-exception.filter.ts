import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { type DomainError, errorEnvelope, isDomainError } from '@repo/novaflow-shared-kernel';
import type { Request, Response } from 'express';

/**
 * Maps NovaFlow `DomainError`s (and anything else thrown in the workspace controllers) to NovaFlow's
 * `{ error, meta }` envelope (Task 6 / M9) — Lumen's global AllExceptionsFilter uses Lumen's own
 * `isDomainError`, so it does NOT recognise `@repo/novaflow-shared-kernel` errors. Scoped to the
 * workspace controllers via `@UseFilters`. Preserves the exact code+httpStatus contract the ~117 DB
 * tests assert (VALIDATION_FAILED→422, UNAUTHORIZED→401, FORBIDDEN→403, NOT_FOUND→404).
 */
@Catch()
export class WorkspaceExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const rid = req.headers['x-request-id'];
    const meta = typeof rid === 'string' ? { requestId: rid } : {};

    if (isDomainError(exception)) {
      const err = exception as DomainError & { details?: unknown };
      res.status(err.httpStatus).json(errorEnvelope(err.code, err.message, err.details, meta));
      return;
    }
    const message = exception instanceof Error ? exception.message : 'Internal server error';
    res.status(500).json(errorEnvelope('INTERNAL', message, undefined, meta));
  }
}
