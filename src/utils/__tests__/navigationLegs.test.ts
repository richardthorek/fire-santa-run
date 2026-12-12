/**
 * Unit tests for the navigator's leg-by-leg helpers: the one arrival radius,
 * leg requests, the rerouted path for viewers, status text, and the layout
 * rules (map at least half the screen, camera padded by header and panel).
 */

import { describe, it, expect } from 'vitest';
import {
  ARRIVAL_HINT,
  ARRIVAL_RADIUS_M,
  buildLegRequest,
  calculateDistance,
  canCompleteStop,
  composeReroutedPath,
  estimateMinutes,
  formatHeadToInstruction,
  isNearWaypoint,
  legStatusText,
  stopDisplayName,
  type NavigationLegStatus,
} from '../navigation';
import { formatBearingsParam } from '../mapbox';
import { getNavigatorLayout, navCameraPadding, NAV_PANEL_MAX_SHARE, PANEL_MIN_HEIGHT } from '../navigatorLayout';
import type { NavigationStep, Waypoint } from '../../types';

type LngLat = [number, number];

function step(type: string, from: LngLat, to: LngLat, distance = 100, duration = 20): NavigationStep {
  return {
    instruction: type,
    distance,
    duration,
    geometry: { type: 'LineString', coordinates: [from, to] },
    maneuver: { type, location: from },
  };
}

const A: LngLat = [151.2, -33.8688];
const B: LngLat = [151.206, -33.8688];
const C: LngLat = [151.212, -33.8688];
const waypoints: Waypoint[] = [
  { id: 'a', coordinates: A, order: 0, isCompleted: true, name: 'A' },
  { id: 'b', coordinates: B, order: 1, isCompleted: false, name: 'B' },
  { id: 'c', coordinates: C, order: 2, isCompleted: false, name: 'C' },
];

describe('arrival radius', () => {
  it('is one 75 m constant, used by the Done hint text', () => {
    expect(ARRIVAL_RADIUS_M).toBe(75);
    expect(ARRIVAL_HINT).toBe(`Get within ${ARRIVAL_RADIUS_M} m of the stop`);
  });

  /** A point `metres` due east of A. */
  function eastOfA(metres: number): LngLat {
    const metresPerDegree = calculateDistance(A, [A[0] + 0.001, A[1]]) / 0.001;
    return [A[0] + metres / metresPerDegree, A[1]];
  }

  it('enables Done at 74 m and not at 76 m, matching the hint', () => {
    const at74 = eastOfA(74);
    const at76 = eastOfA(76);
    expect(calculateDistance(at74, A)).toBeCloseTo(74, 0);
    expect(calculateDistance(at76, A)).toBeCloseTo(76, 0);
    expect(canCompleteStop(at74, waypoints[0])).toBe(true);
    expect(canCompleteStop(at76, waypoints[0])).toBe(false);
    expect(canCompleteStop(null, waypoints[0])).toBe(false);
    expect(canCompleteStop(at74, null)).toBe(false);
  });

  it('uses the one radius as the default nearness test (no stale 100 m default)', () => {
    expect(isNearWaypoint(eastOfA(74), waypoints[0])).toBe(true);
    expect(isNearWaypoint(eastOfA(90), waypoints[0])).toBe(false);
  });
});

describe('buildLegRequest', () => {
  it('asks for driver -> current stop only, with the heading as the origin bearing', () => {
    expect(buildLegRequest([1, 2], { coordinates: [3, 4] }, 123)).toEqual({
      coordinates: [[1, 2], [3, 4]],
      bearings: [123, null],
    });
  });

  it('drops a heading the device does not really know', () => {
    for (const heading of [null, undefined, -1, Number.NaN]) {
      expect(buildLegRequest([1, 2], { coordinates: [3, 4] }, heading).bearings).toEqual([null, null]);
    }
  });
});

describe('formatBearingsParam', () => {
  it('formats angle,range per coordinate and leaves unknown ones empty', () => {
    expect(formatBearingsParam([90.4, null])).toBe('90,45;');
    expect(formatBearingsParam([-10, 370])).toBe('350,45;10,45');
  });
});

describe('formatHeadToInstruction / stopDisplayName', () => {
  it('reads "Head to <stop> · <distance>"', () => {
    expect(formatHeadToInstruction('Oak St', 640)).toBe('Head to Oak St · 640m');
    expect(formatHeadToInstruction('Oak St', 1500)).toBe('Head to Oak St · 1.5km');
  });

  it('falls back to address, then a 1-based stop number', () => {
    expect(stopDisplayName({ order: 0, address: '1 Main St' })).toBe('1 Main St');
    expect(stopDisplayName({ order: 0 })).toBe('Stop 1');
    expect(stopDisplayName({ order: 0 }, 4)).toBe('Stop 4');
  });
});

describe('estimateMinutes', () => {
  it('uses the GPS speed, or the fallback speed', () => {
    expect(estimateMinutes(600, 5, 15)).toBe(2);
    expect(estimateMinutes(2500, null, 15)).toBe(10);
  });
});

