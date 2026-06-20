import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import {
  ConsentRequiredFederationError,
  JitNotAllowedError,
  LastFactorError,
  ProofRequiredError,
} from '../domain/errors';
import { FederatedAssertion } from '../domain/federated-assertion';
import { IdentityProviderConfig } from '../domain/identity-provider-config';
import type {
  FederationFlowRecord,
  FederationRepository,
  OidcPort,
  SamlPort,
  SecretBoxPort,
  SignInPolicyReaderPort,
  SocialProviderRegistryPort,
} from '../domain/ports';
import { FederationService, type MinorGatePort } from './federation.service';

// ---- fakes ----
const secretBox: SecretBoxPort = {
  seal: (p) => Buffer.from(`enc:${p}`),
  open: (c) => c.toString().slice(4),
};

class FakeRepo implements FederationRepository {
  providers = new Map<string, IdentityProviderConfig>();
  flows = new Map<string, FederationFlowRecord>();
  flowsByState = new Map<string, string>();
  links: {
    id: string;
    tenantId: string;
    accountId: string;
    providerId: string;
    externalSubject: string;
  }[] = [];
  accounts = new Map<string, { id: string; hasPassword: boolean }>(); // key: tenant|email

  async createProvider(c: IdentityProviderConfig) {
    this.providers.set(c.id, c);
  }
  async saveProvider(c: IdentityProviderConfig) {
    this.providers.set(c.id, c);
  }
  async findProvider(_t: string, id: string) {
    return this.providers.get(id) ?? null;
  }
  async listProviders() {
    return [];
  }
  async createFlow(input: {
    id: string;
    tenantId: string;
    providerId: string;
    state: string;
    nonce: string | null;
    pkceVerifier: string | null;
    expiresAt: Date;
  }) {
    this.flows.set(input.id, {
      ...input,
      pendingLinkAccountId: null,
      pendingExternalSubject: null,
      consumedAt: null,
    });
    this.flowsByState.set(input.state, input.id);
  }
  async claimFlow(_t: string, state: string, now: Date) {
    const id = this.flowsByState.get(state);
    if (!id) return null;
    const f = this.flows.get(id);
    if (!f || f.consumedAt !== null || f.expiresAt <= now) return null;
    f.consumedAt = now;
    return { ...f };
  }
  async setFlowPending(flowId: string, acc: string, subj: string) {
    const f = this.flows.get(flowId);
    if (f) {
      f.pendingLinkAccountId = acc;
      f.pendingExternalSubject = subj;
    }
  }
  async findFlowById(_t: string, id: string) {
    return this.flows.get(id) ?? null;
  }
  async claimFlowById(_t: string, id: string, now: Date) {
    const f = this.flows.get(id);
    if (!f || f.consumedAt !== null || f.expiresAt <= now) return null;
    f.consumedAt = now;
    return { ...f };
  }
  async deleteExpiredFlows() {
    return 0;
  }
  async findLink(_t: string, providerId: string, subj: string) {
    const l = this.links.find((x) => x.providerId === providerId && x.externalSubject === subj);
    return l ? { id: l.id, accountId: l.accountId } : null;
  }
  async createLink(input: {
    id: string;
    tenantId: string;
    accountId: string;
    providerId: string;
    externalSubject: string;
  }) {
    this.links.push(input);
  }
  async listLinks(_t: string, accountId: string) {
    return this.links
      .filter((l) => l.accountId === accountId)
      .map((l) => ({
        id: l.id,
        accountId: l.accountId,
        providerId: l.providerId,
        externalSubject: l.externalSubject,
        providerDisplayName: 'P',
        linkedAt: new Date(),
      }));
  }
  async findLinkById(_t: string, id: string) {
    const l = this.links.find((x) => x.id === id);
    return l
      ? {
          id: l.id,
          accountId: l.accountId,
          providerId: l.providerId,
          externalSubject: l.externalSubject,
          providerDisplayName: 'P',
          linkedAt: new Date(),
        }
      : null;
  }
  async deleteLink(_t: string, accountId: string, id: string) {
    const before = this.links.length;
    this.links = this.links.filter((l) => !(l.id === id && l.accountId === accountId));
    return this.links.length < before;
  }
  async findAccountByEmail(t: string, email: string) {
    return this.accounts.get(`${t}|${email}`) ?? null;
  }
  async accountHasPassword() {
    return false;
  }
}

