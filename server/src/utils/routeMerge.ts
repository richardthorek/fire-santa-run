function countCompleted(waypoints: unknown): number {
  return Array.isArray(waypoints) ? waypoints.filter((w) => w?.isCompleted).length : 0;
}

/**
 * Build the route a PUT should write, from the stored route and the request.
 *
 * Fields the client omits keep their stored values. Without this the route
 * would be rewritten from the request alone, and omitted fields would fall
 * back to ''/0, wiping (for example) the organiser's creator reference and
 * the route's geometry. Server-owned fields always come from storage, and
 * updatedAt is stamped by the server rather than trusted from the client.
 *
 * A finished run stays finished: a phone's delayed mid-run save ('active') is
 * accepted but can't reopen it. Starting again goes through a reset to
 * published or draft first.
 */
export function mergeRouteUpdate(
  stored: Record<string, unknown> | null,
  incoming: Record<string, unknown>,
  routeId: string,
  now: Date,
): Record<string, unknown> & { id: string; updatedAt: string } {
  const merged: Record<string, unknown> & { id: string; updatedAt: string } = {
    ...(stored ?? {}),
    ...incoming,
    id: routeId,
    updatedAt: now.toISOString(),
  };

  if (stored) {
    merged.createdAt = stored.createdAt;
    merged.createdBy = stored.createdBy;
    merged.viewCount = stored.viewCount;

    const isFinished = stored.status === 'completed' || stored.status === 'archived';
    if (isFinished && merged.status === 'active') {
      for (const field of ['status', 'startedAt', 'completedAt', 'actualDuration', 'endedEarly', 'archivedAt']) {
        merged[field] = stored[field];
      }
      if (countCompleted(stored.waypoints) > countCompleted(merged.waypoints)) merged.waypoints = stored.waypoints;
    }
  }
  // A live run's stop details belong to the table. The navigator saves a
  // snapshot of the whole route after each stop, so its stop notes, names and
  // addresses can be older than an edit made during the run. Only its progress
  // fields are taken from the request.
  if (
    stored?.status === 'active' &&
    merged.status === 'active' &&
    Array.isArray(stored.waypoints) &&
    Array.isArray(incoming.waypoints)
  ) {
    merged.waypoints = mergeLiveWaypoints(stored.waypoints, incoming.waypoints);
  }

  if (merged.status !== 'completed' && merged.status !== 'archived') merged.endedEarly = false;
  return merged;
}

/** Stop details from storage; progress (done, arrival times) from the request. */
function mergeLiveWaypoints(stored: unknown[], incoming: unknown[]): unknown[] {
  type Stop = Record<string, unknown>;
  const storedById = new Map(stored.map((wp) => [(wp as Stop)?.id, wp as Stop]));
  return incoming.map((entry) => {
    const wp = entry as Stop;
    const current = storedById.get(wp?.id);
    if (!current) return wp;
    const progress: Stop = {};
    for (const field of ['isCompleted', 'actualArrival', 'estimatedArrival']) {
      if (field in wp) progress[field] = wp[field];
    }
    return { ...current, ...progress };
  });
}
