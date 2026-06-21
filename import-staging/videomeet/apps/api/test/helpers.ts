import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuditEvent, Prisma, PrismaClient } from '@repo/database';
import type { OrgRole } from '@repo/shared';
import { AppModule } from '../src/app.module.js';
import { API_JSON_BODY_LIMIT } from '../src/config/body-limit.js';
import { PRISMA } from '../src/database/database.module.js';
import { DevMailboxAdapter } from '../src/email/dev-mailbox.adapter.js';

/** Strong test password that passes policy and is not on the breach list. */
export const PASSWORD = 'correct horse battery staple 1';

export interface ApiResponse {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

export interface Harness {
  app: INestApplication;
  baseUrl: string;
  prisma: PrismaClient;
  mailbox: DevMailboxAdapter;
  close(): Promise<void>;
}

type ClassRef = new (...args: never[]) => unknown;

/** A provider override applied to the test module (token → class or value). */
export interface ProviderOverride {
  provide: unknown;
  useClass?: ClassRef;
  useValue?: unknown;
}

export async function createHarness(
  extraModules: ClassRef[] = [],
  overrides: ProviderOverride[] = [],
): Promise<Harness> {
  let builder = Test.createTestingModule({
    imports: [AppModule, ...extraModules],
  });
  for (const override of overrides) {
    const ob = builder.overrideProvider(override.provide);
    builder =
      override.useValue !== undefined
        ? ob.useValue(override.useValue)
        : ob.useClass(override.useClass as ClassRef);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    logger: false,
  });
  // Match main.ts — raise the JSON body limit so brand-asset logo uploads (base64 image
  // bodies near the 2 MiB ceiling) reach the handler (the service enforces the limit).
  app.useBodyParser('json', { limit: API_JSON_BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: API_JSON_BODY_LIMIT, extended: true });
  await app.init();
  await app.listen(0);
  const baseUrl = await app.getUrl();
  const prisma = app.get<PrismaClient>(PRISMA);
  const mailbox = app.get(DevMailboxAdapter);
  return {
    app,
    baseUrl,
    prisma,
    mailbox,
    close: async () => {
      await app.close();
    },
  };
}

