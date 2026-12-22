// @vitest-environment node
/**
 * The end of a run, broadcast limits, and Station Manager outages: the parts
 * of the realtime API that keep a live run on the map and take it off again.
 */
import { todayIn } from '../utils/runStartDate';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WebSocket } from 'ws';

vi.hoisted(() => {
  process.env.DEV_MODE = 'false';
  process.env.REALTIME_WS_SECRET = 'test-secret-test-secret-test-secret';
});

const table = new Map<string, Record<string, unknown>>(); // key: `${pk}|${rk}`
let etagCounter = 0;
let failReads = false;
let failWrites = false;
/** Runs once between a read and the next write, to simulate someone else saving. */
let beforeNextWrite: (() => void) | null = null;

function store(entity: Record<string, unknown>) {
  const key = `${entity.partitionKey}|${entity.rowKey}`;
  table.set(key, { ...table.get(key), ...entity, etag: `e${++etagCounter}` });
}

const fakeClient = {
  async getEntity(pk: string, rk: string) {
    if (failReads) throw Object.assign(new Error('storage down'), { statusCode: 503 });
    const e = table.get(`${pk}|${rk}`);
    if (!e) throw Object.assign(new Error('not found'), { statusCode: 404 });
    return { ...e };
  },
  async updateEntity(entity: Record<string, unknown>, _mode: string, options?: { etag?: string }) {
    if (failWrites) throw Object.assign(new Error('storage down'), { statusCode: 503 });
    beforeNextWrite?.();
    beforeNextWrite = null;
    const current = table.get(`${entity.partitionKey}|${entity.rowKey}`);
    if (!current) throw Object.assign(new Error('not found'), { statusCode: 404 });
    if (options?.etag && options.etag !== current.etag) {
      throw Object.assign(new Error('changed'), { statusCode: 412 });
    }
    store(entity);
  },
  listEntities() {
    return (async function* () { yield* table.values(); })();
  },
};

vi.mock('../utils/storage.js', () => ({
  isDevMode: false,
  isDevModeAuthBypassAllowed: false,
  getTableClient: async () => fakeClient,
}));
vi.mock('../utils/push.js', () => ({ notifyRunStartOnce: vi.fn() }));
vi.mock('../utils/moderation.js', () => ({ guardTextContent: async () => null }));

const { broadcastRouter } = await import('../routes/broadcast.js');
const { negotiateRouter } = await import('../routes/negotiate.js');
const { routesRouter } = await import('../routes/routes.js');
const { resetRateLimits } = await import('../utils/rateLimit.js');
const { _clearAuthCache } = await import('../utils/auth.js');
const { hub } = await import('../realtime/hub.js');

const PK = 'brigade-1';
let routeId = '';
let routeCounter = 0;
const stationManager = vi.fn();

const smOk = (id = 'user-1') => new Response(JSON.stringify({
  id, email: `${id}@example.com`, organizationId: PK, role: 'admin', entitlements: { santaRunEnabled: true },
}));

