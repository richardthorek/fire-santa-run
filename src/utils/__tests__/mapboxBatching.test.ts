/**
 * getDirections: routes over 25 points are split into overlapping batches
 * (Mapbox Directions accepts at most 25 coordinates per request) and merged.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';

type Mapbox = typeof import('../mapbox');
type Coord = [number, number];

async function loadMapbox(): Promise<Mapbox> {
  vi.resetModules();
  vi.stubEnv('VITE_MAPBOX_TOKEN', 'test-token');
  return import('../mapbox');
}

function makeCoords(n: number): Coord[] {
  return Array.from({ length: n }, (_, i) => [151 + i * 0.001, -33.8] as Coord);
}

/** Coordinates of the path part of a Directions URL. */
function urlCoords(url: string): string[] {
  const path = new URL(url).pathname;
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)).split(';');
}

function urlBearings(url: string): string | null {
  return new URL(url).searchParams.get('bearings');
}

/** A fake Directions response whose geometry is the request's own points. */
function fakeResponse(url: string): Response {
  const pts = urlCoords(url).map(s => s.split(',').map(Number));
  const legs = pts.slice(1).map((p, i) => ({
    steps: [
      {
        maneuver: { type: 'depart', instruction: `leg ${i}`, location: pts[i] },
        distance: 10,
        duration: 1,
        geometry: { type: 'LineString', coordinates: [pts[i], p] },
      },
    ],
  }));
  return {
    ok: true,
    json: async () => ({
      routes: [{
        geometry: { type: 'LineString', coordinates: pts },
        distance: 10 * legs.length,
        duration: legs.length,
        legs,
      }],
    }),
  } as unknown as Response;
}

