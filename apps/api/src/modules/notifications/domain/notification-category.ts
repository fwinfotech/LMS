/**
 * 033 — NotificationCategory value object. Classifies a notification type into a category and decides
 * whether that category is REQUIRED (always-on/non-mutable service messages) or OPTIONAL (mutable per
 * channel). The required set is a domain constant (FR-004) and drives the PreferenceResolver (INV-3).
 */

export const REQUIRED_CATEGORIES = [
  'security_account',
  'certificates_grades',
  'enrollment_deadlines',
  'announcements',
] as const;

export const OPTIONAL_CATEGORIES = ['badges', 'social', 'promotional'] as const;

export const ALL_CATEGORIES = [...REQUIRED_CATEGORIES, ...OPTIONAL_CATEGORIES] as const;

export type RequiredCategory = (typeof REQUIRED_CATEGORIES)[number];
export type OptionalCategory = (typeof OPTIONAL_CATEGORIES)[number];
export type NotificationCategory = (typeof ALL_CATEGORIES)[number];

const REQUIRED_SET: ReadonlySet<string> = new Set(REQUIRED_CATEGORIES);
const ALL_SET: ReadonlySet<string> = new Set(ALL_CATEGORIES);

/** True for required service categories (always delivered, non-mutable). */
export const isRequiredCategory = (category: string): category is RequiredCategory =>
  REQUIRED_SET.has(category);

/** True if the string is a known category at all. */
export const isKnownCategory = (category: string): category is NotificationCategory =>
  ALL_SET.has(category);

/** True for an OPTIONAL (mutable) category. */
export const isOptionalCategory = (category: string): category is OptionalCategory =>
  ALL_SET.has(category) && !REQUIRED_SET.has(category);
