import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { DomainEvent } from '@repo/shared-kernel';

import { IdentityProviderConfig } from '../domain/identity-provider-config';
import type {
  CreateFlowInput,
  FederationFlowRecord,
  FederationRepository,
  LinkRow,
  ProviderRow,
} from '../domain/ports';

const db = () => getClient('primary');

const toEvent = (e: {
  name: string;
  tenantId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
}): DomainEvent => ({
  name: e.name,
  occurredAt: e.occurredAt,
  tenantId: e.tenantId,
  payload: e.payload,
});

/**
 * Prisma federation repository (040, Art. XII/XIV). Provider config CRUD (soft-delete); identity links
 * keyed by `(tenantId, providerId, externalSubject)`; the single-use `FederationFlow` claim via a guarded
 * `updateMany` (`consumedAt: null`) so a replayed callback finds it consumed; domain events appended to
 * the 003 outbox in the SAME write tx as the state change. Tenancy is filtered in every query (Art. IV).
 */
@Injectable()
export class PrismaFederationRepository implements FederationRepository {
  async createProvider(c: IdentityProviderConfig): Promise<void> {
    const s = c.snapshot();
    await db().identityProviderConfig.create({
      data: {
        id: s.id,
        tenantId: s.tenantId,
        kind: s.kind,
        displayName: s.displayName,
        enabled: s.enabled,
        configCiphertext: new Uint8Array(s.configCiphertext),
        matchClaim: s.matchClaim,
        jitMode: s.jitMode,
        jitEmailDomains: s.jitEmailDomains,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        deletedAt: s.deletedAt,
      },
    });
  }

  async saveProvider(c: IdentityProviderConfig): Promise<void> {
    const s = c.snapshot();
    await db().identityProviderConfig.update({
      where: { id: s.id },
      data: {
        displayName: s.displayName,
        enabled: s.enabled,
        configCiphertext: new Uint8Array(s.configCiphertext),
        matchClaim: s.matchClaim,
        jitMode: s.jitMode,
        jitEmailDomains: s.jitEmailDomains,
        updatedAt: s.updatedAt,
        deletedAt: s.deletedAt,
      },
    });
  }

  async findProvider(tenantId: string, providerId: string): Promise<IdentityProviderConfig | null> {
    const row = await db().identityProviderConfig.findFirst({
      where: { id: providerId, tenantId, deletedAt: null },
    });
    if (!row) return null;
    return IdentityProviderConfig.rehydrate({
      id: row.id,
      tenantId: row.tenantId,
      kind: row.kind as 'oidc' | 'saml',
      displayName: row.displayName,
      enabled: row.enabled,
      configCiphertext: Buffer.from(row.configCiphertext),
      matchClaim: row.matchClaim as 'email' | 'subject',
      jitMode: row.jitMode as 'disabled' | 'domain_allowlist' | 'any',
      jitEmailDomains: row.jitEmailDomains,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt,
    });
  }

  async listProviders(tenantId: string): Promise<ProviderRow[]> {
    const rows = await db().identityProviderConfig.findMany({
      where: { tenantId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    // Never reflect `configCiphertext` back (FR-017).
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as 'oidc' | 'saml',
      displayName: r.displayName,
      enabled: r.enabled,
      matchClaim: r.matchClaim as 'email' | 'subject',
      jitMode: r.jitMode as 'disabled' | 'domain_allowlist' | 'any',
    }));
  }

