/**
 * Look-ahead sightings: a stop is missed when the truck reaches the next two
 * stops but never came within reach of the current one.
 */

import { describe, it, expect } from 'vitest';
import {
  ARRIVAL_RADIUS_M,
  LOOK_AHEAD_STOPS,
  findLookAheadMisses,
  recordStopSightings,
  type StopSighting,
} from '../navigation';
import type { Waypoint } from '../../types';

const LAT = -33.8688;
const FAR: [number, number] = [151.2, LAT + 0.002]; // ~220 m north of the road
const OAK: [number, number] = [151.206, LAT];
const PINE: [number, number] = [151.212, LAT];
const ELM: [number, number] = [151.218, LAT];

function stops(): Waypoint[] {
  return [
    { id: 'wp-0', name: 'Far St', coordinates: FAR, order: 0, isCompleted: false },
    { id: 'wp-1', name: 'Oak St', coordinates: OAK, order: 1, isCompleted: false },
    { id: 'wp-2', name: 'Pine St', coordinates: PINE, order: 2, isCompleted: false },
    { id: 'wp-3', name: 'Elm St', coordinates: ELM, order: 3, isCompleted: false },
  ];
}

describe('recordStopSightings', () => {
  it('watches the current stop and the next LOOK_AHEAD_STOPS open stops only', () => {
    expect(LOOK_AHEAD_STOPS).toBe(2);
    const sightings = new Map<string, StopSighting>();
    recordStopSightings(sightings, stops(), OAK, 1_000);
    expect([...sightings.keys()].sort()).toEqual(['wp-0', 'wp-1', 'wp-2']);
  });

  it('records reachedAt only for the stops after the current one, within the arrival radius', () => {
    const sightings = new Map<string, StopSighting>();
    recordStopSightings(sightings, stops(), OAK, 1_000);
    expect(sightings.get('wp-0')?.reachedAt).toBeUndefined();
    expect(sightings.get('wp-1')?.reachedAt).toBe(1_000);
    expect(sightings.get('wp-2')?.reachedAt).toBeUndefined();

    recordStopSightings(sightings, stops(), PINE, 2_000);
    expect(sightings.get('wp-2')?.reachedAt).toBe(2_000);
  });

  it('keeps the first reach and the nearest fix', () => {
    const sightings = new Map<string, StopSighting>();
    recordStopSightings(sightings, stops(), [151.2061, LAT], 1_000);
    recordStopSightings(sightings, stops(), OAK, 2_000);
    recordStopSightings(sightings, stops(), [151.2061, LAT], 3_000);
    expect(sightings.get('wp-1')).toMatchObject({ reachedAt: 1_000, closest: { at: 2_000 } });
  });

  it('does not count a stop as reached just outside the arrival radius', () => {
    const sightings = new Map<string, StopSighting>();
    const justOutside: [number, number] = [151.206 + (ARRIVAL_RADIUS_M + 5) / 92_600, LAT];
    recordStopSightings(sightings, stops(), justOutside, 1_000);
    expect(sightings.get('wp-1')?.reachedAt).toBeUndefined();
  });

  it('ignores finished stops when choosing what to watch', () => {
    const list = stops();
    list[1] = { ...list[1], isCompleted: true };
    const sightings = new Map<string, StopSighting>();
    recordStopSightings(sightings, list, OAK, 1_000);
    expect(sightings.has('wp-1')).toBe(false);
    expect(sightings.has('wp-2')).toBe(true);
  });
});

describe('findLookAheadMisses', () => {
  it('names the current stop as missed once the next two stops are reached', () => {
    const sightings = new Map<string, StopSighting>();
    recordStopSightings(sightings, stops(), OAK, 1_000);
    expect(findLookAheadMisses(stops(), sightings)).toBeNull();

    recordStopSightings(sightings, stops(), PINE, 2_000);
    const result = findLookAheadMisses(stops(), sightings);
    expect(result?.missed.id).toBe('wp-0');
    expect(result?.reached.map(wp => wp.id)).toEqual(['wp-1', 'wp-2']);
  });

  it('does not fire on a single later stop', () => {
    const sightings = new Map<string, StopSighting>([['wp-1', { reachedAt: 1_000 }]]);
    expect(findLookAheadMisses(stops(), sightings)).toBeNull();
  });

  it('does not fire when fewer than three open stops remain', () => {
    const list = stops().slice(0, 2);
    const sightings = new Map<string, StopSighting>([['wp-1', { reachedAt: 1_000 }]]);
    expect(findLookAheadMisses(list, sightings)).toBeNull();
  });
});
