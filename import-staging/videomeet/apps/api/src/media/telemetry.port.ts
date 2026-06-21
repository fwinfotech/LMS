import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

/**
 * T020 — quality/reconnect telemetry seam (R10/C8 — feature 018 owns the
 * analytics backbone; FR-032). ALL signals are PII-free: no media content, no
 * message bodies, no claimed names — only coarse buckets, counters, and ids
 * needed for an operational signal. The default {@link LoggingTelemetryAdapter}
 * logs the PII-free signal and sends nothing; feature 018 replaces the binding
 * WITHOUT changing this interface.
 */

/** A coarse, PII-free quality signal (FR-013/FR-032). */
export interface QualitySignal {
  readonly meetingId: string;
  readonly mediaSessionId: string;
  readonly participantId: string;
  readonly qualityLevel: string; // GOOD|FAIR|POOR|UNKNOWN
  readonly audioFirst: boolean;
}

/** A PII-free reconnect/lifecycle signal (FR-017/FR-018/FR-032). */
export interface ReconnectSignal {
  readonly meetingId: string;
  readonly mediaSessionId: string;
  readonly participantId: string;
  readonly kind: 'connect' | 'reconnect' | 'leave' | 'dropped' | 'issued';
}

/** A PII-free state-change counter signal (mute/camera toggles, FR-032). */
export interface StateChangeSignal {
  readonly meetingId: string;
  readonly mediaSessionId: string;
  readonly participantId: string;
  readonly field: string; // 'micMuted'|'cameraOn'|'audioFirst'|'qualityLevel'|'noiseSuppression'
}

export interface TelemetryPort {
  recordQuality(signal: QualitySignal): void;
  recordReconnect(signal: ReconnectSignal): void;
  recordStateChange(signal: StateChangeSignal): void;
}

export const TELEMETRY_PORT = Symbol('TELEMETRY_PORT');

/** Default binding: log the PII-free signal; send nothing (feature 018 not built). */
@Injectable()
export class LoggingTelemetryAdapter implements TelemetryPort {
  constructor(private readonly logger: Logger) {}

  recordQuality(signal: QualitySignal): void {
    this.logger.log({ telemetry: 'media.quality', ...signal }, 'media telemetry');
  }

  recordReconnect(signal: ReconnectSignal): void {
    this.logger.log({ telemetry: 'media.reconnect', ...signal }, 'media telemetry');
  }

  recordStateChange(signal: StateChangeSignal): void {
    this.logger.log({ telemetry: 'media.state_change', ...signal }, 'media telemetry');
  }
}
