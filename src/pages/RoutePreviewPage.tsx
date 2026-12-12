import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRoutes } from '../hooks';
import { TrackingView } from './TrackingView';
import type { Route } from '../types';

interface RoutePreviewPageProps {
  routeId: string;
}

/**
 * Signed-in preview of a route's public tracking page. It renders the
 * organiser's own route, so drafts can be checked before they are published.
 * The public /track/:id page only serves published routes, so nothing here is
 * visible to anyone else.
 */
export function RoutePreviewPage({ routeId }: RoutePreviewPageProps) {
  const { getRoute } = useRoutes();
  const [route, setRoute] = useState<Route | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    let cancelled = false;
    getRoute(routeId)
      .then((loaded) => {
        if (cancelled) return;
        if (loaded) {
          setRoute(loaded);
          setStatus('ready');
        } else {
          setStatus('missing');
        }
      })
      .catch((err) => {
        console.error('Failed to load route for preview:', err);
        if (!cancelled) setStatus('missing');
      });
    return () => {
      cancelled = true;
    };
  }, [routeId, getRoute]);

  if (status === 'loading') {
    return <div style={{ padding: '2rem', textAlign: 'center' }}>Loading preview…</div>;
  }

  if (status === 'missing' || !route) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center' }}>
        <p>Route not found.</p>
        <Link to="/dashboard">Back to dashboard</Link>
      </div>
    );
  }

  return (
    <>
      <Link
        to={`/routes/${routeId}`}
        style={{
          position: 'fixed',
          top: '1rem',
          left: '1rem',
          zIndex: 10000,
          padding: '0.5rem 0.9rem',
          background: 'white',
          borderRadius: '999px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
          color: 'var(--neutral-900)',
          fontWeight: 600,
          textDecoration: 'none',
          fontSize: '0.875rem',
        }}
      >
        ← Back to route
      </Link>
      <TrackingView routeId={routeId} previewRoute={route} key={routeId} />
    </>
  );
}
