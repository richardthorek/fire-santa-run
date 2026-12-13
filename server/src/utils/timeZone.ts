/**
 * Route time zones on the server. The server's copy of src/utils/timeZone.ts:
 * a route's zone is the one it stores (set from its start point, or chosen by
 * the organiser); a route without one takes the zone of its first stop's
 * coordinates, looked up offline. No city is assumed.
 */
import tzlookup from '@photostructure/tz-lookup';

/** Used only when a route has neither a stored zone nor a located stop. */
export const FALLBACK_TIME_ZONE = 'UTC';

/** Whether the runtime knows `zone`, e.g. 'Australia/Perth'. */
export function isKnownTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone === '') return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** IANA zone at a [longitude, latitude] point; undefined for missing or invalid coordinates. */
export function timeZoneForCoordinates(coordinates: unknown): string | undefined {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return undefined;
  const [lng, lat] = coordinates;
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) return undefined;
  if (lng === 0 && lat === 0) return undefined;
  try {
    const zone = tzlookup(lat, lng);
    return isKnownTimeZone(zone) ? zone : undefined;
  } catch {
    return undefined;
  }
}

interface ZonedRoute {
  timeZone?: unknown;
  waypoints?: unknown;
}

/** The first stop's coordinates: lowest `order`, else the first listed. */
function startCoordinates(waypoints: unknown): unknown {
  if (!Array.isArray(waypoints) || waypoints.length === 0) return undefined;
  let first = waypoints[0];
  for (const wp of waypoints) {
    if (typeof wp?.order === 'number' && (typeof first?.order !== 'number' || wp.order < first.order)) first = wp;
  }
  return first?.coordinates;
}

/** The zone of a route's first stop, if it has a located one. */
export function timeZoneForRouteStart(route: ZonedRoute | null | undefined): string | undefined {
  return timeZoneForCoordinates(startCoordinates(route?.waypoints));
}

/**
 * The zone a route's times are shown in: the zone it stores, else the zone of
 * its first stop, else UTC.
 */
export function resolveRouteTimeZone(route: ZonedRoute | null | undefined): string {
  if (route && isKnownTimeZone(route.timeZone)) return route.timeZone;
  return timeZoneForRouteStart(route) ?? FALLBACK_TIME_ZONE;
}

// en-AU names Australian and New Zealand zones (AEDT, NZDT) but gives other
// zones as offsets; en-GB names British and Irish zones (BST) and en-US North
// American ones (EST). Try each and keep the first real name.
const SHORT_NAME_LOCALES = ['en-AU', 'en-GB', 'en-US', 'en-IN', 'en-ZA'];

/** The zone's short name at an instant, from Intl's timeZoneName 'short': 'AEDT', 'BST', or 'GMT+9'. */
export function shortTimeZoneName(epochMs: number, timeZone: string): string {
  let fallback = '';
  for (const locale of SHORT_NAME_LOCALES) {
    const name = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' })
      .formatToParts(new Date(epochMs))
      .find(p => p.type === 'timeZoneName')?.value ?? '';
    if (!fallback) fallback = name;
    if (name && !/^(GMT|UTC)[+-]/.test(name)) return name;
  }
  return fallback;
}

/** "5:00 pm" at an instant in `timeZone`. */
export function formatClock(epochMs: number, timeZone: string): string {
  return new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone });
}

/** "5:00 pm AEDT": the clock time at an instant in `timeZone`, with its short name. */
export function formatClockWithZone(epochMs: number, timeZone: string): string {
  const name = shortTimeZoneName(epochMs, timeZone);
  return name ? `${formatClock(epochMs, timeZone)} ${name}` : formatClock(epochMs, timeZone);
}
