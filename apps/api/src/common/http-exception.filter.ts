import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Logger } from 'nestjs-pino';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { AppException } from './app.exception.js';
import type { ErrorCode } from './error-codes.js';

interface ErrorEnvelope {
  statusCode: number;
  code: ErrorCode;
  message: string;
  correlationId: string;
  details?: Record<string, unknown>;
}

/**
 * T016 — global exception filter emitting the binding error envelope
 * `{ statusCode, code, message, correlationId, details }`
 * (contracts/README.md). 429 responses add `Retry-After`.
 */
@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const correlationHeader = request.headers[CORRELATION_ID_HEADER];
    const correlationId =
      typeof correlationHeader === 'string' ? correlationHeader : '';

    const envelope = this.toEnvelope(exception, correlationId);

    if (exception instanceof AppException) {
      if (exception.retryAfterSeconds !== undefined) {
        response.setHeader(
          'Retry-After',
          String(exception.retryAfterSeconds),
        );
      }
    }

    if (envelope.statusCode >= 500) {
      this.logger.error(
        {
          correlationId,
          err: exception instanceof Error ? exception.message : 'unknown',
          stack: exception instanceof Error ? exception.stack : undefined,
        },
        'unhandled exception',
      );
    }

    response.status(envelope.statusCode).json(envelope);
  }

  private toEnvelope(exception: unknown, correlationId: string): ErrorEnvelope {
    if (exception instanceof AppException) {
      const envelope: ErrorEnvelope = {
        statusCode: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        correlationId,
      };
      if (exception.details !== undefined) {
        envelope.details = exception.details;
      }
      return envelope;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      // class-validator ValidationPipe errors arrive as { message: string[] }.
      const messages =
        typeof body === 'object' &&
        body !== null &&
        Array.isArray((body as { message?: unknown }).message)
          ? ((body as { message: unknown[] }).message.filter(
              (m): m is string => typeof m === 'string',
            ) ?? [])
          : [];

      if (status === HttpStatus.BAD_REQUEST) {
        return {
          statusCode: status,
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed',
          correlationId,
          details: { errors: messages },
        };
      }
      if (status === HttpStatus.NOT_FOUND) {
        return {
          statusCode: status,
          code: 'NOT_FOUND',
          message: 'Resource not found',
          correlationId,
        };
      }
      return {
        statusCode: status,
        code: status === HttpStatus.UNAUTHORIZED ? 'INVALID_TOKEN' : 'INTERNAL_ERROR',
        message: exception.message,
        correlationId,
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      correlationId,
    };
  }
}
