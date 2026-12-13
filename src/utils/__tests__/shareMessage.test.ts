import { describe, it, expect } from 'vitest';
import { buildShareMessage, formatShareWhen } from '../shareMessage';

const LINK = 'https://santa.example/track/r1';

describe('formatShareWhen', () => {
  it('gives the full date with the year and the time zone', () => {
    const when = formatShareWhen({ name: 'Run', date: '2026-12-24', startTime: '19:30', timeZone: 'Australia/Sydney' });
    expect(when).toContain('Thursday');
    expect(when).toContain('24 December 2026');
    expect(when).toMatch(/7:30\s?pm/i);
    expect(when).toMatch(/7:30\s?pm AEDT$/i);
    expect(when).not.toContain('Sydney');
    expect(when).not.toMatch(/\b19:30\b/);
  });

  it('uses the route zone, not the device zone', () => {
    const when = formatShareWhen({ name: 'Run', date: '2026-12-24', startTime: '19:30', timeZone: 'Australia/Adelaide' });
    expect(when).toMatch(/7:30\s?pm ACDT$/i);
    expect(when).not.toContain('Adelaide');
  });

  it('names a non-Australian zone by its own short name, e.g. BST', () => {
    const when = formatShareWhen({ name: 'Run', date: '2026-07-01', startTime: '17:00', timeZone: 'Europe/London' });
    expect(when).toMatch(/at 5:00\s?pm BST$/i);
  });

  it('takes the zone from the start point when the route stores none', () => {
    const when = formatShareWhen({
      name: 'Run', date: '2026-12-24', startTime: '19:30',
      waypoints: [{ coordinates: [138.6007, -34.9285], order: 0 }], // Adelaide
    });
    expect(when).toMatch(/7:30\s?pm ACDT$/i);
  });

  it('still names the zone when the date cannot be parsed', () => {
    const when = formatShareWhen({ name: 'Run', date: 'soon', startTime: '19:30', timeZone: 'Australia/Perth' });
    expect(when).toBe('soon at 19:30 AWST');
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
    expect(lines[1]).toMatch(/^When: Thursday 24 December 2026 at 7:30\s?pm AEDT$/i);
    expect(text).not.toContain('Sydney');
    expect(lines[2]).toBe(`Follow the run: ${LINK}`);
  });
});