const oidc: OidcPort = {
  discoveryStart: async () => ({
    redirectUrl: 'https://idp/auth',
    state: 's',
    nonce: 'n',
    pkceVerifier: 'v',
  }),
  exchangeCode: async () =>
    FederatedAssertion.fromClaims({
      externalSubject: 'sub-1',
      email: 'new@school.edu',
      displayName: 'New',
    }),
};
const saml: SamlPort = {
  buildAuthnRequest: async () => ({ redirectUrl: 'https://idp/saml' }),
  validateResponse: async () =>
    FederatedAssertion.fromClaims({
      externalSubject: 'sub-1',
      email: 'new@school.edu',
      displayName: 'New',
    }),
};
const social: SocialProviderRegistryPort = { presetFor: () => null };

const policyReader = (overrides: Record<string, string> = {}): SignInPolicyReaderPort => ({
  resolve: async () => ({ jitEmailDomains: 'school.edu', ...overrides }),
});

type IssuedSession = { accountId: string };
const makeAuth = () => {
  const created: string[] = [];
  const issued: IssuedSession[] = [];
  const auth = {
    createFederatedAccount: async (_t: string, _email: string) => {
      const id = randomUUID();
      created.push(id);
      return id;
    },
    issueSessionForAccount: async (_t: string, accountId: string) => {
      issued.push({ accountId });
      return { accessToken: 'a', refreshToken: 'r', sessionId: 's' };
    },
    verifyAccountPassword: async (_t: string, _acc: string, password: string) =>
      password === 'correct',
  };
  return { auth, created, issued };
};

const ID = { uuid: () => randomUUID() };
const CLOCK = { now: () => new Date('2026-06-20T12:00:00Z') };

// A step-up stub that always resolves to a full session (these cases cover non-MFA members); the dedicated
// step-up tests live in sign-in-step-up.service.test.ts + the integration suite. FederationService only
// ever calls stepUp.decide, so a single-method stub suffices.
const stepUpStub = { decide: async () => ({ kind: 'session' as const }) };

const make = (
  repo: FakeRepo,
  authStub: ReturnType<typeof makeAuth>['auth'],
  reader: SignInPolicyReaderPort,
  minorGate?: MinorGatePort,
) => {
  const svc = new FederationService(
    repo,
    oidc,
    saml,
    secretBox,
    social,
    reader,
    ID,
    CLOCK,
    authStub as never,
    new PolicyService(),
    stepUpStub as never,
  );
  if (minorGate) svc.setMinorGate(minorGate);
  return svc;
};

const seedProvider = async (repo: FakeRepo, kind: 'oidc' | 'saml' = 'oidc') => {
  const p = IdentityProviderConfig.configure({
    id: 'prov-1',
    tenantId: 't1',
    kind,
    displayName: 'Acme',
    configCiphertext: secretBox.seal(
      JSON.stringify({
        issuer: 'https://idp',
        clientId: 'c',
        clientSecret: 's',
        scopes: ['openid', 'email'],
      }),
    ),
    occurredAt: CLOCK.now(),
  });
  p.enable(CLOCK.now());
  await repo.createProvider(p);
  return p;
};

const startFlow = async (repo: FakeRepo) => {
  await repo.createFlow({
    id: 'flow-1',
    tenantId: 't1',
    providerId: 'prov-1',
    state: 's',
    nonce: 'n',
    pkceVerifier: 'v',
    expiresAt: new Date('2026-06-20T12:05:00Z'),
  });
};

