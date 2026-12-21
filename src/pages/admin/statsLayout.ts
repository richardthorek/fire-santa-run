/**
 * Date and layout helpers for the admin run calendar. Pure functions, so the
 * calendar maths is unit-tested without rendering. Day strings are `YYYY-MM-DD`
 * and are handled as UTC calendar dates, so no browser time zone can shift them.
 */

export type StatsView = 'week' | 'month';

export const AXIS_START_MIN = 6 * 60;
export const AXIS_END_MIN = 22 * 60;
const DAY_MS = 86_400_000;

function parseDay(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return formatDay(parseDay(day) + n * DAY_MS);
}

/** Monday on or before the given day. */
export function startOfWeek(day: string): string {
  const dow = (new Date(parseDay(day)).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

export function weekDays(anchor: string): string[] {
  const monday = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Monday-first weeks covering the month that contains the anchor. */
export function monthWeeks(anchor: string): string[][] {
  const first = `${anchor.slice(0, 7)}-01`;
  const d = new Date(parseDay(first));
  const lastMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
  const last = formatDay(lastMs);
  const weeks: string[][] = [];
  for (let start = startOfWeek(first); start <= last; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(start, i)));
  }
  return weeks;
}

/** Inclusive query range for the visible view. */
export function rangeFor(view: StatsView, anchor: string): { from: string; to: string } {
  if (view === 'week') {
    const from = startOfWeek(anchor);
    return { from, to: addDays(from, 6) };
  }
  const weeks = monthWeeks(anchor);
  const monthDays = weeks.flat().filter((d) => d.startsWith(anchor.slice(0, 7)));
  return { from: monthDays[0], to: monthDays[monthDays.length - 1] };
}

/** Move the anchor one week or one month, keeping it on the first of the month for month view. */
export function shiftAnchor(view: StatsView, anchor: string, direction: -1 | 1): string {
  if (view === 'week') return addDays(anchor, 7 * direction);
  const d = new Date(parseDay(`${anchor.slice(0, 7)}-01`));
  return formatDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + direction, 1));
}

/** Minutes after midnight for `HH:mm`, or null when unset or malformed. */
export function minutesOfDay(hhmm: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes <= 24 * 60 ? minutes : null;
}

export interface TimedRun {
  startMin: number;
  endMin: number;
}

/**
 * Left and width as percentages of the 06:00–22:00 axis. Runs without an end
 * time get one hour. Returns null when the start is unknown.
 */
export function barPosition(startTime: string | undefined, endTime: string | undefined): { leftPct: number; widthPct: number; startMin: number; endMin: number } | null {
  const start = minutesOfDay(startTime);
  if (start === null) return null;
  const endRaw = minutesOfDay(endTime);
  const end = endRaw !== null && endRaw > start ? endRaw : start + 60;
  const span = AXIS_END_MIN - AXIS_START_MIN;
  const clampedStart = Math.min(Math.max(start, AXIS_START_MIN), AXIS_END_MIN);
  const clampedEnd = Math.min(Math.max(end, AXIS_START_MIN), AXIS_END_MIN);
  return {
    leftPct: ((clampedStart - AXIS_START_MIN) / span) * 100,
    widthPct: Math.max(((clampedEnd - clampedStart) / span) * 100, 2),
    startMin: start,
    endMin: end,
  };
}

/**
 * Greedy lane packing so overlapping runs on one day sit on separate rows.
 * Items must be sorted by startMin.
 */
export function assignLanes<T extends TimedRun>(items: T[]): Array<T & { lane: number }> {
  const laneEnds: number[] = [];
  return items.map((item) => {
    let lane = laneEnds.findIndex((end) => end <= item.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.endMin);
    } else {
      laneEnds[lane] = item.endMin;
    }
    return { ...item, lane };
  });
}

export function todayIso(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA');
}
