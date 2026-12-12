import type { ReactNode } from 'react';

interface TrackingSheetProps {
  open: boolean;
  onToggle: () => void;
  /** The one status line. */
  status: ReactNode;
  /** Left side of the stops row, e.g. "First stop · Stop 1, 12:30 pm". */
  stopsSummary: ReactNode;
  /** The two pinned buttons. */
  actions: ReactNode;
  /** Shown under the buttons, e.g. a pin error. */
  afterActions?: ReactNode;
  /** Floats just above the sheet's top edge (Follow Santa). */
  floating?: ReactNode;
  /** The open sheet's scrolling content: stops, progress, notes, legal. */
  children: ReactNode;
}

/**
 * Bottom sheet over the full-screen map. Collapsed, it shows the status line,
 * a stops row and two buttons (about 262px on a phone). Open, it grows to 60%
 * of the screen; the middle scrolls and the buttons stay pinned at the bottom.
 */
export function TrackingSheet({ open, onToggle, status, stopsSummary, actions, afterActions, floating, children }: TrackingSheetProps) {
  return (
    <section
      aria-label="Santa run status"
      data-map-inset="bottom"
      data-open={open ? 'true' : 'false'}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        maxWidth: '600px',
        margin: '0 auto',
        zIndex: 1000,
        boxSizing: 'border-box',
        height: open ? '60%' : undefined,
        display: 'flex',
        flexDirection: 'column',
        padding: '0 1rem calc(0.625rem + env(safe-area-inset-bottom, 0px))',
        background: 'var(--surface-raised)',
        color: 'var(--ink, var(--neutral-900))',
        borderRadius: '20px 20px 0 0',
        borderTop: '3px solid var(--summer-gold)',
        boxShadow: '0 -6px 24px rgba(0,0,0,0.25)',
        fontFamily: 'var(--font-body)',
      }}
    >
      {floating && (
        <div style={{ position: 'absolute', bottom: 'calc(100% + 0.75rem)', right: '0.75rem' }}>{floating}</div>
      )}

      {/* Grabber: a visual cue only; the stops row below is the control. */}
      <div aria-hidden="true" style={{ height: '18px', flexShrink: 0, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
        <span style={{ width: '40px', height: '5px', borderRadius: '3px', background: 'var(--neutral-600)', opacity: 0.6 }} />
      </div>

      <div style={{ flexShrink: 0 }}>{status}</div>

      <button
        type="button"
        className="btn-plain"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls="tracking-sheet-content"
        style={{
          flexShrink: 0,
          width: '100%',
          minHeight: '48px',
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          padding: 0,
          borderTop: '1px solid var(--border-color, rgba(0,0,0,0.1))',
          borderBottom: '1px solid var(--border-color, rgba(0,0,0,0.1))',
          fontSize: '0.875rem',
          color: 'var(--ink, var(--neutral-900))',
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        <span style={{ minWidth: 0, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {stopsSummary}
        </span>
        <span
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: '0.35rem',
            fontWeight: 700,
            color: 'var(--summer-gold-text, var(--santa-red))',
          }}
        >
          {open ? 'Hide stops' : 'Show stops'}
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            style={{ transform: open ? 'rotate(0deg)' : 'rotate(180deg)', transition: 'transform 0.25s ease' }}
          >
            <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>

      <div
        id="tracking-sheet-content"
        hidden={!open}
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', paddingBottom: '0.5rem' }}
      >
        {children}
      </div>

      <div style={{ flexShrink: 0, display: 'flex', gap: '0.625rem', marginTop: '0.75rem' }}>{actions}</div>
      {afterActions}
    </section>
  );
}
