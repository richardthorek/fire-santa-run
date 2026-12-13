/**
 * Builds the plain-text message families paste into a chat, SMS or post.
 * The start time is given in the event's own zone with the zone's short name,
 * e.g. "Thursday 24 December 2026 at 7:30 pm AEDT", because the message gets
 * forwarded to people whose phones may be set to another zone.
 */
import { zonedDateTimeToEpoch } from './countdown';
import { formatClockWithZone, routeTimeZone, shortTimeZoneName } from './timeZone';
import type { Waypoint } from '../types';

export interface ShareMessageRoute {
  name: string;
  date: string;
  startTime: string;
  timeZone?: string;
  /** Used to find the zone from the start point when the route stores none. */
  waypoints?: Pick<Waypoint, 'coordinates' | 'order'>[];
}

/** "Thursday 24 December 2026 at 7:30 pm AEDT" */
export function formatShareWhen(route: ShareMessageRoute): string {
  const zone = routeTimeZone(route);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(route.date) && /^\d{1,2}:\d{2}$/.test(route.startTime);
  const epoch = valid ? zonedDateTimeToEpoch(route.date, route.startTime, zone) : NaN;
  if (Number.isNaN(epoch)) {
    // No instant to name the zone at: use its name today.
    const name = shortTimeZoneName(Date.now(), zone);
    return `${route.date} at ${route.startTime}${name ? ` ${name}` : ''}`;
  }
  const day = new Date(epoch).toLocaleDateString('en-AU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: zone,
  });
  return `${day} at ${formatClockWithZone(epoch, zone)}`;
}

export function buildShareMessage(route: ShareMessageRoute, link: string): string {
  return [
    `🎅 Track Santa live for ${route.name}!`,
    `When: ${formatShareWhen(route)}`,
    `Follow the run: ${link}`,
  ].join('\n');
}
