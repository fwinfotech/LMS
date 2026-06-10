import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule } from 'nestjs-pino';
import { correlationId } from '@repo/shared';
import {
  CORRELATION_ID_HEADER,
  CorrelationIdMiddleware,
} from './correlation-id.middleware.js';
import { HealthModule } from './health/health.module.js';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env['LOG_LEVEL'] ?? 'info',
        // The correlation id doubles as the pino request id so it appears in
        // every log line for the request (`req.id` + `correlationId` prop).
        genReqId: (req, res) => {
          const header = req.headers[CORRELATION_ID_HEADER];
          const id =
            typeof header === 'string' && header.length > 0
              ? header
              : correlationId();
          res.setHeader(CORRELATION_ID_HEADER, id);
          return id;
        },
        customProps: (req) => ({
          correlationId: (req as { id?: string | number }).id ?? '',
        }),
        // Structured JSON logs with PII redaction. Wildcards cover nested
        // objects one level deep (pino redact semantics).
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
            '*.password',
            '*.email',
            'req.body.password',
            'req.body.email',
          ],
        },
      },
    }),
    ScheduleModule.forRoot(),
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
