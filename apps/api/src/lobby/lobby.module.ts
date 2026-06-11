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
import {
  ROOM_CAPACITY_PORT,
  UnlimitedRoomCapacityAdapter,
} from './room-capacity.port.js';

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
 */
@Module({
  imports: [RbacModule, AuthModule],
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
    { provide: LOBBY_NOTIFICATION_PORT, useClass: LoggingLobbyNotificationAdapter },
    { provide: INVITE_DIRECTORY_PORT, useClass: DefaultInviteDirectoryAdapter },
    { provide: ROOM_CAPACITY_PORT, useClass: UnlimitedRoomCapacityAdapter },
    // The gateway IS the default realtime adapter (push-only). It self-disables
    // when LOBBY_REALTIME_ENABLED=false (disconnects sockets); the REST plane
    // stays authoritative. Tests override LOBBY_REALTIME_PORT with a recording
    // adapter so the suite never opens a socket (R1/R2).
    { provide: LOBBY_REALTIME_PORT, useExisting: LobbyGateway },
  ],
  exports: [AdmissionPolicyService],
})
export class LobbyModule {}
