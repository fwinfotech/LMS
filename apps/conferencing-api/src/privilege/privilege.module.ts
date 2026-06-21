import { Module, type OnModuleInit } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MediaModule } from '../media/media.module.js';
import { RecordingModule } from '../recording/recording.module.js';
import { RecordingPrivilegeRegistry } from '../recording/recording-privilege.registry.js';
import { PrivilegeController } from './privilege.controller.js';
import { PrivilegeService } from './privilege.service.js';
import { PrivilegeResolveSweeper } from './privilege.sweeper.js';
import { PrivilegeManifestController } from './privilege-manifest.controller.js';
import { PrivilegeManifestDeriverImpl } from './privilege-manifest.deriver.js';
import { PrivilegeManifestReadService } from './privilege-manifest-read.service.js';
import {
  MockPrivilegeRedactionAdapter,
  PRIVILEGE_REDACTION_PORT,
} from './privilege-redaction.port.js';
import { RecordingManifestService } from './recording-manifest.service.js';
import { SealedSessionService } from './sealed-session.service.js';

/**
 * Feature 030 — PrivilegeModule, an 008 RecordingModule SIBLING (the chat/breakout/
 * recording precedent). It owns tele-law attorney-client PRIVILEGE marking, the
 * privilege-aware recording MANIFEST exclusion, and the SEALED / in-camera session
 * construct.
 *
 * THE CYCLE BREAK (the 020 erasure-registry precedent): RecordingModule provides +
 * exports the RecordingPrivilegeRegistry with a SAFE-DEFAULT (no-exclusion → full
 * captured span served) deriver and NEVER imports PrivilegeModule. PrivilegeModule
 * imports RecordingModule (ONE-WAY) — reusing RecordingService.resolvePrincipal /
 * requireLiveSession (the public token-in-handler) and RecordingAccessService's serve
 * path — and self-registers the REAL PrivilegeManifestDeriverImpl into the registry at
 * onModuleInit, so the recording serve path consults the registry interface (never the
 * PrivilegeModule type — acyclic).
 *
 * Reuses — does not redefine — the AuditRecorder (AuditModule, the live 009 hash-chained
 * store), the public token-in-handler pattern (AuthModule/TokenService), and the
 * SESSION_REALTIME_PORT push-only /session indicator (the +1 privilegeState event — no
 * second gateway). The byte-level egress redaction is DEFERRED behind
 * PRIVILEGE_REDACTION_PORT bound to the deterministic MockPrivilegeRedactionAdapter (the
 * manifest exclusion holds regardless). The resolve sweeper is gated by
 * PRIVILEGE_RESOLVE_SWEEP_ENABLED (tests invoke resolvePending() directly).
 */
@Module({
  imports: [AuthModule, AuditModule, MediaModule, RecordingModule],
  controllers: [PrivilegeController, PrivilegeManifestController],
  providers: [
    PrivilegeService,
    SealedSessionService,
    RecordingManifestService,
    PrivilegeManifestReadService,
    PrivilegeManifestDeriverImpl,
    PrivilegeResolveSweeper,
    { provide: PRIVILEGE_REDACTION_PORT, useClass: MockPrivilegeRedactionAdapter },
  ],
  exports: [
    PrivilegeService,
    SealedSessionService,
    RecordingManifestService,
    PrivilegeResolveSweeper,
  ],
})
export class PrivilegeModule implements OnModuleInit {
  constructor(
    private readonly registry: RecordingPrivilegeRegistry,
    private readonly deriver: PrivilegeManifestDeriverImpl,
  ) {}

  /** Self-register the REAL privilege-manifest deriver (the 020 erasure-registry precedent). */
  onModuleInit(): void {
    this.registry.register(this.deriver);
  }
}
