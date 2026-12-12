import { formatDistance } from '../../utils/mapbox';

type SpotEta = { meters: number; passed: boolean; minutes: number } | null;

interface TrackingSpotActionProps {
  viewerPin: [number, number] | null;
  mySpotEta: SpotEta;
  isSignalStale: boolean;
  staleMinutes: number;
  pinBusy: boolean;
  setMySpot: () => void;
  clearMySpot: () => void;
}

/** Full sentence for screen readers and the tooltip. */
function spotSentence(eta: SpotEta, isSignalStale: boolean, staleMinutes: number): string {
  if (eta && isSignalStale) {
    return `Last seen ${staleMinutes} min ago, ${formatDistance(eta.meters)} from your spot. No time estimate until his signal returns.`;
  }
  if (eta) {
    return eta.passed
      ? 'Santa has already passed your spot. Catch him further along the route!'
      : `Santa is ${formatDistance(eta.meters)} from your spot, about ${eta.minutes} min away.`;
  }
  return 'Your spot is pinned. Your personal ETA will appear when Santa starts.';
}

/** Short form that fits beside the Share button at 375px. */
function spotShort(eta: SpotEta, isSignalStale: boolean): string {
  if (eta && isSignalStale) return `${formatDistance(eta.meters)} away · no ETA yet`;
  if (eta) return eta.passed ? 'Santa has passed your spot' : `${formatDistance(eta.meters)} away · ~${eta.minutes} min`;
  return 'Spot pinned · ETA when Santa starts';
}

/**
 * The sheet's main action: "How far is Santa from me?". Once a spot is
 * pinned it becomes the personal ETA line, with a button to remove the pin.
 */
export function TrackingSpotAction({
  viewerPin,
  mySpotEta,
  isSignalStale,
  staleMinutes,
  pinBusy,
  setMySpot,
  clearMySpot,
}: TrackingSpotActionProps) {
  if (!viewerPin) {
    return (
      <button
        type="button"
        onClick={setMySpot}
        disabled={pinBusy}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: '48px',
          padding: '0 0.75rem',
          border: 'none',
          borderRadius: '12px',
          // Fixed pair: white on this green is 5:1; the theme green is lighter.
          background: '#2E7D32',
          color: '#fff',
          cursor: pinBusy ? 'wait' : 'pointer',
          fontWeight: 700,
          fontSize: '0.9rem',
          fontFamily: 'var(--font-body)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.35rem',
        }}
      >
        {pinBusy ? '📍 Finding you…' : '🏠 How far is Santa from me?'}
      </button>
    );
  }

  const sentence = spotSentence(mySpotEta, isSignalStale, staleMinutes);
  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: '48px',
        display: 'flex',
        alignItems: 'center',
        gap: '0.25rem',
        padding: '0 0 0 0.75rem',
        borderRadius: '12px',
        background: 'rgba(67, 160, 71, 0.14)',
        border: '1px solid rgba(67, 160, 71, 0.45)',
      }}
    >
      <p
        role="status"
        title={sentence}
        style={{ margin: 0, flex: 1, minWidth: 0, fontSize: '0.85rem', fontWeight: 600, lineHeight: 1.25, color: 'var(--ink, var(--neutral-900))' }}
      >
        <span aria-hidden="true">🏠 {spotShort(mySpotEta, isSignalStale)}</span>
        <span className="sr-only">{sentence}</span>
      </p>
      <button
        type="button"
        onClick={clearMySpot}
        aria-label="Remove my spot pin"
        style={{
          flexShrink: 0,
          width: '44px',
          height: '44px',
          border: 'none',
          borderRadius: '50%',
          background: 'transparent',
          color: 'var(--text-secondary, var(--neutral-700))',
          cursor: 'pointer',
          fontSize: '0.95rem',
          fontWeight: 700,
        }}
      >
        ✕
      </button>
    </div>
  );
}

interface TrackingSpotSharingProps {
  viewerPin: [number, number] | null;
  pinSharingOffered: boolean;
  demo: boolean;
  shareWaiting: boolean;
  setShareWaiting: (value: boolean) => void;
}

/**
 * Opt-in: also share the pinned spot with the brigade so they get a feel for
 * where families are waiting. Coarsened and ephemeral. Lives in the open sheet.
 */
export function TrackingSpotSharing({ viewerPin, pinSharingOffered, demo, shareWaiting, setShareWaiting }: TrackingSpotSharingProps) {
  if (!viewerPin || !pinSharingOffered || demo) return null;
  return (
    <label
      style={{
        display: 'flex',
        gap: '0.6rem',
        alignItems: 'flex-start',
        marginTop: '0.75rem',
        padding: '0.65rem 0.75rem',
        borderRadius: '12px',
        border: '1px solid rgba(67, 160, 71, 0.35)',
        fontSize: '0.8rem',
        color: 'var(--text-primary, var(--neutral-800))',
        cursor: 'pointer',
      }}
    >
      <input
        type="checkbox"
        checked={shareWaiting}
        onChange={(e) => setShareWaiting(e.target.checked)}
        style={{ marginTop: '0.15rem', flexShrink: 0, width: '20px', height: '20px' }}
      />
      <span>
        📣 Let the crew see roughly where we&apos;re waiting
        <span style={{ display: 'block', color: 'var(--neutral-600)', fontSize: '0.72rem', marginTop: '0.15rem' }}>
          Shown to the brigade as an approximate area (~100&nbsp;m), only during tonight&apos;s
          run. Never saved.
        </span>
      </span>
    </label>
  );
}
