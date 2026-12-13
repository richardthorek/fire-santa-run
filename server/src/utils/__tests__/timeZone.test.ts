// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { FALLBACK_TIME_ZONE, formatClockWithZone, resolveRouteTimeZone, shortTimeZoneName, timeZoneForCoordinates } from '../timeZone.js';
import { zonedDateTimeToEpoch } from '../zonedTime.js';
import { isDueForAutoEmail } from '../runPlanScheduler.js';
import { toChunkedProps } from '../chunkedJson.js';

const ADELAIDE: [number, number] = [138.6007, -34.9285];
const PERTH: [number, number] = [115.8605, -31.9505];

describe('resolveRouteTimeZone', () => {
  it('gives a route in Adelaide Australia/Adelaide from its first waypoint', () => {
    expect(timeZoneForCoordinates(ADELAIDE)).toBe('Australia/Adelaide');
    expect(resolveRouteTimeZone({ waypoints: [{ coordinates: ADELAIDE, order: 0 }, { coordinates: PERTH, order: 1 }] })).toBe('Australia/Adelaide');
  });

  it('lets the stored zone (an organiser override) win over the coordinates', () => {
    expect(resolveRouteTimeZone({ timeZone: 'Australia/Perth', waypoints: [{ coordinates: ADELAIDE, order: 0 }] })).toBe('Australia/Perth');
  });

  it('keeps the stored zone when the route has no coordinates', () => {
    expect(resolveRouteTimeZone({ timeZone: 'Europe/London', waypoints: [] })).toBe('Europe/London');
    expect(resolveRouteTimeZone({ timeZone: 'Australia/Darwin' })).toBe('Australia/Darwin');
  });

  it('assumes no city when there is neither a zone nor a located stop', () => {
    expect(resolveRouteTimeZone({ timeZone: '', waypoints: [{ coordinates: [0, 0] }] })).toBe(FALLBACK_TIME_ZONE);
    expect(FALLBACK_TIME_ZONE).toBe('UTC');
  });

  it('ignores an unknown stored zone and uses the start point', () => {
    expect(resolveRouteTimeZone({ timeZone: 'Not/AZone', waypoints: [{ coordinates: ADELAIDE }] })).toBe('Australia/Adelaide');
  });
});

describe('zone labels', () => {
  it('prints "5:00 pm ACDT" with the short name and no city', () => {
    const zone = resolveRouteTimeZone({ waypoints: [{ coordinates: ADELAIDE }] });
    const label = formatClockWithZone(zonedDateTimeToEpoch('2026-12-24', '17:00', zone), zone);
    expect(label).toMatch(/^5:00\s?pm ACDT$/i);
    expect(label).not.toMatch(/Sydney|Adelaide|time/i);
  });

  it('names British summer time BST', () => {
    expect(shortTimeZoneName(zonedDateTimeToEpoch('2026-07-01', '17:00', 'Europe/London'), 'Europe/London')).toBe('BST');
  });
});

describe('isDueForAutoEmail', () => {
  it('times a run with no stored zone by its first stop, not Sydney', () => {
    // 19:00 ACDT on 24 Dec is 08:30 UTC; Sydney would be 08:00 UTC.
    const entity = { date: '2026-12-24', startTime: '19:00', timeZone: '', ...toChunkedProps('waypoints', [{ coordinates: ADELAIDE, order: 0 }]) };
    const start = Date.UTC(2026, 11, 24, 8, 30);
    const hour = 60 * 60_000;
    // 24 hours before the Adelaide start is due; read as Sydney it would be 23.5 hours.
    expect(isDueForAutoEmail(entity, start - 24 * hour)).toBe(true);
    expect(isDueForAutoEmail(entity, start - 24 * hour + 1)).toBe(false);
  });
});
