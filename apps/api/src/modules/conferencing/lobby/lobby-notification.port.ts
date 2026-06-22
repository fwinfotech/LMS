import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

/**
 * T019 — out-of-app "someone is waiting" delivery seam (R10/C5 — feature 016
 * owns push/email delivery). In-app real-time (the socket + REST queue) is
 * independent of this port (FR-021). The default adapter logs the intent and
 * sends nothing. Feature 016 replaces the binding WITHOUT changing this
 * interface.
 */
export interface SomeoneWaitingIntent {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly arrivalId: string;
  readonly claimedDisplayName: string;
  readonly arrivedAt: Date;
  readonly correlationId: string;
}

export interface LobbyNotificationPort {
  someoneWaiting(intent: SomeoneWaitingIntent): Promise<void>;
}

export const LOBBY_NOTIFICATION_PORT = Symbol('LOBBY_NOTIFICATION_PORT');

/** Default binding: logs the intent only — no live push/email (feature 016). */
@Injectable()
export class LoggingLobbyNotificationAdapter implements LobbyNotificationPort {
  constructor(private readonly logger: Logger) {}

  async someoneWaiting(intent: SomeoneWaitingIntent): Promise<void> {
    this.logger.log(
      {
        lobbyNotification: 'someone_waiting',
        organizationId: intent.organizationId,
        meetingId: intent.meetingId,
        arrivalId: intent.arrivalId,
        arrivedAt: intent.arrivedAt.toISOString(),
        correlationId: intent.correlationId,
      },
      'lobby notification intent (no live delivery — feature 016)',
    );
  }
}
