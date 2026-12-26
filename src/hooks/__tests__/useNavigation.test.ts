/**
 * Tests for useNavigation: one leg at a time (driver -> current stop),
 * arrival, Done / Skip, and off-route + reroute measured against the leg.
 *
 * Uses a mocked useGeolocation so each GPS "tick" is driven explicitly by
 * feeding a fresh position object and re-rendering, and a mocked Mapbox
 * Directions call that returns a straight leg from origin to destination.
 *
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useNavigation, ARRIVAL_RADIUS_M, ARRIVAL_DWELL_MS, LEG_RETRY_MS } from '../useNavigation';
import type { GeolocationCoordinates } from '../useGeolocation';
import type { NavigationStep, Route } from '../../types';
import type { DirectionsResult } from '../../utils/mapbox';
import { calculateDistance } from '../../utils/navigation';

vi.mock('../useGeolocation', () => ({
  useGeolocation: vi.fn(),
}));

vi.mock('../../utils/mapbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/mapbox')>()),
  getDirections: vi.fn(),
}));

import { useGeolocation } from '../useGeolocation';
import { getDirections } from '../../utils/mapbox';

const mockUseGeolocation = vi.mocked(useGeolocation);
const mockGetDirections = vi.mocked(getDirections);

type LngLat = [number, number];
const LAT = -33.8688;
// At this latitude 0.001 deg of longitude is about 92.6 m.
const STATION: LngLat = [151.2, LAT];
const OAK: LngLat = [151.206, LAT];
const PINE: LngLat = [151.212, LAT];

/** Three stops on an east-west line; waypoint 0 is a stop like any other. */
function buildRoute(): Route {
  return {
    id: 'route-1',
    brigadeId: 'brigade-1',
    name: 'Test Run',
    date: '2026-12-24',
    startTime: '18:00',
    status: 'published',
    createdAt: new Date().toISOString(),
    waypoints: [
      { id: 'wp-0', name: 'Station', coordinates: STATION, order: 0, isCompleted: false },
      { id: 'wp-1', name: 'Oak St', coordinates: OAK, order: 1, isCompleted: false },
      { id: 'wp-2', name: 'Pine St', coordinates: PINE, order: 2, isCompleted: false },
    ],
    // The whole planned route, as made at plan time. Not used for directions.
    geometry: { type: 'LineString', coordinates: [STATION, OAK, PINE] },
    navigationSteps: [
      step('depart', 'Planned: leave the station', STATION),
      step('arrive', 'Your destination is on the left', OAK),
      step('depart', 'Planned: leave Oak St', OAK),
      step('arrive', 'Your destination is on the left', PINE),
    ],
  };
}

function step(type: string, instruction: string, location: LngLat, modifier?: string): NavigationStep {
  return {
    instruction,
    distance: 0,
    duration: 0,
    geometry: { type: 'LineString', coordinates: [location] },
    maneuver: { type, modifier, location },
  };
}

let legCounter = 0;
/** A straight leg origin -> destination with a turn halfway, tagged per call. */
function straightLeg(origin: LngLat, destination: LngLat): DirectionsResult {
  legCounter += 1;
  const mid: LngLat = [(origin[0] + destination[0]) / 2, (origin[1] + destination[1]) / 2];
  const distance = calculateDistance(origin, destination);
  return {
    geometry: { type: 'LineString', coordinates: [origin, mid, destination] },
    distance,
    duration: distance / 4,
    steps: [
      step('depart', `Drive east (leg ${legCounter})`, origin),
      step('turn', `Turn left onto Leg${legCounter} St`, mid, 'left'),
      step('arrive', `Arrive (leg ${legCounter})`, destination),
    ],
  };
}

function setGeolocation(coordinates: LngLat, overrides: Partial<GeolocationCoordinates> = {}) {
  mockUseGeolocation.mockReturnValue({
    position: { coordinates, accuracy: 5, heading: null, speed: null, timestamp: Date.now(), ...overrides },
    error: null,
    isLoading: false,
    permission: 'granted',
    getCurrentPosition: vi.fn(),
    startWatching: vi.fn(),
    stopWatching: vi.fn(),
  });
}

