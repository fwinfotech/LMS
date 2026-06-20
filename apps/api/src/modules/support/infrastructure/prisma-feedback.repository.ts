import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { FeedbackRecord, FeedbackRepository } from '../domain/ports';
import type { FeedbackKind } from '../domain/value-objects';

const db = () => getClient('primary');

/** A read-only, fire-and-forget feedback list — no assignee/status/SLA (054, FR-012/018). */
@Injectable()
export class PrismaFeedbackRepository implements FeedbackRepository {
  async submit(input: {
    id: string;
    tenantId: string;
    authorId: string;
    kind: FeedbackKind;
    message: string;
    now: Date;
  }): Promise<FeedbackRecord> {
    const row = await db().feedbackItem.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        authorId: input.authorId,
        kind: input.kind,
        message: input.message,
        createdAt: input.now,
      },
    });
    return {
      id: row.id,
      tenantId: row.tenantId,
      authorId: row.authorId,
      kind: row.kind as FeedbackKind,
      message: row.message,
      createdAt: row.createdAt,
    };
  }

  async list(query: {
    tenantId: string;
    kind?: FeedbackKind;
    page: number;
    limit: number;
  }): Promise<{ items: FeedbackRecord[]; total: number }> {
    const where = { tenantId: query.tenantId, ...(query.kind ? { kind: query.kind } : {}) };
    const [rows, total] = await Promise.all([
      db().feedbackItem.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      db().feedbackItem.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        authorId: r.authorId,
        kind: r.kind as FeedbackKind,
        message: r.message,
        createdAt: r.createdAt,
      })),
      total,
    };
  }
}
