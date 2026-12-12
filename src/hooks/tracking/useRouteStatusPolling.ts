import { useEffect } from 'react';
import { storageAdapter } from '../../storage';
import type { LocationBroadcast, Route } from '../../types';

interface UseRouteStatusPollingOptions {
  routeId: string;
  demo: boolean;
  countdownComplete: boolean;
  currentLocation: LocationBroadcast | null;
  route: Route | null;
  setRoute: (route: Route) => void;
}

export function useRouteStatusPolling({
  routeId,
  demo,
  countdownComplete,
  currentLocation,
  route,
  setRoute,
}: UseRouteStatusPollingOptions) {
  const routeStatus = route?.status;
  // While waiting for Santa to start broadcasting past the countdown, poll the
  // route's own status every minute — a brigade may mark it active/completed/
  // cancelled from the dashboard without ever opening a live connection here.
  useEffect(() => {
    if (demo || !countdownComplete || currentLocation || routeStatus === 'completed' || routeStatus === 'archived') return;
    let cancelled = false;
    const id = setInterval(() => {
      storageAdapter
        .getPublicRoute(routeId)
        .then((r) => {
          if (!cancelled && r) setRoute(r);
        })
        .catch(() => {
          /* best effort — keep showing the last known state */
        });
    }, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [demo, countdownComplete, currentLocation, routeId, routeStatus, setRoute]);
}
