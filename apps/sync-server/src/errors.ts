import { errorEnvelope, isDomainError } from '@novaflow/shared-kernel';
import type { FastifyError, FastifyInstance } from 'fastify';

/** Maps domain + framework errors to the `{ error, meta }` envelope (Art. IX). */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (isDomainError(err)) {
      return reply.status(err.httpStatus).send(errorEnvelope(err.code, err.message, err.details));
    }
    if (err.validation) {
      return reply
        .status(422)
        .send(errorEnvelope('VALIDATION_FAILED', err.message, { validation: err.validation }));
    }
    if (typeof err.statusCode === 'number' && err.statusCode < 500) {
      return reply.status(err.statusCode).send(errorEnvelope('REQUEST_ERROR', err.message));
    }
    req.log.error(err);
    return reply.status(500).send(errorEnvelope('INTERNAL', 'Internal server error'));
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send(errorEnvelope('NOT_FOUND', 'Route not found')),
  );
}
