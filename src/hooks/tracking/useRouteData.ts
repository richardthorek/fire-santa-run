import { useEffect, useState } from 'react';
import { storageAdapter } from '../../storage';
import type { Route } from '../../types';
import { createDemoRoute } from '../../utils/demoRoute';

/**
 * Route data for the public tracker. Demo mode uses the baked-in sample route,
 * seeded synchronously so there is no loading flash and no backend round-trip.
 * Otherwise the route comes from the public, unauthenticated lookup. The page is
 * mounted with key={routeId} and `demo` is fixed per mount, so nothing resets.
 */
export function useRouteData(routeId: string, demo: boolean, previewRoute?: Route) {
  const [route, setRoute] = useState<Route | null>(() => (
    previewRoute ?? (demo ? createDemoRoute() : null)
  ));
  const [loading, setLoading] = useState(!demo && !previewRoute);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Preview renders the organiser's own (possibly draft) route, so it must
    // not hit the public lookup, which only returns published routes.
    if (demo || previewRoute) return;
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
  }, [routeId, demo, previewRoute]);

  return { route, setRoute, loading, error };
}
