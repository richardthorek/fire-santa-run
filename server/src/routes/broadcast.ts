import { Hono } from 'hono';
import type { Context, Next } from 'hono';
import { rateLimit, consumeRateLimit, tooManyRequests, type RateLimitOptions } from '../utils/rateLimit.js';
import { validateToken, checkBrigadeAccess, type AuthResult } from '../utils/auth.js';
import { getTableClient, isDevMode } from '../utils/storage.js';
import { notifyRunStartOnce } from '../utils/push.js';
import { finishRun, isFromEarlierRun } from '../utils/finishRun.js';
import { setRunEndsAt } from '../utils/runEnd.js';
import { hub } from '../realtime/hub.js';
import { alertOps } from '../utils/opsAlert.js';
import { emitMetric } from '../utils/telemetryMetrics.js';

const APP_BASE_URL = process.env.APP_BASE_URL || 'https://santa.stationkit.com.au';
const ROUTES_TABLE = isDevMode ? 'devroutes' : 'routes';

// A handful of 500s is normal noise (a bad request body, a transient storage
// blip); a burst is not — it's the signal something's actually wrong with
// the path that moves Santa. Counts unexpected failures only (the catch
// blocks below, not ordinary 400/403/404 validation responses).
const FAILURE_WINDOW_MS = 5 * 60_000;
const FAILURE_ALERT_THRESHOLD = 10;
let failureWindowStart = Date.now();
let failureCount = 0;

function recordBroadcastFailure(context: string): void {
  const now = Date.now();
  if (now - failureWindowStart >= FAILURE_WINDOW_MS) {
    failureWindowStart = now;
    failureCount = 0;
  }
  failureCount++;
  if (failureCount >= FAILURE_ALERT_THRESHOLD) {
    alertOps(
      'broadcast-failure-rate',
      'Elevated broadcast failure rate',
      `${failureCount} broadcast-related requests failed with a 500 in the last ${FAILURE_WINDOW_MS / 60_000} minutes (most recent: ${context}).`,
    );
  }
}

interface LocationBroadcast {
  routeId: string;
  location: [number, number];
  timestamp: number;
  heading?: number;
  speed?: number;
  currentWaypointIndex?: number;
  nextWaypointEta?: string;
  /** Set on the last message of a run only. */
  status?: 'completed';
}

export const broadcastRouter = new Hono<{ Variables: { authResult: AuthResult } }>();

// Launch hardening (#345): cap broadcast volume. Hono's '/broadcast/*' also
// matches '/broadcast', so each middleware is registered once; registering
// both paths counted every location update twice.
//
// Before sign-in, a loose per-address brake: several trucks and their crews
// can share one address on a mobile carrier's network.
broadcastRouter.use('/broadcast/*', rateLimit({ name: 'broadcast-ip', limit: 600, windowMs: 60_000 }));

// After sign-in, the real limit is per user. Navigation sends a location every
// 5s (12/min) and presence heartbeats every 15s (4/min), so this fits several
// devices on one shared brigade login.
const USER_LIMIT: RateLimitOptions = { name: 'broadcast-user', limit: 120, windowMs: 60_000 };
// Updates queued while the phone had no signal arrive in one burst. They count
// separately so they can't use up the allowance for live positions, and a
// run's final message has its own so the burst can't block it either.
const REPLAY_LIMIT: RateLimitOptions = { name: 'broadcast-replay', limit: 120, windowMs: 60_000 };
const FINAL_LIMIT: RateLimitOptions = { name: 'broadcast-final', limit: 30, windowMs: 60_000 };
const REPLAY_AGE_MS = 60_000;

// Every broadcast pushes a message to a route group — Santa's location, editor
// presence, or the run status — so it must come from a signed-in brigade user.
// This only checks that the caller holds *some* valid Station Manager token;
// it does NOT check they belong to the brigade that owns the target route —
// see requireRouteOwner below, applied per-handler once the route id is known.
async function requireAuth(c: Context, next: Next) {
  const authResult = await validateToken(c.req.raw, { allowStale: true });
  if (authResult.unavailable) {
    // Not a 401: the phone would tell the driver to sign in again mid-run.
    return c.json({ error: 'Sign-in service unavailable', message: authResult.error }, 503);
  }
  if (!authResult.authenticated) {
    return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);
  }
  c.set('authResult', authResult);
  await next();
}
broadcastRouter.use('/broadcast/*', requireAuth);

