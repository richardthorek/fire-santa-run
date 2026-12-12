import { describe, it, expect, vi, afterEach } from 'vitest';
import { startDemoSimulator, createDemoRoute, DEMO_TOWN } from '../demoRoute';
import { calculateDistance } from '../navigation';
import { zonedDateTimeToEpoch } from '../countdown';
import type { Route } from '../../types';

describe('createDemoRoute', () => {
  const now = Date.UTC(2026, 11, 12, 9, 0); // 8pm in Sydney (AEDT)
  const route = createDemoRoute(now);

  it('has a drawable path so the simulated Santa can move', () => {
    expect(route.geometry?.type).toBe('LineString');
    expect(route.geometry!.coordinates.length).toBeGreaterThanOrEqual(route.waypoints.length);
  });

  it('passes through every stop, so the simulator marks each one as passed', () => {
    const path = route.geometry!.coordinates as [number, number][];
    for (const stop of route.waypoints) {
      const nearest = Math.min(...path.map((p) => calculateDistance(p, stop.coordinates)));
      expect(nearest).toBeLessThan(80);
    }
  });

  it('is a short closed loop near the demo town', () => {
    const path = route.geometry!.coordinates as [number, number][];
    expect(path[0]).toEqual(path[path.length - 1]);
    let length = 0;
    for (let i = 1; i < path.length; i++) length += calculateDistance(path[i - 1], path[i]);
    expect(length).toBeGreaterThan(1000);
    expect(length).toBeLessThan(5000);
    // Bungendore NSW is around 149.44 E, 35.25 S.
    for (const [lng, lat] of path) {
      expect(Math.abs(lng - 149.44)).toBeLessThan(0.05);
      expect(Math.abs(lat - -35.25)).toBeLessThan(0.05);
    }
    expect(route.name).toContain(DEMO_TOWN);
  });

  it('started a few minutes ago, today, in the route time zone', () => {
    const startedAt = zonedDateTimeToEpoch(route.date, route.startTime, route.timeZone!);
    expect(route.date).toBe('2026-12-12');
    expect(now - startedAt).toBeGreaterThanOrEqual(10 * 60_000);
    expect(now - startedAt).toBeLessThan(15 * 60_000);
    expect(route.status).toBe('active');
  });
});

const waypoints: Route['waypoints'] = [
  { id: 'w1', coordinates: [0, 0], name: 'Stop 1', order: 0, isCompleted: false },
  { id: 'w2', coordinates: [0.009, 0], name: 'Stop 2', order: 1, isCompleted: false },
  { id: 'w3', coordinates: [0.018, 0], name: 'Stop 3', order: 2, isCompleted: false },
  { id: 'w4', coordinates: [0.027, 0], name: 'Stop 4', order: 3, isCompleted: false },
];

// Points ~1km apart along the equator (0.009deg lng ~= 1000m), 4 segments = ~4km total.
const coordinates: [number, number][] = waypoints.map((w) => w.coordinates);

afterEach(() => {
  vi.useRealTimers();
});

describe('startDemoSimulator lap restart', () => {
  it('never resets progress before the loop wraps', () => {
    vi.useFakeTimers();
    const onUpdate = vi.fn();
    const onLapRestart = vi.fn();
    const stop = startDemoSimulator({
      coordinates,
      waypoints,
      onUpdate,
      onLapRestart,
      intervalMs: 1000,
      metersPerTick: 100,
    });

    // 3000m covered — well short of the ~4000m full loop.
    vi.advanceTimersByTime(30 * 1000);
    expect(onLapRestart).not.toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalled();

    stop();
  });

  it('signals a lap restart once the path loops, and progress drops back down', () => {
    vi.useFakeTimers();
    const onUpdate = vi.fn();
    const onLapRestart = vi.fn();
    const stop = startDemoSimulator({
      coordinates,
      waypoints,
      onUpdate,
      onLapRestart,
      intervalMs: 1000,
      metersPerTick: 100,
    });

    // 4500m covered — past the ~4000m full loop, so it must have wrapped.
    vi.advanceTimersByTime(45 * 1000);
    expect(onLapRestart).toHaveBeenCalled();

    // The waypoint index right after the restart must not still read as
    // "all stops done" — this is what let TrackingView show a completed
    // route forever after lap 1 (only ever allowed to increase before this fix).
    const restartCallOrder = onLapRestart.mock.invocationCallOrder[0];
    const updateAfterRestart = onUpdate.mock.calls.find((_call, i) => {
      return onUpdate.mock.invocationCallOrder[i] > restartCallOrder;
    });
    expect(updateAfterRestart).toBeDefined();
    expect(updateAfterRestart![0].currentWaypointIndex).toBeLessThan(waypoints.length);

    stop();
  });

  it('calls onLapRestart before onUpdate on the wrapping tick', () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const onUpdate = vi.fn(() => order.push('update'));
    const onLapRestart = vi.fn(() => order.push('restart'));
    const stop = startDemoSimulator({
      coordinates: [[0, 0], [0.009, 0]], // 2 points: wraps on every tick
      waypoints: [waypoints[0], waypoints[1]],
      onUpdate,
      onLapRestart,
      intervalMs: 1000,
      metersPerTick: 2000, // overshoots the ~1km segment immediately
    });

    vi.advanceTimersByTime(1000);
    expect(order).toEqual(['restart', 'update']);

    stop();
  });
});
