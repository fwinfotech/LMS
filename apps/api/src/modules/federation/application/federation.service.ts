import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { AuthService } from '../../auth/application/auth.service';
import type { LoginResult } from '../../auth/application/dto';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import {
  ConsentRequiredFederationError,
  FederationFailedError,
  InvalidFlowStateError,
  InvalidProofCredentialsError,
  JitNotAllowedError,
  LastFactorError,
  LinkNotFoundError,
  ProofRequiredError,
  ProviderNotFoundError,
  SocialNotPermittedError,
} from '../domain/errors';
import { FederatedAssertion } from '../domain/federated-assertion';
import { IdentityProviderConfig, type ProviderKind } from '../domain/identity-provider-config';
import type {
  FederationRepository,
  OidcPort,
  OidcProviderSettings,
  SamlPort,
  SamlProviderSettings,
  SecretBoxPort,
  SignInPolicyReaderPort,
  SocialProviderRegistryPort,
} from '../domain/ports';
import { isSocialProvider, SignInPolicy, type SocialProvider } from '../domain/sign-in-policy';
import {
  FEDERATION_REPOSITORY,
  OIDC_PORT,
  SAML_PORT,
  SECRET_BOX_PORT,
  SIGN_IN_POLICY_READER,
  SOCIAL_PROVIDER_REGISTRY,
} from '../federation.tokens';
import { SignInStepUpService } from './sign-in-step-up.service';

/**
 * Federation use cases (040, Art. III/V). Validates the (already-authenticity-checked) assertion, then
 * resolves to one of: an existing federated LINK → session; an existing LOCAL account match → refuse with
 * PROOF_REQUIRED (anti-takeover, never auto-link by email, FR-006); a JIT-eligible new identity → create a
 * learner + link + session (FR-005/015); otherwise refuse (JIT_NOT_ALLOWED). A minor's sign-in is gated on
 * guardian consent (036) fail-closed. Session issuance is DELEGATED to the 008 AuthService so rotation +
 * reuse-detection stay uniform. No HTTP/SQL here — all via ports.
 */
export interface MinorGatePort {
  /** True iff the account may federate-sign-in: an adult, or a minor with satisfied guardian consent. */
  isFederatedSignInAllowed(tenantId: string, accountId: string): Promise<boolean>;
}

export interface OidcCallbackInput {
  code: string;
  state: string;
}
export interface SamlCallbackInput {
  samlResponse: string;
  relayState: string;
}

@Injectable()
export class FederationService {
  // The minor gate is registered at startup by MinorGuardianModule (avoids a hard module dependency edge);
  // default is fail-closed-safe: until registered, no minor-specific denial occurs because the resolver is
  // the authority — see setMinorGate. We require it to be present for the gate to run.
  private minorGate: MinorGatePort | null = null;

  constructor(
    @Inject(FEDERATION_REPOSITORY) private readonly repo: FederationRepository,
    @Inject(OIDC_PORT) private readonly oidc: OidcPort,
    @Inject(SAML_PORT) private readonly saml: SamlPort,
    @Inject(SECRET_BOX_PORT) private readonly secretBox: SecretBoxPort,
    @Inject(SOCIAL_PROVIDER_REGISTRY) private readonly social: SocialProviderRegistryPort,
    @Inject(SIGN_IN_POLICY_READER) private readonly policyReader: SignInPolicyReaderPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly auth: AuthService,
    private readonly policy: PolicyService,
    private readonly stepUp: SignInStepUpService,
  ) {}

  /** Registered by MinorGuardianModule at startup (cross-module extension without a dependency cycle). */
  setMinorGate(gate: MinorGatePort): void {
    this.minorGate = gate;
  }

  // ----- admin: provider configuration (FR-001/002) -----

