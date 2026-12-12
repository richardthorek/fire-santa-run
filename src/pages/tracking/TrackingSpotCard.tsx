import { formatDistance } from '../../utils/mapbox';

interface TrackingSpotCardProps {
  viewerPin: [number, number] | null;
  mySpotEta: { meters: number; passed: boolean; minutes: number } | null;
  isSignalStale: boolean;
  staleMinutes: number;
  pinSharingOffered: boolean;
  demo: boolean;
  shareWaiting: boolean;
  setShareWaiting: (value: boolean) => void;
  pinBusy: boolean;
  pinError: string | null;
  setMySpot: () => void;
  clearMySpot: () => void;
}

/** "How far is Santa from my place?" — pin your spot and see a personal ETA. */
export function TrackingSpotCard({
  viewerPin,
  mySpotEta,
  isSignalStale,
  staleMinutes,
  pinSharingOffered,
  demo,
  shareWaiting,
  setShareWaiting,
  pinBusy,
  pinError,
  setMySpot,
  clearMySpot,
}: TrackingSpotCardProps) {
  return (
    <>
      {/* Personal ETA — pin your place, see how far away Santa is */}
      <div style={{ marginTop: '0.75rem' }}>
        {viewerPin ? (
          <div
            style={{
              padding: '0.75rem 1rem',
              backgroundColor: 'rgba(67, 160, 71, 0.08)',
              borderRadius: 'var(--border-radius-xs)',
              borderLeft: '4px solid var(--christmas-green)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', justifyContent: 'space-between' }}>
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--neutral-900)', fontWeight: 600 }}>
                {mySpotEta && isSignalStale
                  ? `🏠 Last seen ${staleMinutes} min ago, ${formatDistance(mySpotEta.meters)} from your spot — no time estimate until his signal returns`
                  : mySpotEta
                    ? mySpotEta.passed
                      ? '🏠 Santa has already passed your spot — catch him further along the route!'
                      : `🏠 Santa is ${formatDistance(mySpotEta.meters)} from your spot — about ${mySpotEta.minutes} min away`
                    : '🏠 Your spot is pinned — your personal ETA will appear when Santa starts.'}
              </p>
              <button
                type="button"
                onClick={clearMySpot}
                aria-label="Remove my spot pin"
                style={{
                  flexShrink: 0,
                  width: '28px',
                  height: '28px',
                  border: 'none',
                  borderRadius: '50%',
                  background: 'var(--bg-card, var(--neutral-100))',
                  color: 'var(--text-secondary, var(--neutral-700))',
                  cursor: 'pointer',
                  fontSize: '0.875rem',
                  fontWeight: 700,
                }}
              >
                ✕
              </button>
            </div>

            {/* Opt-in: also share this spot with the brigade so they get a
                feel for where families are waiting. Coarsened + ephemeral. */}
            {pinSharingOffered && !demo && (
              <label
                style={{
                  display: 'flex',
                  gap: '0.5rem',
                  alignItems: 'flex-start',
                  marginTop: '0.65rem',
                  paddingTop: '0.55rem',
                  borderTop: '1px solid rgba(67, 160, 71, 0.25)',
                  fontSize: '0.8rem',
                  color: 'var(--text-primary, var(--neutral-800))',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={shareWaiting}
                  onChange={(e) => setShareWaiting(e.target.checked)}
                  style={{ marginTop: '0.15rem', flexShrink: 0, width: '16px', height: '16px' }}
                />
                <span>
                  📣 Let the crew see roughly where we&apos;re waiting
                  <span style={{ display: 'block', color: 'var(--neutral-600)', fontSize: '0.72rem', marginTop: '0.15rem' }}>
                    Shown to the brigade as an approximate area (~100&nbsp;m), only during tonight&apos;s
                    run. Never saved.
                  </span>
                </span>
              </label>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={setMySpot}
            disabled={pinBusy}
            style={{
              width: '100%',
              padding: '0.7rem 1rem',
              border: '2px solid var(--christmas-green)',
              borderRadius: 'var(--border-radius-xs)',
              background: 'var(--surface-raised)',
              color: 'var(--christmas-green-text, var(--christmas-green))',
              cursor: pinBusy ? 'wait' : 'pointer',
              fontWeight: 700,
              fontSize: '0.9rem',
              fontFamily: 'var(--font-body)',
            }}
          >
            {pinBusy ? '📍 Finding you…' : '🏠 How far is Santa from my place?'}
          </button>
        )}
        {pinError && (
          <p role="alert" style={{ margin: '0.4rem 0 0', fontSize: '0.8rem', color: 'var(--santa-red-text, var(--fire-red))', fontWeight: 600 }}>
            {pinError}
          </p>
        )}
      </div>
    </>
  );
}
