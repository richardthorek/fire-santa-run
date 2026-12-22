/**
 * useLocationBroadcast hook
 * Broadcasts GPS location updates from the navigator device
 * Throttles updates to 5 second intervals
 *
 * When the device is offline, broadcast attempts are still made so the
 * service worker BackgroundSync plugin can queue and replay them once
 * the connection is restored.
 *
 * Broadcast health: sendLocation/sendRunStatus report success/failure (see
 * useWebPubSub's BroadcastSendResult) rather than only logging, so this hook
 * can surface `broadcastHealth` for UI (BroadcastHealthBanner) instead of
 * failing silently. A 401/403 attempts one silent session restore (suite SSO
 * cookie, or the stored token re-validated) and retries once before giving
 * up as 'auth-expired'.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebPubSub, type BroadcastSendResult } from './useWebPubSub';
import { useNetworkStatus } from './useNetworkStatus';
import { refreshSession, restoreSession } from '../auth/suiteAuth';
import type { RouteProgress, LocationBroadcast, RunStatus } from '../types';
import type { GeolocationCoordinates } from './useGeolocation';

interface UseLocationBroadcastOptions {
  routeId: string;
  position: GeolocationCoordinates | null;
  routeProgress: RouteProgress;
  isNavigating: boolean;
  nextWaypointEta?: string;
}

const BROADCAST_INTERVAL_MS = 5000; // 5 seconds
/** Consecutive failures (after any auth-expired retry) before health drops from 'degraded' to 'failing'. */
const FAILING_THRESHOLD = 2;

/** Waits between attempts to deliver the end of a run, about ten minutes in all. */
const FINAL_STATUS_RETRY_MS = [2_000, 5_000, 10_000, 20_000, 30_000, ...Array<number>(9).fill(60_000)];
/**
 * The latest status send per route. Retries outlive the navigator screen, so
 * this is module-level: a newer status, or a navigator reopened on the same
 * run, stops an older send from being repeated.
 */
const latestStatusSend = new Map<string, symbol>();

export type BroadcastHealth = 'ok' | 'degraded' | 'failing' | 'auth-expired';

