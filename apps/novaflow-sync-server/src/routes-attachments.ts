import { envelope } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import type { AttachmentsService } from './attachments-service';
import { authorize, requirePrincipal } from './guards';

export interface AttachmentRoutesDeps {
  attachments: AttachmentsService;
}

/**
 * The five attachment routes (058). Bytes never traverse these handlers (INV-BYTES-NOT-IN-API): the
 * request bodies carry only metadata + ids; responses carry signed URLs + metadata. Every route is on
 * the `{ data, meta }` envelope with machine-readable codes (Art. IX), `requirePrincipal` + role/scope
 * gating (Art. III), and is workspace-scoped (Art. II) — never a 500 for foreseeable input/outage.
 *
 *  - POST   /v1/attachments               presign + create pending node (Idempotency-Key aware)
 *  - POST   /v1/attachments/:id/finalize  verify + flip to ready (idempotent)
 *  - POST   /v1/attachments/:id/download-url  short-lived signed download URL for a ready attachment
 *  - GET    /v1/nodes/:id/attachments     list ready attachments on an entity (newest first)
 *  - DELETE /v1/attachments/:id           detach + soft-delete + delete object + audit
 */
export function registerAttachmentRoutes(app: FastifyInstance, deps: AttachmentRoutesDeps): void {
  const { attachments } = deps;

  // --- presign + create ---
  app.post(
    '/v1/attachments',
    {
      schema: {
        body: {
          type: 'object',
          required: ['targetId', 'filename', 'contentType', 'declaredSize'],
          additionalProperties: false,
          properties: {
            targetId: { type: 'string', minLength: 1 },
            filename: { type: 'string', minLength: 1, maxLength: 1024 },
            contentType: { type: 'string', minLength: 1, maxLength: 255 },
            declaredSize: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'attachment:create');
      const body = req.body as {
        targetId: string;
        filename: string;
        contentType: string;
        declaredSize: number;
      };
      const result = await attachments.presign(
        p,
        body.targetId,
        body.filename,
        body.contentType,
        body.declaredSize,
      );
      reply.code(201);
      return envelope(result);
    },
  );

  // --- finalize ---
  app.post(
    '/v1/attachments/:id/finalize',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: { id: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'attachment:create');
      const { id } = req.params as { id: string };
      return envelope(await attachments.finalize(p, id));
    },
  );

  // --- download URL ---
  app.post(
    '/v1/attachments/:id/download-url',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: { id: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'attachment:read');
      const { id } = req.params as { id: string };
      // A safe-read mint: deterministic capability issuance, no node mutation → carries no
      // Idempotency-Key effect (the audit write is naturally append-once per call).
      return envelope(await attachments.downloadUrl(p, id));
    },
  );

  // --- list by entity ---
  app.get(
    '/v1/nodes/:id/attachments',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: { id: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'attachment:read');
      const { id } = req.params as { id: string };
      return envelope(await attachments.list(p, id));
    },
  );

  // --- remove ---
  app.delete(
    '/v1/attachments/:id',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: { id: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req, reply) => {
      const p = requirePrincipal(req);
      authorize(p, 'attachment:remove');
      const { id } = req.params as { id: string };
      await attachments.remove(p, id);
      return reply.code(204).send();
    },
  );
}
