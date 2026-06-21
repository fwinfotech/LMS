declare const brandSymbol: unique symbol;

/**
 * Nominal ("branded") types: two `Brand<string, ...>` types with different
 * brand names are not assignable to each other, preventing e.g. a `UserId`
 * from being passed where a `MeetingId` is expected.
 */
export type Brand<TValue, TBrand extends string> = TValue & {
  readonly [brandSymbol]: TBrand;
};

export type UserId = Brand<string, 'UserId'>;
export type OrganizationId = Brand<string, 'OrganizationId'>;
export type MeetingId = Brand<string, 'MeetingId'>;
export type OccurrenceId = Brand<string, 'OccurrenceId'>;
export type JoinLinkId = Brand<string, 'JoinLinkId'>;
export type AccountId = Brand<string, 'AccountId'>;
export type SessionId = Brand<string, 'SessionId'>;
export type MembershipId = Brand<string, 'MembershipId'>;
export type InvitationId = Brand<string, 'InvitationId'>;
export type GuestIdentityId = Brand<string, 'GuestIdentityId'>;

export function toUserId(value: string): UserId {
  return value as UserId;
}

export function toOrganizationId(value: string): OrganizationId {
  return value as OrganizationId;
}

export function toMeetingId(value: string): MeetingId {
  return value as MeetingId;
}

export function toOccurrenceId(value: string): OccurrenceId {
  return value as OccurrenceId;
}

export function toJoinLinkId(value: string): JoinLinkId {
  return value as JoinLinkId;
}

export function toAccountId(value: string): AccountId {
  return value as AccountId;
}

export function toSessionId(value: string): SessionId {
  return value as SessionId;
}

export function toMembershipId(value: string): MembershipId {
  return value as MembershipId;
}

export function toInvitationId(value: string): InvitationId {
  return value as InvitationId;
}

export function toGuestIdentityId(value: string): GuestIdentityId {
  return value as GuestIdentityId;
}
