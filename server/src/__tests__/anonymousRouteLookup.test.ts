// @vitest-environment node
/**
 * Anonymous route lookups: GET /api/routes/:id without brigadeId must not scan
 * the whole table on every request (cached point reads, scans rate limited per
 * IP), and POST /api/viewer-pins must only create hub state for a route that
 * exists and is publicly visible.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const table = new Map<string, Record<string, unknown>>(); // key: `${pk}|${rk}`
const calls = { scans: 0, pointReads: 0 };

const fakeClient = {
  async getEntity(pk: string, rk: string) {
    calls.pointReads++;
    const e = table.get(`${pk}|${rk}`);
    if (!e) throw Object.assign(new Error('not found'), { statusCode: 404 });
    return e;
  },
  listEntities({ queryOptions }: { queryOptions: { filter: string } }) {
    calls.scans++;
    const m = /RowKey eq '(.*)'/.exec(queryOptions.filter);
    const rk = m ? m[1].replace(/''/g, "'") : '';
    const rows = [...table.values()].filter((e) => e.rowKey === rk);
    return (async function* () { yield* rows; })();
  },
};

vi.mock('../utils/storage.js', () => ({
  isDevMode: false,
  getTableClient: async () => fakeClient,
}));
vi.mock('../utils/auth.js', () => ({
  validateToken: async () => ({ authenticated: false }),
  checkBrigadeAccess: () => ({ allowed: false }),
}));

const setViewerPin = vi.fn();
vi.mock('../realtime/hub.js', () => ({
  hub: { setViewerPin: (...args: unknown[]) => setViewerPin(...args), removeViewerPin: vi.fn() },
}));

const { routesRouter } = await import('../routes/routes.js');
const { viewerPinsRouter } = await import('../routes/viewerPins.js');
const { resetRateLimits } = await import('../utils/rateLimit.js');
const { resetRouteLookupCache } = await import('../utils/publicRouteLookup.js');

function put(pk: string, rk: string, status: string) {
  table.set(`${pk}|${rk}`, { partitionKey: pk, rowKey: rk, name: rk, status });
}

function getRoute(id: string, ip = '203.0.113.1') {
  return routesRouter.request(`/${encodeURIComponent(id)}`, { headers: { 'x-forwarded-for': ip } });
}

function postPin(routeId: string, ip = '203.0.113.9') {
  return viewerPinsRouter.request('/viewer-pins', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ routeId, pinId: 'pin-1', lng: 151.2, lat: -33.8 }),
  });
}

beforeEach(() => {
  table.clear();
  calls.scans = 0;
  calls.pointReads = 0;
  setViewerPin.mockClear();
  resetRateLimits();
  resetRouteLookupCache();
});

describe('GET /api/routes/:id without brigadeId', () => {
  it('scans once, then serves the route by point read', async () => {
    put('brigade-a', 'r1', 'published');
    for (let i = 0; i < 5; i++) expect((await getRoute('r1')).status).toBe(200);
    expect(calls.scans).toBe(1);
    expect(calls.pointReads).toBe(4);
  });

  it('reflects a status change on the next request (status is never cached)', async () => {
    put('brigade-a', 'r1', 'published');
    expect((await getRoute('r1')).status).toBe(200);
    put('brigade-a', 'r1', 'draft');
    expect((await getRoute('r1')).status).toBe(404);
  });

  it('does not serve non-public routes', async () => {
    put('brigade-a', 'd1', 'draft');
    expect((await getRoute('d1')).status).toBe(404);
  });

  it('caches misses so a repeated unknown id does not rescan', async () => {
    expect((await getRoute('nope')).status).toBe(404);
    expect((await getRoute('nope')).status).toBe(404);
    expect(calls.scans).toBe(1);
  });

  it('rate limits uncached scans per IP with 429 + Retry-After', async () => {
    for (let i = 0; i < 20; i++) expect((await getRoute(`unknown-${i}`)).status).toBe(404);
    const res = await getRoute('unknown-20');
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBeTruthy();
    // Another IP is unaffected.
    expect((await getRoute('unknown-21', '198.51.100.7')).status).toBe(404);
  });

  it('never rate limits viewers of a cached real route, even behind one IP', async () => {
    put('brigade-a', 'live', 'active');
    expect((await getRoute('live', '198.51.100.8')).status).toBe(200); // another viewer warms the cache
    for (let i = 0; i < 20; i++) await getRoute(`unknown-${i}`); // exhaust this IP's scan budget
    for (let i = 0; i < 50; i++) expect((await getRoute('live')).status).toBe(200);
  });
});

describe('POST /api/viewer-pins', () => {
  it('404s for a route that does not exist, without touching the hub', async () => {
    const res = await postPin('ghost-route');
    expect(res.status).toBe(404);
    expect(setViewerPin).not.toHaveBeenCalled();
  });

  it('404s for a draft route', async () => {
    put('brigade-a', 'd1', 'draft');
    expect((await postPin('d1')).status).toBe(404);
    expect(setViewerPin).not.toHaveBeenCalled();
  });

  it('accepts a pin for a publicly visible route', async () => {
    put('brigade-a', 'live', 'active');
    expect((await postPin('live')).status).toBe(202);
    expect(setViewerPin).toHaveBeenCalledWith('live', 'pin-1', 151.2, -33.8);
  });
});
