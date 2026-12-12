import { describe, it, expect } from 'vitest';
import type { NavigationStep, Waypoint } from '../../types';
import {
  bearingDegrees,
  computeArrivalTimes,
  computeLegLabels,
  computeRouteLegs,
  computeTurnArrows,
  dropArrowsNearStops,
  haversineMeters,
  pointAlongLine,
  splitStepsIntoLegs,
} from '../routeLegs';

const wp = (i: number, coordinates: [number, number], extra: Partial<Waypoint> = {}): Waypoint => ({
  id: `w${i}`,
  coordinates,
  order: i,
  isCompleted: false,
  ...extra,
});

const step = (
  type: string,
  coords: [number, number][],
  distance: number,
  duration: number,
  modifier?: string,
): NavigationStep => ({
  instruction: type,
  distance,
  duration,
  geometry: { type: 'LineString', coordinates: coords },
  maneuver: { type, modifier, location: coords[0] },
});

// Three stops along a line of longitude-ish points (roughly 1.1km per 0.01 lat).
const A: [number, number] = [151.0, -33.0];
const B: [number, number] = [151.0, -33.01];
const C: [number, number] = [151.01, -33.01];

const legSteps: NavigationStep[] = [
  step('depart', [A, [151.0, -33.005]], 500, 60),
  step('turn', [[151.0, -33.005], B], 600, 72, 'left'),
  step('arrive', [B, B], 0, 0),
  step('depart', [B, C], 900, 108),
  step('arrive', [C, C], 0, 0),
];

describe('haversineMeters / bearingDegrees', () => {
  it('measures about 1.11km per 0.01 degree of latitude', () => {
    expect(haversineMeters(A, B)).toBeGreaterThan(1100);
    expect(haversineMeters(A, B)).toBeLessThan(1120);
  });

  it('gives south as 180 and east as about 90', () => {
    expect(bearingDegrees(A, B)).toBeCloseTo(180, 5);
    expect(bearingDegrees(B, C)).toBeGreaterThan(89);
    expect(bearingDegrees(B, C)).toBeLessThan(91);
  });
});

describe('pointAlongLine', () => {
  it('returns the halfway point of a two-point line', () => {
    const mid = pointAlongLine([A, B], 0.5)!;
    expect(mid[0]).toBeCloseTo(151.0, 6);
    expect(mid[1]).toBeCloseTo(-33.005, 6);
  });

  it('handles empty and single-point input', () => {
    expect(pointAlongLine([], 0.5)).toBeNull();
    expect(pointAlongLine([A], 0.5)).toEqual(A);
  });
});

describe('splitStepsIntoLegs', () => {
  it('cuts the steps at each arrive', () => {
    const groups = splitStepsIntoLegs(legSteps, 2)!;
    expect(groups).toHaveLength(2);
    expect(groups[0]).toHaveLength(3);
    expect(groups[1]).toHaveLength(2);
  });

  it('returns null when the leg count does not match', () => {
    expect(splitStepsIntoLegs(legSteps, 3)).toBeNull();
    expect(splitStepsIntoLegs([], 1)).toBeNull();
  });
});

describe('computeRouteLegs', () => {
  const settings = { walkingSpeedKmh: 36, stopDurationMinutes: 2, transitSpeedKmh: 60 };

  it('sums distance and time per leg from the steps', () => {
    const legs = computeRouteLegs([wp(0, A), wp(1, B), wp(2, C)], legSteps, settings);
    expect(legs).toHaveLength(2);
    expect(legs[0]).toMatchObject({ fromIndex: 0, toIndex: 1, distance: 1100, approximate: false });
    // 36 km/h = 10 m/s
    expect(legs[0].duration).toBeCloseTo(110, 5);
    expect(legs[1]).toMatchObject({ distance: 900, approximate: false });
    expect(legs[1].duration).toBeCloseTo(90, 5);
    // Leg 1 midpoint lies on the line between A and B.
    expect(legs[0].midpoint[0]).toBeCloseTo(151.0, 6);
    expect(legs[0].midpoint[1]).toBeLessThan(-33.0);
    expect(legs[0].midpoint[1]).toBeGreaterThan(-33.01);
  });

  it('falls back to straight-line estimates when steps do not match', () => {
    const legs = computeRouteLegs([wp(0, A), wp(1, B)], undefined, settings);
    expect(legs).toHaveLength(1);
    expect(legs[0].approximate).toBe(true);
    expect(legs[0].distance).toBeCloseTo(haversineMeters(A, B), 5);
    expect(legs[0].duration).toBeCloseTo(legs[0].distance / 10, 5);
  });

  it('returns no legs for fewer than two stops', () => {
    expect(computeRouteLegs([wp(0, A)], legSteps, settings)).toEqual([]);
  });
});

