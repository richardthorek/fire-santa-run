// @vitest-environment node
/** WebSocket abuse limits: inbound frame size and connections per client address. */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { attachRealtime } from '../realtime/wsServer';
import { hub } from '../realtime/hub';

/** Small stand-in for the production cap, to keep the socket count low. */
const CAP = 5;

describe('WS limits', () => {
  let server: Server;
  let port: number;
  let clients: WebSocket[] = [];

  beforeEach(async () => {
    server = createServer();
    attachRealtime(server, { maxPerAddress: CAP });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    for (const ws of clients) ws.terminate();
    clients = [];
    // hub is module state: wait for this test's sockets to leave it.
    await vi.waitFor(() => expect(hub.totalConnections()).toBe(0));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /** Resolves with 101 once open, or the status that refused the upgrade. */
  function connect(forwardedFor: string): Promise<{ ws: WebSocket; status: number }> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws?routeId=limits`, {
      headers: { 'x-forwarded-for': forwardedFor },
    });
    clients.push(ws);
    return new Promise((resolve, reject) => {
      ws.on('open', () => resolve({ ws, status: 101 }));
      ws.on('unexpected-response', (req, res) => {
        resolve({ ws, status: res.statusCode ?? 0 });
        req.destroy();
      });
      ws.on('error', reject);
    });
  }

  const fill = (address: string) =>
    Promise.all(Array.from({ length: CAP }, () => connect(address)));

  it('closes a socket that sends more than 1 KiB and removes it from the hub', async () => {
    const { ws } = await connect('203.0.113.1');
    expect(hub.viewerCount('limits')).toBe(1);
    const closed = new Promise<number>((resolve) => ws.on('close', resolve));
    ws.send('x'.repeat(1025));
    expect(await closed).toBe(1009);
    await vi.waitFor(() => expect(hub.totalConnections()).toBe(0));
  });

  it('rejects an address over the cap with 429, counting other addresses separately', async () => {
    const open = await fill('203.0.113.2');
    expect(open.every((c) => c.status === 101)).toBe(true);
    // A forged left-hand hop does not buy a new allowance.
    expect((await connect('198.51.100.9, 203.0.113.2')).status).toBe(429);
    expect((await connect('203.0.113.3')).status).toBe(101);

    open[0].ws.close();
    await vi.waitFor(async () => expect((await connect('203.0.113.2')).status).toBe(101));
    expect((await connect('203.0.113.2')).status).toBe(429);
  });

  it('keeps no count for handshakes that never complete', async () => {
    const badHandshake = () =>
      new Promise<number>((resolve, reject) => {
        const req = request({
          port,
          host: '127.0.0.1',
          path: '/api/ws?routeId=limits',
          headers: { connection: 'Upgrade', upgrade: 'websocket', 'x-forwarded-for': '203.0.113.4' },
        });
        req.on('response', (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
    for (let i = 0; i <= CAP; i++) expect(await badHandshake()).toBe(400);
    expect((await fill('203.0.113.4')).every((c) => c.status === 101)).toBe(true);
  });
});