/** Let pending Directions promises resolve and their state land. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function tick(rerender: () => void, coordinates: LngLat, overrides: Partial<GeolocationCoordinates> = {}) {
  setGeolocation(coordinates, overrides);
  await act(async () => {
    rerender();
  });
  await flush();
}

// ~185 m west of the station, so the first stop isn't reached on start.
const START: LngLat = [151.198, LAT];

async function startRun(
  options: Partial<Parameters<typeof useNavigation>[0]> = {},
  startAt: LngLat = START,
  heading: number | null = 90,
  route: Route = buildRoute(),
) {
  setGeolocation(startAt, { heading });
  const hook = renderHook((props: Partial<Parameters<typeof useNavigation>[0]>) =>
    useNavigation({ route, voiceEnabled: false, ...options, ...props }),
  );
  act(() => {
    hook.result.current.startNavigation();
  });
  await flush();
  return hook;
}

describe('useNavigation: one leg at a time', () => {
  beforeEach(() => {
    legCounter = 0;
    mockGetDirections.mockImplementation(async (coords) => straightLeg(coords[0], coords[coords.length - 1]));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('on start, requests a leg from the driver to the first stop, with the heading as bearing', async () => {
    const { result } = await startRun();

    expect(mockGetDirections).toHaveBeenCalledTimes(1);
    expect(mockGetDirections).toHaveBeenCalledWith([START, STATION], { bearings: [90, null] });
    // The leg in state is the driver -> stop leg, not the whole route.
    expect(result.current.leg?.stopId).toBe('wp-0');
    expect(result.current.leg?.geometry.coordinates[0]).toEqual(START);
    expect(result.current.navigationState.currentInstruction).toMatch(/^Head to Station · \d+m$/);
    expect(result.current.navigationState.instructionKind).toBe('head-to');
    // The first turn of the leg is the "then" line.
    expect(result.current.navigationState.thenInstruction).toBe('Turn left onto Leg1 St');
    expect(result.current.navigationState.nextWaypointNumber).toBe(1);
  });

  it('sends no bearing when the heading is unknown', async () => {
    await startRun({}, START, null);
    expect(mockGetDirections).toHaveBeenCalledWith([START, STATION], { bearings: [null, null] });
  });

  it('retries once without the bearing when Mapbox fails with it', async () => {
    mockGetDirections.mockRejectedValueOnce(new Error('No route found'));
    const { result } = await startRun();
    await flush();
    expect(mockGetDirections).toHaveBeenCalledTimes(2);
    expect(mockGetDirections).toHaveBeenNthCalledWith(1, [START, STATION], { bearings: [90, null] });
    expect(mockGetDirections).toHaveBeenNthCalledWith(2, [START, STATION]);
    expect(result.current.leg?.stopId).toBe('wp-0');
  });

  it('makes only the one extra try, then waits for the retry, when both tries fail', async () => {
    mockGetDirections.mockRejectedValue(new Error('offline'));
    const { result, rerender } = await startRun();
    await flush();
    expect(mockGetDirections).toHaveBeenCalledTimes(2);
    await tick(rerender, START, { heading: 90 });
    expect(mockGetDirections).toHaveBeenCalledTimes(2);
    expect(result.current.leg).toBeNull();
    expect(result.current.navigationState.isLoadingLeg).toBe(false);
  });

  it('shows the leg’s own turn once under way', async () => {
    const { result, rerender } = await startRun();
    // ~50 m along the leg, short of the halfway turn.
    await tick(rerender, [151.19855, LAT]);
    expect(result.current.navigationState.instructionKind).toBe('step');
    expect(result.current.navigationState.currentInstruction).toBe('Turn left onto Leg1 St');
  });

  it('never shows a step from a previous leg after a stop is done', async () => {
    const { result, rerender } = await startRun();
    await tick(rerender, [151.19855, LAT]);
    expect(result.current.navigationState.currentInstruction).toContain('Leg1');

    // Hold the next leg's response so the gap between legs can be checked.
    let release: (value: DirectionsResult) => void = () => {};
    mockGetDirections.mockImplementationOnce(
      () => new Promise<DirectionsResult>((resolve) => { release = resolve; }),
    );

    act(() => {
      result.current.completeWaypoint('wp-0');
    });
    await flush();

    // Next leg requested from where the truck is, toward the next stop.
    expect(mockGetDirections).toHaveBeenLastCalledWith([[151.19855, LAT], OAK], { bearings: [null, null] });
    const waiting = result.current.navigationState;
    expect(waiting.nextWaypoint?.id).toBe('wp-1');
    expect(waiting.currentInstruction).toMatch(/^Head to Oak St · /);
    expect(waiting.currentInstruction).not.toContain('Leg1');
    expect(waiting.thenInstruction).toBeNull();
    expect(result.current.leg).toBeNull();

    await act(async () => {
      release(straightLeg([151.19855, LAT], OAK));
    });
    await flush();
    expect(result.current.leg?.stopId).toBe('wp-1');
    expect(result.current.navigationState.currentInstruction).not.toContain('Leg1');
    expect(result.current.navigationState.thenInstruction).toContain('Leg2');
  });

  it('drops a leg response that arrives after its stop was finished', async () => {
    let release: (value: DirectionsResult) => void = () => {};
    mockGetDirections.mockImplementationOnce(
      () => new Promise<DirectionsResult>((resolve) => { release = resolve; }),
    );
    const { result } = await startRun();
    act(() => {
      result.current.completeWaypoint('wp-0');
    });
    await flush();
    await act(async () => {
      release(straightLeg(START, STATION));
    });
    await flush();
    expect(result.current.leg?.stopId).toBe('wp-1');
  });

  it(`completes a stop exactly once on arrival within ${ARRIVAL_RADIUS_M} m`, async () => {
    expect(ARRIVAL_RADIUS_M).toBe(75);
    vi.useFakeTimers();
    const onWaypointComplete = vi.fn();
    const { result, rerender } = await startRun({ onWaypointComplete });
    // Past the hold at the start of navigation.
    await act(async () => {
      vi.advanceTimersByTime(ARRIVAL_DWELL_MS);
    });

    // ~79 m short of the station: not yet.
    await tick(rerender, [151.19915, LAT]);
    expect(onWaypointComplete).not.toHaveBeenCalled();

    // ~69 m: arrived.
    await tick(rerender, [151.19925, LAT]);
    for (let i = 0; i < 3; i++) await tick(rerender, [151.19935, LAT]);

    expect(onWaypointComplete).toHaveBeenCalledTimes(1);
    expect(onWaypointComplete.mock.calls[0][0]).toMatchObject({ id: 'wp-0', isCompleted: true });
    expect(result.current.navigationState.completedWaypointIds).toEqual(['wp-0']);

    // A late Done tap on the same stop changes nothing.
    act(() => {
      result.current.completeWaypoint('wp-0');
    });
    expect(onWaypointComplete).toHaveBeenCalledTimes(1);

    // And the next leg started at once, from where the truck arrived.
    expect(mockGetDirections).toHaveBeenCalledTimes(2);
    expect(mockGetDirections).toHaveBeenLastCalledWith([[151.19925, LAT], OAK], { bearings: [null, null] });
  });

  it('Done and Skip both advance to the next leg from the driver’s position', async () => {
    const { result, rerender } = await startRun();
    const here: LngLat = [151.1985, LAT];
    await tick(rerender, here, { heading: 80 });

    act(() => {
      result.current.completeWaypoint('wp-0');
    });
    await flush();
    expect(mockGetDirections).toHaveBeenLastCalledWith([here, OAK], { bearings: [80, null] });
    expect(result.current.navigationState.nextWaypoint?.id).toBe('wp-1');

    act(() => {
      result.current.skipToNextWaypoint();
    });
    await flush();
    expect(mockGetDirections).toHaveBeenLastCalledWith([here, PINE], { bearings: [80, null] });
    expect(result.current.navigationState.nextWaypoint?.id).toBe('wp-2');
    expect(result.current.navigationState.skippedWaypointIds).toEqual(['wp-1']);
    // Skip keeps the existing data semantics: the stop is marked completed.
    expect(result.current.updatedRoute.waypoints[1].isCompleted).toBe(true);
    expect(result.current.navigationState.completedWaypointIds).toEqual(['wp-0', 'wp-1']);
    expect(result.current.leg?.stopId).toBe('wp-2');
  });

  it('finishing the last stop completes the run', async () => {
    const onRouteComplete = vi.fn();
    const onWaypointComplete = vi.fn();
    const { result } = await startRun({ onRouteComplete, onWaypointComplete });
    act(() => {
      result.current.completeWaypoint('wp-0');
      result.current.skipWaypoint('wp-1');
      result.current.completeWaypoint('wp-2');
    });
    await flush();
    expect(onRouteComplete).toHaveBeenCalledTimes(1);
    // The last stop is saved with the finished run only, never as a live run too.
    expect(onWaypointComplete.mock.calls.map(([wp]) => wp.id)).toEqual(['wp-0', 'wp-1']);
    expect(onRouteComplete.mock.calls[0][1].waypoints.every((wp: { isCompleted: boolean }) => wp.isCompleted)).toBe(true);
    expect(result.current.navigationState.isNavigating).toBe(false);
  });
});

describe('useNavigation: off route, measured against the current leg', () => {
  // The driver starts north of the station, so the leg runs north -> south
  // while the planned route runs east -> west.
  const NORTH: LngLat = [151.2, -33.8668]; // ~222 m north of the station
  const ON_LEG: LngLat = [151.2, -33.8678]; // on the leg, ~111 m off the planned line
  const ON_PLANNED_ONLY: LngLat = [151.204, LAT]; // on the planned line, far from the leg

  beforeEach(() => {
    vi.useFakeTimers();
    legCounter = 0;
    mockGetDirections.mockImplementation(async (coords) => straightLeg(coords[0], coords[coords.length - 1]));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('is on route anywhere along the leg, even far from the planned route', async () => {
    const { result, rerender } = await startRun({}, NORTH, 180);
    for (let i = 0; i < 4; i++) await tick(rerender, ON_LEG);
    expect(result.current.navigationState.isOffRoute).toBe(false);
  });

  it('does not flag off-route on a single fix away from the leg', async () => {
    const { result, rerender } = await startRun({}, NORTH, 180);
    await tick(rerender, ON_PLANNED_ONLY);
    expect(result.current.navigationState.isOffRoute).toBe(false);
  });

  it('flags off-route after 3 fixes away from the leg, even on the planned route', async () => {
    const { result, rerender } = await startRun({}, NORTH, 180);
    // Hold the reroute response so the off-route state can be seen.
    mockGetDirections.mockImplementationOnce(() => new Promise(() => {}));
    for (let i = 0; i < 3; i++) await tick(rerender, ON_PLANNED_ONLY, { heading: 270 });
    expect(result.current.navigationState.isOffRoute).toBe(true);
    expect(result.current.navigationState.isRerouting).toBe(true);
  });

  it('reroutes quietly to the current stop only, with a bearing, and saves the new path', async () => {
    const onRerouted = vi.fn();
    const { result, rerender } = await startRun({ onRerouted }, NORTH, 180);
    expect(mockGetDirections).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 3; i++) await tick(rerender, ON_PLANNED_ONLY, { heading: 270 });

    expect(mockGetDirections).toHaveBeenCalledTimes(2);
    // Only the current stop: never all remaining stops.
    expect(mockGetDirections).toHaveBeenLastCalledWith([ON_PLANNED_ONLY, STATION], { bearings: [270, null] });
    expect(result.current.navigationState.rerouteCount).toBe(1);
    expect(result.current.leg?.geometry.coordinates[0]).toEqual(ON_PLANNED_ONLY);
    // Saved and shared with viewers: the new leg plus the rest of the planned run.
    expect(onRerouted).toHaveBeenCalledTimes(1);
    const update = onRerouted.mock.calls[0][0];
    expect(update.nextWaypointName).toBe('Station');
    expect(update.geometry.coordinates[0]).toEqual(ON_PLANNED_ONLY);
    expect(update.geometry.coordinates).toContainEqual(PINE);
    expect(result.current.updatedRoute.geometry).toEqual(update.geometry);
    // Back on the new leg.
    expect(result.current.navigationState.isOffRoute).toBe(false);
  });

  it('rate-limits automatic reroutes to one per 30 s', async () => {
    const { rerender } = await startRun({}, NORTH, 180);
    for (let i = 0; i < 3; i++) await tick(rerender, ON_PLANNED_ONLY);
    expect(mockGetDirections).toHaveBeenCalledTimes(2);

    // Off the NEW leg again (it now starts at ON_PLANNED_ONLY) within 30 s.
    const elsewhere: LngLat = [151.204, -33.8708];
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        vi.advanceTimersByTime(4_000);
      });
      await tick(rerender, elsewhere);
    }
    expect(mockGetDirections).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    await tick(rerender, elsewhere);
    expect(mockGetDirections).toHaveBeenCalledTimes(3);
    expect(mockGetDirections).toHaveBeenLastCalledWith([elsewhere, STATION], { bearings: [null, null] });
  });

  it('never reroutes while parked off the leg (GPS speed below 1.5 m/s)', async () => {
    const onRerouted = vi.fn();
    const { result, rerender } = await startRun({ onRerouted }, NORTH, 180);
    // Two minutes parked in a car park ~450 m off the leg, one fix every 5 s.
    for (let i = 0; i < 24; i++) {
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await tick(rerender, ON_PLANNED_ONLY, { speed: i % 2 === 0 ? 0 : 1.2 });
    }
    expect(mockGetDirections).toHaveBeenCalledTimes(1);
    expect(onRerouted).not.toHaveBeenCalled();
    expect(result.current.navigationState.isOffRoute).toBe(false);
  });

  it('never reroutes while parked off the leg with no GPS speed (moved under 15 m in 30 s)', async () => {
    const { result, rerender } = await startRun({}, NORTH, 180);
    // Arrive slowly (speed reported) and sit for 35 s...
    for (let i = 0; i < 7; i++) {
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await tick(rerender, ON_PLANNED_ONLY, { speed: 0.3 });
    }
    // ...then the device stops reporting speed while the truck stays put, with jitter.
    const jitter: LngLat = [151.20405, LAT];
    for (let i = 0; i < 12; i++) {
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await tick(rerender, i % 2 === 0 ? jitter : ON_PLANNED_ONLY, { speed: null });
    }
    expect(mockGetDirections).toHaveBeenCalledTimes(1);
    expect(result.current.navigationState.isOffRoute).toBe(false);

    // Once it is moving again (speed reported) off the leg, it reroutes as usual.
    for (let i = 0; i < 3; i++) await tick(rerender, ON_PLANNED_ONLY, { speed: 6 });
    expect(mockGetDirections).toHaveBeenCalledTimes(2);
  });

  it('does not count fixes within 100 m of where the leg started as off route', async () => {
    // The leg starts on a road ~85 m east of the truck (a station yard set back from the road).
    const ROAD: LngLat = [151.20092, -33.8668];
    mockGetDirections.mockImplementationOnce(async () => ({
      ...straightLeg(ROAD, STATION),
      geometry: { type: 'LineString', coordinates: [ROAD, [151.20092, LAT], STATION] },
    }));
    const { result, rerender } = await startRun({}, NORTH, 180);
    const nearYard: LngLat = [151.2, -33.86685]; // ~6 m from the leg's origin, ~85 m off the leg
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        vi.advanceTimersByTime(3_000);
      });
      // Moving slowly around the yard, speed reported above the stopped threshold.
      await tick(rerender, i % 2 === 0 ? nearYard : NORTH, { speed: 2 });
    }
    expect(mockGetDirections).toHaveBeenCalledTimes(1);
    expect(result.current.navigationState.isOffRoute).toBe(false);
  });

  it('retries a leg request that timed out, after the retry wait', async () => {
    mockGetDirections.mockRejectedValueOnce(new Error('Directions request timed out after 10000 ms'));
    const { result, rerender } = await startRun({}, NORTH, null);
    // No heading, so no extra try without one.
    expect(mockGetDirections).toHaveBeenCalledTimes(1);
    expect(result.current.leg).toBeNull();
    expect(result.current.navigationState.isLoadingLeg).toBe(false);
    // Flagged so the header says "straight line", not "On route".
    expect(result.current.navigationState.legFailed).toBe(true);

    // Not straight away...
    await tick(rerender, NORTH);
    expect(mockGetDirections).toHaveBeenCalledTimes(1);

    // ...but once the retry wait has passed.
    await act(async () => {
      vi.advanceTimersByTime(LEG_RETRY_MS);
    });
    await tick(rerender, NORTH);
    expect(mockGetDirections).toHaveBeenCalledTimes(2);
    expect(result.current.leg?.stopId).toBe('wp-0');
    expect(result.current.navigationState.legFailed).toBe(false);
  });

  it('clears as soon as a fix comes back near the leg', async () => {
    const { result, rerender } = await startRun({}, NORTH, 180);
    mockGetDirections.mockImplementationOnce(() => new Promise(() => {}));
    for (let i = 0; i < 3; i++) await tick(rerender, ON_PLANNED_ONLY);
    expect(result.current.navigationState.isOffRoute).toBe(true);
    await tick(rerender, ON_LEG);
    expect(result.current.navigationState.isOffRoute).toBe(false);
  });
});

describe('useNavigation: hold before the next automatic arrival', () => {
  // Two stops ~46 m apart, then a far one.
  const NEAR: LngLat = [151.2005, LAT];
  function closeStopsRoute(): Route {
    const route = buildRoute();
    route.waypoints = [
      { id: 'wp-0', name: 'Station', coordinates: STATION, order: 0, isCompleted: false },
      { id: 'wp-1', name: 'Near St', coordinates: NEAR, order: 1, isCompleted: false },
      { id: 'wp-2', name: 'Pine St', coordinates: PINE, order: 2, isCompleted: false },
    ];
    return route;
  }

  async function wait(ms: number) {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    legCounter = 0;
    mockGetDirections.mockImplementation(async (coords) => straightLeg(coords[0], coords[coords.length - 1]));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('does not complete a close next stop until 20 s have passed', async () => {
    const onWaypointComplete = vi.fn();
    const { result, rerender } = await startRun({ onWaypointComplete }, START, 90, closeStopsRoute());
    await wait(ARRIVAL_DWELL_MS);
    await tick(rerender, STATION);
    expect(onWaypointComplete).toHaveBeenCalledTimes(1);
    expect(result.current.navigationState.nextWaypoint?.id).toBe('wp-1');

    // Still at the station, ~46 m from the next stop: held.
    for (let i = 0; i < 3; i++) {
      await wait(5_000);
      await tick(rerender, STATION);
    }
    expect(onWaypointComplete).toHaveBeenCalledTimes(1);

    await wait(5_000);
    await tick(rerender, STATION);
    expect(onWaypointComplete).toHaveBeenCalledTimes(2);
    expect(onWaypointComplete.mock.calls[1][0]).toMatchObject({ id: 'wp-1' });
  });

  it('completes the close next stop once the truck has moved 30 m from the last one', async () => {
    const onWaypointComplete = vi.fn();
    const { rerender } = await startRun({ onWaypointComplete }, START, 90, closeStopsRoute());
    await wait(ARRIVAL_DWELL_MS);
    await tick(rerender, STATION);
    expect(onWaypointComplete).toHaveBeenCalledTimes(1);

    await wait(2_000);
    await tick(rerender, [151.2002, LAT]); // ~19 m on: still held
    expect(onWaypointComplete).toHaveBeenCalledTimes(1);

    await wait(2_000);
    await tick(rerender, [151.20035, LAT]); // ~32 m on
    expect(onWaypointComplete).toHaveBeenCalledTimes(2);
  });

  it('never holds Done or Skip', async () => {
    const { result, rerender } = await startRun({}, START, 90, closeStopsRoute());
    await tick(rerender, STATION);
    act(() => {
      result.current.completeWaypoint('wp-0');
    });
    await flush();
    act(() => {
      result.current.completeWaypoint('wp-1');
    });
    await flush();
    expect(result.current.navigationState.completedWaypointIds).toEqual(['wp-0', 'wp-1']);
    act(() => {
      result.current.skipToNextWaypoint();
    });
    await flush();
    expect(result.current.navigationState.skippedWaypointIds).toEqual(['wp-2']);
  });

  it('enables Done within 75 m of the current stop (74 m yes, 76 m no), before any automatic arrival', async () => {
    const metresPerDegree = calculateDistance(STATION, [STATION[0] + 0.001, LAT]) / 0.001;
    const westOfStation = (m: number): LngLat => [STATION[0] - m / metresPerDegree, LAT];
    const onWaypointComplete = vi.fn();
    const { result, rerender } = await startRun({ onWaypointComplete });

    await tick(rerender, westOfStation(76));
    expect(result.current.navigationState.canCompleteCurrentStop).toBe(false);

    await tick(rerender, westOfStation(74));
    expect(result.current.navigationState.canCompleteCurrentStop).toBe(true);
    // Not completed for the driver: Done is there to tap.
    expect(onWaypointComplete).not.toHaveBeenCalled();
    expect(result.current.navigationState.nextWaypoint?.id).toBe('wp-0');

    await tick(rerender, westOfStation(76));
    expect(result.current.navigationState.canCompleteCurrentStop).toBe(false);
  });

  it('does not complete stop 0 in the first 20 s, even when starting inside the radius', async () => {
    const onWaypointComplete = vi.fn();
    const atStation: LngLat = [151.1995, LAT]; // ~46 m from stop 0
    const { result, rerender } = await startRun({ onWaypointComplete }, atStation, 90);
    for (let i = 0; i < 3; i++) {
      await wait(5_000);
      await tick(rerender, atStation);
    }
    expect(onWaypointComplete).not.toHaveBeenCalled();
    expect(result.current.navigationState.nextWaypoint?.id).toBe('wp-0');

    await wait(5_000);
    await tick(rerender, atStation);
    expect(onWaypointComplete).toHaveBeenCalledTimes(1);
    expect(onWaypointComplete.mock.calls[0][0]).toMatchObject({ id: 'wp-0' });
  });
});

describe('useNavigation: look-ahead marks a stop missed', () => {
  // Stop 0 sits ~220 m off the road, so the truck never comes within reach of it.
  const FAR: LngLat = [151.2, LAT + 0.002];
  const ELM: LngLat = [151.218, LAT];

  function missedRoute(): Route {
    const route = buildRoute();
    route.waypoints = [
      { id: 'wp-0', name: 'Far St', coordinates: FAR, order: 0, isCompleted: false },
      { id: 'wp-1', name: 'Oak St', coordinates: OAK, order: 1, isCompleted: false },
      { id: 'wp-2', name: 'Pine St', coordinates: PINE, order: 2, isCompleted: false },
      { id: 'wp-3', name: 'Elm St', coordinates: ELM, order: 3, isCompleted: false },
    ];
    return route;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    legCounter = 0;
    mockGetDirections.mockImplementation(async (coords) => straightLeg(coords[0], coords[coords.length - 1]));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('marks the stop never reached as missed once the next two are reached, and moves on', async () => {
    const onWaypointComplete = vi.fn();
    const { result, rerender } = await startRun({ onWaypointComplete }, START, 90, missedRoute());
    await act(async () => {
      vi.advanceTimersByTime(ARRIVAL_DWELL_MS);
    });

    await tick(rerender, [151.2, LAT]);
    expect(onWaypointComplete).not.toHaveBeenCalled();

    await tick(rerender, OAK);
    expect(onWaypointComplete).not.toHaveBeenCalled();

    await tick(rerender, PINE);
    const last = (id: string) => onWaypointComplete.mock.calls.map(call => call[0]).filter(wp => wp.id === id).pop();
    expect(last('wp-0')).toMatchObject({ isCompleted: true, missed: true });
    expect(last('wp-1')).toMatchObject({ isCompleted: true });
    expect(last('wp-1').missed).toBeUndefined();
    expect(last('wp-2')).toMatchObject({ isCompleted: true });
    expect(result.current.navigationState.completedWaypointIds).toEqual(expect.arrayContaining(['wp-0', 'wp-1', 'wp-2']));
    expect(result.current.navigationState.nextWaypoint?.id).toBe('wp-3');
  });
});
