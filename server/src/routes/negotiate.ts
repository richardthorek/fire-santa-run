import { Hono, type Context } from 'hono';
import { rateLimit } from '../utils/rateLimit.js';
import { validateToken, checkBrigadeAccess } from '../utils/auth.js';
import { getTableClient, isDevMode } from '../utils/storage.js';
import { signWsToken, WS_AUTH_PROTOCOL } from '../realtime/wsToken.js';

const ROUTES_TABLE = isDevMode ? 'devroutes' : 'routes';

/**
 * Build the wss:// base for this deployment from APP_BASE_URL (the public
 * origin). Falls back to the incoming request's host so it still works if
 * APP_BASE_URL is unset.
 */
function resolveWsBase(reqUrl: string, hostHeader: string | undefined): string {
  const appBase = process.env.APP_BASE_URL;
  if (appBase) {
    return appBase.replace(/^http/, 'ws').replace(/\/$/, '');
  }
  try {
    const u = new URL(reqUrl);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${hostHeader ?? u.host}`;
  } catch {
    return `ws://${hostHeader ?? 'localhost'}`;
  }
}

function escapeODataValue(value: string): string {
  return value.replace(/'/g, "''");
}

/** Resolve which brigade owns a route (routes are keyed by brigadeId partition). */
async function getRouteBrigadeId(routeId: string): Promise<string | null> {
  const client = await getTableClient(ROUTES_TABLE);
  const entities = client.listEntities({ queryOptions: { filter: `RowKey eq '${escapeODataValue(routeId)}'` } });
  for await (const entity of entities) {
    return typeof entity.partitionKey === 'string' ? entity.partitionKey : null;
  }
  return null;
}

export const negotiateRouter = new Hono();

// Launch hardening (#345): cap connection-token requests per client.
// Legitimate clients negotiate once per session (plus rare reconnects), but a
// street of viewers can share one address on a mobile carrier's network.
negotiateRouter.use('/negotiate', rateLimit({ name: 'negotiate', limit: 120, windowMs: 60_000 }));

async function handleNegotiate(c: Context) {
  try {
    const routeId = c.req.query('routeId');
    const role = c.req.query('role') || 'viewer';

    if (!routeId) {
      return c.json({ error: 'Missing required parameter: routeId' }, 400);
    }

    if (role !== 'viewer' && role !== 'broadcaster' && role !== 'editor') {
      return c.json({ error: 'Invalid role. Must be "viewer", "broadcaster" or "editor"' }, 400);
    }

    // Anonymous public viewers may connect read-only, but a broadcaster token
    // carries sendToGroup rights (it can move Santa on the map) and an editor
    // token joins the private editing-presence group — both require a signed-in
    // brigade user. Viewer stays open so public tracking needs no login.
    if (role === 'broadcaster' || role === 'editor') {
      const authResult = await validateToken(c.req.raw, { allowStale: true });
      if (authResult.unavailable) {
        return c.json({ error: 'Sign-in service unavailable', message: authResult.error }, 503);
      }
      if (!authResult.authenticated) {
        return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);
      }

      // A broadcaster is actively running a route, so it must belong to a brigade
      // the user can navigate for, and that brigade's organisation must have Fire
      // Santa Run enabled. Editor (route planning presence) is gated the same
      // way. Resolve the owning brigade once here — negotiate happens once per
      // session, not per update.
      const brigadeId = await getRouteBrigadeId(routeId);
      if (!brigadeId) {
        return c.json({ error: 'Route not found' }, 404);
      }
      const requiredPermission = role === 'broadcaster' ? 'start_navigation' : 'manage_routes';
      const permission = checkBrigadeAccess(authResult, brigadeId, requiredPermission);
      if (!permission.authorized) {
        return c.json({ error: 'Forbidden', message: permission.error || 'Insufficient permissions' }, 403);
      }
      if (!authResult.santaRunEnabled) {
        return c.json({ error: 'Payment required', message: 'Fire Santa Run is not enabled for your organisation' }, 402);
      }
    }

    // Native WebSocket fan-out (in-process hub) — no managed Web PubSub. The URL
    // points at our own /api/ws endpoint. Viewers connect anonymously; broadcaster
    // and editor connections carry the signed token minted here (this call is
    // already authenticated), which the WS upgrade handler verifies.
    const wsBase = resolveWsBase(c.req.url, c.req.header('host'));
    //
    // Current clients send ?tokenTransport=protocol: the token is returned as
    // a separate field and the client offers it in Sec-WebSocket-Protocol, so
    // it never appears in the WS URL (and so never in ingress access logs).
    // Older cached clients omit it and get the legacy URL with ?token=.
    const params = new URLSearchParams({ routeId, role });
    let token: string | undefined;
    if (role === 'broadcaster' || role === 'editor') {
      token = signWsToken(routeId, role);
      if (c.req.query('tokenTransport') !== 'protocol') params.set('token', token);
    }
    const url = `${wsBase}/api/ws?${params.toString()}`;

    if (token && c.req.query('tokenTransport') === 'protocol') {
      return c.json({ url, role, routeId, token, protocol: WS_AUTH_PROTOCOL }, 200);
    }
    return c.json({ url, role, routeId }, 200);
  } catch (error: unknown) {
    console.error('Error generating realtime connection URL:', error);
    return c.json({ error: 'Failed to generate connection URL', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
}

negotiateRouter.get('/negotiate', handleNegotiate);
negotiateRouter.post('/negotiate', handleNegotiate);
