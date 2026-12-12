/**
 * Resolve a route by its ID alone (no brigadeId) for the anonymous surfaces:
 * GET /api/routes/:id (the public /track/:id page and its 60s status poll)
 * and POST /api/viewer-pins.
 *
 * Route IDs are globally unique but the table is partitioned by brigadeId, so
 * the only way to find a route from its ID is a cross-partition RowKey scan.
 * That scan used to run on every anonymous request. Here the routeId ->
 * brigadeId mapping (which never changes for a given route) is cached, so a
 * route is scanned for once per process and every later lookup is a point
 * read that always returns the current status. Misses are cached briefly so a
 * repeated unknown ID does not scan again either.
 *
 * Callers decide whether a scan is allowed (see `needsScan`) so the per-IP
 * rate limit applies only to the expensive path, never to viewers of a real
 * route whose location is already cached.
 */
import type { TableClient } from '@azure/data-tables';

/** Known route -> owning brigade. Never stale: a route never changes partition. */
const locations = new Map<string, string>();
/** Route IDs a scan found nothing for -> expiry timestamp. */
const misses = new Map<string, number>();

/** Bound both caches so rotating IDs cannot grow memory without limit. */
const MAX_LOCATIONS = 20_000;
const MAX_MISSES = 10_000;
/** Short, so a route created after a miss becomes reachable within a minute. */
const MISS_TTL_MS = 60_000;

function escapeODataValue(value: string): string {
  return value.replace(/'/g, "''");
}

function rememberLocation(routeId: string, brigadeId: string): void {
  if (!locations.has(routeId) && locations.size >= MAX_LOCATIONS) {
    // Drop the oldest entry (Map preserves insertion order).
    const oldest = locations.keys().next().value;
    if (oldest !== undefined) locations.delete(oldest);
  }
  locations.set(routeId, brigadeId);
  misses.delete(routeId);
}

function rememberMiss(routeId: string, now: number): void {
  if (!misses.has(routeId) && misses.size >= MAX_MISSES) {
    for (const [id, expires] of misses) if (expires <= now) misses.delete(id);
    if (misses.size >= MAX_MISSES) {
      const oldest = misses.keys().next().value;
      if (oldest !== undefined) misses.delete(oldest);
    }
  }
  misses.set(routeId, now + MISS_TTL_MS);
}

function isCachedMiss(routeId: string, now: number): boolean {
  const expires = misses.get(routeId);
  if (expires === undefined) return false;
  if (expires > now) return true;
  misses.delete(routeId);
  return false;
}

/** Whether resolving this ID would need a cross-partition scan (nothing cached). */
export function needsScan(routeId: string, now: number = Date.now()): boolean {
  return !locations.has(routeId) && !isCachedMiss(routeId, now);
}

/** Record a location learnt elsewhere (e.g. a brigade-scoped point read). */
export function rememberRouteLocation(routeId: string, brigadeId: string): void {
  rememberLocation(routeId, brigadeId);
}

/**
 * Fetch the stored entity for a route ID, or null if it does not exist.
 * Uses the cached brigadeId for a point read when known; otherwise scans once
 * and caches the result (hit or miss).
 */
export async function findRouteEntityById(client: TableClient, routeId: string): Promise<any | null> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const now = Date.now();
  const brigadeId = locations.get(routeId);
  if (brigadeId !== undefined) {
    try {
      return await client.getEntity(brigadeId, routeId);
    } catch (error: unknown) {
      if ((error as { statusCode?: number }).statusCode !== 404) throw error;
      // Deleted since we cached it.
      locations.delete(routeId);
      rememberMiss(routeId, now);
      return null;
    }
  }
  if (isCachedMiss(routeId, now)) return null;

  const entities = client.listEntities({
    queryOptions: { filter: `RowKey eq '${escapeODataValue(routeId)}'` },
  });
  for await (const entity of entities) {
    if (typeof entity.partitionKey === 'string') rememberLocation(routeId, entity.partitionKey);
    return entity;
  }
  rememberMiss(routeId, now);
  return null;
}

/** Test hook: clear both caches. */
export function resetRouteLookupCache(): void {
  locations.clear();
  misses.clear();
}