function stubFetch() {
  const fetchMock = vi.fn(async (url: string) => fakeResponse(url));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const coordStr = (c: Coord) => c.join(',');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('splitIntoBatches', () => {
  it('overlaps consecutive batches by one point', async () => {
    const { splitIntoBatches } = await loadMapbox();
    expect(splitIntoBatches(2)).toEqual([[0, 1]]);
    expect(splitIntoBatches(25)).toEqual([[0, 24]]);
    expect(splitIntoBatches(26)).toEqual([[0, 24], [24, 25]]);
    expect(splitIntoBatches(49)).toEqual([[0, 24], [24, 48]]);
    expect(splitIntoBatches(50)).toEqual([[0, 24], [24, 48], [48, 49]]);
  });
});

describe('getDirections batching', () => {
  it.each([2, 25])('sends %i points in a single request with the usual URL', async n => {
    const { getDirections } = await loadMapbox();
    const fetchMock = stubFetch();
    const coords = makeCoords(n);
    await getDirections(coords);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = fetchMock.mock.calls[0][0];
    const expectedParams = new URLSearchParams({
      access_token: 'test-token',
      geometries: 'geojson',
      steps: 'true',
      overview: 'full',
      language: 'en',
    });
    expect(url).toBe(
      `https://api.mapbox.com/directions/v5/mapbox/driving/${coords.map(coordStr).join(';')}?${expectedParams}`,
    );
  });

  it('splits 26 points into [0..24] and [24..25] and merges the result', async () => {
    const { getDirections } = await loadMapbox();
    const fetchMock = stubFetch();
    const coords = makeCoords(26);
    const result = await getDirections(coords);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(urlCoords(fetchMock.mock.calls[0][0])).toEqual(coords.slice(0, 25).map(coordStr));
    expect(urlCoords(fetchMock.mock.calls[1][0])).toEqual(coords.slice(24, 26).map(coordStr));

    // Geometry is continuous with no duplicated joint point.
    expect(result.geometry.coordinates).toEqual(coords);
    // Sums: batch 1 has 24 legs, batch 2 has 1 leg.
    expect(result.distance).toBe(240 + 10);
    expect(result.duration).toBe(24 + 1);
    expect(result.steps).toHaveLength(25);
    expect(result.steps.map(s => s.instruction)).toEqual([
      ...Array.from({ length: 24 }, (_, i) => `leg ${i}`),
      'leg 0',
    ]);
  });

  it('splits 60 points into three overlapping batches', async () => {
    const { getDirections } = await loadMapbox();
    const fetchMock = stubFetch();
    const coords = makeCoords(60);
    const result = await getDirections(coords);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const batches = fetchMock.mock.calls.map(c => urlCoords(c[0]));
    expect(batches[0]).toEqual(coords.slice(0, 25).map(coordStr));
    expect(batches[1]).toEqual(coords.slice(24, 49).map(coordStr));
    expect(batches[2]).toEqual(coords.slice(48, 60).map(coordStr));
    expect(batches[0][24]).toBe(batches[1][0]);
    expect(batches[1][24]).toBe(batches[2][0]);

    const batchGeometryTotal = batches.reduce((sum, b) => sum + b.length, 0);
    expect(result.geometry.coordinates).toHaveLength(batchGeometryTotal - 2);
    expect(result.geometry.coordinates).toEqual(coords);
    expect(result.distance).toBe(59 * 10);
    expect(result.duration).toBe(59);
  });

  it('rejects when a later batch fails', async () => {
    const { getDirections } = await loadMapbox();
    let call = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      call++;
      if (call === 2) {
        return { ok: false, json: async () => ({ message: 'boom' }) } as unknown as Response;
      }
      return fakeResponse(url);
    }));
    await expect(getDirections(makeCoords(26))).rejects.toThrow('boom');
  });

  it('passes each batch only its own bearings, with null at a joint that has none', async () => {
    const { getDirections, formatBearingsParam } = await loadMapbox();
    const fetchMock = stubFetch();
    const coords = makeCoords(26);
    const bearings: (number | null)[] = coords.map(() => null);
    bearings[0] = 90;
    bearings[25] = 180;
    await getDirections(coords, { bearings });

    const b1 = urlBearings(fetchMock.mock.calls[0][0]);
    const b2 = urlBearings(fetchMock.mock.calls[1][0]);
    expect(b1).toBe(formatBearingsParam(bearings.slice(0, 25)));
    expect(b1?.split(';')).toHaveLength(25);
    // Joint point 24 has no bearing: empty slot first, then the last point's.
    expect(b2).toBe(formatBearingsParam([null, 180]));
    expect(b2).toBe(';180,45');
  });

  it('omits bearings for a batch whose points have none', async () => {
    const { getDirections } = await loadMapbox();
    const fetchMock = stubFetch();
    const coords = makeCoords(26);
    const bearings: (number | null)[] = coords.map(() => null);
    bearings[0] = 90;
    await getDirections(coords, { bearings });
    expect(urlBearings(fetchMock.mock.calls[0][0])).not.toBeNull();
    expect(urlBearings(fetchMock.mock.calls[1][0])).toBeNull();
  });

  it('still validates bearings length against all coordinates', async () => {
    const { getDirections } = await loadMapbox();
    stubFetch();
    await expect(getDirections(makeCoords(30), { bearings: [90, null] }))
      .rejects.toThrow('bearings must have one entry per coordinate');
  });

  it('keeps at most 3 batch requests in flight', async () => {
    const { getDirections } = await loadMapbox();
    let inFlight = 0;
    let maxInFlight = 0;
    const pending: { url: string; resolve: () => void }[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<Response>(resolve => {
        pending.push({ url, resolve: () => { inFlight--; resolve(fakeResponse(url)); } });
      });
    }));

    // 121 points -> 5 batches.
    const coords = makeCoords(121);
    const promise = getDirections(coords);
    const flush = () => new Promise(r => setTimeout(r, 0));

    await flush();
    expect(pending).toHaveLength(3);
    expect(inFlight).toBe(3);

    // Resolve one at a time; each frees a slot for the next batch.
    let resolved = 0;
    while (resolved < pending.length) {
      pending[resolved++].resolve();
      await flush();
      expect(inFlight).toBeLessThanOrEqual(3);
    }

    const result = await promise;
    expect(pending).toHaveLength(5);
    expect(maxInFlight).toBe(3);
    expect(result.geometry.coordinates).toEqual(coords);
  });

  it('plans a 40-stop route without throwing', async () => {
    const { getDirections } = await loadMapbox();
    const fetchMock = stubFetch();
    const coords = makeCoords(40);
    const result = await getDirections(coords);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.geometry.coordinates).toEqual(coords);
    expect(result.steps).toHaveLength(39);
  });
});
