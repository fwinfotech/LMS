import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { IdentityVerificationAdminController } from './identity-verification-admin.controller.js';
import { IdentityVerificationController } from './identity-verification.controller.js';
import { IdentityVerificationService } from './identity-verification.service.js';
import {
  IDENTITY_PROOFING_PORT,
  MockIdentityProofingAdapter,
} from './identity-proofing.port.js';
import { IdentityVerdictAdapter } from './identity-verdict.adapter.js';
import { JoinIdentityGateAdapter } from './join-identity-gate.adapter.js';

/**
 * Feature 029 — VerifiedIdentityModule, a 012/023 SIBLING module (NOT an extension of
 * TemplatesModule/MediaModule). This feature OWNS verified party/witness identity. It imports
 * ONLY Auth/Rbac/Audit to stay acyclic — TemplatesModule + MediaModule import THIS (and rebind
 * their IDENTITY_VERDICT_PORT / JOIN_IDENTITY_GATE_PORT via useExisting), NEVER the reverse. The
 * service + both real adapters read meeting/verification state via the RAW global PrismaClient
 * (scoped by the token's / meeting's org claim), so this module imports no consumer — no cycle.
 *
 * Reuses — does not redefine — the AuditRecorder (AuditModule, the live 009 hash-chained store),
 * the public token-in-handler pattern (AuthModule/TokenService) for the participant verify
 * surface, and the @OrgScoped + @RequirePermission('consent:read') pattern (RbacModule) for the
 * admin evidence read.
 *
 * EXPORTS the two real adapters so the two consuming modules each import VerifiedIdentityModule
 * and repoint their port `useExisting` from the safe-default adapter to the verified-identity-
 * owned one (the ConsentModule precedent). The IdentityProofingPort is bound to the deterministic
 * MockIdentityProofingAdapter (NO live IDV vendor — a documented follow-up); a live adapter
 * rebinds it with NO interface change.
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule],
  controllers: [IdentityVerificationController, IdentityVerificationAdminController],
  providers: [
    IdentityVerificationService,
    { provide: IDENTITY_PROOFING_PORT, useClass: MockIdentityProofingAdapter },
    // The two REAL gate adapters (the host required-step verdict + the participant join
    // NO-ADMIT gate) — both delegate to the SAME IdentityVerificationService.hasVerified /
    // hasAnyVerified so the two enforcement seams AGREE. Exported for the consuming modules.
    IdentityVerdictAdapter,
    JoinIdentityGateAdapter,
  ],
  exports: [IdentityVerificationService, IdentityVerdictAdapter, JoinIdentityGateAdapter],
})
export class VerifiedIdentityModule {}
