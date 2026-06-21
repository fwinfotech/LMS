/**
 * IANA timezone validation (R2/C3). Uses the runtime's Intl database so no
 * extra dependency is needed. A bad id at the DTO boundary becomes 400
 * INVALID_TIMEZONE; services re-use this for defensive checks.
 */
export function isValidIanaTimezone(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    // Throws RangeError for an unknown/invalid time zone id.
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
