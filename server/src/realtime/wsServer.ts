/**
 * Native WebSocket endpoint for realtime tracking — attached to the same Node
 * HTTP server that serves the API + SPA. Path: /api/ws.
 *
 * Query params:
 * - routeId (required)
 * - role: viewer (default, anonymous) | broadcaster | editor
 * - token: LEGACY only — older cached clients put the signed token here.
 *
 * Privileged roles (broadcaster/editor) authenticate with the short-lived,
 * single-use signed token minted by the authenticated negotiate endpoint.
 * Browsers can't set an Authorization header on a WebSocket handshake, so
 * current clients send it in the Sec-WebSocket-Protocol header as
 * `new WebSocket(url, [WS_AUTH_PROTOCOL, token])` — keeping it out of the URL
 * and therefore out of ingress/access logs. The server selects
 * WS_AUTH_PROTOCOL (never echoes the token back). The ?token= query form is
 * still accepted so service-worker-cached clients keep working; remove it
 * once those have aged out.
 *
 * Viewers connect read-only and anonymously. Broadcasters receive viewer-count
 * updates here but SEND location via POST /api/broadcast. Editors exchange
 * presence on a private set.
 */

import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { hub, MAX_TOTAL_CONNECTIONS } from './hub.js';
import { consumeWsToken, WS_AUTH_PROTOCOL, type RealtimeRole } from './wsToken.js';

/**
 * Pull the privileged-connection token out of the upgrade request: the
 * Sec-WebSocket-Protocol header first (`fsr.auth.v1, <token>`), else the
 * legacy ?token= query param. Exported for tests.
 */
export function extractWsToken(protocolHeader: string | string[] | undefined, url: URL): string | null {
  const raw = Array.isArray(protocolHeader) ? protocolHeader.join(',') : protocolHeader;
  if (raw) {
    const offered = raw.split(',').map((p) => p.trim()).filter(Boolean);
    if (offered.includes(WS_AUTH_PROTOCOL)) {
      const token = offered.find((p) => p !== WS_AUTH_PROTOCOL);
      if (token) return token;
    }
  }
  return url.searchParams.get('token');
}
import { alertOps } from '../utils/opsAlert.js';
import { forwardedClientIp } from '../utils/rateLimit.js';

const HEARTBEAT_INTERVAL_MS = 30_000;
/** Warn well before the hard cap so there's time to react, not just a 503 postmortem. */
const CONNECTION_WARNING_THRESHOLD = Math.floor(MAX_TOTAL_CONNECTIONS * 0.8);
/**
 * Anonymous viewers only; broadcasters and editors are already signed in.
 * Generous: mobile carriers put many viewers behind one address.
 */
const MAX_CONNECTIONS_PER_ADDRESS = 1000;
/** Clients only send pongs, so anything bigger than this is not a real client. */
const MAX_PAYLOAD_BYTES = 1024;

function upgradeAddress(req: IncomingMessage): string {
  const header = (name: string) => {
    const value = req.headers[name];
    return Array.isArray(value) ? value.join(',') : value;
  };
  return forwardedClientIp(header) ?? req.socket.remoteAddress ?? 'unknown';
}

