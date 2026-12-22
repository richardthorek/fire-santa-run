/* eslint-disable @typescript-eslint/no-explicit-any */
import { Hono, type Context } from 'hono';
import { validateToken, checkBrigadeAccess } from '../utils/auth.js';
import { getTableClient, isDevMode } from '../utils/storage.js';
import { PUBLIC_ROUTE_STATUSES } from '../utils/routeVisibility.js';
import { guardTextContent } from '../utils/moderation.js';
import { emitMetric } from '../utils/telemetryMetrics.js';
import { fromChunkedProps, toChunkedProps } from '../utils/chunkedJson.js';
import { buildPlan, sendPlan, isPlausibleEmail, fetchRouteBaseMap, planInputFromRoute } from '../utils/runPlanService.js';
import { buildPosterPdf, buildQrPng, loadPosterLogo } from '../utils/posterPdf.js';
import { zonedDateTimeToEpoch } from '../utils/zonedTime.js';
import { canGoLiveOn } from '../utils/runStartDate.js';
import { formatClockWithZone, isKnownTimeZone, resolveRouteTimeZone, shortTimeZoneName, timeZoneForRouteStart } from '../utils/timeZone.js';
import { redactForPublic } from '../utils/routeRedaction.js';
import { mergeRouteUpdate } from '../utils/routeMerge.js';
import { consumeRateLimit, type RateLimitOptions } from '../utils/rateLimit.js';
import { findRouteEntityById, needsScan, rememberRouteLocation } from '../utils/publicRouteLookup.js';
import { hub } from '../realtime/hub.js';
import { paperFromQuery, pdfFilename } from '../utils/printTheme.js';

/**
 * Per-IP budget for anonymous lookups that miss the routeId cache and need a
 * cross-partition scan. A real viewer costs at most one scan per route per
 * server instance, so 20/min only bites on ID enumeration.
 */
const ANON_ROUTE_SCAN_LIMIT: RateLimitOptions = { name: 'route-lookup-scan', limit: 20, windowMs: 60_000 };

const ROUTES_TABLE = isDevMode ? 'devroutes' : 'routes';
const BRIGADES_TABLE = isDevMode ? 'devbrigades' : 'brigades';
const APP_BASE_URL = process.env.APP_BASE_URL || 'https://santa.stationkit.com.au';

