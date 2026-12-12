// @vitest-environment node
/**
 * Push subscription endpoints are POSTed to by the server, so only known
 * browser push services may be stored (blind SSRF guard).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isAllowedPushEndpoint } from '../utils/pushEndpoint';

const upsertEntity = vi.fn(async () => undefined);
vi.mock('../utils/storage.js', () => ({
  isDevMode: true,
  getTableClient: async () => ({
    // routeExists() only needs one entity back.
    listEntities: () => (async function* () { yield { rowKey: 'r1' }; })(),
    upsertEntity,
    deleteEntity: async () => undefined,
  }),
}));

const ACCEPTED = [
  'https://fcm.googleapis.com/fcm/send/abc123:APA91bXyz',
  'https://fcm.googleapis.com/wp/abc123',
  'https://android.googleapis.com/gcm/send/abc123',
  'https://gcm-http.googleapis.com/gcm/send/abc123',
  'https://gcm-https.googleapis.com/gcm/send/abc123',
  'https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB',
  'https://updates.push.services.mozilla.com/wpush/v1/gAAAAAB',
  'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB',
  'https://db5p.notify.windows.com/w/?token=abc',
  'https://web.push.apple.com/QGuQyavXutnMH',
  'https://FCM.GoogleAPIs.com/fcm/send/abc',
  'https://fcm.googleapis.com:443/fcm/send/abc',
];

const REJECTED: Array<[string, unknown]> = [
  ['arbitrary host', 'https://attacker.example.com/hook'],
  ['http scheme', 'http://fcm.googleapis.com/fcm/send/abc'],
  ['non-default port', 'https://fcm.googleapis.com:8443/fcm/send/abc'],
  ['credentials', 'https://user:pass@fcm.googleapis.com/fcm/send/abc'],
  ['username only', 'https://user@fcm.googleapis.com/fcm/send/abc'],
  ['suffix trick', 'https://fcm.googleapis.com.attacker.example/x'],
  ['lookalike prefix', 'https://evilfcm.googleapis.com/x'],
  ['other googleapis host', 'https://storage.googleapis.com/bucket/x'],
  ['bare suffix domain', 'https://notify.windows.com/x'],
  ['lookalike windows', 'https://evilnotify.windows.com/x'],
  ['userinfo host confusion', 'https://fcm.googleapis.com@attacker.example/x'],
  ['IP literal', 'https://127.0.0.1/x'],
  ['localhost', 'https://localhost/x'],
  ['trailing dot', 'https://fcm.googleapis.com./fcm/send/abc'],
  ['not a URL', 'fcm.googleapis.com/fcm/send/abc'],
  ['empty', ''],
  ['non-string', 42],
  ['too long', 'https://fcm.googleapis.com/' + 'a'.repeat(1000)],
];

describe('isAllowedPushEndpoint', () => {
  it.each(ACCEPTED)('accepts %s', (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true);
  });

  it.each(REJECTED)('rejects %s', (_label, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false);
  });
});

describe('POST /api/push/subscribe', () => {
  beforeEach(() => {
    vi.stubEnv('VAPID_PUBLIC_KEY', 'test-public-key');
    vi.stubEnv('VAPID_PRIVATE_KEY', 'test-private-key');
    upsertEntity.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function subscribe(endpoint: string) {
    const { pushRouter } = await import('../routes/push');
    return pushRouter.request('/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        routeId: 'r1',
        subscription: { endpoint, keys: { p256dh: 'p256', auth: 'auth' } },
      }),
    });
  }

  it('stores a subscription on a known push service', async () => {
    const res = await subscribe('https://fcm.googleapis.com/fcm/send/abc');
    expect(res.status).toBe(201);
    expect(upsertEntity).toHaveBeenCalledTimes(1);
  });

  it('rejects an arbitrary https endpoint with 400 and stores nothing', async () => {
    const res = await subscribe('https://attacker.example.com/hook');
    expect(res.status).toBe(400);
    expect(upsertEntity).not.toHaveBeenCalled();
  });

  it('rejects a push-service host on a non-default port', async () => {
    const res = await subscribe('https://fcm.googleapis.com:8443/fcm/send/abc');
    expect(res.status).toBe(400);
    expect(upsertEntity).not.toHaveBeenCalled();
  });
});

describe('GET /api/push/public-key', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers 200 with a null key when push is not configured (no console 404)', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', '');
    vi.stubEnv('VAPID_PRIVATE_KEY', '');
    const { pushRouter } = await import('../routes/push');
    const res = await pushRouter.request('/public-key');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ publicKey: null, configured: false });
  });

  it('returns the key when push is configured', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', 'test-public-key');
    vi.stubEnv('VAPID_PRIVATE_KEY', 'test-private-key');
    const { pushRouter } = await import('../routes/push');
    const res = await pushRouter.request('/public-key');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ publicKey: 'test-public-key', configured: true });
  });
});
