import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { JOIN_CONSENT_GATE_PORT } from '../media/join-consent-gate.port.js';
import { CONSENT_GATE_PORT as RECORDING_CONSENT_GATE_PORT } from '../recording/consent-gate.port.js';
import { CONSENT_GATE_PORT as FILE_CONSENT_GATE_PORT } from '../files/consent-gate.port.js';
import { TEMPLATE_CONSENT_GATE_PORT } from '../templates/consent-gate.port.js';
import { ConsentAdminController } from './consent-admin.controller.js';
import { ConsentAdminService } from './consent-admin.service.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';
import { ConsentSessionController } from './consent-session.controller.js';
import { ConsentSessionService } from './consent-session.service.js';
import { FileConsentGateAdapter } from './file-consent-gate.adapter.js';
import { JoinConsentGateAdapter } from './join-consent-gate.adapter.js';
import { RecordingConsentGateAdapter } from './recording-consent-gate.adapter.js';
import { TemplateConsentGateAdapter } from './template-consent-gate.adapter.js';
import {
  RETENTION_ERASURE_PORT,
  RecordOnlyErasureAdapter,
} from './retention-erasure.port.js';

/**
 * ConsentModule (feature 012) — a 008/010/011 SIBLING module (NOT an extension of any
 * consumer). This feature OWNS consent. Reuses — does not redefine — the AuditRecorder
 * (AuditModule, the live 009 hash-chained store), the public token-in-handler pattern
 * (AuthModule/TokenService) for the participant session surface, and the @OrgScoped/
 * TenantPrismaService + @RequirePermission pattern (RbacModule) for the admin policy
 * catalog/version/retire/evidence.
 *
 * EXPORTS the FOUR real adapters (recording 008 / files 010 / templates 011 + the additive
 * join 004) — each consuming module imports ConsentModule and repoints its port `useClass`
 * → `useExisting` (the FILE_LINK_PORT precedent; the interfaces + the consumers' service
 * code are UNCHANGED, Article XI). The four adapters + the ConsentEvaluator +
 * ConsentRequirementResolver read consent/meeting state via the RAW global PrismaClient, so
 * this module imports NONE of the four consumers — no cycle.
 *
 * Also EXPORTS the four port SYMBOLS bound here to their real adapters: this module is the
 * single place those bindings are declared, so a consumer that imports ConsentModule and
 * `useExisting`-repoints simply re-points DI to the same provider instance.
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule],
  controllers: [ConsentAdminController, ConsentSessionController],
  providers: [
    // The single source of truth + the requirement resolver.
    ConsentEvaluator,
    ConsentRequirementResolver,
    // The participant + admin services.
    ConsentSessionService,
    ConsentAdminService,
    // The four REAL gate adapters (exported so the consumers repoint to them).
    JoinConsentGateAdapter,
    RecordingConsentGateAdapter,
    FileConsentGateAdapter,
    TemplateConsentGateAdapter,
    // Bind each port symbol HERE to its real adapter (the single declaration site).
    { provide: JOIN_CONSENT_GATE_PORT, useExisting: JoinConsentGateAdapter },
    { provide: RECORDING_CONSENT_GATE_PORT, useExisting: RecordingConsentGateAdapter },
    { provide: FILE_CONSENT_GATE_PORT, useExisting: FileConsentGateAdapter },
    { provide: TEMPLATE_CONSENT_GATE_PORT, useExisting: TemplateConsentGateAdapter },
    // The 014/010 retention/erasure seam — a safe-default no-op (records, executes nothing).
    { provide: RETENTION_ERASURE_PORT, useClass: RecordOnlyErasureAdapter },
  ],
  exports: [
    ConsentEvaluator,
    ConsentRequirementResolver,
    JoinConsentGateAdapter,
    RecordingConsentGateAdapter,
    FileConsentGateAdapter,
    TemplateConsentGateAdapter,
    JOIN_CONSENT_GATE_PORT,
    RECORDING_CONSENT_GATE_PORT,
    FILE_CONSENT_GATE_PORT,
    TEMPLATE_CONSENT_GATE_PORT,
  ],
})
export class ConsentModule {}
