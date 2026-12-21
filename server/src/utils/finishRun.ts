import { getTableClient, isDevMode } from './storage.js';

const ROUTES_TABLE = isDevMode ? 'devroutes' : 'routes';
const MAX_ATTEMPTS = 4;

export type FinishOutcome = 'completed' | 'aborted';

function startedAtMs(entity: Record<string, unknown>): number | null {
  if (typeof entity.startedAt !== 'string' || !entity.startedAt) return null;
  const ms = new Date(entity.startedAt).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Whether a finish message was sent before the current run started. A phone
 * can replay a queued message hours later, after the organiser has reset and
 * restarted the run; that message must not end the new run.
 */
export function isFromEarlierRun(entity: Record<string, unknown>, finishedAtMs: number): boolean {
  const started = startedAtMs(entity);
  return started !== null && finishedAtMs < started;
}

/**
 * Store the end of a live run. The navigator's own save can be lost (no
 * signal, app closed), so the server records the finish itself when it is told
 * the run is over. Only a run stored as 'active' changes, so repeats are
 * harmless. Returns whether it wrote anything; throws on a storage failure so
 * the caller can report an error and the phone tries again.
 */
export async function finishRun(
  brigadeId: string,
  routeId: string,
  outcome: FinishOutcome,
  finishedAtMs: number,
): Promise<boolean> {
  const client = await getTableClient(ROUTES_TABLE);

  for (let attempt = 1; ; attempt++) {
    const entity = await client.getEntity(brigadeId, routeId);
    if (entity.status !== 'active' || isFromEarlierRun(entity, finishedAtMs)) return false;

    const started = startedAtMs(entity);
    try {
      await client.updateEntity(
        {
          partitionKey: brigadeId,
          rowKey: routeId,
          status: 'completed',
          completedAt: new Date(finishedAtMs).toISOString(),
          actualDuration: started === null ? 0 : Math.floor((finishedAtMs - started) / 1000),
          endedEarly: outcome === 'aborted',
          updatedAt: new Date().toISOString(),
        },
        'Merge',
        { etag: entity.etag },
      );
      return true;
    } catch (err: unknown) {
      // 412: someone else saved the route since we read it. Read again.
      if ((err as { statusCode?: number }).statusCode !== 412 || attempt >= MAX_ATTEMPTS) throw err;
    }
  }
}
