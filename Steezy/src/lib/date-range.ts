/** Date ranges for staff reports. Days are UTC calendar days ("2026-12-23"), like every wager figure. */

export type DayRange = { from: string; to: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const key = (d: Date) => d.toISOString().slice(0, 10);

/** A real calendar day, or null ("2026-02-31" and free text are both refused). */
export function parseDay(value: unknown): string | null {
  if (typeof value !== 'string' || !DAY.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && key(d) === value ? value : null;
}

export const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const dayEnd = (day: string) => new Date(`${day}T23:59:59.999Z`);

/** How many days the range covers, both ends included. */
export const dayCount = (r: DayRange) => Math.round((dayStart(r.to).getTime() - dayStart(r.from).getTime()) / 86_400_000) + 1;

/** The one-click ranges, relative to today in UTC. */
export function rangePresets(now = new Date()): (DayRange & { label: string })[] {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const today = key(now);
  const at = (year: number, month: number, day: number) => key(new Date(Date.UTC(year, month, day)));
  return [
    { label: 'This month', from: at(y, m, 1), to: today },
    { label: 'Last month', from: at(y, m - 1, 1), to: at(y, m, 0) },
    { label: 'Last 7 days', from: at(y, m, now.getUTCDate() - 6), to: today },
    { label: 'Last 30 days', from: at(y, m, now.getUTCDate() - 29), to: today },
    { label: 'This year', from: at(y, 0, 1), to: today },
  ];
}