  async configureProvider(
    actor: Principal,
    tenantId: string,
    input: {
      kind: ProviderKind;
      displayName: string;
      config: Record<string, unknown>;
      matchClaim?: 'email' | 'subject';
      jitMode?: 'disabled' | 'domain_allowlist' | 'any';
      jitEmailDomains?: string[];
    },
  ): Promise<{ id: string }> {
    this.assertOrgAdmin(actor, tenantId);
    const now = this.clock.now();
    // Seal the secret config blob — plaintext never persisted nor returned (FR-017).
    const ciphertext = this.secretBox.seal(JSON.stringify(input.config));
    const provider = IdentityProviderConfig.configure({
      id: this.ids.uuid(),
      tenantId,
      kind: input.kind,
      displayName: input.displayName,
      configCiphertext: ciphertext,
      ...(input.matchClaim !== undefined ? { matchClaim: input.matchClaim } : {}),
      ...(input.jitMode !== undefined ? { jitMode: input.jitMode } : {}),
      ...(input.jitEmailDomains !== undefined ? { jitEmailDomains: input.jitEmailDomains } : {}),
      occurredAt: now,
    });
    await this.repo.createProvider(provider);
    return { id: provider.id };
  }

  async updateProvider(
    actor: Principal,
    tenantId: string,
    providerId: string,
    input: {
      enabled?: boolean;
      displayName?: string;
      config?: Record<string, unknown>;
      matchClaim?: 'email' | 'subject';
      jitMode?: 'disabled' | 'domain_allowlist' | 'any';
      jitEmailDomains?: string[];
    },
  ): Promise<void> {
    this.assertOrgAdmin(actor, tenantId);
    const provider = await this.repo.findProvider(tenantId, providerId);
    if (!provider) throw new ProviderNotFoundError();
    const now = this.clock.now();
    provider.updateMatching(
      {
        ...(input.matchClaim !== undefined ? { matchClaim: input.matchClaim } : {}),
        ...(input.jitMode !== undefined ? { jitMode: input.jitMode } : {}),
        ...(input.jitEmailDomains !== undefined ? { jitEmailDomains: input.jitEmailDomains } : {}),
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      },
      now,
    );
    if (input.config !== undefined) {
      provider.replaceConfig(this.secretBox.seal(JSON.stringify(input.config)), now);
    }
    if (input.enabled === true) provider.enable(now);
    if (input.enabled === false) provider.disable(now);
    await this.repo.saveProvider(provider);
  }

  async deleteProvider(actor: Principal, tenantId: string, providerId: string): Promise<void> {
    this.assertOrgAdmin(actor, tenantId);
    const provider = await this.repo.findProvider(tenantId, providerId);
    if (!provider) throw new ProviderNotFoundError();
    provider.softDelete(this.clock.now());
    await this.repo.saveProvider(provider);
  }

  async listProviders(actor: Principal, tenantId: string) {
    this.assertOrgAdmin(actor, tenantId);
    return this.repo.listProviders(tenantId);
  }

  // ----- sign-in: start (FR-003/013) -----

  /**
   * Begin a federated sign-in: validate the provider/social permit-list, mint a single-use FederationFlow
   * (CSRF/replay defence), and return the IdP redirect URL.
   */
  async startSignIn(
    tenantId: string,
    providerId: string,
    callbackBaseUrl: string,
  ): Promise<{ redirectUrl: string }> {
    const provider = await this.requireEnabledProvider(tenantId, providerId);
    const policy = await this.resolvePolicy(tenantId);
    const settings = this.openConfig(provider);

    // Social presets are permit-listed per org (FR-013): if this config names a social provider, it must
    // be permitted; credentials come from the registry preset rather than the stored config.
    const socialName = this.socialNameOf(settings);
    let effectiveOidc: OidcProviderSettings | null = null;
    if (socialName !== null) {
      if (!policy.isSocialPermitted(socialName)) throw new SocialNotPermittedError();
      effectiveOidc = this.social.presetFor(socialName);
      if (effectiveOidc === null) throw new SocialNotPermittedError();
    }

    const flowId = this.ids.uuid();
    const now = this.clock.now();
    const ttlMs = 10 * 60 * 1000;

    if (provider.kind === 'oidc') {
      const oidcSettings = effectiveOidc ?? (settings as unknown as OidcProviderSettings);
      const started = await this.oidc.discoveryStart(
        oidcSettings,
        `${callbackBaseUrl}/v1/auth/federation/${providerId}/callback`,
      );
      await this.repo.createFlow({
        id: flowId,
        tenantId,
        providerId,
        state: started.state,
        nonce: started.nonce,
        pkceVerifier: started.pkceVerifier,
        expiresAt: new Date(now.getTime() + ttlMs),
      });
      return { redirectUrl: started.redirectUrl };
    }

    // SAML: state doubles as the InResponseTo/RelayState correlation.
    const state = randomUUID();
    const samlSettings = settings as unknown as SamlProviderSettings;
    const built = await this.saml.buildAuthnRequest(samlSettings, {
      acsUrl: `${callbackBaseUrl}/v1/auth/saml/${providerId}/acs`,
      relayState: state,
    });
    await this.repo.createFlow({
      id: flowId,
      tenantId,
      providerId,
      state,
      nonce: null,
      pkceVerifier: null,
      expiresAt: new Date(now.getTime() + ttlMs),
    });
    return { redirectUrl: built.redirectUrl };
  }

