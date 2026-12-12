// @vitest-environment node
/**
 * Security guards: DEV_MODE (which bypasses auth) is only allowed against a
 * local Azurite emulator, and privileged realtime WS tokens are short-lived,
 * single-use and carried in Sec-WebSocket-Protocol rather than the URL.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { isLocalDevStorage, devModeRefusalReason } from '../utils/storage';
import {
  signWsToken,
  verifyWsToken,
  consumeWsToken,
  WS_TOKEN_TTL_SECONDS,
  WS_AUTH_PROTOCOL,
} from '../realtime/wsToken';
import { attachRealtime, extractWsToken } from '../realtime/wsServer';

const AZURITE =
  'DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=abc==;TableEndpoint=http://127.0.0.1:10002/devstoreaccount1;';
const REAL =
  'DefaultEndpointsProtocol=https;AccountName=prodacct;AccountKey=abc==;EndpointSuffix=core.windows.net';

describe('isLocalDevStorage', () => {
  it('accepts Azurite loopback endpoints and the UseDevelopmentStorage shorthand', () => {
    expect(isLocalDevStorage(AZURITE)).toBe(true);
    expect(isLocalDevStorage(AZURITE.replace('127.0.0.1', 'localhost'))).toBe(true);
    expect(isLocalDevStorage('UseDevelopmentStorage=true')).toBe(true);
    expect(isLocalDevStorage('TableEndpoint=http://[::1]:10002/devstoreaccount1')).toBe(true);
  });

  it('rejects real accounts, empty strings, and mixed or lookalike endpoints', () => {
    expect(isLocalDevStorage(REAL)).toBe(false);
    expect(isLocalDevStorage('')).toBe(false);
    expect(isLocalDevStorage(undefined)).toBe(false);
    // devstoreaccount1 with no endpoint resolves to *.core.windows.net.
    expect(isLocalDevStorage('AccountName=devstoreaccount1;AccountKey=abc==')).toBe(false);
    expect(isLocalDevStorage('TableEndpoint=https://prodacct.table.core.windows.net/')).toBe(false);
    expect(isLocalDevStorage('TableEndpoint=http://127.0.0.1.evil.com:10002/x')).toBe(false);
    expect(
      isLocalDevStorage('TableEndpoint=http://127.0.0.1:10002/x;BlobEndpoint=https://prodacct.blob.core.windows.net/'),
    ).toBe(false);
  });
});

describe('devModeRefusalReason', () => {
  it('is null when DEV_MODE is off, whatever the storage', () => {
    expect(devModeRefusalReason({}, REAL)).toBeNull();
    expect(devModeRefusalReason({ DEV_MODE: 'false' }, REAL)).toBeNull();
  });

  it('allows DEV_MODE against local Azurite (the npm run dev workflow)', () => {
    expect(devModeRefusalReason({ DEV_MODE: 'true' }, AZURITE)).toBeNull();
    expect(devModeRefusalReason({ DEV_MODE: 'true', NODE_ENV: 'development' }, AZURITE)).toBeNull();
  });

  it('refuses DEV_MODE against real storage, in production, or in Container Apps', () => {
    expect(devModeRefusalReason({ DEV_MODE: 'true' }, REAL)).toMatch(/DEV_MODE/);
    expect(devModeRefusalReason({ DEV_MODE: 'true' }, '')).toMatch(/DEV_MODE/);
    expect(devModeRefusalReason({ DEV_MODE: 'true', NODE_ENV: 'production' }, AZURITE)).toMatch(/NODE_ENV/);
    expect(devModeRefusalReason({ DEV_MODE: 'true', CONTAINER_APP_NAME: 'fsr' }, AZURITE)).toMatch(/Container Apps/);
  });
});

describe('WS token', () => {
  it('defaults to a short lifetime', () => {
    expect(WS_TOKEN_TTL_SECONDS).toBeLessThanOrEqual(120);
    const claims = verifyWsToken(signWsToken('r1', 'broadcaster'));
    expect(claims).not.toBeNull();
    const remaining = claims!.exp - Math.floor(Date.now() / 1000);
    expect(remaining).toBeLessThanOrEqual(WS_TOKEN_TTL_SECONDS);
    expect(remaining).toBeGreaterThan(0);
  });

  it('rejects an expired token', () => {
    expect(verifyWsToken(signWsToken('r1', 'broadcaster', -1))).toBeNull();
  });

  it('is single-use', () => {
    const token = signWsToken('r1', 'editor');
    expect(consumeWsToken(token)).not.toBeNull();
    expect(consumeWsToken(token)).toBeNull();
  });

  it('is read from Sec-WebSocket-Protocol first, then the legacy query param', () => {
    const url = new URL('http://x/api/ws?routeId=r1&role=broadcaster&token=legacy');
    expect(extractWsToken(`${WS_AUTH_PROTOCOL}, abc.def`, url)).toBe('abc.def');
    expect(extractWsToken(undefined, url)).toBe('legacy');
    expect(extractWsToken('some-other-proto', new URL('http://x/api/ws'))).toBeNull();
  });
});

describe('WS upgrade', () => {
  let server: Server | null = null;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  async function start(): Promise<string> {
    server = createServer();
    attachRealtime(server);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `ws://127.0.0.1:${(server!.address() as AddressInfo).port}/api/ws`;
  }

  function outcome(ws: WebSocket): Promise<{ open: boolean; protocol?: string; status?: number }> {
    return new Promise((resolve) => {
      ws.on('open', () => {
        const protocol = ws.protocol;
        ws.close();
        resolve({ open: true, protocol });
      });
      ws.on('unexpected-response', (_req, res) => resolve({ open: false, status: res.statusCode }));
      ws.on('error', () => resolve({ open: false }));
    });
  }

  it('accepts a privileged token in Sec-WebSocket-Protocol and selects the auth protocol', async () => {
    const base = await start();
    const token = signWsToken('r1', 'broadcaster');
    const res = await outcome(new WebSocket(`${base}?routeId=r1&role=broadcaster`, [WS_AUTH_PROTOCOL, token]));
    expect(res).toEqual({ open: true, protocol: WS_AUTH_PROTOCOL });
  });

  it('still accepts the legacy ?token= form, and rejects missing or replayed tokens', async () => {
    const base = await start();
    const token = signWsToken('r1', 'broadcaster');
    expect((await outcome(new WebSocket(`${base}?routeId=r1&role=broadcaster&token=${token}`))).open).toBe(true);
    // Replay of the same token is refused.
    expect(await outcome(new WebSocket(`${base}?routeId=r1&role=broadcaster&token=${token}`))).toMatchObject({
      open: false,
      status: 401,
    });
    expect(await outcome(new WebSocket(`${base}?routeId=r1&role=broadcaster`))).toMatchObject({ open: false, status: 401 });
  });

  it('lets anonymous viewers connect with no token', async () => {
    const base = await start();
    expect((await outcome(new WebSocket(`${base}?routeId=r1&role=viewer`))).open).toBe(true);
  });
});
