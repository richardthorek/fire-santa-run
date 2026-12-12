import type { Route } from '../../types';
import { formatRouteStartShort } from '../../utils/countdown';

interface TrackingHeaderProps {
  route: Route;
  demo: boolean;
  runTimeZone: string;
}

/**
 * One-line top bar: the run name and a short date, plus a DEMO pill in demo
 * mode. 56px tall below the safe area. Status, share and the viewer count
 * live in the bottom sheet.
 */
export function TrackingHeader({ route, demo, runTimeZone }: TrackingHeaderProps) {
  return (
    <header
      className="santa-header"
      data-map-inset="top"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        boxSizing: 'border-box',
        height: 'calc(56px + env(safe-area-inset-top, 0px))',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingLeft: 'max(0.875rem, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(0.875rem, env(safe-area-inset-right, 0px))',
        display: 'flex',
        alignItems: 'center',
        gap: '0.625rem',
        background: 'var(--santa-red)',
        color: 'var(--candy-white)',
        borderBottom: '3px solid var(--summer-gold)',
        boxShadow: '0 2px 10px rgba(0,0,0,0.18)',
        fontFamily: 'var(--font-body)',
        zIndex: 1000,
      }}
    >
      <span aria-hidden="true" style={{ fontSize: '26px', lineHeight: 1, flexShrink: 0 }}>🎅</span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <h1
          style={{
            margin: 0,
            fontSize: '1.03rem',
            fontWeight: 700,
            lineHeight: 1.2,
            color: 'var(--candy-white)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {route.name}
        </h1>
        <p
          style={{
            margin: '0.1rem 0 0',
            fontSize: '0.78rem',
            opacity: 0.95,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {formatRouteStartShort(route.date, route.startTime, runTimeZone)}
        </p>
      </div>
      {demo && (
        <span
          style={{
            flexShrink: 0,
            padding: '0.2rem 0.55rem',
            backgroundColor: 'var(--summer-gold)',
            color: 'var(--summer-gold-ink)',
            borderRadius: '999px',
            fontSize: '0.7rem',
            fontWeight: 800,
            letterSpacing: '0.05em',
          }}
        >
          DEMO
        </span>
      )}
    </header>
  );
}
