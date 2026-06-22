import { errorEnvelope, isDomainError, type Meta } from '@repo/novaflow-shared-kernel';
import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';

/**
 * The request id (`req.id`, minted/reused by the observability request-id seam) injected into the
 * envelope `meta` so a user-reported id is findable in the logs (FR-004, SC-002). Shared by the
 * error path here and the 429 rate-limit envelope.
 */
function metaWithRequestId(req: FastifyRequest): Meta {
  return { requestId: String(req.id) };
}

/** Maps domain + framework errors to the `{ error, meta }` envelope (Art. IX). */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const meta = metaWithRequestId(req);
    if (isDomainError(err)) {
      req.errorCode = err.code;
      return reply
        .status(err.httpStatus)
        .send(errorEnvelope(err.code, err.message, err.details, meta));
    }
    if (err.validation) {
      req.errorCode = 'VALIDATION_FAILED';
      return reply
        .status(422)
        .send(errorEnvelope('VALIDATION_FAILED', err.message, { validation: err.validation }, meta));
    }
    if (typeof err.statusCode === 'number' && err.statusCode < 500) {
      req.errorCode = 'REQUEST_ERROR';
      return reply
        .status(err.statusCode)
        .send(errorEnvelope('REQUEST_ERROR', err.message, undefined, meta));
    }
    req.errorCode = 'INTERNAL';
    req.log.error(err);
    return reply.status(500).send(errorEnvelope('INTERNAL', 'Internal server error', undefined, meta));
  });

  app.setNotFoundHandler((req, reply) => {
    req.errorCode = 'NOT_FOUND';
    return reply
      .status(404)
      .send(errorEnvelope('NOT_FOUND', 'Route not found', undefined, metaWithRequestId(req)));
  });
}
