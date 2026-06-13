import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

/**
 * T016 — recording-started delivery seam (NEW for feature 016; 008-adjacent). 008
 * has NO delivery seam today, so this feature ADDS one: a port + default logging
 * adapter + one call after the committed start transition. The recording lifecycle
 * is untouched. Feature 016 binds the real EmailNotificationAdapter via
 * `useExisting`; the interface stays frozen for any later repoint.
 */
export interface RecordingStartedIntent {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly recordingId: string;
  readonly mediaSessionId: string;
  readonly correlationId: string;
}

export interface RecordingNotificationPort {
  recordingStarted(intent: RecordingStartedIntent): Promise<void>;
}

export const RECORDING_NOTIFICATION_PORT = Symbol('RECORDING_NOTIFICATION_PORT');

/** Default binding: logs the intent only — no live delivery (feature 016 seam). */
@Injectable()
export class LoggingRecordingNotificationAdapter
  implements RecordingNotificationPort
{
  constructor(private readonly logger: Logger) {}

  async recordingStarted(intent: RecordingStartedIntent): Promise<void> {
    this.logger.log(
      {
        recordingNotification: 'recording_started',
        organizationId: intent.organizationId,
        meetingId: intent.meetingId,
        recordingId: intent.recordingId,
        correlationId: intent.correlationId,
      },
      'recording started notice intent (no send — feature 016 seam)',
    );
  }
}
