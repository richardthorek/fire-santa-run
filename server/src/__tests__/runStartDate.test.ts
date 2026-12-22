// @vitest-environment node
/**
 * A run goes live only on its own date, judged in the run's own time zone.
 */
import { describe, it, expect } from 'vitest';
import { canGoLiveOn, todayIn } from '../utils/runStartDate';

// 16:00 on 24 Dec in Sydney (AEDT, UTC+11).
const christmasEve4pmSydney = new Date('2026-12-24T05:00:00Z');
// 00:30 on 24 Dec in Sydney, which is still 23 Dec in UTC.
const justAfterMidnightSydney = new Date('2026-12-23T13:30:00Z');

describe('todayIn', () => {
  it('reads the date in the given zone, not UTC', () => {
    expect(todayIn('Australia/Sydney', justAfterMidnightSydney)).toBe('2026-12-24');
    expect(todayIn('UTC', justAfterMidnightSydney)).toBe('2026-12-23');
  });
});

describe('canGoLiveOn', () => {
  it('allows a run dated today in its own zone', () => {
    expect(canGoLiveOn('2026-12-24', 'Australia/Sydney', christmasEve4pmSydney)).toBe(true);
  });

  it('refuses a run dated tomorrow or yesterday', () => {
    expect(canGoLiveOn('2026-12-25', 'Australia/Sydney', christmasEve4pmSydney)).toBe(false);
    expect(canGoLiveOn('2026-12-23', 'Australia/Sydney', christmasEve4pmSydney)).toBe(false);
  });

  it('judges a run just after midnight by its own zone', () => {
    expect(canGoLiveOn('2026-12-24', 'Australia/Sydney', justAfterMidnightSydney)).toBe(true);
    expect(canGoLiveOn('2026-12-24', 'UTC', justAfterMidnightSydney)).toBe(false);
  });

  it('refuses a run with no date', () => {
    expect(canGoLiveOn('', 'Australia/Sydney', christmasEve4pmSydney)).toBe(false);
    expect(canGoLiveOn(undefined, 'Australia/Sydney', christmasEve4pmSydney)).toBe(false);
  });
});