function post(path: string, body: unknown, headers: Record<string, string> = {}, token = 'token-1') {
  return broadcastRouter.request(path, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}
const sendLocation = (extra: Record<string, unknown> = {}, headers?: Record<string, string>, token?: string) =>
  post('/broadcast', { routeId, location: [151, -33], timestamp: Date.now(), ...extra }, headers, token);
const sendStatus = (status: string, extra: Record<string, unknown> = {}) =>
  post('/broadcast/status', { routeId, status, ...extra });
const put = (body: Record<string, unknown>) => routesRouter.request(`/${routeId}`, {
  method: 'PUT',
  headers: { authorization: 'Bearer token-1', 'content-type': 'application/json' },
  body: JSON.stringify({ id: routeId, brigadeId: PK, ...body }),
});
const stored = () => table.get(`${PK}|${routeId}`)!;

/** Everything a viewer who opens the page now is sent. */
function joinAsViewer() {
  const received: Record<string, unknown>[] = [];
  const ws = { readyState: 1, OPEN: 1, send: (d: string) => received.push(JSON.parse(d)) } as unknown as WebSocket;
  hub.add(routeId, 'viewer', ws);
  return received;
}

beforeEach(() => {
  table.clear();
  failReads = false;
  failWrites = false;
  beforeNextWrite = null;
  resetRateLimits();
  _clearAuthCache();
  stationManager.mockReset().mockImplementation(async () => smOk());
  vi.stubGlobal('fetch', stationManager);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  routeId = `route-${++routeCounter}`; // the hub is shared, so each test gets its own run
  store({
    partitionKey: PK, rowKey: routeId, name: 'Run', status: 'active',
    startedAt: new Date(Date.now() - 3_600_000).toISOString(),
    // A run goes live only on its own date, judged in its own zone.
    date: todayIn('Australia/Sydney'), timeZone: 'Australia/Sydney',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ending a run', () => {
  it('stores the finish from the final location message and tells viewers', async () => {
    const viewer = joinAsViewer();
    expect((await sendLocation({ status: 'completed' })).status).toBe(200);

    expect(stored()).toMatchObject({ status: 'completed', endedEarly: false });
    expect(stored().completedAt).toBeTruthy();
    expect(stored().actualDuration).toBeGreaterThanOrEqual(3599);
    expect(viewer).toContainEqual(expect.objectContaining({ location: [151, -33], status: 'completed' }));
    expect(viewer).toContainEqual(expect.objectContaining({ type: 'run-status', status: 'completed' }));
  });

  it('stores a run that was called away as completed and ended early', async () => {
    await sendStatus('aborted');
    expect(stored()).toMatchObject({ status: 'completed', endedEarly: true });
  });

  it('leaves the stored run live while paused', async () => {
    await sendStatus('paused');
    expect(stored().status).toBe('active');
  });

  it('keeps the first finish when the message is repeated', async () => {
    await sendStatus('aborted');
    const first = stored().completedAt;
    await sendStatus('completed');
    expect(stored()).toMatchObject({ completedAt: first, endedEarly: true });
  });

  it('ignores a finish replayed from before this run started', async () => {
    const viewer = joinAsViewer();
    const old = Date.now() - 2 * 3_600_000;
    expect((await sendLocation({ status: 'completed', timestamp: old })).status).toBe(200);
    expect((await sendStatus('completed', { timestamp: old })).status).toBe(200);
    expect(stored().status).toBe('active');
    expect(viewer).toEqual([]);
  });

  it('retries when another save lands first, keeping that save', async () => {
    beforeNextWrite = () => store({ partitionKey: PK, rowKey: routeId, name: 'Renamed' });
    await sendStatus('completed');
    expect(stored()).toMatchObject({ status: 'completed', name: 'Renamed' });
  });

  it('reports a storage failure so the phone tries again', async () => {
    failWrites = true;
    expect((await sendStatus('completed')).status).toBe(500);
    failWrites = false;
    expect((await sendStatus('completed')).status).toBe(200);
    expect(stored().status).toBe('completed');
  });
});

describe('saving a route around the end of a run', () => {
  it('does not reopen a finished run when a mid-run save arrives late', async () => {
    await sendStatus('aborted');
    const completedAt = stored().completedAt;
    const res = await put({ status: 'active', rerouteCount: 2 });
    expect(res.status).toBe(200);
    expect(stored()).toMatchObject({ status: 'completed', completedAt, endedEarly: true, rerouteCount: 2 });
  });

  it('re-reads the route when the finish lands between its read and its write', async () => {
    beforeNextWrite = () => store({ partitionKey: PK, rowKey: routeId, status: 'completed', completedAt: 'then' });
    expect((await put({ status: 'active' })).status).toBe(200);
    expect(stored()).toMatchObject({ status: 'completed', completedAt: 'then' });
  });

  it('clears the early finish when the run is reset', async () => {
    await sendStatus('aborted');
    await put({ status: 'draft', completedAt: '' });
    expect(stored()).toMatchObject({ status: 'draft', endedEarly: false });
  });

  it('tells viewers when the organiser ends the run, and when it goes live again', async () => {
    const viewer = joinAsViewer();
    await put({ status: 'completed' });
    expect(viewer.at(-1)).toMatchObject({ type: 'run-status', status: 'completed' });
    await put({ status: 'draft' });
    await put({ status: 'active' });
    expect(viewer.at(-1)).toMatchObject({ type: 'run-status', status: 'active' });
  });

  it('fails the save rather than skipping the checks when the stored route cannot be read', async () => {
    failReads = true;
    expect((await put({ status: 'active' })).status).toBe(500);
  });
});

describe('broadcast limits', () => {
  const codes = async (n: number, send: () => Response | Promise<Response>) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push((await send()).status);
    return out;
  };

  it('counts each location update once, per signed-in user', async () => {
    const results = await codes(121, () => sendLocation());
    expect(results.slice(0, 120).every((s) => s === 200)).toBe(true);
    expect(results[120]).toBe(429);

    stationManager.mockImplementation(async () => smOk('user-2'));
    expect((await sendLocation({}, {}, 'token-2')).status).toBe(200);
  });

  it('keeps live updates and the finish flowing after a burst of queued ones', async () => {
    const results = await codes(130, () => sendLocation({ timestamp: Date.now() - 300_000 }));
    expect(results.at(-1)).toBe(429);
    expect((await sendLocation()).status).toBe(200);
    expect((await sendLocation({ status: 'completed' })).status).toBe(200);
  });

  it('separates viewers behind Cloudflare, and ignores the header from anyone else', async () => {
    const negotiate = (lastHop: string, connectingIp: string) => negotiateRouter.request('/negotiate?routeId=r', {
      headers: { 'x-forwarded-for': `9.9.9.9, ${lastHop}`, 'cf-connecting-ip': connectingIp },
    });
    let n = 0;
    expect(await codes(130, () => negotiate('172.68.1.1', `203.0.113.${++n}`))).not.toContain(429);
    n = 0;
    expect(await codes(130, () => negotiate('198.51.100.7', `203.0.113.${++n}`))).toContain(429);
  });
});

describe('a phone reconnecting with queued positions', () => {
  it('does not give a late joiner an older position than the last live one', async () => {
    await sendLocation({ location: [150, -30] });
    await sendLocation({ location: [140, -20], timestamp: Date.now() - 600_000 });
    expect(joinAsViewer()[0]).toMatchObject({ location: [150, -30] });
  });
});

describe('Station Manager outage', () => {
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));

  it('keeps a signed-in driver broadcasting, without waiting on every update', async () => {
    expect((await sendLocation()).status).toBe(200);
    stationManager.mockRejectedValue(new Error('down'));
    later(61_000);
    expect((await sendLocation()).status).toBe(200);
    const calls = stationManager.mock.calls.length;
    expect((await sendLocation()).status).toBe(200);
    expect(stationManager.mock.calls.length).toBe(calls);

    const res = await negotiateRouter.request(`/negotiate?routeId=${routeId}&role=broadcaster`, {
      headers: { authorization: 'Bearer token-1' },
    });
    expect(res.status).toBe(200);
  });

  it('answers 503, not 401, for a sign-in it has never checked', async () => {
    stationManager.mockResolvedValue(new Response('', { status: 502 }));
    expect((await sendLocation()).status).toBe(503);
  });

  it('stops at once when Station Manager rejects the sign-in', async () => {
    await sendLocation();
    stationManager.mockResolvedValue(new Response('', { status: 401 }));
    later(61_000);
    expect((await sendLocation()).status).toBe(401);
    stationManager.mockRejectedValue(new Error('down'));
    expect((await sendLocation()).status).toBe(503);
  });

  it('does not outlive the token or the six-hour limit', async () => {
    const exp = Math.floor(Date.now() / 1000) + 120;
    const jwt = `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.s`;
    await sendLocation({}, {}, jwt);
    await sendLocation();
    stationManager.mockRejectedValue(new Error('down'));
    later(180_000);
    expect((await sendLocation({}, {}, jwt)).status).toBe(503);
    expect((await sendLocation()).status).toBe(200);
    later(6 * 3_600_000);
    expect((await sendLocation()).status).toBe(503);
  });

  it('is not used for saving routes', async () => {
    await sendLocation();
    stationManager.mockRejectedValue(new Error('down'));
    later(61_000);
    expect((await put({ status: 'active' })).status).toBe(401);
  });
});
