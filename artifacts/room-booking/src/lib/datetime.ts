import { formatInTimeZone } from "date-fns-tz";

export const APP_TIMEZONE = "America/New_York";

/**
 * Format an ISO string or Date in the app's display timezone (Eastern Time).
 * Use any `date-fns` format pattern (e.g. "h:mm a", "MMM d, yyyy").
 */
export function formatET(value: string | Date, pattern: string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return formatInTimeZone(date, APP_TIMEZONE, pattern);
}

/**
 * Locale-aware date/time formatting pinned to Eastern Time.
 */
export function formatLocaleET(
  value: string | Date | number,
  options: Intl.DateTimeFormatOptions = { dateStyle: "short", timeStyle: "short" },
): string {
  const date =
    typeof value === "string" || typeof value === "number" ? new Date(value) : value;
  return date.toLocaleString(undefined, { ...options, timeZone: APP_TIMEZONE });
}

/**
 * Date-only locale formatting pinned to Eastern Time.
 */
export function formatLocaleDateET(value: string | Date | number): string {
  const date =
    typeof value === "string" || typeof value === "number" ? new Date(value) : value;
  return date.toLocaleDateString(undefined, { timeZone: APP_TIMEZONE });
}
