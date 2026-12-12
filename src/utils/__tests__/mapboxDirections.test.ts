/**
 * getDirections: a hung request is abandoned after a timeout so the caller
 * can retry, instead of waiting forever.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Mapbox = typeof import('../mapbox');

async function loadMapbox(): Promise<Mapbox> {
  vi.resetModules();
  vi.stubEnv('VITE_MAPBOX_TOKEN', 'test-token');
  return import('../mapbox');
}

describe('getDirections timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('aborts a request that has not answered within 10 s and rejects', async () => {
    const { getDirections, DIRECTIONS_TIMEOUT_MS } = await loadMapbox();
    expect(DIRECTIONS_TIMEOUT_MS).toBe(10_000);

    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const pending = getDirections([[151.2, -33.86], [151.21, -33.86]]);
    const outcome = pending.then(() => 'resolved', (error: Error) => error.message);

    await vi.advanceTimersByTimeAsync(9_999);
    expect(signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(await outcome).toMatch(/timed out/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not abort a request that answers in time', async () => {
    const { getDirections } = await loadMapbox();
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return {
        ok: true,
        json: async () => ({
          routes: [{
            geometry: { type: 'LineString', coordinates: [[151.2, -33.86], [151.21, -33.86]] },
            distance: 900,
            duration: 120,
            legs: [{ steps: [] }],
          }],
        }),
      } as unknown as Response;
    }));

    const result = await getDirections([[151.2, -33.86], [151.21, -33.86]]);
    expect(result.distance).toBe(900);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(signal?.aborted).toBe(false);
  });
});
