import type { ConflictService, StatusFilter } from '@repo/conflicts';
import { envelope, ValidationFailedError } from '@repo/novaflow-shared-kernel';
import type { FastifyInstance } from 'fastify';

import { authorize, requirePrincipal } from './guards';

export interface ConflictRouteDeps {
  conflicts: ConflictService;
}

const STATUS_VALUES = ['open', 'resolved', 'all'] as const;
const CHOICE_VALUES = ['mine', 'theirs', 'merge'] as const;

/**
 * Durable conflict inbox surface (052, US1). Two endpoints, both workspace-scoped via the SERVER-
 * resolved principal (never a client value, Art. II):
 *   GET  /v1/conflicts            — list cards, status-filtered (FR-002/FR-003)
 *   POST /v1/conflicts/:id/resolve — idempotent, audited resolve (FR-004/FR-005)
 * Bad input → VALIDATION_FAILED (422); an unknown / cross-workspace card → NotFound (404). Neither
 * ever returns a 500 for a bad/forbidden/cross-workspace request (Art. IX / SC-009).
 */
export function registerConflictRoutes(app: FastifyInstance, deps: ConflictRouteDeps): void {
  const { conflicts } = deps;

  app.get(
    '/v1/conflicts',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: { status: { type: 'string', enum: [...STATUS_VALUES] } },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'conflict:read');
      const { status } = req.query as { status?: StatusFilter };
      const cards = await conflicts.list(p.workspaceId, status ?? 'open');
      return envelope(cards);
    },
  );

  app.post(
    '/v1/conflicts/:id/resolve',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: { id: { type: 'string', minLength: 1 } },
        },
        body: {
          type: 'object',
          required: ['choice'],
          additionalProperties: false,
          properties: {
            choice: { type: 'string', enum: [...CHOICE_VALUES] },
            // The chosen value — required for `merge` (may be a new value outside the candidate set),
            // optional for mine/theirs (the server derives it from the card's candidates).
            value: {},
          },
        },
      },
    },
    async (req) => {
      const p = requirePrincipal(req);
      authorize(p, 'conflict:resolve');
      const { id } = req.params as { id: string };
      const body = req.body as { choice: (typeof CHOICE_VALUES)[number]; value?: unknown };

      if (body.choice === 'merge' && body.value === undefined) {
        throw new ValidationFailedError('A merge resolution requires a chosen value', {
          field: 'value',
        });
      }

      // Workspace scoping is enforced in the service/store: a foreign or unknown id is NotFound, never
      // a leak (Art. II / SC-005). resolve() is idempotent — a re-resolve returns the existing
      // resolution and writes no second audit entry (FR-005).
      const choice =
        body.choice === 'merge' ? ({ merge: body.value } as const) : (body.choice as 'mine' | 'theirs');
      const card = await conflicts.resolve(p.workspaceId, id, choice, p.accountId);
      return envelope(card);
    },
  );
}
