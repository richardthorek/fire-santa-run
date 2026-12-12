import type { Route } from '../../types';
import { formatRouteStartDateTime } from '../../utils/countdown';

interface TrackingHeaderProps {
  route: Route;
  demo: boolean;
  effectiveViewerCount: number | null;
  effectiveConnected: boolean;
  isConnecting: boolean;
  runTimeZone: string;
  onShare: () => void;
}

/** Festive top bar: run name, start time, live viewer count, share and live dot. */
export function TrackingHeader({
  route,
  demo,
  effectiveViewerCount,
  effectiveConnected,
  isConnecting,
  runTimeZone,
  onShare,
}: TrackingHeaderProps) {
  // Same rule as the LIVE badge: the run is only "live" once it is active.
  // Before that the feed may well be connected, but nothing is being tracked.
  const runActive = route.status === 'active';
  const connectionLabel = effectiveConnected
    ? 'Connected - Live Tracking Active'
    : isConnecting
      ? 'Connecting...'
      : 'Disconnected';
  return (
    <div
      className="santa-header"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        background: 'var(--santa-red)',
        color: 'var(--candy-white)',
        fontFamily: 'var(--font-fun)',
        padding: 'calc(clamp(0.75rem, 2.5vw, 1.25rem) + env(safe-area-inset-top, 0px)) clamp(1rem, 3vw, 1.5rem) clamp(0.75rem, 2.5vw, 1.25rem)',
        borderRadius: '0 0 25px 25px',
        boxShadow: 'var(--ui-shadow)',
        borderBottom: '4px solid var(--summer-gold)', // summer-gold accent
        zIndex: 1000,
      }}
    >
      <div style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.5rem 1rem',
        maxWidth: '1200px',
        margin: '0 auto',
      }}>
        <div style={{ fontSize: 'clamp(32px, 6vw, 48px)', lineHeight: 1 }}>🎅</div>
        <div style={{ flex: 1, minWidth: '55%' }}>
          <h1
            style={{
              margin: 0,
              fontSize: 'clamp(1.15rem, 4vw, 1.75rem)',
              fontWeight: 'normal',
              color: 'var(--candy-white)',
              textShadow: '0 2px 4px rgba(0, 0, 0, 0.2)',
              lineHeight: 1.15,
            }}
          >
            {route.name}
          </h1>
          <p style={{
            margin: '0.25rem 0 0',
            fontSize: 'clamp(0.8125rem, 2vw, 1rem)',
            opacity: 0.95,
            fontFamily: 'var(--font-body)',
          }}>
            📅 {formatRouteStartDateTime(route.date, route.startTime, runTimeZone)}
          </p>
        </div>
        {demo && (
          <span
            style={{
              padding: '0.25rem 0.6rem',
              backgroundColor: 'var(--summer-gold)',
              color: 'var(--summer-gold-ink)',
              borderRadius: '999px',
              fontSize: '0.75rem',
              fontWeight: 800,
              fontFamily: 'var(--font-body)',
              letterSpacing: '0.05em',
            }}
          >
            DEMO
          </span>
        )}
        {/* Live badge: only once the run is actually active. Before that,
            people may be watching, but Santa has not left yet. */}
        {route.status === 'active' && effectiveViewerCount !== null && effectiveViewerCount > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.5rem 1rem',
              backgroundColor: 'rgba(255, 255, 255, 0.15)',
              borderRadius: 'var(--border-radius-sm)',
              backdropFilter: 'blur(10px)',
              border: '1px solid rgba(255, 255, 255, 0.3)',
              fontFamily: 'var(--font-body)',
              fontSize: '0.875rem',
              fontWeight: 600,
              whiteSpace: 'nowrap',
            }}
            title={`${effectiveViewerCount} ${effectiveViewerCount === 1 ? 'person is' : 'people are'} watching`}
          >
            <span className="live-pulse-dot" style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: 'var(--summer-gold)',
              animation: 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
            }} />
            <span>LIVE</span>
            <span style={{ opacity: 0.8 }}>•</span>
            <span>{effectiveViewerCount} watching</span>
          </div>
        )}
        <button
          onClick={onShare}
          style={{
            padding: '0.625rem 1.25rem',
            backgroundColor: 'white',
            // Fixed pair: this button is always white, and the dark theme's brighter
            // --santa-red only reaches 3.9:1 on white. #D8232A is the light brand red (5:1).
            color: '#D8232A',
            border: 'none',
            borderRadius: 'var(--border-radius-sm)',
            fontSize: '0.875rem',
            fontWeight: 700,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            transition: 'all 0.3s ease',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
            fontFamily: 'var(--font-body)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateY(-2px)';
            e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.2)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateY(0)';
            e.currentTarget.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.15)';
          }}
        >
          🔗 Share
        </button>
        {runActive ? (
          <div
            className="live-pulse"
            role="img"
            aria-label={connectionLabel}
            style={{
              backgroundColor: effectiveConnected ? 'var(--summer-gold)' :
                               isConnecting ? 'var(--summer-gold)' :
                               'var(--fire-red)',
            }}
            title={connectionLabel}
          />
        ) : (
          <span
            style={{
              padding: '0.25rem 0.6rem',
              backgroundColor: 'rgba(255, 255, 255, 0.15)',
              border: '1px solid rgba(255, 255, 255, 0.3)',
              borderRadius: '999px',
              fontSize: '0.75rem',
              fontWeight: 700,
              fontFamily: 'var(--font-body)',
              whiteSpace: 'nowrap',
            }}
            title="Live tracking starts when Santa sets off"
          >
            Not started yet
          </span>
        )}
      </div>
    </div>
  );
}
