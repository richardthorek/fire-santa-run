// @vitest-environment node
/**
 * Request body caps (16 KiB on anonymous public POSTs, 64 KiB on error reports, 2 MiB elsewhere under
 * /api) and the cached route lookup used by negotiate and push subscribe.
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
  async upsertEntity() {
    return undefined;
  },
};

vi.mock('../utils/storage.js', () => ({
  isDevMode: false,
  getTableClient: async () => fakeClient,
}));

const auth = {
  current: { authenticated: false } as Record<string, unknown>,
};
vi.mock('../utils/auth.js', () => ({
  validateToken: async () => auth.current,
  checkBrigadeAccess: () => ({ authorized: true }),
}));

vi.mock('../utils/push.js', () => ({
  getVapidPublicKey: () => 'test-public-key',
  isPushConfigured: () => true,
  saveSubscription: async () => undefined,
  deleteSubscription: async () => undefined,
}));

vi.mock('../realtime/wsToken.js', () => ({
  signWsToken: () => 'test-token',
  WS_AUTH_PROTOCOL: 'fsr.auth.v1',
}));

vi.mock('../realtime/hub.js', () => ({
  hub: {
    setViewerPin: vi.fn(),
    removeViewerPin: vi.fn(),
    pushViewerPins: vi.fn(),
    viewerCount: () => 0,
  },
}));

const { createApp } = await import('../app.js');
const { resetRateLimits } = await import('../utils/rateLimit.js');
const { resetRouteLookupCache } = await import('../utils/publicRouteLookup.js');

const app = createApp();
const KIB = 1024;
const MIB = 1024 * KIB;

function put(pk: string, rk: string, status: string) {
  table.set(`${pk}|${rk}`, { partitionKey: pk, rowKey: rk, name: rk, status });
}

function jsonRequest(path: string, body: unknown, ip: string, method = 'POST') {
  return app.request(path, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

const validSubscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
  keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
};

beforeEach(() => {
  table.clear();
  calls.scans = 0;
  calls.pointReads = 0;
  auth.current = { authenticated: false };
  resetRateLimits();
  resetRouteLookupCache();
});

describe('request body limits', () => {
  it('returns 413 with a JSON error for an oversize anonymous public POST', async () => {
    const res = await jsonRequest('/api/client-errors', { message: 'x'.repeat(70 * KIB) }, '203.0.113.20');
    expect(res.status).toBe(413);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ error: 'Payload too large' });
  });

  it('returns 413 for an oversize push subscribe body (16 KiB cap)', async () => {
    const res = await jsonRequest(
      '/api/push/subscribe',
      { routeId: 'r1', subscription: validSubscription, padding: 'y'.repeat(20 * KIB) },
      '203.0.113.21',
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'Payload too large' });
  });

  it('returns 413 for a body over 2 MiB on the default /api limit', async () => {
    const res = await jsonRequest('/api/routes', { id: 'r1', blob: 'z'.repeat(2 * MIB + KIB) }, '203.0.113.22');
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'Payload too large' });
  });

  it('leaves a normal small anonymous request unaffected', async () => {
    const res = await jsonRequest('/api/client-errors', { message: 'boom', source: 'test' }, '203.0.113.23');
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: 'received' });
  });

  it('does not reject a large authenticated route save under the 2 MiB limit', async () => {
    auth.current = { authenticated: true, santaRunEnabled: true, userId: 'u1' };
    const bigRoute = {
      id: 'r-big',
      brigadeId: 'brigade-a',
      name: 'Big route',
      status: 'draft',
      // Geometry-sized payload, well over the 16 KiB public cap.
      geometry: Array.from({ length: 60_000 }, (_, i) => [151 + i / 1e6, -33.8]),
    };
    expect(JSON.stringify(bigRoute).length).toBeGreaterThan(16 * KIB);
    expect(JSON.stringify(bigRoute).length).toBeLessThan(2 * MIB);
    const res = await jsonRequest('/api/routes', bigRoute, '203.0.113.24');
    expect(res.status).not.toBe(413);
  });
});

describe('cached route lookups in negotiate and push', () => {
  it('push subscribe scans the table once for repeated calls to the same route', async () => {
    put('brigade-a', 'r1', 'published');
    for (let i = 0; i < 5; i++) {
      const res = await jsonRequest('/api/push/subscribe', { routeId: 'r1', subscription: validSubscription }, '203.0.113.30');
      expect(res.status).toBe(201);
    }
    expect(calls.scans).toBe(1);
    expect(calls.pointReads).toBe(4);
  });

  it('push subscribe still returns 404 for an unknown route', async () => {
    const res = await jsonRequest('/api/push/subscribe', { routeId: 'ghost', subscription: validSubscription }, '203.0.113.31');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Route not found' });
  });

  it('negotiate scans the table once for repeated broadcaster connection requests', async () => {
    put('brigade-a', 'r1', 'published');
    auth.current = { authenticated: true, santaRunEnabled: true, userId: 'u1' };
    for (let i = 0; i < 5; i++) {
      const res = await app.request('/api/negotiate?routeId=r1&role=broadcaster', {
        headers: { 'x-forwarded-for': '203.0.113.40' },
      });
      expect(res.status).toBe(200);
    }
    expect(calls.scans).toBe(1);
  });
});