function escapeODataValue(value: string): string {
  return value.replace(/'/g, "''");
}

/** A [lng, lat] pair of finite numbers, else undefined. */
function validLngLat(value: unknown): [number, number] | undefined {
  return Array.isArray(value) && value.length === 2 && value.every(n => typeof n === 'number' && Number.isFinite(n))
    ? [value[0], value[1]]
    : undefined;
}

function entityToRoute(entity: any) {
  return {
    id: entity.rowKey,
    brigadeId: entity.partitionKey,
    name: entity.name,
    description: entity.description,
    date: entity.date,
    startTime: entity.startTime,
    timeZone: entity.timeZone || undefined,
    endTime: entity.endTime,
    status: entity.status,
    waypoints: fromChunkedProps<any[]>(entity, 'waypoints') ?? [],
    geometry: fromChunkedProps(entity, 'geometry'),
    navigationSteps: fromChunkedProps(entity, 'navigationSteps'),
    publishedGeometry: fromChunkedProps(entity, 'publishedGeometry'),
    distance: entity.distance,
    estimatedDuration: entity.estimatedDuration,
    actualDuration: entity.actualDuration,
    createdAt: entity.createdAt,
    createdBy: entity.createdBy,
    publishedAt: entity.publishedAt,
    startedAt: entity.startedAt,
    completedAt: entity.completedAt,
    endedEarly: entity.endedEarly === true,
    shareableLink: entity.shareableLink,
    qrCodeUrl: entity.qrCodeUrl,
    viewCount: entity.viewCount || 0,
    archivedAt: entity.archivedAt || undefined,
    navigationSettings: entity.navigationSettings ? JSON.parse(entity.navigationSettings) : undefined,
    rerouteCount: entity.rerouteCount || 0,
    updatedAt: entity.updatedAt || undefined,
    lastEditedBy: entity.lastEditedBy ? JSON.parse(entity.lastEditedBy) : undefined,
    comments: entity.comments ? JSON.parse(entity.comments) : undefined,
  };
}

function routeToEntity(route: any) {
  return {
    partitionKey: route.brigadeId,
    rowKey: route.id,
    name: route.name,
    description: route.description || '',
    date: route.date,
    startTime: route.startTime,
    // A route saved without a zone takes its first stop's zone.
    timeZone: route.timeZone || timeZoneForRouteStart(route) || '',
    endTime: route.endTime || '',
    status: route.status,
    ...toChunkedProps('waypoints', route.waypoints || []),
    ...toChunkedProps('geometry', route.geometry),
    ...toChunkedProps('navigationSteps', route.navigationSteps),
    ...toChunkedProps('publishedGeometry', route.publishedGeometry),
    distance: route.distance || 0,
    estimatedDuration: route.estimatedDuration || 0,
    actualDuration: route.actualDuration || 0,
    createdAt: route.createdAt || new Date().toISOString(),
    createdBy: route.createdBy || '',
    publishedAt: route.publishedAt || '',
    startedAt: route.startedAt || '',
    completedAt: route.completedAt || '',
    endedEarly: route.endedEarly === true,
    shareableLink: route.shareableLink || '',
    qrCodeUrl: route.qrCodeUrl || '',
    viewCount: route.viewCount || 0,
    archivedAt: route.archivedAt || '',
    navigationSettings: route.navigationSettings ? JSON.stringify(route.navigationSettings) : '',
    rerouteCount: route.rerouteCount || 0,
    updatedAt: route.updatedAt || '',
    lastEditedBy: route.lastEditedBy ? JSON.stringify(route.lastEditedBy) : '',
    comments: route.comments ? JSON.stringify(route.comments) : '',
  };
}

export const routesRouter = new Hono();

// Payload bounds (Tier 1b hardening, post-launch audit 2026-09): POST/PUT
// previously accepted name/description/comments/waypoints with no length or
// shape checks at all, unlike broadcast.ts (lat/lng bounds) and push.ts
// (field length caps) elsewhere in this codebase. Mirrors those patterns.
const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_WAYPOINTS = 200;
const MAX_COMMENTS = 500;
const MAX_COMMENT_TEXT_LENGTH = 1000;
const MAX_USERNAME_LENGTH = 80;
/** Attempts at a PUT when someone else saves the same route in between. */
const MAX_SAVE_ATTEMPTS = 4;

const VALID_ROUTE_STATUSES = new Set(['draft', 'published', 'active', 'completed', 'archived']);

// Statuses a route may be deleted from, and be freely edited from — mirrors
// canDeleteRoute/canEditRoute in src/utils/routeHelpers.ts (client-side gate;
// this is the server-side enforcement of the same rule so the API can't be
// hit directly to delete/mutate a live or public run).
const DELETABLE_STATUSES = new Set(['draft', 'completed', 'archived']);


/** Today's date as `YYYY-MM-DD` in the given zone (en-CA formats that way natively). */
function todayInTimezone(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

/**
 * Whether a `route.date` string (`YYYY-MM-DD`) is strictly before today in the
 * route's own zone: the zone it stores, else its first stop's zone.
 */
function isDateBeforePublishToday(route: { date?: string; timeZone?: unknown; waypoints?: unknown }): boolean {
  if (!route.date) return false;
  return route.date < todayInTimezone(resolveRouteTimeZone(route));
}

/** Whether a route carries the planned driving path that Start Run needs. */
function hasPlannedPath(route: any): boolean {
  return !!route?.geometry && Array.isArray(route?.navigationSteps) && route.navigationSteps.length > 0;
}

/**
 * Core identity of a waypoint for the purposes of detecting a structural
 * edit (added/removed/reordered/moved/relabelled stop) vs. a progress update
 * (isCompleted/actualArrival/estimatedArrival) that the navigator writes via
 * the same PUT while a run is active.
 */
function waypointCoreEqual(a: any, b: any): boolean {
  const coordsA = Array.isArray(a?.coordinates) ? a.coordinates : [];
  const coordsB = Array.isArray(b?.coordinates) ? b.coordinates : [];
  return (
    a?.id === b?.id &&
    a?.order === b?.order &&
    coordsA[0] === coordsB[0] &&
    coordsA[1] === coordsB[1] &&
    (a?.address || '') === (b?.address || '') &&
    (a?.name || '') === (b?.name || '') &&
    (a?.notes || '') === (b?.notes || '')
  );
}

function waypointsStructurallyChanged(oldWaypoints: any[], newWaypoints: any[]): boolean {
  if (oldWaypoints.length !== newWaypoints.length) return true;
  return oldWaypoints.some((wp, i) => !waypointCoreEqual(wp, newWaypoints[i]));
}

/** Returns an error message, or null if the payload's bounds are acceptable. */
function validateRoutePayload(route: any): string | null {
  if (route.name !== undefined && (typeof route.name !== 'string' || route.name.length > MAX_NAME_LENGTH)) {
    return `name must be a string up to ${MAX_NAME_LENGTH} characters`;
  }
  if (route.description !== undefined && (typeof route.description !== 'string' || route.description.length > MAX_DESCRIPTION_LENGTH)) {
    return `description must be a string up to ${MAX_DESCRIPTION_LENGTH} characters`;
  }
  if (route.status !== undefined && !VALID_ROUTE_STATUSES.has(route.status)) {
    return `status must be one of: ${[...VALID_ROUTE_STATUSES].join(', ')}`;
  }
  if (route.timeZone !== undefined && route.timeZone !== '' && (typeof route.timeZone !== 'string' || !isKnownTimeZone(route.timeZone))) {
    return 'timeZone must be an IANA zone name such as Australia/Adelaide';
  }
  if (route.waypoints !== undefined) {
    if (!Array.isArray(route.waypoints) || route.waypoints.length > MAX_WAYPOINTS) {
      return `waypoints must be an array of at most ${MAX_WAYPOINTS} entries`;
    }
    for (const wp of route.waypoints) {
      const coords = wp?.coordinates;
      const [lng, lat] = Array.isArray(coords) ? coords : [undefined, undefined];
      if (typeof lng !== 'number' || typeof lat !== 'number' || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
        return 'each waypoint requires coordinates [longitude, latitude] within valid ranges';
      }
    }
  }
  if (route.comments !== undefined) {
    if (!Array.isArray(route.comments) || route.comments.length > MAX_COMMENTS) {
      return `comments must be an array of at most ${MAX_COMMENTS} entries`;
    }
    for (const comment of route.comments) {
      if (typeof comment?.text === 'string' && comment.text.length > MAX_COMMENT_TEXT_LENGTH) {
        return `each comment's text must be at most ${MAX_COMMENT_TEXT_LENGTH} characters`;
      }
      if (typeof comment?.userName === 'string' && comment.userName.length > MAX_USERNAME_LENGTH) {
        return `each comment's userName must be at most ${MAX_USERNAME_LENGTH} characters`;
      }
    }
  }
  return null;
}

/**
 * Content-safety gate for a route save. The **name** is checked on every save,
 * including drafts: it is the run's identity and gives the brigade immediate
 * feedback rather than a surprise block at publish time (route saves are
 * explicit button clicks, not autosave, so this is ~one text call per click).
 * The **description** is longer and changes more, so it is only checked once
 * the route is (being made) publicly visible. Returns a 422 JSON response to
 * send, or null to proceed.
 */
async function moderateRoute(
  c: Context,
  route: any,
  actorEmail: string,
): Promise<Response | null> {
  const isPublic = PUBLIC_ROUTE_STATUSES.has(route.status);
  const fields: ('name' | 'description')[] = isPublic ? ['name', 'description'] : ['name'];
  for (const field of fields) {
    const value = route[field];
    if (typeof value !== 'string' || !value.trim()) continue;
    const guard = await guardTextContent({
      subjectType: 'route',
      subjectId: route.id,
      brigadeId: route.brigadeId,
      field,
      value,
      actorEmail,
    });
    if (guard.blocked) {
      return c.json(
        { error: 'Content rejected', message: `${guard.reason} Edit the run ${field} and save again.` },
        422,
      );
    }
  }
  return null;
}

routesRouter.get('/', async (c) => {
  try {
    const brigadeId = c.req.query('brigadeId');
    if (!brigadeId) return c.json({ error: 'Missing required parameter: brigadeId' }, 400);
    const client = await getTableClient(ROUTES_TABLE);
    const entities = client.listEntities({ queryOptions: { filter: `PartitionKey eq '${escapeODataValue(brigadeId)}'` } });

    // Hardening fix (post-launch audit, 2026-09): this had no auth check at
    // all — anyone who could guess or look up a brigadeId got every one of
    // its routes, published or not, comments and real names included. A
    // member of this brigade (any role — this is a read, not a management
    // action) still sees everything, since they're the ones planning; anyone
    // else only sees what's already public, same bar as the single-route
    // lookup below.
    const authResult = await validateToken(c.req.raw);
    const isMember = authResult.authenticated && authResult.organizationId === brigadeId;

    const routes = [];
    for await (const entity of entities) {
      const route = entityToRoute(entity);
      if (isMember) routes.push(route);
      else if (PUBLIC_ROUTE_STATUSES.has(route.status)) routes.push(redactForPublic(route));
    }
    return c.json(routes);
  } catch (error) {
    console.error('Error fetching routes:', error);
    return c.json({ error: 'Failed to fetch routes', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

routesRouter.get('/:id', async (c) => {
  try {
    const brigadeId = c.req.query('brigadeId');
    const routeId = c.req.param('id');
    const client = await getTableClient(ROUTES_TABLE);

    // Brigade-scoped lookup: fast point read, then the same membership check
    // as the list above. Hardening fix (post-launch audit, 2026-09): despite
    // the "(members)" comment this used to carry no auth check whatsoever —
    // supplying any brigadeId returned that brigade's route regardless of
    // status, to anyone.
    if (brigadeId) {
      try {
        const entity = await client.getEntity(brigadeId, routeId);
        const route = entityToRoute(entity);
        rememberRouteLocation(routeId, brigadeId);
        const authResult = await validateToken(c.req.raw);
        const isMember = authResult.authenticated && authResult.organizationId === brigadeId;
        if (isMember) return c.json(route);
        if (PUBLIC_ROUTE_STATUSES.has(route.status)) return c.json(redactForPublic(route));
        return c.json({ error: 'Route not found' }, 404);
      } catch (error: unknown) {
        if ((error as { statusCode?: number }).statusCode === 404) return c.json({ error: 'Route not found' }, 404);
        throw error;
      }
    }

    // Anonymous lookup (public /track/:id): route IDs are globally unique.
    // The routeId -> brigadeId mapping is cached, so a known route is a point
    // read; only an uncached ID needs the cross-partition scan, and that
    // expensive path alone is rate limited per IP (viewers of a real route
    // hit the cache and are never limited, even many behind one shared IP).
    if (needsScan(routeId)) {
      const retryAfterSeconds = consumeRateLimit(c, ANON_ROUTE_SCAN_LIMIT);
      if (retryAfterSeconds !== null) {
        c.header('Retry-After', String(retryAfterSeconds));
        return c.json({ error: 'Too many requests — please slow down' }, 429);
      }
    }
    const entity = await findRouteEntityById(client, routeId);
    if (entity) {
      const route = entityToRoute(entity);
      if (PUBLIC_ROUTE_STATUSES.has(route.status)) return c.json(redactForPublic(route));
    }
    return c.json({ error: 'Route not found' }, 404);
  } catch (error) {
    console.error('Error fetching route:', error);
    return c.json({ error: 'Failed to fetch route', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

routesRouter.post('/', async (c) => {
  try {
    const authResult = await validateToken(c.req.raw);
    if (!authResult.authenticated) return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);
    const route = await c.req.json() as any;
    if (!route.id || !route.brigadeId) return c.json({ error: 'Missing required fields: id, brigadeId' }, 400);
    const validationError = validateRoutePayload(route);
    if (validationError) return c.json({ error: 'Invalid route payload', message: validationError }, 400);
    const permissionCheck = checkBrigadeAccess(authResult, route.brigadeId, 'manage_routes');
    if (!permissionCheck.authorized) return c.json({ error: 'Forbidden', message: permissionCheck.error || 'Insufficient permissions' }, 403);
    if (!authResult.santaRunEnabled) {
      return c.json({ error: 'Payment required', message: 'Fire Santa Run is not enabled for your organisation' }, 402);
    }
    if (route.status === 'published' && !hasPlannedPath(route)) {
      return c.json(
        { error: 'Route not planned', message: 'Plan the driving path before publishing — Start Run needs it.' },
        422,
      );
    }
    if (route.status === 'published' && isDateBeforePublishToday(route)) {
      return c.json(
        { error: 'Invalid publish date', message: 'This route\'s date is in the past — update the date before publishing.' },
        422,
      );
    }
    const blocked = await moderateRoute(c, route, authResult.email || authResult.userId || 'unknown');
    if (blocked) return blocked;
    const client = await getTableClient(ROUTES_TABLE);
    // Route ids double as the realtime/public key (hub rooms, /track/:id), so an
    // id already used by ANY brigade must be refused, not just one in this partition.
    const idTaken = client.listEntities({
      queryOptions: { filter: `RowKey eq '${escapeODataValue(route.id)}'` },
    });
    for await (const _existing of idTaken) {
      return c.json({ error: 'Route already exists' }, 409);
    }
    await client.createEntity(routeToEntity(route));
    // Clears any cached "not found" for this id on this instance.
    rememberRouteLocation(route.id, route.brigadeId);
    console.log(`Created route: ${route.id} for brigade: ${route.brigadeId} by user: ${authResult.userId}`);
    emitMetric('route_created', { routeId: route.id, brigadeId: route.brigadeId });
    return c.json(route, 201);
  } catch (error: unknown) {
    console.error('Error creating route:', error);
    if ((error as { statusCode?: number }).statusCode === 409) return c.json({ error: 'Route already exists' }, 409);
    return c.json({ error: 'Failed to create route', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/** Keep open tracking pages in step when a save, not the navigator, ends or restarts a run. */
function announceStatusChange(routeId: string, previousStatus: unknown, merged: Record<string, unknown>): void {
  const liveStatus = hub.getRunStatus(routeId);
  const liveIsOver = liveStatus === 'completed' || liveStatus === 'aborted';
  if (previousStatus === 'active' && merged.status === 'completed' && !liveIsOver) {
    hub.setRunStatus(routeId, {
      type: 'run-status', routeId, status: merged.endedEarly === true ? 'aborted' : 'completed', timestamp: Date.now(),
    });
  } else if (previousStatus !== 'active' && merged.status === 'active' && liveIsOver) {
    hub.setRunStatus(routeId, { type: 'run-status', routeId, status: 'active', timestamp: Date.now() });
  }
}

routesRouter.put('/:id', async (c) => {
  try {
    const authResult = await validateToken(c.req.raw);
    if (!authResult.authenticated) return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);
    const routeId = c.req.param('id');
    const route = await c.req.json() as any;
    if (!routeId || !route.brigadeId) return c.json({ error: 'Missing required fields: id, brigadeId' }, 400);
    const validationError = validateRoutePayload(route);
    if (validationError) return c.json({ error: 'Invalid route payload', message: validationError }, 400);
    const permissionCheck = checkBrigadeAccess(authResult, route.brigadeId, 'manage_routes');
    if (!permissionCheck.authorized) return c.json({ error: 'Forbidden', message: permissionCheck.error || 'Insufficient permissions' }, 403);
    if (!authResult.santaRunEnabled) {
      return c.json({ error: 'Payment required', message: 'Fire Santa Run is not enabled for your organisation' }, 402);
    }
    const client = await getTableClient(ROUTES_TABLE);

    for (let attempt = 1; ; attempt++) {
      // Look up the currently-stored route (if any) to enforce lifecycle rules
      // that depend on the *previous* state — a live/active run's waypoints
      // can't be restructured, and a route can't be newly published with a
      // date that's already passed. A route that doesn't exist yet skips
      // these checks. Any other read failure is an error: writing without the
      // stored route would skip them too.
      let existingRoute: ReturnType<typeof entityToRoute> | null = null;
      let etag: string | undefined;
      try {
        const existingEntity = await client.getEntity(route.brigadeId, routeId);
        existingRoute = entityToRoute(existingEntity);
        etag = existingEntity.etag;
      } catch (error: unknown) {
        if ((error as { statusCode?: number }).statusCode !== 404) throw error;
      }

      if (existingRoute?.status === 'active' && Array.isArray(route.waypoints)) {
        if (waypointsStructurallyChanged(existingRoute.waypoints, route.waypoints)) {
          return c.json(
            {
              error: 'Route is live',
              message: 'This run is currently active on the road — waypoints can\'t be changed while live. End the run first.',
            },
            409,
          );
        }
      }

      if (route.status === 'published' && existingRoute?.status !== 'published' && !hasPlannedPath(route)) {
        return c.json(
          { error: 'Route not planned', message: 'Plan the driving path before publishing — Start Run needs it.' },
          422,
        );
      }
      if (route.status === 'published' && existingRoute?.status !== 'published' && isDateBeforePublishToday(route)) {
        return c.json(
          { error: 'Invalid publish date', message: 'This route\'s date is in the past — update the date before publishing.' },
          422,
        );
      }

      // Only a planned run (draft or published) starts here. A finished run is
      // not revived by this check; mergeRouteUpdate keeps it finished.
      if (route.status === 'active' && (existingRoute?.status === 'published' || existingRoute?.status === 'draft')) {
        const goLiveDate = route.date ?? existingRoute?.date;
        const goLiveZone = resolveRouteTimeZone({
          timeZone: route.timeZone ?? existingRoute?.timeZone,
          waypoints: route.waypoints ?? existingRoute?.waypoints,
        } as never);
        if (!canGoLiveOn(goLiveDate, goLiveZone)) {
          return c.json(
            { error: 'Not today', message: 'A run can only go live on its own date. Check the date and time zone, or start it on the day.' },
            422,
          );
        }
      }

      if (attempt === 1) {
        const blocked = await moderateRoute(c, { ...route, id: routeId }, authResult.email || authResult.userId || 'unknown');
        if (blocked) return blocked;
      }
      // Omitted fields keep their stored values; see utils/routeMerge.ts.
      const merged = mergeRouteUpdate(existingRoute, route, routeId, new Date());
      try {
        await client.updateEntity(routeToEntity(merged), 'Merge', etag ? { etag } : undefined);
      } catch (error: unknown) {
        // 412: the route was saved since we read it. Read it again and re-check.
        if ((error as { statusCode?: number }).statusCode === 412 && attempt < MAX_SAVE_ATTEMPTS) continue;
        throw error;
      }
      announceStatusChange(routeId, existingRoute?.status, merged);
      console.log(`Updated route: ${routeId} for brigade: ${route.brigadeId} by user: ${authResult.userId}`);
      return c.json(merged);
    }
  } catch (error: unknown) {
    console.error('Error updating route:', error);
    if ((error as { statusCode?: number }).statusCode === 404) return c.json({ error: 'Route not found' }, 404);
    return c.json({ error: 'Failed to update route', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

routesRouter.delete('/:id', async (c) => {
  try {
    const authResult = await validateToken(c.req.raw);
    if (!authResult.authenticated) return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);
    const routeId = c.req.param('id');
    const brigadeId = c.req.query('brigadeId');
    if (!routeId || !brigadeId) return c.json({ error: 'Missing required parameters: id, brigadeId' }, 400);
    const permissionCheck = checkBrigadeAccess(authResult, brigadeId, 'manage_routes');
    if (!permissionCheck.authorized) return c.json({ error: 'Forbidden', message: permissionCheck.error || 'Insufficient permissions' }, 403);
    const client = await getTableClient(ROUTES_TABLE);

    try {
      const existingEntity = await client.getEntity(brigadeId, routeId);
      const existingRoute = entityToRoute(existingEntity);
      if (!DELETABLE_STATUSES.has(existingRoute.status)) {
        const message = existingRoute.status === 'active'
          ? 'This run is currently live — end it before deleting.'
          : 'This run is published and public — it can\'t be deleted while published.';
        return c.json({ error: 'Route cannot be deleted', message }, 409);
      }
    } catch (error: unknown) {
      if ((error as { statusCode?: number }).statusCode === 404) return c.json({ error: 'Route not found' }, 404);
      throw error;
    }

    await client.deleteEntity(brigadeId, routeId);
    console.log(`Deleted route: ${routeId} for brigade: ${brigadeId} by user: ${authResult.userId}`);
    return new Response(null, { status: 204 });
  } catch (error: unknown) {
    console.error('Error deleting route:', error);
    if ((error as { statusCode?: number }).statusCode === 404) return c.json({ error: 'Route not found' }, 404);
    return c.json({ error: 'Failed to delete route', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/**
 * Emails the run plan: to the signed-in organiser by default, or to another
 * address the organiser types in. Needs manage access to the run's brigade.
 */
routesRouter.post('/:id/run-plan-email', async (c) => {
  try {
    const authResult = await validateToken(c.req.raw);
    if (!authResult.authenticated) return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);

    const body = await c.req.json().catch(() => ({})) as { brigadeId?: string; to?: string };
    if (!body.brigadeId) return c.json({ error: 'Missing required field: brigadeId' }, 400);
    const permissionCheck = checkBrigadeAccess(authResult, body.brigadeId, 'manage_routes');
    if (!permissionCheck.authorized) return c.json({ error: 'Forbidden', message: permissionCheck.error || 'Insufficient permissions' }, 403);

    const to = (body.to ?? authResult.email ?? '').trim();
    if (!to) return c.json({ error: 'No email address', message: 'Your sign-in has no email address to send the plan to.' }, 400);
    if (!isPlausibleEmail(to)) return c.json({ error: 'Invalid email address', message: 'Enter a full email address, such as name@example.com.' }, 400);

    const client = await getTableClient(ROUTES_TABLE);
    const route = entityToRoute(await client.getEntity(body.brigadeId, c.req.param('id')));
    const brigadeEntity = await (await getTableClient(BRIGADES_TABLE)).getEntity(body.brigadeId, body.brigadeId).catch(() => null) as any;
    const plan = await buildPlan({ ...(route as any), brigadeName: brigadeEntity?.name || undefined });
    const result = await sendPlan(plan, to);
    if (!result.sent) return c.json({ error: 'Not sent', message: result.reason }, 502);
    return c.json({ sent: true, to }, 200);
  } catch (error: unknown) {
    console.error('Error sending run plan email:', error);
    return c.json({ error: 'Failed to send run plan email', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/** The printable "Santa is coming!" poster as a PDF, for the brigade to print. */
routesRouter.get('/:id/poster.pdf', async (c) => {
  try {
    const authResult = await validateToken(c.req.raw);
    if (!authResult.authenticated) return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);

    const brigadeId = c.req.query('brigadeId');
    if (!brigadeId) return c.json({ error: 'Missing required query: brigadeId' }, 400);
    const permissionCheck = checkBrigadeAccess(authResult, brigadeId, 'manage_routes');
    if (!permissionCheck.authorized) return c.json({ error: 'Forbidden', message: permissionCheck.error || 'Insufficient permissions' }, 403);

    const posterSize = paperFromQuery(c.req.query('size'));
    const client = await getTableClient(ROUTES_TABLE);
    const route = entityToRoute(await client.getEntity(brigadeId, c.req.param('id')));
    const brigadeEntity = await (await getTableClient(BRIGADES_TABLE)).getEntity(brigadeId, brigadeId).catch(() => null) as any;
    const zone = resolveRouteTimeZone(route);
    const start = zonedDateTimeToEpoch(route.date, route.startTime, zone);
    const dayLabel = Number.isNaN(start) ? route.date : new Date(start).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: zone });
    const timeLabel = Number.isNaN(start) ? route.startTime : formatClockWithZone(start, zone);
    const shareUrl = route.shareableLink || `${APP_BASE_URL}/track/${route.id}`;
    // The map page: stops, line and turn arrows over a plain base map. No map, no page.
    const planned = planInputFromRoute({ ...(route as any), waypoints: route.waypoints || [] });
    const map = await fetchRouteBaseMap(planned);
    const pdf = await buildPosterPdf({
      brigadeName: brigadeEntity?.name || 'Fire Brigade',
      brigadeLocation: brigadeEntity?.location || undefined,
      routeName: route.name || 'Santa run',
      dayLabel,
      timeLabel,
      zoneLabel: shortTimeZoneName(Number.isNaN(start) ? Date.now() : start, zone),
      shareUrl,
      timeZone: zone,
      themeColor: typeof brigadeEntity?.themeColor === 'string' ? brigadeEntity.themeColor : undefined,
      // Best effort: https or data: PNG/JPEG only, capped and time-limited; no logo on any failure.
      logo: await loadPosterLogo(brigadeEntity?.logo),
      stops: (route.waypoints || []).map((wp: any, index: number) => ({
        name: wp.name || `Stop ${index + 1}`,
        arrival: wp.estimatedArrival ? new Date(wp.estimatedArrival).getTime() : undefined,
        coordinates: validLngLat(planned.stops[index]?.coordinates),
      })),
      map,
      geometry: planned.geometry?.coordinates,
      steps: planned.steps,
    }, await buildQrPng(shareUrl), posterSize);
    const filename = pdfFilename(route.name, 'poster', posterSize);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error: unknown) {
    console.error('Error building poster PDF:', error);
    return c.json({ error: 'Failed to build poster PDF', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

/**
 * The printed run plan as a PDF: A3 portrait by default, `?size=A4` for the
 * same layout scaled to A4. The route page's print action and the dashboard's
 * download both use it.
 */
routesRouter.get('/:id/run-plan.pdf', async (c) => {
  try {
    const authResult = await validateToken(c.req.raw);
    if (!authResult.authenticated) return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);

    const brigadeId = c.req.query('brigadeId');
    if (!brigadeId) return c.json({ error: 'Missing required query: brigadeId' }, 400);
    const permissionCheck = checkBrigadeAccess(authResult, brigadeId, 'manage_routes');
    if (!permissionCheck.authorized) return c.json({ error: 'Forbidden', message: permissionCheck.error || 'Insufficient permissions' }, 403);

    const client = await getTableClient(ROUTES_TABLE);
    const route = entityToRoute(await client.getEntity(brigadeId, c.req.param('id')));
    const size = paperFromQuery(c.req.query('size'));
    const brigadeEntity = await (await getTableClient(BRIGADES_TABLE)).getEntity(brigadeId, brigadeId).catch(() => null) as any;
    const plan = await buildPlan({ ...(route as any), brigadeName: brigadeEntity?.name || undefined }, { size, email: false });
    const filename = pdfFilename(route.name, 'run-plan', size);
    return new Response(new Uint8Array(plan.pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error: unknown) {
    console.error('Error building run plan PDF:', error);
    return c.json({ error: 'Failed to build run plan PDF', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});
