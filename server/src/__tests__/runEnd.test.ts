// @vitest-environment node
/**
 * When a live run ends: midnight in the run's own zone, and an organiser's
 * earlier end (endsAt), whichever comes first.
 */
import { describe, it, expect } from 'vitest';
import { localDateOf, nextDay, midnightCutoff, runDeadline } from '../utils/runEnd';

describe('nextDay', () => {
  it('rolls over month and year boundaries', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(nextDay('2026-12-21')).toBe('2026-12-22');
  });
});

describe('localDateOf', () => {
  it('uses the local calendar date, not UTC', () => {
    // 2026-12-21T15:30Z is 02:30 on 22 Dec in Sydney (AEDT, UTC+11).
    expect(localDateOf(Date.parse('2026-12-21T15:30:00Z'), 'Australia/Sydney')).toBe('2026-12-22');
  });
});

describe('midnightCutoff', () => {
  it('is midnight at the start of the next local day in the run zone', () => {
    // A Sydney run starting 9 pm on 21 Dec ends at midnight into 22 Dec, Sydney time.
    const start = Date.parse('2026-12-21T10:00:00Z'); // 21:00 AEDT
    expect(midnightCutoff(start, 'Australia/Sydney')).toBe(Date.parse('2026-12-21T13:00:00Z')); // 00:00 AEDT 22 Dec
  });

  it('uses the run zone, so a Perth run ends at Perth midnight', () => {
    const start = Date.parse('2026-12-21T10:00:00Z'); // 18:00 AWST on 21 Dec
    expect(midnightCutoff(start, 'Australia/Perth')).toBe(Date.parse('2026-12-21T16:00:00Z')); // 00:00 AWST 22 Dec
  });
});

describe('runDeadline', () => {
  const route = {
    startedAt: '2026-12-21T10:00:00Z',
    timeZone: 'Australia/Sydney',
    waypoints: undefined,
  };
  const cutoff = Date.parse('2026-12-21T13:00:00Z');

  it('defaults to midnight when no end is set', () => {
    expect(runDeadline(route)).toBe(cutoff);
  });

  it('uses an earlier endsAt', () => {
    expect(runDeadline({ ...route, endsAt: '2026-12-21T11:00:00Z' })).toBe(Date.parse('2026-12-21T11:00:00Z'));
  });

  it('never runs past midnight, even if endsAt is later', () => {
    expect(runDeadline({ ...route, endsAt: '2026-12-22T01:00:00Z' })).toBe(cutoff);
  });

  it('has no deadline without a start time', () => {
    expect(runDeadline({ timeZone: 'Australia/Sydney' })).toBeNull();
  });
});
