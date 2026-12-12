/**
 * Tests for useRouteEditor's unsaved-changes ("dirty") tracking.
 *
 * @vitest-environment jsdom
 */

import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRouteEditor } from '../useRouteEditor';
import type { Route } from '../../types';

function makeRoute(overrides: Partial<Route> = {}): Route {
  return {
    id: 'route-1',
    brigadeId: 'brigade-1',
    name: 'Test Route',
    date: '2099-12-24',
    startTime: '18:00',
    status: 'draft',
    waypoints: [],
    createdAt: '2024-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('useRouteEditor — unsaved changes tracking', () => {
  it('starts clean (not dirty)', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));
    expect(result.current.isDirty).toBe(false);
  });

  it('becomes dirty after a metadata edit', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));

    act(() => {
      result.current.updateMetadata({ name: 'Updated Name' });
    });

    expect(result.current.isDirty).toBe(true);
  });

  it('becomes dirty after adding a waypoint', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));

    act(() => {
      result.current.addWaypoint([151.2, -33.8]);
    });

    expect(result.current.isDirty).toBe(true);
  });

  it('markSaved clears the dirty flag without changing the route', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));

    act(() => {
      result.current.updateMetadata({ name: 'Updated Name' });
    });
    expect(result.current.isDirty).toBe(true);

    act(() => {
      result.current.markSaved();
    });

    expect(result.current.isDirty).toBe(false);
    expect(result.current.route.name).toBe('Updated Name');
  });

  it('resetRoute(newRoute) loads a fresh route and clears dirty state', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));

    act(() => {
      result.current.updateMetadata({ name: 'Unsaved edit' });
    });
    expect(result.current.isDirty).toBe(true);

    const loaded = makeRoute({ id: 'route-2', name: 'Loaded From Server' });
    act(() => {
      result.current.resetRoute(loaded);
    });

    expect(result.current.isDirty).toBe(false);
    expect(result.current.route.name).toBe('Loaded From Server');
  });

  it('resetRoute() with no argument reverts to the initial route and clears dirty state', () => {
    const initial = makeRoute({ name: 'Initial' });
    const { result } = renderHook(() => useRouteEditor(initial));

    act(() => {
      result.current.updateMetadata({ name: 'Unsaved edit' });
    });

    act(() => {
      result.current.resetRoute();
    });

    expect(result.current.isDirty).toBe(false);
    expect(result.current.route.name).toBe('Initial');
  });

  it('applySaved takes the stored route when nothing changed during the save', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));
    act(() => {
      result.current.updateMetadata({ name: 'Edited' });
    });
    const sent = result.current.route;
    const saved = { ...sent, status: 'published' as const, updatedAt: '2099-01-01T00:00:00Z' };
    act(() => {
      result.current.applySaved(sent, saved);
    });
    expect(result.current.route).toEqual(saved);
    expect(result.current.isDirty).toBe(false);
  });

  it('applySaved keeps edits made during the save and stays dirty', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));
    const sent = result.current.route;
    act(() => {
      result.current.updateMetadata({ name: 'Typed while saving' });
    });
    act(() => {
      result.current.applySaved(sent, { ...sent, status: 'published' });
    });
    expect(result.current.route.name).toBe('Typed while saving');
    expect(result.current.route.status).toBe('published');
    expect(result.current.isDirty).toBe(true);
  });

  it('remains dirty after further edits following a save', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute()));

    act(() => {
      result.current.updateMetadata({ name: 'First edit' });
    });
    act(() => {
      result.current.markSaved();
    });
    expect(result.current.isDirty).toBe(false);

    act(() => {
      result.current.updateMetadata({ name: 'Second edit' });
    });

    expect(result.current.isDirty).toBe(true);
  });
});

describe('useRouteEditor — stop edits', () => {
  const geometry = { type: 'LineString' as const, coordinates: [[151, -33], [151.1, -33.1]] as [number, number][] };
  const stops = [
    { id: 'a', coordinates: [151, -33] as [number, number], order: 0, isCompleted: false, name: 'A' },
    { id: 'b', coordinates: [151.1, -33.1] as [number, number], order: 1, isCompleted: false, name: 'B' },
    { id: 'c', coordinates: [151.2, -33.2] as [number, number], order: 2, isCompleted: false, name: 'C' },
  ];

  it('renaming a stop keeps the planned driving path', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute({ waypoints: stops, geometry })));
    act(() => {
      result.current.updateWaypoint('b', { name: 'Bakery', notes: 'park out front' });
    });
    expect(result.current.route.geometry).toEqual(geometry);
    expect(result.current.route.waypoints.find(w => w.id === 'b')?.name).toBe('Bakery');
  });

  it('moving a stop clears the path so it is re-planned', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute({ waypoints: stops, geometry })));
    act(() => {
      result.current.updateWaypoint('b', { coordinates: [150, -34] });
    });
    expect(result.current.route.geometry).toBeUndefined();
  });

  it('restoreWaypoint puts a deleted stop back in its old position', () => {
    const { result } = renderHook(() => useRouteEditor(makeRoute({ waypoints: stops })));
    act(() => {
      result.current.deleteWaypoint('b');
    });
    expect(result.current.route.waypoints.map(w => w.id)).toEqual(['a', 'c']);
    act(() => {
      result.current.restoreWaypoint(stops[1], 1);
    });
    expect(result.current.route.waypoints.map(w => [w.id, w.order])).toEqual([['a', 0], ['b', 1], ['c', 2]]);
  });
});