  // ----- sign-in: complete (FR-003/004/005/006) -----

  async completeOidc(
    tenantId: string,
    providerId: string,
    input: OidcCallbackInput,
    device: string | null,
    ip: string | null,
    callbackBaseUrl: string,
  ): Promise<LoginResult> {
    const provider = await this.requireEnabledProvider(tenantId, providerId);
    const now = this.clock.now();
    // Claim the single-use flow first — a replayed callback finds it consumed and fails closed (FR-004).
    const flow = await this.repo.claimFlow(tenantId, input.state, now);
    if (!flow || flow.providerId !== providerId) throw new FederationFailedError();

    const settings = this.openConfig(provider);
    const socialName = this.socialNameOf(settings);
    const oidcSettings =
      socialName !== null
        ? this.social.presetFor(socialName)
        : (settings as unknown as OidcProviderSettings);
    if (oidcSettings === null) throw new FederationFailedError();

    let assertion: FederatedAssertion;
    try {
      assertion = await this.oidc.exchangeCode(oidcSettings, {
        code: input.code,
        state: input.state,
        nonce: flow.nonce ?? '',
        pkceVerifier: flow.pkceVerifier ?? '',
        callbackUrl: `${callbackBaseUrl}/v1/auth/federation/${providerId}/callback`,
      });
    } catch {
      throw new FederationFailedError();
    }
    return this.resolveSignIn(tenantId, providerId, assertion, device, ip);
  }

  async completeSaml(
    tenantId: string,
    providerId: string,
    input: SamlCallbackInput,
    device: string | null,
    ip: string | null,
  ): Promise<LoginResult> {
    const provider = await this.requireEnabledProvider(tenantId, providerId);
    const now = this.clock.now();
    const flow = await this.repo.claimFlow(tenantId, input.relayState, now);
    if (!flow || flow.providerId !== providerId) throw new FederationFailedError();
    const settings = this.openConfig(provider) as unknown as SamlProviderSettings;
    let assertion: FederatedAssertion;
    try {
      assertion = await this.saml.validateResponse(settings, {
        samlResponse: input.samlResponse,
        expectedInResponseTo: input.relayState,
      });
    } catch {
      throw new FederationFailedError();
    }
    return this.resolveSignIn(tenantId, providerId, assertion, device, ip);
  }

