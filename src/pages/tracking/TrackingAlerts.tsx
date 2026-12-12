/** Emergency stop: the truck was called away mid-run. Shown over the map. */
export function TrackingAbortedAlert({ message }: { message: string | null }) {
  return (
    <div
      role="alert"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 1300,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: '2rem',
        background: 'linear-gradient(160deg, rgba(183,30,30,0.96), rgba(120,20,20,0.96))',
        color: 'var(--candy-white)',
        backdropFilter: 'blur(4px)',
      }}
    >
      <div style={{ fontSize: '3rem', marginBottom: '0.75rem' }} aria-hidden="true">🚒</div>
      <h2 style={{ fontFamily: 'var(--font-fun)', fontSize: 'clamp(1.4rem, 5vw, 2rem)', margin: '0 0 0.75rem' }}>
        Santa’s been called away
      </h2>
      <p style={{ maxWidth: '28rem', fontSize: '1rem', lineHeight: 1.5, margin: 0 }}>
        {message || 'The crew has been called to help with something urgent, so tonight’s run has stopped. We’ll share a new time as soon as we can — thank you for understanding.'}
      </p>
    </div>
  );
}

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