  async createFlow(input: CreateFlowInput): Promise<void> {
    await db().federationFlow.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        providerId: input.providerId,
        state: input.state,
        nonce: input.nonce,
        pkceVerifier: input.pkceVerifier,
        expiresAt: input.expiresAt,
      },
    });
  }

  async claimFlow(
    tenantId: string,
    state: string,
    now: Date,
  ): Promise<FederationFlowRecord | null> {
    // Guarded single-use claim: only an unconsumed, unexpired flow is claimable (race-safe).
    const claimed = await db().federationFlow.updateMany({
      where: { tenantId, state, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (claimed.count === 0) return null;
    const row = await db().federationFlow.findFirst({ where: { tenantId, state } });
    return row ? toFlowRecord(row) : null;
  }

  async setFlowPending(
    flowId: string,
    pendingLinkAccountId: string,
    pendingExternalSubject: string,
  ): Promise<void> {
    await db().federationFlow.update({
      where: { id: flowId },
      data: { pendingLinkAccountId, pendingExternalSubject },
    });
  }

  async findFlowById(tenantId: string, flowId: string): Promise<FederationFlowRecord | null> {
    const row = await db().federationFlow.findFirst({ where: { id: flowId, tenantId } });
    return row ? toFlowRecord(row) : null;
  }

  async claimFlowById(
    tenantId: string,
    flowId: string,
    now: Date,
  ): Promise<FederationFlowRecord | null> {
    const claimed = await db().federationFlow.updateMany({
      where: { id: flowId, tenantId, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (claimed.count === 0) return null;
    const row = await db().federationFlow.findFirst({ where: { id: flowId, tenantId } });
    return row ? toFlowRecord(row) : null;
  }

  async deleteExpiredFlows(now: Date): Promise<number> {
    const res = await db().federationFlow.deleteMany({ where: { expiresAt: { lt: now } } });
    return res.count;
  }

  async findLink(
    tenantId: string,
    providerId: string,
    externalSubject: string,
  ): Promise<{ id: string; accountId: string } | null> {
    const row = await db().federatedIdentityLink.findUnique({
      where: { tenantId_providerId_externalSubject: { tenantId, providerId, externalSubject } },
    });
    return row ? { id: row.id, accountId: row.accountId } : null;
  }

  async createLink(input: {
    id: string;
    tenantId: string;
    accountId: string;
    providerId: string;
    externalSubject: string;
    linkedAt: Date;
    event: { name: string; tenantId: string; payload: Record<string, unknown>; occurredAt: Date };
  }): Promise<void> {
    try {
      await db().$transaction(async (tx) => {
        await tx.federatedIdentityLink.create({
          data: {
            id: input.id,
            tenantId: input.tenantId,
            accountId: input.accountId,
            providerId: input.providerId,
            externalSubject: input.externalSubject,
            linkedAt: input.linkedAt,
          },
        });
        await appendToOutbox(tx, toEvent(input.event), {
          aggregateType: 'FederatedIdentityLink',
          aggregateId: input.id,
          tenantId: input.tenantId,
        });
      });
    } catch (e) {
      // A concurrent identical link (same subject) is a no-op — the same person reaches the same account.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return;
      throw e;
    }
  }

  async listLinks(tenantId: string, accountId: string): Promise<LinkRow[]> {
    const rows = await db().federatedIdentityLink.findMany({
      where: { tenantId, accountId },
      orderBy: { linkedAt: 'asc' },
    });
    if (rows.length === 0) return [];
    const providers = await db().identityProviderConfig.findMany({
      where: { tenantId, id: { in: rows.map((r) => r.providerId) } },
      select: { id: true, displayName: true },
    });
    const nameById = new Map(providers.map((p) => [p.id, p.displayName]));
    return rows.map((r) => ({
      id: r.id,
      accountId: r.accountId,
      providerId: r.providerId,
      externalSubject: r.externalSubject,
      providerDisplayName: nameById.get(r.providerId) ?? 'Identity provider',
      linkedAt: r.linkedAt,
    }));
  }

  async findLinkById(tenantId: string, linkId: string): Promise<LinkRow | null> {
    const r = await db().federatedIdentityLink.findFirst({ where: { id: linkId, tenantId } });
    if (!r) return null;
    const provider = await db().identityProviderConfig.findFirst({
      where: { id: r.providerId, tenantId },
      select: { displayName: true },
    });
    return {
      id: r.id,
      accountId: r.accountId,
      providerId: r.providerId,
      externalSubject: r.externalSubject,
      providerDisplayName: provider?.displayName ?? 'Identity provider',
      linkedAt: r.linkedAt,
    };
  }

  async deleteLink(tenantId: string, accountId: string, linkId: string): Promise<boolean> {
    const res = await db().federatedIdentityLink.deleteMany({
      where: { id: linkId, tenantId, accountId },
    });
    return res.count > 0;
  }

  async findAccountByEmail(
    tenantId: string,
    email: string,
  ): Promise<{ id: string; hasPassword: boolean } | null> {
    const a = await db().account.findFirst({
      where: { tenantId, email, deletedAt: null },
      select: { id: true, passwordHash: true },
    });
    return a ? { id: a.id, hasPassword: a.passwordHash.length > 0 } : null;
  }

  async accountHasPassword(tenantId: string, accountId: string): Promise<boolean> {
    const a = await db().account.findFirst({
      where: { id: accountId, tenantId, deletedAt: null },
      select: { passwordHash: true },
    });
    return a !== null && a.passwordHash.length > 0;
  }
}

const toFlowRecord = (row: {
  id: string;
  tenantId: string;
  providerId: string;
  state: string;
  nonce: string | null;
  pkceVerifier: string | null;
  pendingLinkAccountId: string | null;
  pendingExternalSubject: string | null;
  expiresAt: Date;
  consumedAt: Date | null;
}): FederationFlowRecord => ({
  id: row.id,
  tenantId: row.tenantId,
  providerId: row.providerId,
  state: row.state,
  nonce: row.nonce,
  pkceVerifier: row.pkceVerifier,
  pendingLinkAccountId: row.pendingLinkAccountId,
  pendingExternalSubject: row.pendingExternalSubject,
  expiresAt: row.expiresAt,
  consumedAt: row.consumedAt,
});
