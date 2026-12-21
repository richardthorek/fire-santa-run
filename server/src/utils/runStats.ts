/**
 * Pure viewer-session aggregation shared by the admin stats page and the
 * organiser analytics endpoint. No storage access here, so it is unit-tested
 * directly.
 */

import { FALLBACK_TIME_ZONE, isKnownTimeZone } from './timeZone.js';

/**
 * A session with no leftAt is treated as ending this long after it joined.
 * Matches the 5-minute timeout GET /analytics/routes/:routeId/viewer-count
 * already uses. Without it, a tab closed without a leave event counts as
 * watching forever and inflates peak concurrency.
 */
export const OPEN_SESSION_CAP_MS = 5 * 60 * 1000;

export interface ViewerSessionRecord {
  sessionId: string;
  joinedAt: string;
  leftAt?: string;
  viewDuration?: number;
  shareSource?: string;
}

export interface HourlyViews {
  /** Local hour in the run's time zone, `YYYY-MM-DDTHH:00`. */
  hour: string;
  count: number;
}

export interface RunStatsSummary {
  viewerSessions: number;
  uniqueViewers: number;
  peakConcurrentViewers: number;
  averageViewDurationSec: number;
  viewersBySource: Record<string, number>;
  viewsByHour: HourlyViews[];
}

/** Epoch ms when a session stopped counting as a viewer, or null if the join time is unreadable. */
export function effectiveLeaveMs(session: ViewerSessionRecord): number | null {
  const joined = Date.parse(session.joinedAt);
  if (Number.isNaN(joined)) return null;
  if (session.leftAt) {
    const left = Date.parse(session.leftAt);
    if (!Number.isNaN(left)) return left;
  }
  return joined + OPEN_SESSION_CAP_MS;
}

/** Highest number of sessions active at the same moment. Leaves sort before joins at equal times. */
export function computePeakConcurrent(sessions: ViewerSessionRecord[]): number {
  const events: Array<{ t: number; delta: number }> = [];
  for (const s of sessions) {
    const joined = Date.parse(s.joinedAt);
    const left = effectiveLeaveMs(s);
    if (Number.isNaN(joined) || left === null) continue;
    events.push({ t: joined, delta: 1 });
    events.push({ t: left, delta: -1 });
  }
  events.sort((a, b) => a.t - b.t || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  for (const e of events) {
    current += e.delta;
    peak = Math.max(peak, current);
  }
  return peak;
}

/** Local `YYYY-MM-DDTHH:00` for an instant in a zone. Falls back to UTC for an unknown zone. */
export function hourKeyInZone(iso: string, timeZone: string | undefined): string {
  const zone = isKnownTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE;
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:00`;
}

export function summariseSessions(sessions: ViewerSessionRecord[], timeZone?: string): RunStatsSummary {
  const durations = sessions
    .map((s) => s.viewDuration)
    .filter((d): d is number => typeof d === 'number' && d > 0);
  const totalDuration = durations.reduce((sum, d) => sum + d, 0);

  const viewersBySource: Record<string, number> = {};
  const hourCounts = new Map<string, number>();
  for (const s of sessions) {
    const source = s.shareSource || 'direct';
    viewersBySource[source] = (viewersBySource[source] || 0) + 1;
    if (!Number.isNaN(Date.parse(s.joinedAt))) {
      const hour = hourKeyInZone(s.joinedAt, timeZone);
      hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);
    }
  }

  return {
    viewerSessions: sessions.length,
    uniqueViewers: new Set(sessions.map((s) => s.sessionId)).size,
    peakConcurrentViewers: computePeakConcurrent(sessions),
    averageViewDurationSec: durations.length ? totalDuration / durations.length : 0,
    viewersBySource,
    viewsByHour: [...hourCounts.entries()]
      .map(([hour, count]) => ({ hour, count }))
      .sort((a, b) => a.hour.localeCompare(b.hour)),
  };
}