async function limitPerUser(c: Context, next: Next) {
  const authResult = c.get('authResult') as AuthResult;
  const body = await c.req.json().catch(() => null) as { status?: unknown; timestamp?: unknown } | null;
  const limit = body?.status === 'completed' || body?.status === 'aborted'
    ? FINAL_LIMIT
    : typeof body?.timestamp === 'number' && Date.now() - body.timestamp > REPLAY_AGE_MS
      ? REPLAY_LIMIT
      : USER_LIMIT;
  const retryAfterSeconds = consumeRateLimit(c, limit, authResult.userId);
  if (retryAfterSeconds !== null) return tooManyRequests(c, retryAfterSeconds);
  await next();
}
broadcastRouter.use('/broadcast/*', limitPerUser);

/**
 * Security fix (post-launch audit, 2026-09): requireAuth above only proves the
 * caller is SOME signed-in Station Manager user — any account, in any
 * organisation, anywhere in the StationKit suite, free to create. Nothing
 * previously checked that they belonged to the brigade running this specific
 * route, so any suite account could inject a false Santa position into, or
 * abort, a brigade it had no relationship to. Call this from each handler
 * once the target routeId is known, mirroring negotiate.ts's broadcaster/
 * editor checks (same permissions, same entitlement gate).
 */
async function requireRouteOwner(
  c: Context<{ Variables: { authResult: AuthResult } }>,
  routeId: string,
  permission: 'start_navigation' | 'manage_routes',
): Promise<{ brigadeId: string; route: Record<string, unknown> } | Response> {
  const authResult = c.get('authResult');
  const brigadeId = authResult.organizationId;
  if (!brigadeId) {
    return c.json({ error: 'Route not found' }, 404);
  }
  // Point-read the route in the caller's own brigade partition rather than a
  // cross-partition RowKey scan: checkBrigadeAccess below already requires the
  // route's brigade to equal authResult.organizationId, so a route in any
  // other partition would be rejected anyway — and this runs on every location
  // broadcast (12/min per navigator).
  const client = await getTableClient(ROUTES_TABLE);
  let route: Record<string, unknown>;
  try {
    route = await client.getEntity(brigadeId, routeId);
  } catch (err: unknown) {
    if ((err as { statusCode?: number } | undefined)?.statusCode === 404) {
      return c.json({ error: 'Route not found' }, 404);
    }
    throw err;
  }
  const permissionCheck = checkBrigadeAccess(authResult, brigadeId, permission);
  if (!permissionCheck.authorized) {
    return c.json({ error: 'Forbidden', message: permissionCheck.error || 'Insufficient permissions' }, 403);
  }
  if (!authResult.santaRunEnabled) {
    return c.json({ error: 'Payment required', message: 'Fire Santa Run is not enabled for your organisation' }, 402);
  }
  return { brigadeId, route };
}

/**
 * When the run ended, as sent by the phone (it may be retrying). Never later
 * than now, so a fast phone clock can't stretch the run.
 */
function endTime(timestamp: unknown): number {
  return typeof timestamp === 'number' && Number.isFinite(timestamp) ? Math.min(timestamp, Date.now()) : Date.now();
}

