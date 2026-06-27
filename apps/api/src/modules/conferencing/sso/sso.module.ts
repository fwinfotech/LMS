import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { ConferencingIdentityModule } from '../identity/conferencing-identity.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { RbacModule } from '../rbac/rbac.module';
import { IDENTITY_PROVIDER_PORT } from './identity-provider.port';
import { MockSamlOidcAdapter } from './mock-saml-oidc.adapter';
import { ScimController } from './scim.controller';
import { ScimAuthService } from './scim-auth.service';
import { ScimProvisioningService } from './scim-provisioning.service';
import { SsoCallbackController } from './sso-callback.controller';
import { SsoConfigController } from './sso-config.controller';
import { SsoConnectionsService } from './sso-connections.service';
import { SsoLoginService } from './sso-login.service';

/**
 * T019 (feature 032) — SsoModule, a feature-019 IntegrationsModule sibling. Imports the
 * auth (SessionService/TokenService for the /auth/signin contract) / rbac (TenantPrismaService
 * for the @OrgScoped admin plane) / audit / organizations (DomainRestrictionService) / database
 * stack. Binds IDENTITY_PROVIDER_PORT → MockSamlOidcAdapter (deterministic HMAC; no live
 * xml-dsig/JWKS — the LiveKit/Razorpay/calendar adapter-bounded decision). The three surfaces:
 * @OrgScoped admin config, @Public JIT login (the /auth/signin contract), @Public SCIM 2.0.
 */
@Module({
  imports: [DatabaseModule, AuditModule, AuthModule, RbacModule, OrganizationsModule, ConferencingIdentityModule],
  controllers: [SsoConfigController, SsoCallbackController, ScimController],
  providers: [
    SsoConnectionsService,
    SsoLoginService,
    ScimAuthService,
    ScimProvisioningService,
    MockSamlOidcAdapter,
    { provide: IDENTITY_PROVIDER_PORT, useExisting: MockSamlOidcAdapter },
  ],
})
export class SsoModule {}
