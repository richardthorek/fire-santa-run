import { describe, it, expect, vi } from 'vitest';
import type { Map as MapboxMap } from 'mapbox-gl';
import {
  snapToLine,
  snapAndMergeCells,
  buildWaitingSpotFeatures,
  waitingSpotRouteLine,
  addOrUpdateWaitingSpots,
  WAITING_SPOTS_SOURCE_ID,
  WAITING_SPOTS_CIRCLE_LAYER_ID,
  WAITING_SPOTS_SYMBOL_LAYER_ID,
  WAITING_SPOT_ICON_ID,
  type LngLat,
} from '../waitingSpotLayer';

// An L-shaped route in Sydney: east along a street, then north at the corner.
const corner: LngLat = [151.21, -33.87];
const route: LngLat[] = [[151.2, -33.87], corner, [151.21, -33.86]];

const close = (a: LngLat, b: LngLat) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
};

describe('snapToLine', () => {
  it('snaps a point just off the first leg onto that leg', () => {
    close(snapToLine([151.205, -33.8705], route), [151.205, -33.87]);
  });

  it('snaps a point just past the corner onto the corner segment', () => {
    // Outside the bend (east and south of the corner): nearest road point is the corner itself.
    close(snapToLine([151.2103, -33.8703], route), corner);
    // Just beside the second leg, above the corner: lands on the northbound segment.
    close(snapToLine([151.2102, -33.869], route), [151.21, -33.869]);
  });

  it('snaps a point beyond the end of the line to the endpoint', () => {
    close(snapToLine([151.21, -33.85], route), [151.21, -33.86]);
    close(snapToLine([151.19, -33.87], route), [151.2, -33.87]);
  });

  it('returns the point itself when there is no line', () => {
    close(snapToLine([151.2, -33.8], []), [151.2, -33.8]);
  });
});

describe('snapAndMergeCells', () => {
  it('merges two clusters that snap to the same spot, summing their counts', () => {
    // Both are past the north end of the route, so both snap to the endpoint.
    const merged = snapAndMergeCells(
      [
        { lng: 151.209, lat: -33.85, count: 3 },
        { lng: 151.211, lat: -33.85, count: 5 },
      ],
      route,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].count).toBe(8);
    close([merged[0].lng, merged[0].lat], [151.21, -33.86]);
  });

  it('keeps clusters at different spots along the road apart', () => {
    const merged = snapAndMergeCells(
      [
        { lng: 151.202, lat: -33.871, count: 3 },
        { lng: 151.208, lat: -33.871, count: 4 },
      ],
      route,
    );
    expect(merged.map(c => c.count).sort()).toEqual([3, 4]);
  });
});

describe('buildWaitingSpotFeatures', () => {
  it('builds one Point feature per cluster carrying only a count', () => {
    const fc = buildWaitingSpotFeatures(
      [
        { lng: 151.202, lat: -33.871, count: 3 },
        { lng: 151.208, lat: -33.871, count: 4 },
        { lng: 151.211, lat: -33.865, count: 6 },
      ],
      route,
    );
    expect(fc.features).toHaveLength(3);
    for (const f of fc.features) {
      expect(f.geometry.type).toBe('Point');
      expect(Object.keys(f.properties)).toEqual(['count']);
    }
    expect(fc.features.map(f => f.properties.count).sort()).toEqual([3, 4, 6]);
  });
});

describe('waitingSpotRouteLine', () => {
  it('prefers the route geometry and falls back to the stops', () => {
    expect(waitingSpotRouteLine({ type: 'LineString', coordinates: route }, [])).toBe(route);
    expect(waitingSpotRouteLine(undefined, [{ coordinates: [1, 2] }, { coordinates: [3, 4] }])).toEqual([[1, 2], [3, 4]]);
  });
});

describe('addOrUpdateWaitingSpots', () => {
  function fakeMap() {
    const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    const layers: { id: string; type: string; layout?: Record<string, unknown> }[] = [];
    const map = {
      hasImage: vi.fn(() => true),
      addImage: vi.fn(),
      getSource: vi.fn((id: string) => sources.get(id)),
      addSource: vi.fn((id: string) => sources.set(id, { setData: vi.fn() })),
      addLayer: vi.fn((layer: { id: string; type: string }) => layers.push(layer)),
      getLayer: vi.fn((id: string) => layers.find(l => l.id === id)),
      moveLayer: vi.fn(),
    };
    return { map: map as unknown as MapboxMap, raw: map, sources, layers };
  }

  it('adds a circle layer behind a symbol layer with the count and elf icon, then only updates data', () => {
    const { map, raw, sources, layers } = fakeMap();
    const cells = [{ lng: 151.205, lat: -33.871, count: 4 }];
    addOrUpdateWaitingSpots(map, cells, route);

    expect(raw.addSource).toHaveBeenCalledTimes(1);
    const data = raw.addSource.mock.calls[0][1].data as GeoJSON.FeatureCollection;
    expect(data.features).toHaveLength(1);
    expect(data.features[0].properties).toEqual({ count: 4 });
    expect(layers.map(l => [l.id, l.type])).toEqual([
      [WAITING_SPOTS_CIRCLE_LAYER_ID, 'circle'],
      [WAITING_SPOTS_SYMBOL_LAYER_ID, 'symbol'],
    ]);
    expect(layers[1].layout?.['icon-image']).toBe(WAITING_SPOT_ICON_ID);

    addOrUpdateWaitingSpots(map, [], route);
    expect(raw.addSource).toHaveBeenCalledTimes(1);
    expect(sources.get(WAITING_SPOTS_SOURCE_ID)!.setData).toHaveBeenCalledWith({ type: 'FeatureCollection', features: [] });
    expect(raw.moveLayer).toHaveBeenCalledWith(WAITING_SPOTS_SYMBOL_LAYER_ID);
  });
});
