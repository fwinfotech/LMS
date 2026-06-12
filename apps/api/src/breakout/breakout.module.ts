import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MediaModule } from '../media/media.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { BreakoutAutoAssignService } from './breakout-auto-assign.service.js';
import { BreakoutMembershipController } from './breakout-membership.controller.js';
import { BreakoutMembershipService } from './breakout-membership.service.js';
import { BreakoutObserverService } from './breakout-observer.service.js';
import { BreakoutPolicyReader } from './breakout-policy.reader.js';
import { BreakoutReturnService } from './breakout-return.service.js';
import { BreakoutTimerController } from './breakout-timer.controller.js';
import { BreakoutTimerService } from './breakout-timer.service.js';
import { BreakoutTimerSweeper } from './breakout-timer.sweeper.js';
import { BreakoutController } from './breakout.controller.js';
import { BreakoutService } from './breakout.service.js';
import {
  BREAKOUT_CHAT_SCOPE_PORT,
  UnavailableBreakoutChatAdapter,
} from './breakout-chat-scope.port.js';
import {
  CONSENT_INHERITANCE_PORT,
  NoConsentInheritanceAdapter,
} from './consent-inheritance.port.js';
import { RECORDING_INHERITANCE_PORT } from './recording-inheritance.port.js';
import {
  LiveRecordingInheritanceAdapter,
  RecordingStateReader,
} from '../recording/recording-state.reader.js';

/**
 * T031 — BreakoutModule (feature 007), a 004 SIBLING module (NOT an extension of
 * MediaModule, the feature-006 ChatModule pattern). Imports MediaModule so it
 * injects the SAME MEDIA_SERVER_PORT (the per-breakout room-scoped credential mints
 * through the existing 004 adapter) + SESSION_REALTIME_PORT (the push-only /session
 * gateway, extended with four breakout push events + reusing the 006 per-identity
 * room) — no second gateway, no second SFU adapter. Reuses the AuditRecorder
 * (AuditModule), the public token-in-handler pattern, and the @OrgScoped/
 * TenantPrismaService pattern (RbacModule). The three cross-feature seams (006 chat
 * scope, 008 recording inheritance, 012 consent inheritance) are bound to safe
 * NON-WEAKENING default adapters here. The SESSION_REALTIME_PORT binding is tolerant
 * of SESSION_REALTIME_ENABLED=false (no-op-safe); the timer sweeper is gated by
 * BREAKOUT_TIMER_SWEEP_ENABLED (tests invoke sweepDueTimers() directly).
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule, MediaModule],
  controllers: [
    BreakoutController,
    BreakoutMembershipController,
    BreakoutTimerController,
  ],
  providers: [
    BreakoutService,
    BreakoutMembershipService,
    BreakoutObserverService,
    BreakoutReturnService,
    BreakoutAutoAssignService,
    BreakoutTimerService,
    BreakoutTimerSweeper,
    BreakoutPolicyReader,
    { provide: BREAKOUT_CHAT_SCOPE_PORT, useClass: UnavailableBreakoutChatAdapter },
    // Feature 008 (T062) — a breakout now inherits the REAL parent recording posture
    // (the live recordingActive); the consent inheritance half stays 012's.
    // RecordingStateReader needs only the global PRISMA — no RecordingModule import.
    RecordingStateReader,
    { provide: RECORDING_INHERITANCE_PORT, useClass: LiveRecordingInheritanceAdapter },
    { provide: CONSENT_INHERITANCE_PORT, useClass: NoConsentInheritanceAdapter },
  ],
})
export class BreakoutModule {}
