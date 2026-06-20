import { joinState, opensAtOf } from '../domain/join-state';
import type { LiveSessionRecord, OrgConferencingSettingRecord } from '../domain/ports';
import { windowConfigOf } from '../domain/ports';
import type { SessionView } from './dto';

export type { SessionView };

const base = (
  record: LiveSessionRecord,
  settings: OrgConferencingSettingRecord,
  now: Date,
): Omit<SessionView, 'joinUrl' | 'provisioning' | 'hostUrl'> => {
  const config = windowConfigOf(settings);
  return {
    id: record.id,
    courseId: record.courseId,
    title: record.title,
    description: record.description,
    startAt: record.startAt.toISOString(),
    expectedDurationMinutes: record.expectedDurationMinutes,
    state: record.state,
    joinState: joinState(record, config, now),
    opensAt: opensAtOf(record, config).toISOString(),
    recordingEnabled: record.recordingEnabled,
  };
};

/**
 * The learner SessionView (INV-3): NEVER carries `hostUrl`/`providerMeetingId`/`provisioning`. The
 * `joinUrl` is surfaced ONLY when joinState is `open`.
 */
export const toLearnerView = (
  record: LiveSessionRecord,
  settings: OrgConferencingSettingRecord,
  now: Date,
): SessionView => {
  const view = base(record, settings, now);
  if (view.joinState === 'open' && record.joinUrl !== null) {
    return { ...view, joinUrl: record.joinUrl };
  }
  return view;
};

/** The host SessionView — adds provisioning + hostUrl (when ready) + the open join coordinate. */
export const toHostView = (
  record: LiveSessionRecord,
  settings: OrgConferencingSettingRecord,
  now: Date,
): SessionView => {
  const view: SessionView = { ...base(record, settings, now), provisioning: record.provisioning };
  const withHost = record.hostUrl !== null ? { ...view, hostUrl: record.hostUrl } : view;
  if (withHost.joinState === 'open' && record.joinUrl !== null) {
    return { ...withHost, joinUrl: record.joinUrl };
  }
  return withHost;
};
