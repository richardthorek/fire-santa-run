interface TrackingRerouteNoticeProps {
  message: string;
  onDismiss: () => void;
}

/** Unplanned reroute: say so, and say where Santa is heading. Dismissable. */
export function TrackingRerouteNotice({ message, onDismiss }: TrackingRerouteNoticeProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'absolute',
        top: 'calc(env(safe-area-inset-top, 0px) + 56px + 0.75rem)',
        left: '0.75rem',
        right: '0.75rem',
        zIndex: 1100,
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.75rem',
        padding: '0.75rem 1rem',
        borderRadius: 'var(--border-radius-xs)',
        backgroundColor: 'var(--summer-gold)',
        color: 'var(--summer-gold-ink)',
        boxShadow: 'var(--ui-shadow)',
        fontSize: '0.9rem',
        fontWeight: 600,
      }}
    >
      <span style={{ flex: 1, minWidth: 0 }}>{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss reroute notice"
        style={{ background: 'none', border: 'none', color: 'inherit', fontSize: '1.25rem', lineHeight: 1, cursor: 'pointer', padding: '0 0.25rem' }}
      >
        ×
      </button>
    </div>
  );
}
