import { useEffect, useState } from 'react';
import { storageAdapter } from '../../storage';
import type { Route } from '../../types';
import { DEMO_ROUTE } from '../../utils/demoRoute';

/**
 * Route data for the public tracker. Demo mode uses the baked-in sample route,
 * seeded synchronously so there is no loading flash and no backend round-trip.
 * Otherwise the route comes from the public, unauthenticated lookup. The page is
 * mounted with key={routeId} and `demo` is fixed per mount, so nothing resets.
 */
export function useRouteData(routeId: string, demo: boolean) {
  const [route, setRoute] = useState<Route | null>(() => (demo ? DEMO_ROUTE : null));
  const [loading, setLoading] = useState(!demo);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo) return;
    storageAdapter
      .getPublicRoute(routeId)
      .then((r) => {
        if (r) {
          setRoute(r);
          setError(null);
        } else {
          setError('Route not found');
        }
      })
      .catch((err) => {
        console.error('Failed to fetch route:', err);
        setError('Failed to load route');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [routeId, demo]);

  return { route, setRoute, loading, error };
}
