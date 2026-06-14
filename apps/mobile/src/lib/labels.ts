import type { TFunction } from 'i18next';
import type { OrgRole } from '@repo/shared';

/**
 * Typed enum→i18n-label lookups. The mobile app augments react-i18next so `t()`
 * only accepts known literal keys (src/i18n-types.d.ts); dynamic key
 * construction (`t(`roles.${x}`)`) would not type-check. These helpers map each
 * enum member to its literal key so the strict typing stays intact AND every
 * label is exhaustively covered (a new enum member is a compile error).
 */

export function roleLabel(t: TFunction, role: OrgRole): string {
  switch (role) {
    case 'OWNER':
      return t('roles.OWNER');
    case 'ADMIN':
      return t('roles.ADMIN');
    case 'HOST':
      return t('roles.HOST');
    case 'ASSISTANT':
      return t('roles.ASSISTANT');
    case 'PARTICIPANT':
      return t('roles.PARTICIPANT');
    case 'AUDITOR':
      return t('roles.AUDITOR');
  }
}

export type MeetingType = 'INSTANT' | 'SCHEDULED' | 'RECURRING';
export type MeetingStatus = 'SCHEDULED' | 'STARTED' | 'ENDED' | 'CANCELLED';

export function meetingTypeLabel(t: TFunction, type: MeetingType): string {
  switch (type) {
    case 'INSTANT':
      return t('meetings.type.INSTANT');
    case 'SCHEDULED':
      return t('meetings.type.SCHEDULED');
    case 'RECURRING':
      return t('meetings.type.RECURRING');
  }
}

export function meetingStatusLabel(t: TFunction, status: MeetingStatus): string {
  switch (status) {
    case 'SCHEDULED':
      return t('meetings.status.SCHEDULED');
    case 'STARTED':
      return t('meetings.status.STARTED');
    case 'ENDED':
      return t('meetings.status.ENDED');
    case 'CANCELLED':
      return t('meetings.status.CANCELLED');
  }
}

export type ArrivalState = 'WAITING' | 'ADMITTED' | 'DENIED' | 'LEFT';

export function arrivalStateLabel(t: TFunction, state: ArrivalState): string {
  switch (state) {
    case 'WAITING':
      return t('lobby.state.WAITING');
    case 'ADMITTED':
      return t('lobby.state.ADMITTED');
    case 'DENIED':
      return t('lobby.state.DENIED');
    case 'LEFT':
      return t('lobby.state.LEFT');
  }
}

export type InviteStatus = 'INVITED' | 'UNKNOWN';

export function inviteStatusLabel(t: TFunction, status: InviteStatus): string {
  return status === 'INVITED'
    ? t('lobby.invite.INVITED')
    : t('lobby.invite.UNKNOWN');
}
