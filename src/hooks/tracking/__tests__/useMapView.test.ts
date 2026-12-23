/**
 * Reproduction: the public tracker rebuilt its Mapbox map whenever the route
 * object changed (every route-update, status poll and completion), tearing the
 * live map down under the Santa marker and viewer overlays.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { render, act } from '@testing-library/react';
import type { Route } from '../../../types';

const mapInstances: Array<{ remove: ReturnType<typeof vi.fn> }> = [];

vi.mock('mapbox-gl', () => {
  class FakeMap {
    remove = vi.fn();
    on = vi.fn();
    constructor() {
      mapInstances.push(this);
    }
  }
  class FakeLngLatBounds {
    constructor() {}
    extend() { return this; }
  }
  return {
    default: { Map: FakeMap, LngLatBounds: FakeLngLatBounds, accessToken: '' },
  };
});
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));

import { useMapView } from '../useMapView';

function makeRoute(overrides: Partial<Route> = {}): Route {
  return {
    id: 'r1',
    name: 'Test',
    status: 'active',
    waypoints: [{ id: 'w1', name: 'Stop 1', coordinates: [150.9, -33.7], isCompleted: false }],
    createdAt: '2026-12-23T00:00:00Z',
    ...overrides,
  } as unknown as Route;
}

describe('useMapView', () => {
  beforeEach(() => {
    mapInstances.length = 0;
    vi.stubEnv('VITE_MAPBOX_TOKEN', 'pk.test');
  });

  it('keeps one map when the route is refreshed with the same id', () => {
    // The hook's effect needs the container element mounted, as on the page.
    function Harness({ route }: { route: Route | null }) {
      const view = useMapView(route);
      return createElement('div', { ref: view.mapContainerRef });
    }
    const { rerender } = render(createElement(Harness, { route: makeRoute() }));
    expect(mapInstances).toHaveLength(1);

    // A status poll or route-update returns a new object for the same run.
    act(() => rerender(createElement(Harness, { route: makeRoute({ rerouteCount: 1 }) })));

    expect(mapInstances).toHaveLength(1);
    expect(mapInstances[0].remove).not.toHaveBeenCalled();
  });
});
