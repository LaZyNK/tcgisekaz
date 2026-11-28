// Game days follow Paris time, whatever the server's timezone

/** `YYYY-MM-DD` in Paris, shifted by `offsetDays`. */
export const parisDay = (offsetDays = 0): string =>
  new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(Date.now() + offsetDays * 86_400_000));

/** Monday of the current week (the first day of the weekly quest period). */
export function weekStart(): string {
  const d = new Date(parisDay() + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** First day (`YYYY-MM-01`) of the current month, or of the month `monthsBack` before. */
export function monthStart(monthsBack = 0): string {
  const [year, month] = parisDay().split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1 - monthsBack, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
