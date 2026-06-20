import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';

import type { AppConfigService } from '../../../config/app-config.service';
import { AuthService } from '../../auth/application/auth.service';
import { PolicyService } from '../../auth/application/policy.service';
import { ArgonHasher } from '../../auth/infrastructure/argon-hasher';
import { JwtTokenService } from '../../auth/infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from '../../auth/infrastructure/prisma-auth.repository';
import { FederationService, type MinorGatePort } from '../application/federation.service';
import { MfaService } from '../application/mfa.service';
import { SignInPolicyService } from '../application/sign-in-policy.service';
import { SignInStepUpService } from '../application/sign-in-step-up.service';
import type { OidcPort, SignInPolicyReaderPort, SocialProviderRegistryPort } from '../domain/ports';
import { PrismaFederationRepository } from '../infrastructure/prisma-federation.repository';
import { PrismaMfaRepository } from '../infrastructure/prisma-mfa.repository';
import { RecoveryCodeHasherAdapter } from '../infrastructure/recovery-code-hasher.adapter';
import { SecretBoxAdapter } from '../infrastructure/secret-box.adapter';
import { SignInGateAdapter } from '../infrastructure/sign-in-gate.adapter';
import { TotpAdapter } from '../infrastructure/totp.adapter';

/** A shared test harness wiring the real federation/MFA services over real Prisma repos + AuthService. */
export const CLOCK = { now: () => new Date('2026-06-20T12:00:00Z') };
export const ID = { uuid: () => randomUUID() };

const config = {
  federationSecretBoxKey: 'invariant-test-secret-box-key-0123456789',
  totpStepSeconds: 30,
  totpSkew: 1,
  jwtAccessSecret: 'test-access-secret-0123456789',
  jwtRefreshSecret: 'test-refresh-secret-0123456789',
} as unknown as AppConfigService;

const noopAudit: AuditRecordPort = { record: async () => undefined };

export const makeAuthService = (): AuthService =>
  new AuthService(
    new PrismaAccountRepository(),
    new PrismaSessionRepository(),
    new PrismaChallengeRepository(),
    new ArgonHasher(),
    new JwtTokenService(config),
    ID,
    CLOCK,
    noopAudit,
    new PolicyService(),
  );

export interface FederationHarness {
  federation: FederationService;
  mfa: MfaService;
  auth: AuthService;
  stepUp: SignInStepUpService;
  tokens: JwtTokenService;
  fedRepo: PrismaFederationRepository;
  mfaRepo: PrismaMfaRepository;
  secretBox: SecretBoxAdapter;
  recoveryHasher: RecoveryCodeHasherAdapter;
}

export const makeFederationHarness = (opts: {
  oidc: OidcPort;
  policyReader: SignInPolicyReaderPort;
  social?: SocialProviderRegistryPort;
  minorGate?: MinorGatePort;
}): FederationHarness => {
  const fedRepo = new PrismaFederationRepository();
  const mfaRepo = new PrismaMfaRepository();
  const secretBox = new SecretBoxAdapter(config);
  const recoveryHasher = new RecoveryCodeHasherAdapter(config);
  const totp = new TotpAdapter(config);
  const social: SocialProviderRegistryPort = opts.social ?? { presetFor: () => null };
  const auth = makeAuthService();
  const tokens = new JwtTokenService(config);
  const mfa = new MfaService(mfaRepo, fedRepo, totp, secretBox, recoveryHasher, ID, CLOCK);
  const policyService = new SignInPolicyService(opts.policyReader, CLOCK);
  const stepUp = new SignInStepUpService(mfa, policyService, auth, tokens, ID, CLOCK);
  // Wire the password-path gate onto AuthService so login() runs the same SSO + MFA step-up as production.
  auth.setSignInGate(new SignInGateAdapter(policyService, stepUp, CLOCK));
  const saml = {
    buildAuthnRequest: async () => ({ redirectUrl: '' }),
    validateResponse: async () => {
      throw new Error('not used');
    },
  };
  const federation = new FederationService(
    fedRepo,
    opts.oidc,
    saml as never,
    secretBox,
    social,
    opts.policyReader,
    ID,
    CLOCK,
    auth,
    new PolicyService(),
    stepUp,
  );
  if (opts.minorGate) federation.setMinorGate(opts.minorGate);
  return { federation, mfa, auth, stepUp, tokens, fedRepo, mfaRepo, secretBox, recoveryHasher };
};
