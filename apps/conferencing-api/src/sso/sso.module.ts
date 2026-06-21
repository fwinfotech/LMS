import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { IDENTITY_PROVIDER_PORT } from './identity-provider.port.js';
import { MockSamlOidcAdapter } from './mock-saml-oidc.adapter.js';
import { ScimController } from './scim.controller.js';
import { ScimAuthService } from './scim-auth.service.js';
import { ScimProvisioningService } from './scim-provisioning.service.js';
import { SsoCallbackController } from './sso-callback.controller.js';
import { SsoConfigController } from './sso-config.controller.js';
import { SsoConnectionsService } from './sso-connections.service.js';
import { SsoLoginService } from './sso-login.service.js';

/**
 * T019 (feature 032) — SsoModule, a feature-019 IntegrationsModule sibling. Imports the
 * auth (SessionService/TokenService for the /auth/signin contract) / rbac (TenantPrismaService
 * for the @OrgScoped admin plane) / audit / organizations (DomainRestrictionService) / database
 * stack. Binds IDENTITY_PROVIDER_PORT → MockSamlOidcAdapter (deterministic HMAC; no live
 * xml-dsig/JWKS — the LiveKit/Razorpay/calendar adapter-bounded decision). The three surfaces:
 * @OrgScoped admin config, @Public JIT login (the /auth/signin contract), @Public SCIM 2.0.
 */
@Module({
  imports: [DatabaseModule, AuditModule, AuthModule, RbacModule, OrganizationsModule],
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