describe('legStatusText', () => {
  it('never shows a distance, and only says off route when off the leg', () => {
    const statuses: NavigationLegStatus[] = ['on-route', 'off-route', 'rerouting', 'loading', 'straight-line', 'finished'];
    for (const status of statuses) {
      expect(legStatusText(status, 'Oak St')).not.toMatch(/\d/);
    }
    expect(legStatusText('on-route', 'Oak St')).toBe('On route to Oak St');
    expect(legStatusText('off-route', 'Oak St')).toMatch(/^Off route/);
    expect(legStatusText('on-route', 'Oak St')).not.toMatch(/off route/i);
  });

  it('says "Head to X (straight line)", never "On route", when the leg could not be fetched', () => {
    expect(legStatusText('straight-line', 'Oak St')).toBe('Head to Oak St (straight line)');
    expect(legStatusText('straight-line', 'Oak St')).not.toMatch(/on route/i);
  });
});

describe('composeReroutedPath', () => {
  const plannedSteps = [step('depart', A, B), step('arrive', B, B, 0, 0), step('depart', B, C), step('arrive', C, C, 0, 0)];
  const X: LngLat = [151.203, -33.87];
  const leg = {
    geometry: { type: 'LineString' as const, coordinates: [X, B] },
    steps: [step('depart', X, B, 300, 60), step('arrive', B, B, 0, 0)],
    distance: 300,
    duration: 60,
  };

  it('joins the new leg to the planned path from the current stop onward', () => {
    const path = composeReroutedPath(leg, { steps: plannedSteps }, waypoints, 1);
    expect(path.geometry.coordinates[0]).toEqual(X);
    expect(path.geometry.coordinates).toContainEqual(C);
    // Nothing of the already-driven planned leg A -> B.
    expect(path.geometry.coordinates).not.toContainEqual(A);
    expect(path.distance).toBe(400);
    expect(path.estimatedDuration).toBe(80);
    expect(path.navigationSteps).toHaveLength(4);
  });

  it('cuts the planned line at the stop when the steps do not match the stops', () => {
    const path = composeReroutedPath(leg, { geometry: { type: 'LineString', coordinates: [A, B, C] } }, waypoints, 1);
    expect(path.geometry.coordinates[0]).toEqual(X);
    expect(path.geometry.coordinates.at(-1)).toEqual(C);
    expect(path.geometry.coordinates).not.toContainEqual(A);
    expect(path.distance).toBeGreaterThan(800);
  });

  it('is just the leg when there is no planned path', () => {
    const path = composeReroutedPath(leg, {}, waypoints, 1);
    expect(path.geometry).toEqual(leg.geometry);
    expect(path.distance).toBe(300);
  });
});

describe('navigator layout', () => {
  it.each([812, 844, 667, 568])('leaves the map at least half of a %ipx-tall phone screen', (height) => {
    const layout = getNavigatorLayout(height);
    expect(layout.mapMinVisibleHeight).toBeGreaterThanOrEqual(height / 2);
    expect(layout.panelMaxHeight).toBeLessThanOrEqual(height * NAV_PANEL_MAX_SHARE);
    expect(layout.panelMaxHeight + layout.mapMinVisibleHeight).toBe(height);
  });

  it.each([550, 667, 812])('counts the header inside the half: map keeps at least half of a %ipx screen', (height) => {
    const header = 70;
    const layout = getNavigatorLayout(height, header);
    expect(layout.panelMaxHeight).toBeLessThanOrEqual(height * NAV_PANEL_MAX_SHARE);
    expect(layout.panelMaxHeight + header).toBeLessThanOrEqual(height / 2);
    expect(layout.mapMinVisibleHeight).toBeGreaterThanOrEqual(height / 2);
    // Still room for the pinned Done / Skip row.
    expect(layout.panelMaxHeight).toBeGreaterThanOrEqual(PANEL_MIN_HEIGHT);
  });

  it('never squeezes the panel below the Done / Skip row, nor past half the screen', () => {
    expect(getNavigatorLayout(550, 250).panelMaxHeight).toBe(PANEL_MIN_HEIGHT);
    expect(getNavigatorLayout(250, 0).panelMaxHeight).toBe(125);
  });

  it('pads the camera by the measured header and panel, with no fixed offset', () => {
    expect(navCameraPadding(72, 380, 812)).toEqual({ top: 80, bottom: 388, left: 24, right: 24 });
    // Centre of the visible area is where the truck goes: between the header and the panel.
    const p = navCameraPadding(72, 380, 812);
    const centre = p.top + (812 - p.top - p.bottom) / 2;
    expect(centre).toBeGreaterThan(72);
    expect(centre).toBeLessThan(812 - 380);
  });

  it('treats unmeasured overlays as zero and never pads away the whole map', () => {
    expect(navCameraPadding(null, null, 812)).toEqual({ top: 8, bottom: 8, left: 24, right: 24 });
    const p = navCameraPadding(300, 500, 600);
    expect(p.top + p.bottom).toBeLessThanOrEqual(Math.round(600 * 0.85));
  });
});
