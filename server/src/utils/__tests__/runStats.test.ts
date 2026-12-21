import { describe, it, expect } from 'vitest';
import {
  OPEN_SESSION_CAP_MS,
  computePeakConcurrent,
  effectiveLeaveMs,
  hourKeyInZone,
  summariseSessions,
  type ViewerSessionRecord,
} from '../runStats.js';

const at = (iso: string) => iso;

describe('effectiveLeaveMs', () => {
  it('uses leftAt when present', () => {
    const s: ViewerSessionRecord = { sessionId: 'a', joinedAt: at('2026-12-20T10:00:00Z'), leftAt: at('2026-12-20T10:30:00Z') };
    expect(effectiveLeaveMs(s)).toBe(Date.parse('2026-12-20T10:30:00Z'));
  });

  it('caps an open session at the open-session timeout', () => {
    const joined = '2026-12-20T10:00:00Z';
    const s: ViewerSessionRecord = { sessionId: 'a', joinedAt: at(joined) };
    expect(effectiveLeaveMs(s)).toBe(Date.parse(joined) + OPEN_SESSION_CAP_MS);
  });

  it('returns null for an unreadable join time', () => {
    expect(effectiveLeaveMs({ sessionId: 'a', joinedAt: 'nope' })).toBeNull();
  });
});

describe('computePeakConcurrent', () => {
  it('does not count a closed tab with no leave event as watching forever', () => {
    // Three sessions join an hour apart, none with leftAt. Each is open for
    // 5 minutes, so the peak is 1, not 3.
    const sessions: ViewerSessionRecord[] = [
      { sessionId: 'a', joinedAt: at('2026-12-20T10:00:00Z') },
      { sessionId: 'b', joinedAt: at('2026-12-20T11:00:00Z') },
      { sessionId: 'c', joinedAt: at('2026-12-20T12:00:00Z') },
    ];
    expect(computePeakConcurrent(sessions)).toBe(1);
  });

  it('counts overlapping sessions', () => {
    const sessions: ViewerSessionRecord[] = [
      { sessionId: 'a', joinedAt: at('2026-12-20T10:00:00Z'), leftAt: at('2026-12-20T10:20:00Z') },
      { sessionId: 'b', joinedAt: at('2026-12-20T10:10:00Z'), leftAt: at('2026-12-20T10:30:00Z') },
      { sessionId: 'c', joinedAt: at('2026-12-20T10:15:00Z'), leftAt: at('2026-12-20T10:16:00Z') },
    ];
    expect(computePeakConcurrent(sessions)).toBe(3);
  });

  it('treats a leave and a join at the same instant as not overlapping', () => {
    const sessions: ViewerSessionRecord[] = [
      { sessionId: 'a', joinedAt: at('2026-12-20T10:00:00Z'), leftAt: at('2026-12-20T10:10:00Z') },
      { sessionId: 'b', joinedAt: at('2026-12-20T10:10:00Z'), leftAt: at('2026-12-20T10:20:00Z') },
    ];
    expect(computePeakConcurrent(sessions)).toBe(1);
  });

  it('returns 0 for no sessions', () => {
    expect(computePeakConcurrent([])).toBe(0);
  });
});

describe('hourKeyInZone', () => {
  it('buckets by local hour in the run time zone', () => {
    // Adelaide is UTC+10:30 in December (daylight time), so 23:30 UTC on 20 Dec is 10:00 on 21 Dec.
    const key = hourKeyInZone('2026-12-20T23:30:00Z', 'Australia/Adelaide');
    expect(key).toBe('2026-12-21T10:00');
  });

  it('falls back to UTC for an unknown zone', () => {
    expect(hourKeyInZone('2026-12-20T23:30:00Z', 'Not/AZone')).toBe('2026-12-20T23:00');
  });
});

describe('summariseSessions', () => {
  it('reports totals, unique viewers, source split, average duration and hourly joins', () => {
    const sessions: ViewerSessionRecord[] = [
      { sessionId: 'a', joinedAt: at('2026-12-20T10:05:00Z'), leftAt: at('2026-12-20T10:10:00Z'), viewDuration: 300, shareSource: 'qr' },
      { sessionId: 'a', joinedAt: at('2026-12-20T10:40:00Z'), viewDuration: 0 },
      { sessionId: 'b', joinedAt: at('2026-12-20T11:05:00Z'), leftAt: at('2026-12-20T11:15:00Z'), viewDuration: 600 },
    ];
    const s = summariseSessions(sessions, 'UTC');
    expect(s.viewerSessions).toBe(3);
    expect(s.uniqueViewers).toBe(2);
    expect(s.averageViewDurationSec).toBe(450);
    expect(s.viewersBySource).toEqual({ qr: 1, direct: 2 });
    expect(s.viewsByHour).toEqual([
      { hour: '2026-12-20T10:00', count: 2 },
      { hour: '2026-12-20T11:00', count: 1 },
    ]);
  });

  it('returns zeros for a run with no viewers', () => {
    expect(summariseSessions([], 'UTC')).toEqual({
      viewerSessions: 0,
      uniqueViewers: 0,
      peakConcurrentViewers: 0,
      averageViewDurationSec: 0,
      viewersBySource: {},
      viewsByHour: [],
    });
  });
});
