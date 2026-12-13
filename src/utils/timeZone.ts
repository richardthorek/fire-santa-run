/**
 * Time zones for routes. A route's start time is wall-clock time where the run
 * happens, so its zone comes from the start point: an offline lookup turns the
 * first stop's coordinates into an IANA zone such as 'Australia/Adelaide'. The
 * organiser can override it, and a route that already stores a zone keeps it.
 */
import tzlookup from '@photostructure/tz-lookup';

/** The zone the viewer's device is set to, e.g. 'Australia/Adelaide'. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Whether the runtime knows `zone`, e.g. 'Australia/Perth'. */
export function isValidTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone === '') return false;
  try {
    new Intl.DateTimeFormat('en-AU', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * IANA zone at a [longitude, latitude] point, looked up offline. Undefined for
 * missing or out-of-range coordinates.
 */
export function timeZoneForCoordinates(coordinates: readonly number[] | undefined | null): string | undefined {
  if (!coordinates || coordinates.length < 2) return undefined;
  const [lng, lat] = coordinates;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return undefined;
  // [0, 0] is the placeholder for a stop with no location yet.
  if (lng === 0 && lat === 0) return undefined;
  try {
    const zone = tzlookup(lat, lng);
    return isValidTimeZone(zone) ? zone : undefined;
  } catch {
    return undefined;
  }
}

interface ZonedRoute {
  timeZone?: string;
  waypoints?: ReadonlyArray<{ coordinates?: readonly number[]; order?: number }>;
}

/** The start point: the stop with the lowest order, or the first one listed. */
function startCoordinates(route: ZonedRoute): readonly number[] | undefined {
  const stops = route.waypoints ?? [];
  if (stops.length === 0) return undefined;
  const first = stops.reduce((best, w) => ((w.order ?? Infinity) < (best.order ?? Infinity) ? w : best), stops[0]);
  return first.coordinates;
}

/** The zone the start point's coordinates fall in, if any. */
export function timeZoneForRouteStart(route: ZonedRoute): string | undefined {
  return timeZoneForCoordinates(startCoordinates(route));
}

/**
 * The zone a route's times are shown in: the zone it stores, else the zone of
 * its start point, else the viewer's device zone.
 */
export function routeTimeZone(route: ZonedRoute | null | undefined): string {
  if (route && isValidTimeZone(route.timeZone)) return route.timeZone;
  const fromStart = route ? timeZoneForRouteStart(route) : undefined;
  if (fromStart) return fromStart;
  const device = deviceTimeZone();
  return isValidTimeZone(device) ? device : 'UTC';
}

// en-AU names Australian and New Zealand zones (AEDT, NZDT) but gives other
// zones as offsets; en-GB names British and Irish zones (BST, IST) and en-US
// names North American ones (EST, PDT). Try each and keep the first real name.
const SHORT_NAME_LOCALES = ['en-AU', 'en-GB', 'en-US', 'en-IN', 'en-ZA'];

/**
 * The zone's short name at an instant, as Intl gives it with
 * timeZoneName 'short': 'AEDT', 'ACDT', 'BST', 'EST'. Zones without a common
 * abbreviation come back as an offset, e.g. 'GMT+9'.
 */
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

/** "5:00 pm AEDT": the clock time at an instant in `timeZone`, with its short name. */
export function formatClockWithZone(epochMs: number, timeZone: string): string {
  const clock = new Date(epochMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone });
  const name = shortTimeZoneName(epochMs, timeZone);
  return name ? `${clock} ${name}` : clock;
}

/** Every zone the runtime knows, for the route form's zone picker. */
export function listTimeZones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] };
  try {
    return intl.supportedValuesOf ? intl.supportedValuesOf('timeZone') : [];
  } catch {
    return [];
  }
}
