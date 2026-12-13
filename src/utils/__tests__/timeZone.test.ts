import { describe, it, expect } from 'vitest';
import { formatClockWithZone, routeTimeZone, shortTimeZoneName, timeZoneForCoordinates, timeZoneForRouteStart } from '../timeZone';
import { formatEventStartInEventZone, zonedDateTimeToEpoch } from '../countdown';
import { validateImportedRoute } from '../routeImport';

const ADELAIDE: [number, number] = [138.6007, -34.9285];
const PERTH: [number, number] = [115.8605, -31.9505];
const LONDON: [number, number] = [-0.1276, 51.5072];

describe('timeZoneForCoordinates', () => {
  it('looks up the zone offline from [lng, lat]', () => {
    expect(timeZoneForCoordinates(ADELAIDE)).toBe('Australia/Adelaide');
    expect(timeZoneForCoordinates(PERTH)).toBe('Australia/Perth');
    expect(timeZoneForCoordinates(LONDON)).toBe('Europe/London');
  });

  it('gives nothing for missing, placeholder or invalid coordinates', () => {
    expect(timeZoneForCoordinates(undefined)).toBeUndefined();
    expect(timeZoneForCoordinates([0, 0])).toBeUndefined();
    expect(timeZoneForCoordinates([200, 95])).toBeUndefined();
    expect(timeZoneForCoordinates([Number.NaN, 1])).toBeUndefined();
  });
});

describe('routeTimeZone', () => {
  it('gives a route in Adelaide Australia/Adelaide from its start point', () => {
    const route = { waypoints: [{ coordinates: ADELAIDE, order: 0 }, { coordinates: PERTH, order: 1 }] };
    expect(timeZoneForRouteStart(route)).toBe('Australia/Adelaide');
    expect(routeTimeZone(route)).toBe('Australia/Adelaide');
  });

  it('uses the stop with the lowest order as the start point', () => {
    const route = { waypoints: [{ coordinates: PERTH, order: 1 }, { coordinates: ADELAIDE, order: 0 }] };
    expect(routeTimeZone(route)).toBe('Australia/Adelaide');
  });

  it('lets a stored zone (an organiser override) win over the start point', () => {
    const route = { timeZone: 'Australia/Perth', waypoints: [{ coordinates: ADELAIDE, order: 0 }] };
    expect(routeTimeZone(route)).toBe('Australia/Perth');
  });

  it('keeps the stored zone when the route has no coordinates', () => {
    expect(routeTimeZone({ timeZone: 'Europe/London', waypoints: [] })).toBe('Europe/London');
  });

  it('falls back to the device zone, not a city, with neither a zone nor coordinates', () => {
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(routeTimeZone({ waypoints: [] })).toBe(device);
  });
});

describe('zone labels', () => {
  it('shows the local time with the short zone name and no city', () => {
    const zone = routeTimeZone({ waypoints: [{ coordinates: ADELAIDE, order: 0 }] });
    const label = formatClockWithZone(zonedDateTimeToEpoch('2026-12-24', '17:00', zone), zone);
    expect(label).toMatch(/^5:00\s?pm ACDT$/i);
    expect(label).not.toMatch(/Sydney|Adelaide/);
  });

  it('names zones outside Australia by their own abbreviation', () => {
    expect(formatClockWithZone(zonedDateTimeToEpoch('2026-07-01', '17:00', 'Europe/London'), 'Europe/London')).toMatch(/^5:00\s?pm BST$/i);
    expect(shortTimeZoneName(Date.UTC(2026, 11, 24, 6), 'America/New_York')).toBe('EST');
    expect(shortTimeZoneName(Date.UTC(2026, 11, 24, 6), 'Australia/Sydney')).toBe('AEDT');
  });

  it('labels the poster start in the event zone', () => {
    const { time } = formatEventStartInEventZone('2026-07-01', '17:00', 'Europe/London');
    expect(time).toMatch(/^5:00\s?pm BST$/i);
  });
});

describe('imported routes', () => {
  const raw = (extra: Record<string, unknown>) => ({
    name: 'Imported',
    date: '2026-12-24',
    startTime: '19:00',
    waypoints: [{ id: 'w1', name: 'Start', address: '', coordinates: ADELAIDE, order: 0 }],
    ...extra,
  });

  it('takes the zone from the start point when the file has none', () => {
    expect(validateImportedRoute(raw({})).route?.timeZone).toBe('Australia/Adelaide');
  });

  it('keeps the zone the file stores', () => {
    expect(validateImportedRoute(raw({ timeZone: 'Australia/Perth' })).route?.timeZone).toBe('Australia/Perth');
  });
});
