import { describe, it, expect } from 'vitest';
import { buildShareMessage, formatShareWhen } from '../shareMessage';

const LINK = 'https://santa.example/track/r1';

describe('formatShareWhen', () => {
  it('gives the full date with the year and the time zone', () => {
    const when = formatShareWhen({ name: 'Run', date: '2026-12-24', startTime: '19:30', timeZone: 'Australia/Sydney' });
    expect(when).toContain('Thursday');
    expect(when).toContain('24 December 2026');
    expect(when).toMatch(/7:30\s?pm/i);
    expect(when).toMatch(/AEDT|GMT\+11/);
    expect(when).toContain('(Sydney time)');
    expect(when).not.toMatch(/\b19:30\b/);
  });

  it('uses the route zone, not the device zone', () => {
    const when = formatShareWhen({ name: 'Run', date: '2026-12-24', startTime: '19:30', timeZone: 'Australia/Adelaide' });
    expect(when).toMatch(/ACDT|GMT\+10:30/);
    expect(when).toContain('(Adelaide time)');
  });

  it('falls back to Sydney when the route has no zone', () => {
    expect(formatShareWhen({ name: 'Run', date: '2026-12-24', startTime: '19:30' })).toContain('(Sydney time)');
  });

  it('still names the zone when the date cannot be parsed', () => {
    const when = formatShareWhen({ name: 'Run', date: 'soon', startTime: '19:30', timeZone: 'Australia/Perth' });
    expect(when).toBe('soon at 19:30 (Perth time)');
  });
});

describe('buildShareMessage', () => {
  it('includes the route name, date, time zone and link', () => {
    const text = buildShareMessage(
      { name: 'Northside Santa Run', date: '2026-12-24', startTime: '19:30', timeZone: 'Australia/Sydney' },
      LINK,
    );
    const lines = text.split('\n');
    expect(lines[0]).toContain('Northside Santa Run');
    expect(lines[1]).toMatch(/^When: Thursday 24 December 2026 at 7:30\s?pm (AEDT|GMT\+11) \(Sydney time\)$/i);
    expect(lines[2]).toBe(`Follow the run: ${LINK}`);
  });
});
