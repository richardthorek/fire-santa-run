/**
 * When a live run ends. Every run ends at midnight in its own time zone, the
 * moment the next day ticks over, and the organiser can set an earlier end
 * (`endsAt`, from "Stop in X hours" or "Extend"). The server stores that end
 * on the route, so it survives a restart or the app scaling to zero. Nothing
 * here runs on a timer by itself: `endExpiredRuns` is called by the in-process
 * check and by the scheduled job (see routes/jobs.ts).
 */
import { getTableClient, isDevMode } from './storage.js';
import { fromChunkedProps } from './chunkedJson.js';
import { zonedDateTimeToEpoch } from './zonedTime.js';
import { resolveRouteTimeZone } from './timeZone.js';
import { finishRun } from './finishRun.js';
import { hub } from '../realtime/hub.js';

const ROUTES_TABLE = isDevMode ? 'devroutes' : 'routes';
const MAX_ATTEMPTS = 4;

/** Calendar date (YYYY-MM-DD) that `epochMs` falls on in `timeZone`. */
export function localDateOf(epochMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(epochMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The calendar day after `ymd` (YYYY-MM-DD). */
export function nextDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Midnight at the start of the day after the run started, in the run's zone. NaN if invalid. */
export function midnightCutoff(startedAtMs: number, timeZone: string): number {
  return zonedDateTimeToEpoch(nextDay(localDateOf(startedAtMs, timeZone)), '00:00', timeZone);
}

/**
 * When a run must end: the earlier of its stored `endsAt` and its midnight
 * cutoff. Null when the run has no start time (nothing to anchor midnight to).
 */
export function runDeadline(
  route: { startedAt?: unknown; endsAt?: unknown; timeZone?: unknown; waypoints?: unknown },
): number | null {
  if (typeof route.startedAt !== 'string' || !route.startedAt) return null;
  const startedAtMs = new Date(route.startedAt).getTime();
  if (Number.isNaN(startedAtMs)) return null;
  const timeZone = resolveRouteTimeZone({ timeZone: route.timeZone, waypoints: route.waypoints as never });
  const cutoff = midnightCutoff(startedAtMs, timeZone);
  if (Number.isNaN(cutoff)) return null;
  const endsAtMs = typeof route.endsAt === 'string' ? new Date(route.endsAt).getTime() : NaN;
  return Number.isNaN(endsAtMs) ? cutoff : Math.min(endsAtMs, cutoff);
}

export type SetEndsAtResult =
  | { ok: true; endsAt: string }
  | { ok: false; reason: 'not-active' | 'past-cutoff' | 'in-past' };

/**
 * Store a new end for a live run. Clamped to the run's midnight cutoff; a
 * request past it is refused rather than silently shortened, so the navigator
 * can say so. Uses the stored version so a concurrent save can't lose it.
 */
export async function setRunEndsAt(
  brigadeId: string,
  routeId: string,
  requestedEndsAt: string,
  now: number = Date.now(),
): Promise<SetEndsAtResult> {
  const requestedMs = new Date(requestedEndsAt).getTime();
  if (Number.isNaN(requestedMs) || requestedMs <= now) return { ok: false, reason: 'in-past' };

  const client = await getTableClient(ROUTES_TABLE);
  for (let attempt = 1; ; attempt++) {
    const entity = await client.getEntity(brigadeId, routeId);
    if (entity.status !== 'active') return { ok: false, reason: 'not-active' };
    const row = entity as unknown as Record<string, unknown>;
    const cutoff = runDeadline({ ...row, endsAt: undefined });
    if (cutoff === null) return { ok: false, reason: 'past-cutoff' };
    if (requestedMs > cutoff) return { ok: false, reason: 'past-cutoff' };

    const endsAt = new Date(requestedMs).toISOString();
    try {
      await client.updateEntity(
        { partitionKey: brigadeId, rowKey: routeId, endsAt, updatedAt: new Date(now).toISOString() },
        'Merge',
        { etag: entity.etag },
      );
      return { ok: true, endsAt };
    } catch (err: unknown) {
      if ((err as { statusCode?: number }).statusCode !== 412 || attempt >= MAX_ATTEMPTS) throw err;
    }
  }
}

/**
 * End every active run whose deadline has passed. Idempotent: finishRun only
 * changes a run still stored as active. Returns how many runs were ended.
 */
export async function endExpiredRuns(now: number = Date.now()): Promise<number> {
  const client = await getTableClient(ROUTES_TABLE);
  const entities = client.listEntities({ queryOptions: { filter: "status eq 'active'" } });
  let ended = 0;
  for await (const entity of entities) {
    const row = entity as unknown as Record<string, unknown>;
    const route = {
      startedAt: row.startedAt,
      endsAt: row.endsAt,
      timeZone: row.timeZone,
      waypoints: fromChunkedProps(row, 'waypoints'),
    };
    const deadline = runDeadline(route);
    if (deadline === null || now < deadline) continue;

    const brigadeId = String(row.partitionKey);
    const routeId = String(row.rowKey);
    const wrote = await finishRun(brigadeId, routeId, 'completed', deadline);
    if (wrote) {
      hub.setRunStatus(routeId, {
        type: 'run-status',
        routeId,
        status: 'completed',
        timestamp: now,
      });
      ended++;
    }
  }
  return ended;
}
