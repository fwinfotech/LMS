import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthService } from '../auth/application/auth.service';
import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { MinorGuardianModule } from '../minor-guardian/minor-guardian.module';
import { TenancyModule } from '../tenants/tenancy.module';
import { FederationService } from './application/federation.service';
import { MfaService } from './application/mfa.service';
import { SignInPolicyService } from './application/sign-in-policy.service';
import { SignInStepUpService } from './application/sign-in-step-up.service';
import {
  FEDERATION_REPOSITORY,
  MFA_REPOSITORY,
  OIDC_PORT,
  RECOVERY_CODE_HASHER,
  SAML_PORT,
  SECRET_BOX_PORT,
  SIGN_IN_POLICY_READER,
  SOCIAL_PROVIDER_REGISTRY,
  TOTP_PORT,
} from './federation.tokens';
import { FederationFlowSweep } from './infrastructure/federation-flow-sweep';
import { FederationPiiAdapter } from './infrastructure/federation-pii.adapter';
import { MinorGuardianGateAdapter } from './infrastructure/minor-guardian-gate.adapter';
import { OidcClientAdapter } from './infrastructure/oidc-client.adapter';
import { PrismaFederationRepository } from './infrastructure/prisma-federation.repository';
import { PrismaMfaRepository } from './infrastructure/prisma-mfa.repository';
import { RecoveryCodeHasherAdapter } from './infrastructure/recovery-code-hasher.adapter';
import { SamlSpAdapter } from './infrastructure/saml-sp.adapter';
import { SecretBoxAdapter } from './infrastructure/secret-box.adapter';
import { SignInGateAdapter } from './infrastructure/sign-in-gate.adapter';
import { SignInPolicyReaderAdapter } from './infrastructure/sign-in-policy-reader.adapter';
import { SocialProviderRegistry } from './infrastructure/social-provider-registry';
import { TotpAdapter } from './infrastructure/totp.adapter';
import { FederationAdminController } from './presentation/federation-admin.controller';
import { FederationSignInController } from './presentation/federation-signin.controller';
import { IdentitiesController } from './presentation/identities.controller';
import { MfaController } from './presentation/mfa.controller';

/**
 * SSO, SAML & MFA (040, Art. XII). Federated identity (OIDC/SAML) + JIT + identity linking + the MFA/TOTP
 * second factor with recovery codes that 008 deferred, plus the org SSO/MFA sign-in policy. Session
 * issuance is delegated to the 008 `AuthService`; the org policy rides 006's POLICY_CATALOG; the minor
 * guardian-consent gate (036) is bridged in via the {@link MinorGuardianGateAdapter} at startup (no
 * dependency cycle — this module imports MinorGuardianModule, not the reverse). The federation/MFA PII
 * tables ride 009's export/erasure fan-out under the `user_profile` store.
 */
@Module({
  imports: [AuthModule, TenancyModule, ConsentModule, MinorGuardianModule],
  controllers: [
    FederationAdminController,
    FederationSignInController,
    MfaController,
    IdentitiesController,
  ],
  providers: [
    FederationService,
    MfaService,
    SignInPolicyService,
    SignInStepUpService,
    FederationFlowSweep,
    FederationPiiAdapter,
    MinorGuardianGateAdapter,
    SignInGateAdapter,
    { provide: FEDERATION_REPOSITORY, useClass: PrismaFederationRepository },
    { provide: MFA_REPOSITORY, useClass: PrismaMfaRepository },
    { provide: OIDC_PORT, useClass: OidcClientAdapter },
    { provide: SAML_PORT, useClass: SamlSpAdapter },
    { provide: TOTP_PORT, useClass: TotpAdapter },
    { provide: SECRET_BOX_PORT, useClass: SecretBoxAdapter },
    { provide: SOCIAL_PROVIDER_REGISTRY, useClass: SocialProviderRegistry },
    { provide: SIGN_IN_POLICY_READER, useClass: SignInPolicyReaderAdapter },
    { provide: RECOVERY_CODE_HASHER, useClass: RecoveryCodeHasherAdapter },
  ],
  // SignInPolicyService + MfaService are exported so the 008 auth path can consult them at the
  // authentication boundary (SSO-required / MFA-required enforcement, second-factor verification).
  exports: [SignInPolicyService, MfaService],
})
export class FederationModule implements OnModuleInit {
  constructor(
    private readonly federation: FederationService,
    private readonly minorGate: MinorGuardianGateAdapter,
    private readonly registry: SubjectDataRegistry,
    private readonly pii: FederationPiiAdapter,
    private readonly auth: AuthService,
    private readonly signInGate: SignInGateAdapter,
  ) {}

  onModuleInit(): void {
    // Bridge the minor guardian-consent gate into federated sign-in (036, fail-closed).
    this.federation.setMinorGate(this.minorGate);
    // Rebind the 008 password path to the SSO-required org policy gate (FR-011) — auth never imports
    // federation, so the dependency stays one-directional (T081).
    this.auth.setSignInGate(this.signInGate);
    // Ride 009's export/erasure fan-out for the federation/MFA PII tables under `user_profile`.
    this.registry.registerProvider(this.pii);
    this.registry.registerEraser(this.pii);
  }
}
