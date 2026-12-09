const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** Shown for a missing or unparseable timestamp; never "Invalid Date" or 1970. */
export const NO_DATE = "—";

/** Formats an ISO 8601 timestamp for display. `null`, empty or invalid input gives "—". */
export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return NO_DATE;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return NO_DATE;
  return dateTime.format(date);
}
