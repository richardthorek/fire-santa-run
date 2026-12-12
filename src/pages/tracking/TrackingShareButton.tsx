import type { Route } from '../../types';
import { shareRouteOrFallback } from './shareRoute';

interface TrackingShareButtonProps {
  route: Route;
  /** Opens the ShareModal when there is no native share sheet. */
  onFallback: () => void;
}

/** The tracker's one Share button. Native share first, ShareModal otherwise. */
export function TrackingShareButton({ route, onFallback }: TrackingShareButtonProps) {
  return (
    <button
      type="button"
      onClick={() => { void shareRouteOrFallback(route, onFallback); }}
      aria-label="Share Santa's route"
      style={{
        flexShrink: 0,
        minWidth: '88px',
        minHeight: '48px',
        padding: '0 0.875rem',
        borderRadius: '12px',
        background: 'var(--bg-card, var(--neutral-100))',
        color: 'var(--ink, var(--neutral-900))',
        border: '1px solid var(--border-color, rgba(0,0,0,0.16))',
        fontWeight: 700,
        fontSize: '0.9rem',
        fontFamily: 'var(--font-body)',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.35rem',
      }}
    >
      <span aria-hidden="true">⤴</span> Share
    </button>
  );
}
