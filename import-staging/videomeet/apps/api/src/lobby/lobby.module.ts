import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { AdmissionController } from './admission.controller.js';
import { AdmissionService } from './admission.service.js';
import { AdmissionPolicyService } from './admission-policy.service.js';
import {
  INTAKE_SUMMARY_PORT,
  NullIntakeSummaryAdapter,
} from './intake-summary.port.js';
import {
  INVITE_DIRECTORY_PORT,
  DefaultInviteDirectoryAdapter,
} from './invite-directory.port.js';
import { LobbyController } from './lobby.controller.js';
import { LobbyGateway } from './lobby.gateway.js';
import { LobbyIdleSweeper } from './lobby-idle.sweeper.js';
import {
  LOBBY_NOTIFICATION_PORT,
  LoggingLobbyNotificationAdapter,
} from './lobby-notification.port.js';
import { LobbyService } from './lobby.service.js';
import { LOBBY_REALTIME_PORT } from './lobby-realtime.port.js';
import {
  MeetingPolicyController,
  PolicyController,
} from './policy.controller.js';
import { PolicyService } from './policy.service.js';
import { RoomController } from './room.controller.js';
import { RoomService } from './room.service.js';
import { UnlimitedRoomCapacityAdapter } from './room-capacity.port.js';
import { BillingModule } from '../billing/billing.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { LobbyNotificationAdapter } from '../notifications/adapters/lobby-notification.adapter.js';
import {
  JOIN_PROOF_PORT,
  MockJoinProofAdapter,
} from '../meetings/access/join-proof.port.js';

/**
 * T030/T034 — LobbyModule (feature 003). Mirrors the feature-002 MeetingsModule
 * shape: thin controllers; request-scoped services own logic + audit; ports
 * with safe default adapters for every cross-feature seam (intake 010/011,
 * notification 016, invite-directory 002, capacity 015/002); a @nestjs/schedule
 * idle sweeper (Article X). RbacModule provides the request-scoped
 * TenantPrismaService; AuthModule provides TokenService.
 *
 * The realtime port defaults to a no-op adapter (REST plane is authoritative);
 * the socket.io gateway replaces this binding in Phase 10 without reshaping the
 * module (R1/R2). When `LOBBY_REALTIME_ENABLED=false` the no-op stays bound.
 *
 * Feature 015 (T037) — the ROOM_CAPACITY_PORT binding is repointed from 003's
 * UnlimitedRoomCapacityAdapter to the billing-owned RoomCapacityAdapter by importing
 * BillingModule (which exports the bound ROOM_CAPACITY_PORT). The RoomCapacityPort
 * interface + the lobby admission enforcement are UNCHANGED; the binding swaps only.
 * UnlimitedRoomCapacityAdapter stays as the documented no-plan fallback. BillingModule
 * imports only Rbac/Auth/Audit, so this is acyclic.
 */
@Module({
  imports: [RbacModule, AuthModule, BillingModule, NotificationsModule],
  controllers: [
    LobbyController,
    AdmissionController,
    RoomController,
    PolicyController,
    MeetingPolicyController,
  ],
  providers: [
    LobbyService,
    AdmissionService,
    RoomService,
    PolicyService,
    AdmissionPolicyService,
    LobbyIdleSweeper,
    LobbyGateway,
    { provide: INTAKE_SUMMARY_PORT, useClass: NullIntakeSummaryAdapter },
    // Feature 016 (T032): LOBBY_NOTIFICATION_PORT is rebound from the default
    // LoggingLobbyNotificationAdapter to the real LobbyNotificationAdapter (provided by
    // the imported NotificationsModule). The someoneWaiting interface + the in-app
    // real-time queue are UNCHANGED. LoggingLobbyNotificationAdapter stays as the no-op default.
    LoggingLobbyNotificationAdapter,
    { provide: LOBBY_NOTIFICATION_PORT, useExisting: LobbyNotificationAdapter },
    { provide: INVITE_DIRECTORY_PORT, useClass: DefaultInviteDirectoryAdapter },
    // Feature 015 (T037): ROOM_CAPACITY_PORT is provided by the imported BillingModule
    // (bound to RoomCapacityAdapter) — no local binding. UnlimitedRoomCapacityAdapter
    // stays as the documented no-plan fallback the billing adapter delegates to.
    UnlimitedRoomCapacityAdapter,
    // The gateway IS the default realtime adapter (push-only). It self-disables
    // when LOBBY_REALTIME_ENABLED=false (disconnects sockets); the REST plane
    // stays authoritative. Tests override LOBBY_REALTIME_PORT with a recording
    // adapter so the suite never opens a socket (R1/R2).
    { provide: LOBBY_REALTIME_PORT, useExisting: LobbyGateway },
    // Feature 028 (T10) — the guest reconnect RE-PROOF seam (US3). The deterministic
    // MockJoinProofAdapter (NO live identity step-up — the 004/005 control-plane-now /
    // effect-later precedent); a live step-up provider swaps this binding without an
    // interface change. The port file is self-contained (no deps), so binding it here
    // introduces no module cycle.
    { provide: JOIN_PROOF_PORT, useClass: MockJoinProofAdapter },
  ],
  exports: [AdmissionPolicyService],
})
export class LobbyModule {}
