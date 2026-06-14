import type { Params } from 'nestjs-pino';
import type { Request } from 'express';

import { getRequestContext } from '../common/correlation/correlation';

/** nestjs-pino options: structured logs, correlation id per line, secret/PII redaction (Art. XIII). */
export const buildPinoOptions = (level: string, pretty: boolean): Params => {
  const base: NonNullable<Params['pinoHttp']> = {
    level,
    genReqId: (req) => getRequestContext(req as Request).correlationId,
    customProps: (req) => ({ correlationId: getRequestContext(req as Request).correlationId }),
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-api-key"]',
        '*.password',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
      ],
      remove: true,
    },
  };
  if (pretty) {
    base.transport = { target: 'pino-pretty', options: { singleLine: true } };
  }
  return { pinoHttp: base };
};
