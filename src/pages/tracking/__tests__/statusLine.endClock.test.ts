import { describe, it, expect } from 'vitest';
import { describeStatusLine } from '../statusLine';

const base = {
  routeStatus: 'active' as const,
  runStatus: 'active' as const,
  runStatusMessage: null,
  hasLocation: true,
  street: 'Main Rd',
  completedStops: 5,
  totalStops: 5,
  countdownComplete: true,
  minutesRunLate: null,
  startClock: '6:00 pm',
  isSignalStale: false,
  staleMinutes: 0,
  isReconnecting: false,
  viewerCount: null,
};

describe('describeStatusLine: live until', () => {
  it('shows when a live run is due to end', () => {
    const line = describeStatusLine({ ...base, endClock: '8:00 pm' });
    expect(line.state).toBe('live');
    expect(line.detail).toContain('live until 8:00 pm');
  });

  it('says nothing about an end when none is set', () => {
    const line = describeStatusLine({ ...base, endClock: null });
    expect(line.detail).not.toContain('live until');
  });
});
