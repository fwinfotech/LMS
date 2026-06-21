import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { ORG_DEFAULTS_PORT, OrgRowDefaultsAdapter } from './org-defaults.port.js';
import { OrgDefaultsService } from './org-defaults.service.js';

/**
 * T014 — the thin exporter sub-module that provides the org-defaults pieces and binds
 * `ORG_DEFAULTS_PORT` to the SINGLETON `OrgRowDefaultsAdapter` (PRISMA-only), exporting
 * the port so TemplatesModule can import it to repoint 011's resolver base WITHOUT
 * forcing the resolver into request scope (the `useExisting`/cross-module pattern). The
 * request-scoped `OrgDefaultsService` (the GET/PUT controller surface + the audited
 * upsert) is also provided + exported. It imports only RbacModule (TenantPrismaService)
 * + AuditModule (AuditRecorder) — NEVER TemplatesModule — so the import graph
 * (Templates → AdminDefaults) is acyclic.
 */
@Module({
  imports: [RbacModule, AuditModule],
  providers: [
    OrgDefaultsService,
    OrgRowDefaultsAdapter,
    { provide: ORG_DEFAULTS_PORT, useExisting: OrgRowDefaultsAdapter },
  ],
  exports: [OrgDefaultsService, ORG_DEFAULTS_PORT],
})
export class AdminDefaultsModule {}
