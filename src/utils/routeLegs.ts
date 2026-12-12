/**
 * Pure helpers for the organiser's route overview: per-leg stats between
 * consecutive stops, planned arrival times, and turn arrows derived from the
 * route's navigation steps.
 */
import type { NavigationSettings, NavigationStep, Waypoint } from '../types';
import { calculateStepDuration, DEFAULT_NAVIGATION_SETTINGS } from './routeHelpers';

type LngLat = [number, number];

export interface RouteLeg {
  /** Index (in stop order) of the stop the leg starts at. */
  fromIndex: number;
  /** Index (in stop order) of the stop the leg ends at. */
  toIndex: number;
  /** Leg distance in metres. */
  distance: number;
  /** Leg travel time in seconds, using the route's speed settings. */
  duration: number;
  /** Point halfway along the leg, for a map label. */
  midpoint: LngLat;
  /** True when the steps could not be matched to legs and the figures are straight-line estimates. */
  approximate: boolean;
}

export interface TurnArrow {
  location: LngLat;
  /** Compass bearing in degrees (0 = north, clockwise) of travel after the turn. */
  bearing: number;
}

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Great-circle distance in metres between two [lng, lat] points. */
export function haversineMeters(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

/** Initial compass bearing in degrees [0, 360) from a to b. */
export function bearingDegrees(a: LngLat, b: LngLat): number {
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLon = toRad(b[0] - a[0]);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** The point `fraction` (0..1) of the way along a polyline, by distance. */
export function pointAlongLine(coords: LngLat[], fraction: number): LngLat | null {
  if (coords.length === 0) return null;
  if (coords.length === 1) return coords[0];
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = haversineMeters(coords[i - 1], coords[i]);
    segLengths.push(d);
    total += d;
  }
  if (total === 0) return coords[0];
  let target = Math.min(Math.max(fraction, 0), 1) * total;
  for (let i = 0; i < segLengths.length; i++) {
    const d = segLengths[i];
    if (target <= d) {
      const t = d === 0 ? 0 : target / d;
      const [x1, y1] = coords[i];
      const [x2, y2] = coords[i + 1];
      return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
    }
    target -= d;
  }
  return coords[coords.length - 1];
}

/**
 * Split a flat list of navigation steps into one group per leg. Mapbox ends
 * every leg with an `arrive` step, so the groups are cut there. Returns null
 * when the number of groups does not match `legCount` (e.g. steps from a
 * different set of stops), so callers can fall back to an estimate.
 */
export function splitStepsIntoLegs(steps: NavigationStep[], legCount: number): NavigationStep[][] | null {
  if (legCount <= 0 || steps.length === 0) return null;
  const groups: NavigationStep[][] = [];
  let current: NavigationStep[] = [];
  for (const step of steps) {
    current.push(step);
    if (step.maneuver.type === 'arrive') {
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    if (groups.length === 0) groups.push(current);
    else groups[groups.length - 1].push(...current);
  }
  return groups.length === legCount ? groups : null;
}

/**
 * Distance, travel time and label point for each leg between consecutive
 * stops. `waypoints` must already be in stop order.
 */
export function computeRouteLegs(
  waypoints: Waypoint[],
  steps: NavigationStep[] | undefined,
  settings: NavigationSettings = DEFAULT_NAVIGATION_SETTINGS,
): RouteLeg[] {
  const legCount = waypoints.length - 1;
  if (legCount <= 0) return [];

  const groups = steps ? splitStepsIntoLegs(steps, legCount) : null;
  const walkingMps = (settings.walkingSpeedKmh * 1000) / 3600;

  return Array.from({ length: legCount }, (_, i) => {
    const from = waypoints[i];
    const to = waypoints[i + 1];
    const group = groups?.[i];
    if (group) {
      const distance = group.reduce((sum, s) => sum + s.distance, 0);
      const duration = group.reduce((sum, s) => sum + calculateStepDuration(s, settings), 0);
      const coords: LngLat[] = group.flatMap((s) => (s.geometry?.coordinates ?? []) as LngLat[]);
      const midpoint = pointAlongLine(coords, 0.5) ?? midpointOf(from.coordinates, to.coordinates);
      return { fromIndex: i, toIndex: i + 1, distance, duration, midpoint, approximate: false };
    }
    const distance = haversineMeters(from.coordinates, to.coordinates);
    return {
      fromIndex: i,
      toIndex: i + 1,
      distance,
      duration: walkingMps > 0 ? distance / walkingMps : 0,
      midpoint: midpointOf(from.coordinates, to.coordinates),
      approximate: true,
    };
  });
}

function midpointOf(a: LngLat, b: LngLat): LngLat {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/**
 * Planned arrival time (epoch ms) at each stop. With a known start time the
 * times are built from the legs plus the dwell time at each stop; otherwise
 * any stored `estimatedArrival` is used. Null where neither is available.
 */
export function computeArrivalTimes(
  waypoints: Waypoint[],
  legs: RouteLeg[],
  startEpochMs: number | null,
  stopDurationSeconds: number,
): (number | null)[] {
  if (startEpochMs != null && Number.isFinite(startEpochMs)) {
    const times: number[] = [];
    let t = startEpochMs;
    waypoints.forEach((_, i) => {
      if (i > 0) t += (stopDurationSeconds + (legs[i - 1]?.duration ?? 0)) * 1000;
      times.push(t);
    });
    return times;
  }
  return waypoints.map((wp) => {
    if (!wp.estimatedArrival) return null;
    const t = Date.parse(wp.estimatedArrival);
    return Number.isNaN(t) ? null : t;
  });
}

const ALWAYS_ARROW_TYPES = new Set(['roundabout', 'rotary', 'roundabout turn', 'exit roundabout', 'exit rotary']);
const MIN_BEARING_SAMPLE_M = 8;
const MIN_ARROW_SPACING_M = 10;

/**
 * One arrow per turn: every maneuver that changes direction (not depart,
 * arrive or straight-on), pointing the way the route leaves the junction.
 */
export function computeTurnArrows(steps: NavigationStep[] | undefined): TurnArrow[] {
  if (!steps) return [];
  const arrows: TurnArrow[] = [];
  for (const step of steps) {
    const { type, modifier, location } = step.maneuver;
    if (type === 'depart' || type === 'arrive') continue;
    const turns = ALWAYS_ARROW_TYPES.has(type) || (!!modifier && modifier !== 'straight');
    if (!turns) continue;

    const coords = (step.geometry?.coordinates ?? []) as LngLat[];
    if (coords.length < 2) continue;
    const origin = coords[0];
    const ahead = coords.find((c, i) => i > 0 && haversineMeters(origin, c) >= MIN_BEARING_SAMPLE_M)
      ?? coords[coords.length - 1];
    if (haversineMeters(origin, ahead) === 0) continue;

    const last = arrows[arrows.length - 1];
    if (last && haversineMeters(last.location, location) < MIN_ARROW_SPACING_M) continue;
    arrows.push({ location, bearing: bearingDegrees(origin, ahead) });
  }
  return arrows;
}

/**
 * Drop arrows that sit on top of a stop marker, where they would hide the
 * stop number. `minMeters` is the clear radius around each stop.
 */
export function dropArrowsNearStops(arrows: TurnArrow[], stops: LngLat[], minMeters = 30): TurnArrow[] {
  if (stops.length === 0) return arrows;
  return arrows.filter((a) => stops.every((s) => haversineMeters(a.location, s) >= minMeters));
}

export interface LegLabel {
  /** Where the label sits on the map (the leg's midpoint). */
  location: LngLat;
  /** For example "2.3km · 27m", prefixed "~" when the figures are estimates. */
  text: string;
}

/** Map labels for each leg: distance and travel time, e.g. "819m · 9m". */
export function computeLegLabels(legs: RouteLeg[]): LegLabel[] {
  return legs.map((leg) => {
    const distance = leg.distance < 1000
      ? `${Math.round(leg.distance)}m`
      : `${(leg.distance / 1000).toFixed(1)}km`;
    const minutes = Math.max(1, Math.round(leg.duration / 60));
    return {
      location: leg.midpoint,
      text: `${leg.approximate ? '~' : ''}${distance} · ${minutes}m`,
    };
  });
}
