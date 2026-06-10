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

export function toUserId(value: string): UserId {
  return value as UserId;
}

export function toOrganizationId(value: string): OrganizationId {
  return value as OrganizationId;
}

export function toMeetingId(value: string): MeetingId {
  return value as MeetingId;
}