export function useLocationBroadcast({
  routeId,
  position,
  routeProgress,
  isNavigating,
  nextWaypointEta,
}: UseLocationBroadcastOptions) {
  const lastBroadcastTimeRef = useRef(0);
  const lastPositionRef = useRef<[number, number] | null>(null);
  const consecutiveFailuresRef = useRef(0);
  // Only attempt one silent session restore per auth-expired episode — reset
  // once a send succeeds again.
  const authRestoreAttemptedRef = useRef(false);

  const [broadcastHealth, setBroadcastHealth] = useState<BroadcastHealth>('ok');
  const [lastSuccessfulBroadcastAt, setLastSuccessfulBroadcastAt] = useState<number | null>(null);

  const { sendLocation: sendLocationRaw, sendRunStatus: sendRunStatusRaw, sendRouteUpdate, isConnected, viewerCount, viewerPins } = useWebPubSub({
    routeId,
    role: 'broadcaster',
  });

  const { isOnline } = useNetworkStatus();

  /**
   * Records a send outcome, updating broadcastHealth. On a 401/403 it tries
   * one silent session restore and reports whether the caller should retry
   * the send with a (possibly) fresh token.
   */
  const recordSendResult = useCallback(async (result: BroadcastSendResult): Promise<'ok' | 'retry' | 'gave-up'> => {
    if (result.ok) {
      consecutiveFailuresRef.current = 0;
      authRestoreAttemptedRef.current = false;
      setBroadcastHealth('ok');
      setLastSuccessfulBroadcastAt(Date.now());
      return 'ok';
    }

    if (result.status === 401 || result.status === 403) {
      if (authRestoreAttemptedRef.current) {
        setBroadcastHealth('auth-expired');
        return 'gave-up';
      }
      authRestoreAttemptedRef.current = true;
      try {
        // A cheap token refresh first (no cookie/session lookup) — falls back
        // to the fuller silent SSO/token restore if the token itself is
        // beyond refreshing (expired past its max age, or the user is gone).
        const refreshed = await refreshSession();
        if (refreshed) {
          return 'retry';
        }
        const session = await restoreSession();
        if (session) {
          return 'retry';
        }
      } catch {
        // Restore itself failed (offline, service down) — fall through to auth-expired.
      }
      setBroadcastHealth('auth-expired');
      return 'gave-up';
    }

    consecutiveFailuresRef.current += 1;
    setBroadcastHealth(consecutiveFailuresRef.current >= FAILING_THRESHOLD ? 'failing' : 'degraded');
    return 'gave-up';
  }, []);

  /** Sends a location broadcast, retrying once after a successful silent auth restore. */
  const sendLocation = useCallback(async (broadcast: LocationBroadcast) => {
    const result = await sendLocationRaw(broadcast);
    const outcome = await recordSendResult(result);
    if (outcome === 'retry') {
      const retryResult = await sendLocationRaw(broadcast);
      await recordSendResult(retryResult);
    }
  }, [sendLocationRaw, recordSendResult]);

  useEffect(() => {
    latestStatusSend.delete(routeId);
  }, [routeId]);

  /**
   * Sends a run-status update, retrying once after a successful silent auth
   * restore. The end of a run ('completed'/'aborted') is what takes it off the
   * live map, so that one keeps trying through lost signal and server errors.
   */
  const sendRunStatus = useCallback(async (status: RunStatus, message?: string, endsAt?: string) => {
    const sendId = Symbol(status);
    latestStatusSend.set(routeId, sendId);
    const isFinal = status === 'completed' || status === 'aborted';
    const endedAt = Date.now();
    const send = () => {
      if (endsAt !== undefined) return sendRunStatusRaw(status, message, isFinal ? endedAt : undefined, endsAt);
      return isFinal ? sendRunStatusRaw(status, message, endedAt) : sendRunStatusRaw(status, message);
    };

    for (let attempt = 0; ; attempt++) {
      let result = await send();
      if (await recordSendResult(result) === 'retry') {
        result = await send();
        await recordSendResult(result);
      }
      const canRetry = !result.ok && (result.status === undefined || result.status === 429 || result.status >= 500);
      if (!isFinal || !canRetry || attempt >= FINAL_STATUS_RETRY_MS.length) return;
      await new Promise(resolve => setTimeout(resolve, FINAL_STATUS_RETRY_MS[attempt]));
      if (latestStatusSend.get(routeId) !== sendId) return;
    }
  }, [routeId, sendRunStatusRaw, recordSendResult]);

  useEffect(() => {
    // Always require an active navigation session and a known position.
    // We intentionally do NOT gate on `isConnected` here: in production
    // mode the broadcast is a plain HTTP POST to /api/broadcast, so the
    // service worker can queue it via BackgroundSync when the device is
    // offline and replay it once connectivity is restored. In dev mode
    // `sendLocation` checks for BroadcastChannel availability internally
    // and is a no-op if the channel has not been opened yet.
    if (!isNavigating || !position) {
      return;
    }

    // Throttle broadcasts to 5 second intervals
    const now = Date.now();
    if (now - lastBroadcastTimeRef.current < BROADCAST_INTERVAL_MS) {
      return;
    }

    lastBroadcastTimeRef.current = now;
    lastPositionRef.current = position.coordinates;

    // Prepare location broadcast message
    const broadcast: LocationBroadcast = {
      routeId,
      location: position.coordinates,
      timestamp: position.timestamp,
      heading: position.heading ?? undefined,
      speed: position.speed ?? undefined,
      currentWaypointIndex: routeProgress.currentWaypointIndex,
      nextWaypointEta,
    };

    // Send location update (service worker queues when offline in production)
    sendLocation(broadcast);
  }, [isNavigating, position, routeId, routeProgress, nextWaypointEta, sendLocation]);

  /**
   * Send a final "run completed" message so viewers' tracking pages flip to
   * the thank-you state live, without waiting for a refresh.
   */
  const broadcastRunCompleted = useCallback(() => {
    // The status is retried and needs no position; the location message can be
    // queued by the service worker. Either one ends the run on the server.
    void sendRunStatus('completed');
    const location = lastPositionRef.current;
    if (!location) return;
    sendLocation({
      routeId,
      location,
      timestamp: Date.now(),
      status: 'completed',
    });
  }, [routeId, sendLocation, sendRunStatus]);

  /**
   * Push a live run status to viewers — pause (temporary hold), abort (called
   * away to a real emergency), or resume (active). Completion has its own
   * {@link broadcastRunCompleted} path that also carries the final position.
   */
  const broadcastRunStatus = useCallback(
    (status: RunStatus, message?: string, endsAt?: string) => sendRunStatus(status, message, endsAt),
    [sendRunStatus],
  );

  return {
    isConnected,
    isOnline,
    /** Live count of public viewers watching this run (pushed from the server). */
    viewerCount,
    /** Coarsened, aggregated waiting-spot pins from opt-in viewers. */
    viewerPins,
    broadcastRunCompleted,
    broadcastRunStatus,
    /** Tells viewers the path changed after an unplanned reroute. */
    sendRouteUpdate,
    /** 'ok' | 'degraded' | 'failing' | 'auth-expired' — see BroadcastHealthBanner. */
    broadcastHealth,
    /** Epoch ms of the last broadcast that succeeded, or null if none yet this session. */
    lastSuccessfulBroadcastAt,
  };
}
