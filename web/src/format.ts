const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** Formats an ISO 8601 timestamp for display; `null` means the channel has no messages. */
export function formatUpdatedAt(iso: string | null): string {
  if (iso === null) return "No activity yet";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return dateTime.format(date);
}
