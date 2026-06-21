import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { CrisisAdminController } from './crisis-admin.controller.js';
import { CrisisAdminService } from './crisis-admin.service.js';
import { CrisisSessionController } from './crisis-session.controller.js';
import { CrisisSafetyService } from './crisis-safety.service.js';
import { CrisisEscalationService } from './crisis-escalation.service.js';
import { CrisisReadinessGateAdapter } from './crisis-readiness-gate.adapter.js';
import {
  CRISIS_NOTIFY_PORT,
  NoopCrisisNotifyAdapter,
} from './crisis-notify.port.js';

/**
 * Feature 031 — CrisisModule, a 012/029 SIBLING module (NOT an extension of MediaModule/
 * TemplatesModule). This feature OWNS tele-therapy crisis safety. It imports ONLY Auth/Rbac/Audit
 * to stay acyclic — MediaModule imports THIS (and rebinds its CRISIS_READINESS_GATE_PORT via
 * useExisting), NEVER the reverse. The services + the gate adapter read meeting / safety-context /
 * required-step state via the RAW global PrismaClient (scoped by the token's / path's org claim),
 * so this module imports no consumer — no cycle. The CRISIS_READINESS_GATE_PORT + its safe-default
 * adapter are OWNED BY MediaModule (so there is no cycle); CrisisModule provides only the REAL
 * CrisisReadinessGateAdapter, which MediaModule rebinds via useExisting.
 *
 * Reuses — does not redefine — the AuditRecorder (AuditModule, the live 009 hash-chained store),
 * the public token-in-handler pattern (AuthModule/TokenService) for the participant capture +
 * host escalation surfaces, and the @OrgScoped + @RequirePermission('consent:read'/'consent:manage')
 * pattern (RbacModule) for the admin safety-register read + admin-on-behalf escalation (NO new RBAC
 * permission). The CRISIS_NOTIFY_PORT is bound to the deterministic NoopCrisisNotifyAdapter (NO live
 * paging — a documented follow-up, binds to 025 later); a live adapter rebinds it with NO interface
 * change.
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule],
  controllers: [CrisisSessionController, CrisisAdminController],
  providers: [
    CrisisSafetyService,
    CrisisEscalationService,
    CrisisAdminService,
    // The REAL readiness gate adapter (exported so MediaModule repoints CRISIS_READINESS_GATE_PORT
    // to it via useExisting) — delegates to CrisisSafetyService.unsatisfiedSafetySteps so the host
    // checklist and the participant join-gate AGREE.
    CrisisReadinessGateAdapter,
    { provide: CRISIS_NOTIFY_PORT, useClass: NoopCrisisNotifyAdapter },
  ],
  exports: [CrisisReadinessGateAdapter],
})
export class CrisisModule {}