broadcastRouter.post('/broadcast', async (c) => {
  try {
    const body = await c.req.json() as Partial<LocationBroadcast>;

    if (!body.routeId) {
      return c.json({ error: 'Missing required field: routeId' }, 400);
    }

    if (!Array.isArray(body.location) || body.location.length !== 2) {
      return c.json({ error: 'Invalid location. Must be [longitude, latitude]' }, 400);
    }

    const [lng, lat] = body.location;
    if (typeof lng !== 'number' || typeof lat !== 'number' ||
        lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      return c.json({ error: 'Invalid coordinates. Longitude must be -180 to 180, latitude must be -90 to 90' }, 400);
    }

    if (!body.timestamp) {
      return c.json({ error: 'Missing required field: timestamp' }, 400);
    }

    const ownerCheck = await requireRouteOwner(c, body.routeId, 'start_navigation');
    if (ownerCheck instanceof Response) return ownerCheck;

    const isFinal = body.status === 'completed';
    if (isFinal && isFromEarlierRun(ownerCheck.route, endTime(body.timestamp))) {
      return c.json({ success: true, routeId: body.routeId, ignored: true }, 200);
    }

    const message: LocationBroadcast = {
      routeId: body.routeId,
      location: body.location,
      timestamp: body.timestamp,
      heading: body.heading,
      speed: body.speed,
      currentWaypointIndex: body.currentWaypointIndex,
      nextWaypointEta: body.nextWaypointEta,
      ...(isFinal ? { status: 'completed' as const } : {}),
    };

    // Fan out in-process to every viewer's WebSocket (no managed Web PubSub,
    // no per-message billing).
    hub.broadcastLocation(body.routeId, message);

    // Attribution trail for the broadcast-hijack fix above: nothing else in
    // this codebase records who actually moved Santa on a given route, so a
    // falsified run couldn't previously be told apart from a bug after the
    // fact. Application-log only (no Table Storage write) — this must never
    // slow down or fail a location update.
    const authResult = c.get('authResult');
    console.log(
      `[broadcast] route=${body.routeId} brigade=${ownerCheck.brigadeId} user=${authResult.userId}`,
    );

    if (isFinal) {
      hub.setRunStatus(body.routeId, {
        type: 'run-status',
        routeId: body.routeId,
        status: 'completed',
        timestamp: Date.now(),
      });
      // Viewers already know; a storage failure here returns a 500.
      await finishRun(ownerCheck.brigadeId, body.routeId, 'completed', endTime(body.timestamp));
      return c.json({ success: true, routeId: body.routeId, timestamp: body.timestamp }, 200);
    }

    // First broadcast of a run wakes the "notify me" subscribers. Deliberately
    // not awaited — pushes must never slow down or fail location updates. Skip
    // it if the run has been called away: nobody should be told "Santa's
    // starting" moments after an emergency abort.
    if (hub.getRunStatus(body.routeId) !== 'aborted') {
      void notifyRunStartOnce(body.routeId, APP_BASE_URL);
    }

    return c.json({ success: true, routeId: body.routeId, timestamp: body.timestamp }, 200);
  } catch (error: unknown) {
    console.error('Error broadcasting location:', error);
    recordBroadcastFailure('POST /broadcast');
    return c.json({ error: 'Failed to broadcast location', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/**
 * Editor presence (#151): relays "who is editing this route" heartbeats to
 * the edit_{routeId} group. Kept separate from the public tracking group so
 * editor identities never reach anonymous viewers.
 */
broadcastRouter.post('/broadcast/editor-presence', async (c) => {
  try {
    const body = await c.req.json() as {
      routeId?: string;
      userId?: string;
      userName?: string;
      action?: string;
    };

    if (!body.routeId || typeof body.routeId !== 'string') {
      return c.json({ error: 'Missing required field: routeId' }, 400);
    }
    if (!body.userId || typeof body.userId !== 'string') {
      return c.json({ error: 'Missing required field: userId' }, 400);
    }
    if (body.action !== 'editing' && body.action !== 'left') {
      return c.json({ error: 'Invalid action. Must be "editing" or "left"' }, 400);
    }

    const ownerCheck = await requireRouteOwner(c, body.routeId, 'manage_routes');
    if (ownerCheck instanceof Response) return ownerCheck;

    const message = {
      type: 'editor-presence',
      routeId: body.routeId,
      userId: body.userId,
      userName: String(body.userName || 'A brigade member').slice(0, 80),
      action: body.action,
    };

    // Relay to the private editors set only (never to public viewers).
    hub.broadcastEditorPresence(body.routeId, message);
    return c.json({ success: true }, 200);
  } catch (error: unknown) {
    console.error('Error broadcasting editor presence:', error);
    recordBroadcastFailure('POST /broadcast/editor-presence');
    return c.json({ error: 'Failed to broadcast editor presence', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/**
 * Run status (#blind-spots): the navigator sets the live run state — paused
 * (temporary hold), aborted (truck called away to a real emergency), completed,
 * or active (resume). Cached in the hub and fanned out to viewers so tracking
 * pages react instantly and new joiners see the current state immediately.
 */
const VALID_RUN_STATUSES = ['active', 'paused', 'aborted', 'completed'] as const;
type RunStatusValue = (typeof VALID_RUN_STATUSES)[number];

broadcastRouter.post('/broadcast/status', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({})) as {
      routeId?: string; status?: string; message?: string; timestamp?: number; endsAt?: string;
    };

    if (!body.routeId || typeof body.routeId !== 'string') {
      return c.json({ error: 'Missing required field: routeId' }, 400);
    }
    if (!body.status || !VALID_RUN_STATUSES.includes(body.status as RunStatusValue)) {
      return c.json({ error: `Invalid status. Must be one of: ${VALID_RUN_STATUSES.join(', ')}` }, 400);
    }

    const ownerCheck = await requireRouteOwner(c, body.routeId, 'start_navigation');
    if (ownerCheck instanceof Response) return ownerCheck;

    const endedAt = endTime(body.timestamp);
    const isFinal = body.status === 'completed' || body.status === 'aborted';
    if (isFinal && isFromEarlierRun(ownerCheck.route, endedAt)) {
      return c.json({ success: true, routeId: body.routeId, ignored: true }, 200);
    }

    // Only a live run can pause, resume, be ended or have its end moved. A
    // run the organiser has reset or already finished must not be revived.
    if (ownerCheck.route.status !== 'active') {
      return c.json({ error: 'Run not active', message: 'This run is not live, so its status can\'t change.' }, 409);
    }

    // "Stop in X hours" / "Extend" sets a new end, clamped to the run's midnight.
    let endsAt: string | undefined;
    if (body.endsAt !== undefined) {
      const result = await setRunEndsAt(ownerCheck.brigadeId, body.routeId, String(body.endsAt), Date.now());
      if (!result.ok) {
        const message = result.reason === 'past-cutoff'
          ? 'This run ends at midnight, so it can\'t run any later.'
          : result.reason === 'not-active'
            ? 'This run is not live, so its end can\'t change.'
            : 'The new end time must be in the future.';
        return c.json({ error: 'End not changed', reason: result.reason, message }, 409);
      }
      endsAt = result.endsAt;
    }

    // Captured before setRunStatus overwrites it, so a true "go live" (no
    // prior status on this route) can be told apart from a resume-from-pause.
    const previousStatus = hub.getRunStatus(body.routeId);

    const message = {
      type: 'run-status' as const,
      routeId: body.routeId,
      status: body.status as RunStatusValue,
      // Trim any operator note to a safe length before it reaches public viewers.
      message: body.message ? String(body.message).slice(0, 160) : undefined,
      endsAt,
      timestamp: Date.now(),
    };

    hub.setRunStatus(body.routeId, message);

    if (message.status === 'active' && previousStatus === undefined) {
      emitMetric('tracking_session_started', { routeId: body.routeId, brigadeId: ownerCheck.brigadeId });
    }

    if (message.status === 'completed' || message.status === 'aborted') {
      // Viewers already know; a storage failure returns a 500 and the phone retries.
      await finishRun(ownerCheck.brigadeId, body.routeId, message.status, endedAt);
    }

    return c.json({ success: true, routeId: body.routeId, status: message.status, endsAt }, 200);
  } catch (error: unknown) {
    console.error('Error broadcasting run status:', error);
    recordBroadcastFailure('POST /broadcast/status');
    return c.json({ error: 'Failed to broadcast run status', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/**
 * The navigator's path has changed (an unplanned reroute). Viewers are told to
 * re-read the stored route, which already holds the new path.
 */
broadcastRouter.post('/broadcast/route-update', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({})) as { routeId?: string; reason?: string; nextStop?: string };
    if (!body.routeId || typeof body.routeId !== 'string') {
      return c.json({ error: 'Missing required field: routeId' }, 400);
    }

    const ownerCheck = await requireRouteOwner(c, body.routeId, 'start_navigation');
    if (ownerCheck instanceof Response) return ownerCheck;

    hub.broadcastRouteUpdate(body.routeId, {
      type: 'route-update' as const,
      routeId: body.routeId,
      reason: body.reason ? String(body.reason).slice(0, 160) : 'unplanned',
      nextStop: body.nextStop ? String(body.nextStop).slice(0, 120) : undefined,
      timestamp: Date.now(),
    });

    return c.json({ success: true, routeId: body.routeId }, 200);
  } catch (error: unknown) {
    console.error('Error broadcasting route update:', error);
    recordBroadcastFailure('POST /broadcast/route-update');
    return c.json({ error: 'Failed to broadcast route update', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/**
 * Viewer count is now authoritative in the realtime hub (it knows exactly how
 * many sockets are connected per route) and pushed automatically on join/leave.
 * This endpoint is retained for backward compatibility and simply re-pushes the
 * live count; the client-provided value is ignored.
 */
broadcastRouter.post('/broadcast/viewer-count', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({})) as { routeId?: string };
    if (!body.routeId) {
      return c.json({ error: 'Missing required field: routeId' }, 400);
    }
    hub.pushViewerCount(body.routeId);
    return c.json({ success: true, routeId: body.routeId, count: hub.viewerCount(body.routeId) }, 200);
  } catch (error: unknown) {
    console.error('Error broadcasting viewer count:', error);
    return c.json({ error: 'Failed to broadcast viewer count', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});
