/**
 * Dates as plain YYYY-MM-DD days. Pages show days, never times: a time of day can reveal a routine.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Accepts 'YYYY-MM-DD' or an ISO timestamp and returns just 'YYYY-MM-DD', or null if invalid. */
export function toDateOnly(value: string): string | null {
  const day = value.slice(0, 10);
  const m = DATE_ONLY.exec(day);
  if (!m) return null;
  const [, y, mo, d] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(mo) - 1 ||
    date.getUTCDate() !== Number(d)
  ) {
    return null;
  }
  return day;
}

/** '2026-12-01' → 'Dec 1, 2026'. Dates only: times can reveal a routine. */
export function formatDate(dateOnly: string): string {
  const [y, mo, d] = dateOnly.split("-").map(Number);
  return `${MONTHS[(mo ?? 1) - 1] ?? ""} ${String(d)}, ${String(y)}`;
}
