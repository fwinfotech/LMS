import type { JoinState } from '../domain/join-state';
import type { OrgRecordingPolicy } from '../domain/recording-policy';
import type { SessionState } from '../domain/session-state';

/**
 * 043 — read models. The learner SessionView NEVER carries `hostUrl`/`providerMeetingId` (INV-3); the
 * host view adds them plus provisioning + recordingEnabled. `joinUrl` is present only when joinState=open.
 */
export interface SessionView {
  readonly id: string;
  readonly courseId: string;
  readonly title: string;
  readonly description: string | null;
  readonly startAt: string; // ISO-8601 UTC; rendered in the viewer's tz client-side (Art. XV)
  readonly expectedDurationMinutes: number;
  readonly state: SessionState;
  readonly joinState: JoinState;
  readonly opensAt: string | null;
  readonly recordingEnabled: boolean;
  readonly joinUrl?: string;
  // host-only fields (omitted entirely from a learner view)
  readonly provisioning?: string;
  readonly hostUrl?: string;
}

export interface ScheduleInput {
  readonly title: string;
  readonly description?: string | null;
  readonly startAt: Date;
  readonly expectedDurationMinutes: number;
  readonly recordingEnabled?: boolean;
}

export interface RescheduleInput {
  readonly startAt: Date;
  readonly expectedDurationMinutes?: number;
}

export interface JoinCoordinate {
  readonly joinUrl?: string;
  readonly hostUrl?: string;
  /**
   * FR-008 in-session recording notice: set to `true` on a learner join coordinate for a
   * recording-enabled session so the client MUST show the mandated recording notice before the
   * learner enters the room (it is only handed out once the learner's recording consent is present).
   */
  readonly recordingNotice?: boolean;
}

export interface AttendanceRollItem {
  readonly participantId: string;
  readonly joinedAt: string;
  readonly leftAt: string | null;
  readonly attendedSeconds: number;
}

export type MyAttendanceView =
  | { readonly attended: false }
  | {
      readonly attended: true;
      readonly joinedAt: string;
      readonly leftAt: string | null;
      readonly attendedSeconds: number;
    };

export type RecordingView =
  | { readonly available: false }
  | { readonly available: true; readonly playbackUrl: string };

export interface SettingsView {
  readonly activeProvider: string;
  readonly recordingPolicy: OrgRecordingPolicy;
  readonly preOpenMinutes: number;
  readonly postEndMinutes: number;
  readonly reminderLeadMinutes: number;
}

export interface SettingsPatch {
  readonly activeProvider?: string;
  readonly recordingPolicy?: OrgRecordingPolicy;
  readonly preOpenMinutes?: number;
  readonly postEndMinutes?: number;
  readonly reminderLeadMinutes?: number;
}

export interface SignalInput {
  readonly source: string;
  readonly externalId: string;
  readonly eventType: string;
  readonly timestamp: number;
  readonly body: string;
  readonly signature: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export type SignalResult = { readonly accepted: true; readonly duplicate: boolean };
