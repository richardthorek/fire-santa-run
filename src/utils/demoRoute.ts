/**
 * The public demo run (/demo): a baked-in sample route with a simulated Santa
 * so anyone — a curious parent or a brigade deciding whether to sign up — can
 * see live tracking without an account, a truck, or a backend connection.
 *
 * The simulator walks Santa along the route's baked-in geometry (a short loop
 * through the stops) and feeds the same LocationBroadcast messages a real run
 * produces.
 */

import type { Route, LocationBroadcast } from '../types';
import { calculateDistance } from './navigation';
import { routeTimeZone } from './timeZone';

export const DEMO_ROUTE_ID = 'demo';

/** The demo town. Shown in the run name so the map and the text agree. */
export const DEMO_TOWN = 'Bungendore NSW';

type LngLat = [number, number];

/**
 * Demo stops around Bungendore NSW. Positions are approximate and the stop
 * names are generic: this is a simulation, not a published brigade route.
 */
const DEMO_STOPS: { id: string; name: string; coordinates: LngLat }[] = [
  { id: 'demo-w1', name: 'Fire Station', coordinates: [149.4405, -35.2565] },
  { id: 'demo-w2', name: 'Village Park', coordinates: [149.4452, -35.2548] },
  { id: 'demo-w3', name: 'Town Centre', coordinates: [149.4440, -35.2518] },
  { id: 'demo-w4', name: 'School Oval', coordinates: [149.4385, -35.2515] },
  { id: 'demo-w5', name: 'Community Hall', coordinates: [149.4380, -35.2552] },
];

/**
 * The loop Santa drives: every stop in order, with corner points between them
 * so the path reads like streets rather than a star, and back to the start.
 */
export const DEMO_GEOMETRY_COORDINATES: LngLat[] = [
  DEMO_STOPS[0].coordinates,
  [149.4440, -35.2565],
  DEMO_STOPS[1].coordinates,
  [149.4465, -35.2530],
  DEMO_STOPS[2].coordinates,
  [149.4410, -35.2505],
  DEMO_STOPS[3].coordinates,
  [149.4370, -35.2535],
  DEMO_STOPS[4].coordinates,
  DEMO_STOPS[0].coordinates,
];

/** Minutes between planned stops on the demo timetable. */
const DEMO_MINUTES_PER_STOP = 10;

/** The wall-clock date (YYYY-MM-DD) and time (HH:mm) of `epochMs` in `timeZone`. */
function zonedDateAndTime(epochMs: number, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/**
 * Build the demo route relative to `now`. The run is shown as already under
 * way, so it "started" a few minutes ago today, in the demo town's own time
 * zone — the header date, the start time and the stop times all agree.
 */
export function createDemoRoute(now: number = Date.now()): Route {
  // The demo town's own zone, from its first stop.
  const timeZone = routeTimeZone({ waypoints: DEMO_STOPS.slice(0, 1) });
  const fiveMinutes = 5 * 60_000;
  const startMs = Math.floor((now - 10 * 60_000) / fiveMinutes) * fiveMinutes;
  const { date, time } = zonedDateAndTime(startMs, timeZone);
  return {
    id: DEMO_ROUTE_ID,
    brigadeId: 'demo-brigade',
    name: `Demo: ${DEMO_TOWN} Santa Run`,
    description: `A simulated Santa run around ${DEMO_TOWN} so you can see live tracking in action.`,
    date,
    startTime: time,
    timeZone,
    status: 'active',
    waypoints: DEMO_STOPS.map((stop, order) => ({
      id: stop.id,
      coordinates: stop.coordinates,
      name: stop.name,
      address: DEMO_TOWN,
      order,
      isCompleted: false,
      estimatedArrival: new Date(startMs + order * DEMO_MINUTES_PER_STOP * 60_000).toISOString(),
    })),
    geometry: { type: 'LineString', coordinates: DEMO_GEOMETRY_COORDINATES },
    createdAt: new Date(now).toISOString(),
    createdBy: 'demo',
    viewCount: 0,
  };
}

/** The demo route as of page load. */
export const DEMO_ROUTE: Route = createDemoRoute();

export interface DemoSimulatorOptions {
  /** The path to move along, as [lng, lat] coordinates. */
  coordinates: [number, number][];
  /** Waypoints — used to advance currentWaypointIndex as Santa passes them. */
  waypoints: Route['waypoints'];
  /** Called with each simulated broadcast, exactly like a live message. */
  onUpdate: (broadcast: LocationBroadcast) => void;
  /** Tick interval in ms (default 2000, like a real broadcaster). */
  intervalMs?: number;
  /** Simulated speed in metres per tick step (default ~parade pace). */
  metersPerTick?: number;
  /**
   * Called once the loop wraps back to the start of the path, immediately
   * before `onUpdate` fires for that tick — lets the caller reset any
   * monotonically-increasing progress state (e.g. TrackingView's
   * liveWaypointIndex) for the new lap, since real runs never go backwards
   * but the looping demo deliberately does.
   */
  onLapRestart?: () => void;
}

/**
 * Start a looping Santa simulation along a path. Returns a stop() cleanup.
 * Distance-based stepping keeps the pace steady regardless of how densely
 * the path is sampled.
 */
export function startDemoSimulator({
  coordinates,
  waypoints,
  onUpdate,
  intervalMs = 2000,
  metersPerTick = 60,
  onLapRestart,
}: DemoSimulatorOptions): () => void {
  if (coordinates.length < 2) return () => {};

  let segment = 0; // index into coordinates
  let intoSegment = 0; // metres progressed into the current segment

  const timer = setInterval(() => {
    // Advance by metersPerTick along the polyline, looping at the end.
    let remaining = metersPerTick;
    let looped = false;
    while (remaining > 0) {
      const from = coordinates[segment];
      const to = coordinates[segment + 1];
      if (!to) {
        // End of route: restart the loop from the beginning.
        segment = 0;
        intoSegment = 0;
        looped = true;
        break;
      }
      const segmentLength = calculateDistance(from, to);
      const left = segmentLength - intoSegment;
      if (remaining < left) {
        intoSegment += remaining;
        remaining = 0;
      } else {
        remaining -= left;
        segment += 1;
        intoSegment = 0;
      }
    }

    const from = coordinates[segment];
    const to = coordinates[segment + 1] ?? from;
    const segmentLength = calculateDistance(from, to) || 1;
    const t = Math.min(1, intoSegment / segmentLength);
    const position: [number, number] = [
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t,
    ];

    // Santa has "passed" every waypoint within 80 m of any earlier point —
    // approximate by nearest waypoint behind the current position.
    let passed = 0;
    for (let i = 0; i < waypoints.length; i++) {
      if (calculateDistance(position, waypoints[i].coordinates) < 80) {
        passed = Math.max(passed, i + 1);
      }
    }

    if (looped) onLapRestart?.();

    onUpdate({
      routeId: DEMO_ROUTE_ID,
      location: position,
      timestamp: Date.now(),
      speed: metersPerTick / (intervalMs / 1000),
      currentWaypointIndex: passed,
    });
  }, intervalMs);

  return () => clearInterval(timer);
}