describe('computeArrivalTimes', () => {
  const legs = computeRouteLegs([wp(0, A), wp(1, B), wp(2, C)], legSteps, {
    walkingSpeedKmh: 36,
    stopDurationMinutes: 2,
    transitSpeedKmh: 60,
  });

  it('builds times from the start, leg times and dwell time', () => {
    const start = Date.UTC(2026, 11, 24, 8, 0);
    const times = computeArrivalTimes([wp(0, A), wp(1, B), wp(2, C)], legs, start, 120);
    expect(times[0]).toBe(start);
    expect(times[1]).toBe(start + (120 + 110) * 1000);
    expect(times[2]).toBe(start + (120 + 110 + 120 + 90) * 1000);
  });

  it('uses stored estimates when there is no start time', () => {
    const times = computeArrivalTimes(
      [wp(0, A, { estimatedArrival: '2026-12-24T08:00:00.000Z' }), wp(1, B)],
      legs.slice(0, 1),
      null,
      120,
    );
    expect(times[0]).toBe(Date.parse('2026-12-24T08:00:00.000Z'));
    expect(times[1]).toBeNull();
  });
});

describe('computeTurnArrows', () => {
  it('adds an arrow at each turn, pointing the way out', () => {
    const arrows = computeTurnArrows(legSteps);
    expect(arrows).toHaveLength(1);
    expect(arrows[0].location).toEqual([151.0, -33.005]);
    expect(arrows[0].bearing).toBeCloseTo(180, 3);
  });

  it('skips straight-on maneuvers but keeps roundabouts', () => {
    const arrows = computeTurnArrows([
      step('continue', [A, B], 100, 10, 'straight'),
      step('new name', [A, B], 100, 10),
      step('roundabout', [B, C], 100, 10),
    ]);
    expect(arrows).toHaveLength(1);
    expect(arrows[0].location).toEqual(B);
  });

  it('returns nothing without steps', () => {
    expect(computeTurnArrows(undefined)).toEqual([]);
  });
});

describe('dropArrowsNearStops', () => {
  const arrows = [
    { location: A, bearing: 0 },
    { location: [151.0, -33.005] as [number, number], bearing: 90 },
  ];

  it('removes arrows within the clear radius of a stop', () => {
    expect(dropArrowsNearStops(arrows, [A])).toEqual([arrows[1]]);
  });

  it('keeps every arrow when there are no stops', () => {
    expect(dropArrowsNearStops(arrows, [])).toEqual(arrows);
  });
});
describe('computeLegLabels', () => {
  it('formats metres and minutes, and marks estimates', () => {
    const labels = computeLegLabels([
      { fromIndex: 0, toIndex: 1, distance: 819, duration: 540, midpoint: [149.4, -35.2], approximate: false },
      { fromIndex: 1, toIndex: 2, distance: 2300, duration: 1620, midpoint: [149.5, -35.3], approximate: true },
    ]);
    expect(labels[0]).toEqual({ location: [149.4, -35.2], text: '819m · 9m' });
    expect(labels[1]).toEqual({ location: [149.5, -35.3], text: '~2.3km · 27m' });
  });
});
