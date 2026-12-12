/**
 * Builds the plain-text message families paste into a chat, SMS or post.
 * The start time is given in the event's own zone with the zone named, e.g.
 * "Thursday 24 December 2026 at 7:30 pm AEDT (Sydney time)", because the
 * message gets forwarded to people whose phones may be set to another zone.
 */
import { DEFAULT_ROUTE_TIME_ZONE, cityForTimeZone, zonedDateTimeToEpoch } from './countdown';

export interface ShareMessageRoute {
  name: string;
  date: string;
  startTime: string;
  timeZone?: string;
}

/** "Thursday 24 December 2026 at 7:30 pm AEDT (Sydney time)" */
export function formatShareWhen(route: ShareMessageRoute): string {
  const zone = route.timeZone || DEFAULT_ROUTE_TIME_ZONE;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(route.date) && /^\d{1,2}:\d{2}$/.test(route.startTime);
  const epoch = valid ? zonedDateTimeToEpoch(route.date, route.startTime, zone) : NaN;
  if (Number.isNaN(epoch)) {
    return `${route.date} at ${route.startTime} (${cityForTimeZone(zone)} time)`;
  }
  const at = new Date(epoch);
  const day = at.toLocaleDateString('en-AU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: zone,
  });
  const clock = at.toLocaleTimeString('en-AU', {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone: zone,
  });
  return `${day} at ${clock} (${cityForTimeZone(zone)} time)`;
}

export function buildShareMessage(route: ShareMessageRoute, link: string): string {
  return [
    `🎅 Track Santa live for ${route.name}!`,
    `When: ${formatShareWhen(route)}`,
    `Follow the run: ${link}`,
  ].join('\n');
}
