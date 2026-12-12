import type { useWebPubSub } from '../../hooks/useWebPubSub';

interface TrackingStatusChipsProps extends Pick<ReturnType<typeof useWebPubSub>, 'runStatus' | 'runStatusMessage'> {
  isReconnecting: boolean;
  isSignalStale: boolean;
  staleMinutes: number;
}

/**
 * Status chip stack — paused / reconnecting / stale-signal. Stacked in one
 * column below the header so they never overlap each other or the map's other
 * floating controls. The caller decides whether any chip applies.
 */
export function TrackingStatusChips({
  runStatus,
  runStatusMessage,
  isReconnecting,
  isSignalStale,
  staleMinutes,
}: TrackingStatusChipsProps) {
  return (
    <div
      style={{
        position: 'absolute',
        top: 'calc(env(safe-area-inset-top, 0px) + 5.5rem)',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1200,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '0.4rem',
        maxWidth: 'calc(100% - 2rem)',
      }}
    >
      {runStatus === 'paused' && (
        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'rgba(255, 167, 38, 0.97)',
            color: '#3E2723',
            padding: '0.55rem 1rem',
            borderRadius: '999px',
            fontWeight: 700,
            fontSize: '0.9rem',
            boxShadow: 'var(--ui-shadow)',
            textAlign: 'center',
          }}
        >
          ⏸️ {runStatusMessage || 'Santa’s taking a quick break — back on the move shortly!'}
        </div>
      )}

      {/* Reconnecting takes priority over the stale-signal chip — they
          describe the same underlying problem (no fresh data). */}
      {isReconnecting ? (
        <div
          style={{
            background: 'rgba(66, 66, 66, 0.92)',
            color: '#fff',
            padding: '0.4rem 0.9rem',
            borderRadius: '999px',
            fontWeight: 600,
            fontSize: '0.8rem',
            boxShadow: 'var(--ui-shadow)',
          }}
        >
          🔄 Reconnecting…
        </div>
      ) : isSignalStale ? (
        <div
          style={{
            background: 'rgba(211, 47, 47, 0.92)',
            color: '#fff',
            padding: '0.4rem 0.9rem',
            borderRadius: '999px',
            fontWeight: 600,
            fontSize: '0.8rem',
            textAlign: 'center',
            boxShadow: 'var(--ui-shadow)',
          }}
        >
          📡 Last seen {staleMinutes} min ago — Santa&apos;s signal may be patchy
        </div>
      ) : null}
    </div>
  );
}
