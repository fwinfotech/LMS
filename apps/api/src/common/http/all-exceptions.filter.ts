import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { isDomainError } from '@repo/shared-kernel';
import type { Request, Response } from 'express';

import { getRequestContext } from '../correlation/correlation';
import {
  mapDomainError,
  mapHttpStatus,
  type MappedError,
  mapUnknownError,
} from './domain-error.mapper';

/** Global filter: domain/HTTP/unknown errors -> typed envelope with correlationId, no stack leak (Art. X). */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const correlationId = getRequestContext(req).correlationId;

    let mapped: MappedError;
    if (isDomainError(exception)) {
      mapped = mapDomainError(exception, correlationId);
    } else if (exception instanceof HttpException) {
      const response = exception.getResponse();
      const message =
        typeof response === 'string'
          ? response
          : ((response as { message?: string | string[] }).message?.toString() ??
            exception.message);
      mapped = mapHttpStatus(exception.getStatus(), message, correlationId);
    } else {
      mapped = mapUnknownError(correlationId);
      this.logger.error(
        { correlationId, err: exception instanceof Error ? exception.message : String(exception) },
        'Unhandled exception',
      );
    }

    res.status(mapped.status).json(mapped.body);
  }
}