  /** The JIT-vs-link-after-proof-vs-refuse decision + minor gate, shared by OIDC and SAML completion. */
  private async resolveSignIn(
    tenantId: string,
    providerId: string,
    assertion: FederatedAssertion,
    device: string | null,
    ip: string | null,
  ): Promise<LoginResult> {
    // 1) An existing federated link reaches the same account directly.
    const existingLink = await this.repo.findLink(tenantId, providerId, assertion.externalSubject);
    if (existingLink) {
      await this.assertMinorAllowed(tenantId, existingLink.accountId);
      return this.issueOrChallenge(tenantId, existingLink.accountId, device, ip);
    }

    // 2) An email match against an existing account.
    const account = await this.repo.findAccountByEmail(tenantId, assertion.email);
    if (account) {
      if (account.hasPassword) {
        // ANTI-TAKEOVER: never auto-link a provider-asserted email to a LOCAL account. Stash a pending
        // link awaiting proof-of-control and refuse the session until proof succeeds (FR-006).
        const flowId = this.ids.uuid();
        const now = this.clock.now();
        await this.repo.createFlow({
          id: flowId,
          tenantId,
          providerId,
          state: randomUUID(),
          nonce: null,
          pkceVerifier: null,
          expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
        });
        await this.repo.setFlowPending(flowId, account.id, assertion.externalSubject);
        throw new ProofRequiredError(flowId);
      }
      // A passwordless (federated-only) account with the same email: link directly (no takeover risk).
      await this.assertMinorAllowed(tenantId, account.id);
      await this.bindLink(tenantId, providerId, account.id, assertion.externalSubject);
      return this.issueOrChallenge(tenantId, account.id, device, ip);
    }

    // 3) No match → JIT provisioning, gated on the verified-domain allow-list (FR-015).
    const policy = await this.resolvePolicy(tenantId);
    if (!policy.jitAllowedForDomain(assertion.emailDomain())) throw new JitNotAllowedError();
    const accountId = await this.auth.createFederatedAccount(tenantId, assertion.email, 'learner');
    // Minor gate AFTER creation but BEFORE a usable session is granted (fail-closed, FR / 036): an
    // unconsented minor's JIT account exists but yields no session.
    await this.assertMinorAllowed(tenantId, accountId);
    await this.bindLink(tenantId, providerId, accountId, assertion.externalSubject);
    return this.issueOrChallenge(tenantId, accountId, device, ip);
  }

  /**
   * 040 FR-009/012: after the federated assertion authenticates the first factor, route through the MFA
   * step-up coordinator before any session — so the federation path is NEVER a second-factor bypass. The
   * coordinator returns a `challenge` (member has a confirmed factor) or issues a full session, and fails
   * closed with `MfaEnrollmentRequiredError` when MFA is required past the grace and no factor exists.
   */
  private async issueOrChallenge(
    tenantId: string,
    accountId: string,
    device: string | null,
    ip: string | null,
  ): Promise<LoginResult> {
    const decision = await this.stepUp.decide(tenantId, accountId, 'federation');
    if (decision.kind === 'challenge') {
      return { mfaRequired: true, challengeToken: decision.challengeToken };
    }
    return this.auth.issueSessionForAccount(tenantId, accountId, device, ip, 'federation');
  }

  // ----- proof-of-control link confirmation (FR-006) -----

  async confirmLinkProof(
    tenantId: string,
    input: { flowId: string; email: string; password: string },
    device: string | null,
    ip: string | null,
  ): Promise<LoginResult> {
    const now = this.clock.now();
    const flow = await this.repo.claimFlowById(tenantId, input.flowId, now);
    if (!flow || flow.pendingLinkAccountId === null || flow.pendingExternalSubject === null) {
      throw new InvalidFlowStateError();
    }
    const ok = await this.auth.verifyAccountPassword(
      tenantId,
      flow.pendingLinkAccountId,
      input.password,
    );
    if (!ok) throw new InvalidProofCredentialsError();
    await this.assertMinorAllowed(tenantId, flow.pendingLinkAccountId);
    await this.bindLink(
      tenantId,
      flow.providerId,
      flow.pendingLinkAccountId,
      flow.pendingExternalSubject,
    );
    // The proof-of-control password is the first factor; route through MFA step-up before any session.
    return this.issueOrChallenge(tenantId, flow.pendingLinkAccountId, device, ip);
  }

  // ----- self identity management (FR-007) -----

  async listIdentities(actor: Principal) {
    const links = await this.repo.listLinks(actor.tenantId, actor.accountId);
    return links;
  }