interface TaggedSocket extends WebSocket {
  isAlive?: boolean;
}

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  // Node drops its own error listener on upgrade; a reset here must not crash.
  socket.on('error', () => {});
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function attachRealtime(
  server: Server,
  { maxPerAddress = MAX_CONNECTIONS_PER_ADDRESS } = {},
): { drain: () => void } {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
    // Select our auth marker protocol when offered; never echo the token.
    // Returning false (no protocol) for anything else matches prior behaviour.
    handleProtocols: (protocols) => (protocols.has(WS_AUTH_PROTOCOL) ? WS_AUTH_PROTOCOL : false),
  });

  const connectionsByAddress = new Map<string, number>();

  server.on('upgrade', (req, socket, head) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '', 'http://localhost');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (url.pathname !== '/api/ws') {
      // Not our endpoint — close cleanly rather than leaving it hanging.
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    const routeId = url.searchParams.get('routeId');
    const roleParam = url.searchParams.get('role') || 'viewer';
    if (!routeId || (roleParam !== 'viewer' && roleParam !== 'broadcaster' && roleParam !== 'editor')) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }
    const role = roleParam as RealtimeRole;

    // Privileged roles must present the signed token from negotiate.
    if (role === 'broadcaster' || role === 'editor') {
      const claims = consumeWsToken(extractWsToken(req.headers['sec-websocket-protocol'], url));
      if (!claims || claims.routeId !== routeId || claims.role !== role) {
        rejectUpgrade(socket, 401, 'Unauthorized');
        return;
      }
    }

    const currentConnections = hub.totalConnections();
    if (currentConnections >= MAX_TOTAL_CONNECTIONS) {
      alertOps(
        'connections-at-cap',
        'Realtime connection cap reached',
        `hub.totalConnections() is at or above MAX_TOTAL_CONNECTIONS (${MAX_TOTAL_CONNECTIONS}). New viewer/broadcaster connections are being rejected with 503 across every brigade, not just the route driving the load.`,
      );
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }
    // >= not ===: connections churn as people join/leave, so the count can
    // skip past the exact threshold value without ever landing on it. The
    // 30-minute per-kind cooldown inside alertOps() (not this check) is what
    // stops this firing on every subsequent connection once above the line.
    if (currentConnections >= CONNECTION_WARNING_THRESHOLD) {
      alertOps(
        'connections-near-cap',
        'Realtime connections approaching the cap',
        `hub.totalConnections() has crossed ${CONNECTION_WARNING_THRESHOLD} of ${MAX_TOTAL_CONNECTIONS} (80%). No action taken automatically — this is a heads-up while there's still headroom.`,
      );
    }

    if (role === 'viewer') {
      const address = upgradeAddress(req);
      const fromAddress = connectionsByAddress.get(address) ?? 0;
      if (fromAddress >= maxPerAddress) {
        alertOps(
          'connections-per-address',
          'Realtime per-address connection cap reached',
          `One client address holds ${maxPerAddress} viewer connections; further viewers from it are rejected with 429.`,
        );
        rejectUpgrade(socket, 429, 'Too Many Requests');
        return;
      }
      connectionsByAddress.set(address, fromAddress + 1);
      // The TCP socket closes exactly once, whether or not the handshake completes.
      socket.once('close', () => {
        const remaining = (connectionsByAddress.get(address) ?? 1) - 1;
        if (remaining > 0) connectionsByAddress.set(address, remaining);
        else connectionsByAddress.delete(address);
      });
    }

    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      const tagged = ws as TaggedSocket;
      tagged.isAlive = true;

      hub.add(routeId, role, ws);
      // Viewers/broadcasters get the current count immediately; a viewer joining
      // also bumps the count everyone else sees.
      if (role !== 'editor') hub.pushViewerCount(routeId);

      ws.on('pong', () => {
        tagged.isAlive = true;
      });

      // Clients are receive-only here (broadcasters send via HTTP). Ignore any
      // inbound frames rather than trusting them.
      ws.on('message', () => {
        /* no-op: this endpoint is push-only */
      });

      const cleanup = () => {
        hub.remove(routeId, role, ws);
        if (role !== 'editor') hub.pushViewerCount(routeId);
      };
      ws.on('close', cleanup);
      ws.on('error', () => {
        try {
          ws.terminate();
        } catch {
          /* ignore */
        }
        cleanup();
      });
    });
  });

  // Heartbeat: drop sockets that stop answering pings (dead tabs, dropped
  // rural coverage) so counts stay accurate and memory doesn't leak.
  const interval = setInterval(() => {
    for (const client of wss.clients) {
      const tagged = client as TaggedSocket;
      if (tagged.isAlive === false) {
        tagged.terminate();
        continue;
      }
      tagged.isAlive = false;
      try {
        tagged.ping();
      } catch {
        /* ignore */
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => clearInterval(interval));

  console.log('✅ Realtime WebSocket endpoint attached at /api/ws');

  return {
    // Called on SIGTERM (revision cutover, scale-in). Close code 1012 tells the
    // client this is a restart, so it reconnects straight away instead of
    // treating it as a failure.
    drain: () => {
      for (const client of wss.clients) {
        client.close(1012, 'Server restarting');
      }
    },
  };
}
