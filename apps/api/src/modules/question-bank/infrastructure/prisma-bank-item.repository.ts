import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type { QuestionContent, QuestionType } from '../../assessments/domain/question';
import type { BankItemData, BankItemListEntry, BankItemVersionData } from '../domain/bank-item';
import type {
  AppendVersionArgs,
  BankItemRepository,
  CreateBankItemArgs,
  SearchArgs,
} from '../domain/ports';

const db = () => getClient('primary');

interface VersionRow {
  id: string;
  bankItemId: string;
  versionNumber: number;
  type: string;
  prompt: string;
  options: unknown;
  correctAnswers: unknown;
  points: number;
}

const toContent = (r: VersionRow): QuestionContent => ({
  type: r.type as QuestionType,
  prompt: r.prompt,
  options: Array.isArray(r.options) ? (r.options as unknown[]) : [],
  correctAnswers: Array.isArray(r.correctAnswers) ? (r.correctAnswers as unknown[]) : [],
  points: r.points,
});

const toVersionData = (r: VersionRow): BankItemVersionData => ({
  id: r.id,
  bankItemId: r.bankItemId,
  versionNumber: r.versionNumber,
  content: toContent(r),
});

const versionData = (content: QuestionContent) => ({
  type: content.type,
  prompt: content.prompt,
  options: content.options as Prisma.InputJsonValue,
  correctAnswers: content.correctAnswers as Prisma.InputJsonValue,
  points: content.points,
});

@Injectable()
export class PrismaBankItemRepository implements BankItemRepository {
  async create(args: CreateBankItemArgs): Promise<BankItemData> {
    return db().$transaction(async (tx) => {
      await tx.bankItem.create({
        data: {
          id: args.id,
          tenantId: args.tenantId,
          authorId: args.authorId,
          tags: args.tags,
          createdAt: args.now,
          updatedAt: args.now,
        },
      });
      await tx.bankItemVersion.create({
        data: {
          id: args.versionId,
          tenantId: args.tenantId,
          bankItemId: args.id,
          versionNumber: 1,
          ...versionData(args.content),
          createdAt: args.now,
        },
      });
      await tx.bankItem.update({
        where: { id: args.id },
        data: { currentVersionId: args.versionId },
      });
      return {
        id: args.id,
        tenantId: args.tenantId,
        authorId: args.authorId,
        currentVersionId: args.versionId,
        currentVersionNumber: 1,
        tags: args.tags,
        current: {
          id: args.versionId,
          bankItemId: args.id,
          versionNumber: 1,
          content: args.content,
        },
      };
    });
  }

  async findById(tenantId: string, id: string): Promise<BankItemData | null> {
    const item = await db().bankItem.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!item) return null;
    const current = item.currentVersionId
      ? await db().bankItemVersion.findFirst({
          where: { id: item.currentVersionId, tenantId },
        })
      : null;
    return {
      id: item.id,
      tenantId: item.tenantId,
      authorId: item.authorId,
      currentVersionId: item.currentVersionId,
      currentVersionNumber: current ? current.versionNumber : null,
      tags: item.tags,
      current: current ? toVersionData(current as VersionRow) : null,
    };
  }

  async currentVersions(
    tenantId: string,
    bankItemIds: readonly string[],
  ): Promise<Map<string, BankItemVersionData>> {
    const out = new Map<string, BankItemVersionData>();
    if (bankItemIds.length === 0) return out;
    const items = await db().bankItem.findMany({
      where: { id: { in: [...bankItemIds] }, tenantId, deletedAt: null },
    });
    const versionIds = items.map((i) => i.currentVersionId).filter((v): v is string => v !== null);
    if (versionIds.length === 0) return out;
    const versions = await db().bankItemVersion.findMany({
      where: { id: { in: versionIds }, tenantId },
    });
    for (const v of versions) out.set(v.bankItemId, toVersionData(v as VersionRow));
    return out;
  }

  async appendVersion(args: AppendVersionArgs): Promise<BankItemVersionData> {
    return db().$transaction(async (tx) => {
      await tx.bankItemVersion.create({
        data: {
          id: args.versionId,
          tenantId: args.tenantId,
          bankItemId: args.bankItemId,
          versionNumber: args.versionNumber,
          ...versionData(args.content),
          createdAt: args.now,
        },
      });
      await tx.bankItem.update({
        where: { id: args.bankItemId },
        data: { currentVersionId: args.versionId, updatedAt: args.now },
      });
      await appendToOutbox(
        tx,
        {
          name: 'BankItemVersioned',
          occurredAt: args.now,
          tenantId: args.tenantId,
          payload: {
            bankItemId: args.bankItemId,
            versionId: args.versionId,
            versionNumber: args.versionNumber,
          },
        },
        { aggregateType: 'BankItem', aggregateId: args.bankItemId, tenantId: args.tenantId },
      );
      return {
        id: args.versionId,
        bankItemId: args.bankItemId,
        versionNumber: args.versionNumber,
        content: args.content,
      };
    });
  }

  async updateTags(tenantId: string, id: string, tags: string[], now: Date): Promise<void> {
    await db().bankItem.updateMany({
      where: { id, tenantId, deletedAt: null },
      data: { tags, updatedAt: now },
    });
  }

  async softDelete(tenantId: string, id: string, now: Date): Promise<void> {
    await db().bankItem.updateMany({ where: { id, tenantId }, data: { deletedAt: now } });
  }

  async search(args: SearchArgs): Promise<{ items: BankItemListEntry[]; total: number }> {
    const where: Prisma.BankItemWhereInput = {
      tenantId: args.tenantId,
      deletedAt: null,
      ...(args.tag !== undefined ? { tags: { has: args.tag } } : {}),
    };
    const [rows, total] = await Promise.all([
      db().bankItem.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (args.page - 1) * args.pageSize,
        take: args.pageSize,
      }),
      db().bankItem.count({ where }),
    ]);
    const versionIds = rows.map((r) => r.currentVersionId).filter((v): v is string => v !== null);
    const versions =
      versionIds.length > 0
        ? await db().bankItemVersion.findMany({
            where: { id: { in: versionIds }, tenantId: args.tenantId },
          })
        : [];
    const byId = new Map(versions.map((v) => [v.id, v as VersionRow]));
    let items = rows.map((r): BankItemListEntry => {
      const v = r.currentVersionId ? byId.get(r.currentVersionId) : undefined;
      return {
        id: r.id,
        tags: r.tags,
        updatedAt: r.updatedAt.toISOString(),
        currentVersion: v
          ? { versionNumber: v.versionNumber, type: v.type, prompt: v.prompt, points: v.points }
          : null,
      };
    });
    // free-text filter on the current prompt (post-fetch; tenant+tag are the indexed predicates)
    if (args.q !== undefined && args.q.trim().length > 0) {
      const needle = args.q.trim().toLowerCase();
      items = items.filter((i) => i.currentVersion?.prompt.toLowerCase().includes(needle));
    }
    return { items, total };
  }
}