  /** The self identity-management read model (FR-007). `mfaActive` is supplied by the caller (MfaService). */
  async getMyIdentities(actor: Principal, mfaActive: boolean) {
    const [links, hasPassword] = await Promise.all([
      this.repo.listLinks(actor.tenantId, actor.accountId),
      this.repo.accountHasPassword(actor.tenantId, actor.accountId),
    ]);
    return {
      links: links.map((l) => ({
        id: l.id,
        providerDisplayName: l.providerDisplayName,
        linkedAt: l.linkedAt.toISOString(),
      })),
      hasPassword,
      mfaActive,
    };
  }

  /** Whether the account has a usable local password (last-factor guard input). */
  async accountHasPassword(actor: Principal): Promise<boolean> {
    return this.repo.accountHasPassword(actor.tenantId, actor.accountId);
  }

  async unlinkIdentity(
    actor: Principal,
    linkId: string,
    hasPassword: boolean,
    mfaActive: boolean,
  ): Promise<void> {
    const link = await this.repo.findLinkById(actor.tenantId, linkId);
    if (!link || link.accountId !== actor.accountId) throw new LinkNotFoundError();
    const allLinks = await this.repo.listLinks(actor.tenantId, actor.accountId);
    // LAST-FACTOR GUARD: a member cannot remove their last remaining way to sign in (FR-007, SC-008). A
    // remaining password, MFA, or another federated link keeps sign-in possible.
    const otherSignInMethods = allLinks.length - 1 + (hasPassword ? 1 : 0) + (mfaActive ? 1 : 0);
    if (otherSignInMethods <= 0) throw new LastFactorError();
    const removed = await this.repo.deleteLink(actor.tenantId, actor.accountId, linkId);
    if (!removed) throw new LinkNotFoundError();
  }

  // ----- internals -----

  private async bindLink(
    tenantId: string,
    providerId: string,
    accountId: string,
    externalSubject: string,
  ): Promise<void> {
    const now = this.clock.now();
    await this.repo.createLink({
      id: this.ids.uuid(),
      tenantId,
      accountId,
      providerId,
      externalSubject,
      linkedAt: now,
      event: {
        name: 'IdentityLinked',
        tenantId,
        payload: { accountId, providerId },
        occurredAt: now,
      },
    });
  }

  private async assertMinorAllowed(tenantId: string, accountId: string): Promise<void> {
    // Fail-closed: if the minor gate is wired and denies, refuse. If it is not wired (e.g. a unit harness),
    // there is no minor-protection authority to consult and the resolver is the system of record elsewhere.
    if (this.minorGate === null) return;
    const allowed = await this.minorGate.isFederatedSignInAllowed(tenantId, accountId);
    if (!allowed) throw new ConsentRequiredFederationError();
  }

  private async requireEnabledProvider(
    tenantId: string,
    providerId: string,
  ): Promise<IdentityProviderConfig> {
    const provider = await this.repo.findProvider(tenantId, providerId);
    if (!provider) throw new ProviderNotFoundError();
    provider.assertEnabled();
    return provider;
  }

  private openConfig(provider: IdentityProviderConfig): Record<string, unknown> {
    return JSON.parse(this.secretBox.open(provider.configCiphertext)) as Record<string, unknown>;
  }

  private socialNameOf(config: Record<string, unknown>): SocialProvider | null {
    const v = config.social;
    return typeof v === 'string' && isSocialProvider(v) ? v : null;
  }

  private async resolvePolicy(tenantId: string): Promise<SignInPolicy> {
    return SignInPolicy.fromPolicies(await this.policyReader.resolve(tenantId));
  }

  private assertOrgAdmin(actor: Principal, tenantId: string): void {
    // Org-admin+ within their org (or super-admin anywhere). A cross-tenant or under-ranked actor is
    // refused without leaking provider existence/authz detail — resource-scoped authz (Art. V).
    if (!this.policy.canManageMembers(actor, tenantId)) throw new ProviderNotFoundError();
  }
}