describe('FederationService (040 use cases)', () => {
  let repo: FakeRepo;
  beforeEach(() => {
    repo = new FakeRepo();
  });

  it('JIT-creates a learner + links + issues a session for a new identity on an allowed domain', async () => {
    await seedProvider(repo);
    await startFlow(repo);
    const { auth, created, issued } = makeAuth();
    const svc = make(repo, auth, policyReader());
    await svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app');
    expect(created).toHaveLength(1);
    expect(issued).toHaveLength(1);
    expect(repo.links).toHaveLength(1);
  });

  it('refuses JIT for a domain not on the allow-list (JIT_NOT_ALLOWED)', async () => {
    await seedProvider(repo);
    await startFlow(repo);
    const { auth } = makeAuth();
    const svc = make(repo, auth, policyReader({ jitEmailDomains: 'other.com' }));
    await expect(
      svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app'),
    ).rejects.toBeInstanceOf(JitNotAllowedError);
  });

  it('refuses to auto-link a provider email matching a LOCAL account — PROOF_REQUIRED (anti-takeover)', async () => {
    await seedProvider(repo);
    await startFlow(repo);
    repo.accounts.set('t1|new@school.edu', { id: 'local-1', hasPassword: true });
    const { auth, issued } = makeAuth();
    const svc = make(repo, auth, policyReader());
    await expect(
      svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app'),
    ).rejects.toBeInstanceOf(ProofRequiredError);
    expect(issued).toHaveLength(0); // NO session granted
    expect(repo.links).toHaveLength(0); // NO link bound
  });

  it('confirmLinkProof binds the link and issues a session only with correct credentials', async () => {
    await seedProvider(repo);
    await startFlow(repo);
    repo.accounts.set('t1|new@school.edu', { id: 'local-1', hasPassword: true });
    const { auth, issued } = makeAuth();
    const svc = make(repo, auth, policyReader());
    let flowId = '';
    try {
      await svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app');
    } catch (e) {
      flowId = (e as ProofRequiredError).flowId;
    }
    // wrong password fails closed
    await expect(
      svc.confirmLinkProof(
        't1',
        { flowId, email: 'new@school.edu', password: 'wrong' },
        null,
        null,
      ),
    ).rejects.toThrow();
    // a replay of a consumed flow cannot be re-used; re-stash a fresh flow for the happy path
    repo.accounts.set('t1|new@school.edu', { id: 'local-1', hasPassword: true });
    const svc2 = make(repo, auth, policyReader());
    await repo.createFlow({
      id: 'flow-proof',
      tenantId: 't1',
      providerId: 'prov-1',
      state: randomUUID(),
      nonce: null,
      pkceVerifier: null,
      expiresAt: new Date('2026-06-20T12:05:00Z'),
    });
    await repo.setFlowPending('flow-proof', 'local-1', 'sub-1');
    await svc2.confirmLinkProof(
      't1',
      { flowId: 'flow-proof', email: 'new@school.edu', password: 'correct' },
      null,
      null,
    );
    expect(issued.some((i) => i.accountId === 'local-1')).toBe(true);
    expect(repo.links.some((l) => l.accountId === 'local-1')).toBe(true);
  });

  it('an existing federated link reaches the same account directly (no duplicate)', async () => {
    await seedProvider(repo);
    await startFlow(repo);
    repo.links.push({
      id: 'l1',
      tenantId: 't1',
      accountId: 'acc-existing',
      providerId: 'prov-1',
      externalSubject: 'sub-1',
    });
    const { auth, created, issued } = makeAuth();
    const svc = make(repo, auth, policyReader());
    await svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app');
    expect(created).toHaveLength(0);
    expect(issued[0]?.accountId).toBe('acc-existing');
  });

  it('a replayed callback (consumed flow) is refused with no session', async () => {
    await seedProvider(repo);
    await startFlow(repo);
    const { auth, issued } = makeAuth();
    const svc = make(repo, auth, policyReader());
    await svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app');
    await expect(
      svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app'),
    ).rejects.toThrow();
    expect(issued).toHaveLength(1);
  });

  it('a minor without satisfied guardian consent is denied fail-closed (CONSENT_REQUIRED)', async () => {
    await seedProvider(repo);
    await startFlow(repo);
    const { auth, issued } = makeAuth();
    const gate: MinorGatePort = { isFederatedSignInAllowed: async () => false };
    const svc = make(repo, auth, policyReader(), gate);
    await expect(
      svc.completeOidc('t1', 'prov-1', { code: 'c', state: 's' }, null, null, 'https://app'),
    ).rejects.toBeInstanceOf(ConsentRequiredFederationError);
    expect(issued).toHaveLength(0);
  });

  it('unlink refuses to remove the last sign-in method (LAST_FACTOR)', async () => {
    const { auth } = makeAuth();
    const svc = make(repo, auth, policyReader());
    repo.links.push({
      id: 'l1',
      tenantId: 't1',
      accountId: 'a1',
      providerId: 'prov-1',
      externalSubject: 'sub-1',
    });
    const actor: Principal = { accountId: 'a1', tenantId: 't1', role: 'learner' };
    await expect(svc.unlinkIdentity(actor, 'l1', false, false)).rejects.toBeInstanceOf(
      LastFactorError,
    );
    // with a password present, the unlink is allowed
    await expect(svc.unlinkIdentity(actor, 'l1', true, false)).resolves.toBeUndefined();
  });
});
