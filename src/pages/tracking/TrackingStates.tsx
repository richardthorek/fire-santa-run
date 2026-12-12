import { Link } from 'react-router-dom';
import { SEO } from '../../components';

/** Shown while the route is being fetched. */
export function TrackingLoadingScreen() {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh',
        backgroundColor: 'var(--bg-primary, var(--paper))',
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '64px', marginBottom: '1rem' }}>🎅</div>
        <p style={{ fontSize: '1.25rem', color: 'var(--text-secondary, #616161)' }}>Loading Santa's route...</p>
      </div>
    </div>
  );
}

/** Shown when the route can't be loaded or is not published. */
export function TrackingNotFoundScreen() {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: '100vh',
        padding: '2rem',
        backgroundColor: 'var(--bg-primary, var(--paper))',
        textAlign: 'center',
      }}
    >
      <SEO title="Santa run not found" />
      <div style={{ fontSize: '64px', marginBottom: '1rem' }}>🎅</div>
      <h1 style={{ color: 'var(--santa-red-text, var(--fire-red))', marginBottom: '0.75rem' }}>
        We couldn&apos;t find that Santa run
      </h1>
      <p style={{ color: 'var(--text-secondary, var(--neutral-700))', maxWidth: '420px', lineHeight: 1.6 }}>
        The link may be out of date, or the run hasn&apos;t been published yet.
        Check with your local brigade, or find them below to see their latest runs.
      </p>
      <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
        <Link
          to="/brigades"
          style={{
            padding: '0.75rem 1.5rem',
            background: 'var(--santa-red)',
            color: 'white',
            textDecoration: 'none',
            borderRadius: 'var(--border-radius-sm)',
            fontWeight: 600,
          }}
        >
          🚒 Find your brigade
        </Link>
        <Link
          to="/"
          style={{
            padding: '0.75rem 1.5rem',
            background: 'var(--surface-raised)',
            color: 'var(--santa-red-text, var(--fire-red))',
            textDecoration: 'none',
            borderRadius: 'var(--border-radius-sm)',
            fontWeight: 600,
            border: '2px solid var(--fire-red)',
          }}
        >
          Go home
        </Link>
      </div>
    </div>
  );
}