export async function api(
  harness: Harness,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  options: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(options.token !== undefined
      ? { authorization: `Bearer ${options.token}` }
      : {}),
    ...(options.headers ?? {}),
  };
  const response = await fetch(`${harness.baseUrl}${path}`, {
    method,
    headers,
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = { raw: text };
    }
  }
  return { status: response.status, body, headers: response.headers };
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 12)}@members.test`.toLowerCase();
}

export interface TestAccount {
  accountId: string;
  email: string;
  password: string;
  accessToken: string;
  refreshToken: string;
}

/** Sign-up + verify (via DevMailbox token) — no session yet. */
export async function signupVerified(
  harness: Harness,
  options: { email?: string; password?: string; displayName?: string } = {},
): Promise<{ accountId: string; email: string; password: string }> {
  const email = options.email ?? uniqueEmail('user');
  const password = options.password ?? PASSWORD;
  const signup = await api(harness, 'POST', '/auth/signup', {
    body: {
      email,
      displayName: options.displayName ?? 'Test User',
      password,
      termsVersion: process.env['TERMS_CURRENT_VERSION'] ?? '2026-06-01',
    },
  });
  if (signup.status !== 201) {
    throw new Error(`signup failed: ${signup.status} ${JSON.stringify(signup.body)}`);
  }
  const accountId = (signup.body['account'] as { id: string }).id;

  const message = harness.mailbox.lastTo(email, 'verification');
  if (message === undefined) throw new Error('no verification email captured');
  const verify = await api(harness, 'POST', '/auth/verify-email', {
    body: { token: message.data['token'] },
  });
  if (verify.status !== 200) {
    throw new Error(`verify failed: ${verify.status} ${JSON.stringify(verify.body)}`);
  }
  return { accountId, email, password };
}

export async function signin(
  harness: Harness,
  email: string,
  password: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  const response = await api(harness, 'POST', '/auth/signin', {
    body: { email, password },
  });
  if (response.status !== 200 || response.body['status'] !== 'ok') {
    throw new Error(
      `signin failed: ${response.status} ${JSON.stringify(response.body)}`,
    );
  }
  return {
    accessToken: response.body['accessToken'] as string,
    refreshToken: response.body['refreshToken'] as string,
  };
}

/** Sign-up + verify + sign-in. */
export async function createAccount(
  harness: Harness,
  options: { email?: string; password?: string; displayName?: string } = {},
): Promise<TestAccount> {
  const { accountId, email, password } = await signupVerified(
    harness,
    options,
  );
  const tokens = await signin(harness, email, password);
  return { accountId, email, password, ...tokens };
}

/**
 * Seeds mfaState=ENABLED directly at the database layer (recorded decision
 * 11 in tasks.md) so privileged actors exist before US4's enrollment
 * endpoints are exercised. Call AFTER sign-in (an enabled account gets the
 * mfa_required sign-in branch).
 */
export async function seedMfaEnabled(
  harness: Harness,
  accountId: string,
): Promise<void> {
  await harness.prisma.account.update({
    where: { id: accountId },
    data: { mfaState: 'ENABLED', mfaEnabledAt: new Date() },
  });
}

export interface TestOrg {
  orgId: string;
  owner: TestAccount & { membershipId: string };
}

/** Verified owner (MFA-seeded) + organization. */
export async function createOrgWithOwner(
  harness: Harness,
  name = `Org ${randomUUID().slice(0, 8)}`,
): Promise<TestOrg> {
  const owner = await createAccount(harness, { displayName: 'Org Owner' });
  await seedMfaEnabled(harness, owner.accountId);
  const response = await api(harness, 'POST', '/orgs', {
    token: owner.accessToken,
    body: { name },
  });
  if (response.status !== 201) {
    throw new Error(
      `org create failed: ${response.status} ${JSON.stringify(response.body)}`,
    );
  }
  const orgId = (response.body['organization'] as { id: string }).id;
  const membershipId = (response.body['membership'] as { id: string }).id;
  return { orgId, owner: { ...owner, membershipId } };
}

export interface TestMember extends TestAccount {
  membershipId: string;
  role: OrgRole;
}

/** Invite (by the owner) + accept from a fresh verified account. */
export async function addMember(
  harness: Harness,
  org: TestOrg,
  role: OrgRole,
  options: { displayName?: string; seedMfa?: boolean } = {},
): Promise<TestMember> {
  const email = uniqueEmail(role.toLowerCase());
  const invite = await api(
    harness,
    'POST',
    `/orgs/${org.orgId}/invitations`,
    { token: org.owner.accessToken, body: { email, role } },
  );
  if (invite.status !== 201) {
    throw new Error(
      `invite failed: ${invite.status} ${JSON.stringify(invite.body)}`,
    );
  }
  const message = harness.mailbox.lastTo(email, 'invitation');
  if (message === undefined) throw new Error('no invitation email captured');

  const member = await createAccount(harness, {
    email,
    displayName: options.displayName ?? `Member ${role}`,
  });
  const accept = await api(
    harness,
    'POST',
    `/invitations/${message.data['token']}/accept`,
    { token: member.accessToken, body: {} },
  );
  if (accept.status !== 200) {
    throw new Error(
      `accept failed: ${accept.status} ${JSON.stringify(accept.body)}`,
    );
  }
  if (options.seedMfa === true) {
    await seedMfaEnabled(harness, member.accountId);
  }
  return {
    ...member,
    role,
    membershipId: (accept.body['membership'] as { id: string }).id,
  };
}

export async function findAuditEvents(
  harness: Harness,
  where: Prisma.AuditEventWhereInput,
): Promise<AuditEvent[]> {
  return harness.prisma.auditEvent.findMany({
    where,
    orderBy: { createdAt: 'desc' },
  });
}

export interface SeededMember {
  accountId: string;
  email: string;
  membershipId: string;
  role: OrgRole;
  accessToken: string;
  sessionId: string;
}

/**
 * Fast-path member seeding for matrix/isolation suites: account +
 * membership + session rows directly at the database layer, plus a real
 * signed access token (recorded decision 11 — privileged actors are seeded
 * `mfaState=ENABLED`; the gate's own behavior is proven by T030/T050/T069).
 */
export async function seedMemberWithSession(
  harness: Harness,
  orgId: string,
  role: OrgRole,
  options: { mfaEnabled?: boolean; displayName?: string } = {},
): Promise<SeededMember> {
  const { TokenService } = await import('../src/auth/token.service.js');
  const email = uniqueEmail(`seed-${role.toLowerCase()}`);
  const account = await harness.prisma.account.create({
    data: {
      email,
      displayName: options.displayName ?? `Seeded ${role}`,
      passwordHash: 'seeded-no-password',
      emailVerifiedAt: new Date(),
      ...(options.mfaEnabled === true
        ? { mfaState: 'ENABLED' as const, mfaEnabledAt: new Date() }
        : {}),
    },
  });
  const membership = await harness.prisma.membership.create({
    data: { organizationId: orgId, accountId: account.id, role },
  });
  const sessionId = randomUUID();
  await harness.prisma.session.create({
    data: {
      id: sessionId,
      accountId: account.id,
      refreshTokenHash: `seeded-${randomUUID()}`,
      absoluteExpiresAt: new Date(Date.now() + 30 * 86_400_000),
    },
  });
  const tokens = harness.app.get(TokenService);
  const accessToken = await tokens.signAccessToken({
    sub: account.id,
    sid: sessionId,
  });
  return {
    accountId: account.id,
    email,
    membershipId: membership.id,
    role,
    accessToken,
    sessionId,
  };
}

/** Raw invitation token captured from the DevMailbox for an address. */
export function invitationTokenFor(harness: Harness, email: string): string {
  const message = harness.mailbox.lastTo(email, 'invitation');
  if (message === undefined) throw new Error('no invitation email captured');
  return message.data['token'] as string;
}
