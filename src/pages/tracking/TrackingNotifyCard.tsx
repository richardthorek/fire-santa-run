import type { LocationBroadcast } from '../../types';
import type { PushEnvironmentKind } from '../../utils/push';

interface TrackingNotifyCardProps {
  demo: boolean;
  currentLocation: LocationBroadcast | null;
  pushPublicKey: string | null;
  pushEnv: PushEnvironmentKind;
  notifyState: 'idle' | 'busy' | 'done';
  notifyError: string | null;
  onNotifyMe: () => void;
  turningOff: boolean;
  onTurnOff: () => void;
}

/** "Notify me" before the run starts, or guidance on browsers that can't subscribe. */
export function TrackingNotifyCard({
  demo,
  currentLocation,
  pushPublicKey,
  pushEnv,
  notifyState,
  notifyError,
  onNotifyMe,
  turningOff,
  onTurnOff,
}: TrackingNotifyCardProps) {
  return (
    <>
      {/* Notify me — web push before the run starts. When the server offers
          push but this browser can't subscribe (iOS Safari tab, in-app
          webview), show guidance instead of hiding silently. */}
      {!demo && !currentLocation && pushPublicKey && pushEnv !== 'supported' && (
        <div
          style={{
            marginTop: '0.75rem',
            padding: '0.7rem 1rem',
            backgroundColor: 'rgba(255, 167, 38, 0.12)',
            borderRadius: 'var(--border-radius-xs)',
            borderLeft: '4px solid var(--summer-gold)',
            fontSize: '0.85rem',
            color: 'var(--neutral-900)',
            lineHeight: 1.5,
          }}
        >
          {pushEnv === 'in-app-browser' ? (
            <span>
              🔔 <strong>Want an alert when Santa starts?</strong> Open this page in
              your browser first — tap the ••• menu and choose “Open in browser”,
              then look for “Notify me”.
            </span>
          ) : (
            <span>
              🔔 <strong>Want an alert when Santa starts?</strong> Add this page to
              your Home Screen first: tap the Share button, then “Add to Home Screen”,
              and open it from there to turn on notifications.
            </span>
          )}
        </div>
      )}

      {!demo && !currentLocation && pushPublicKey && pushEnv === 'supported' && (
        <div style={{ marginTop: '0.75rem' }}>
          {notifyState === 'done' ? (
            <>
              <p
                style={{
                  margin: 0,
                  padding: '0.7rem 1rem',
                  backgroundColor: 'rgba(255, 167, 38, 0.12)',
                  borderRadius: 'var(--border-radius-xs)',
                  borderLeft: '4px solid var(--summer-gold)',
                  fontSize: '0.875rem',
                  color: 'var(--neutral-900)',
                  fontWeight: 600,
                }}
              >
                🔔 You&apos;re on the list — we&apos;ll notify you the moment Santa starts.
              </p>
              <button
                type="button"
                onClick={onTurnOff}
                disabled={turningOff}
                style={{
                  marginTop: '0.4rem',
                  minHeight: '44px',
                  padding: '0.4rem 0.75rem',
                  border: 'none',
                  background: 'none',
                  color: 'var(--neutral-900)',
                  textDecoration: 'underline',
                  cursor: turningOff ? 'wait' : 'pointer',
                  fontSize: '0.875rem',
                  fontFamily: 'var(--font-body)',
                }}
              >
                {turningOff ? 'Turning off…' : 'Turn off alerts for this run'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onNotifyMe}
              disabled={notifyState === 'busy'}
              style={{
                width: '100%',
                padding: '0.7rem 1rem',
                border: 'none',
                borderRadius: 'var(--border-radius-xs)',
                background: 'linear-gradient(135deg, var(--summer-gold), var(--summer-gold-dark, #F57C00))',
                color: 'var(--summer-gold-ink)',
                cursor: notifyState === 'busy' ? 'wait' : 'pointer',
                fontWeight: 700,
                fontSize: '0.9rem',
                fontFamily: 'var(--font-body)',
                boxShadow: '0 2px 8px rgba(255, 167, 38, 0.4)',
              }}
            >
              {notifyState === 'busy' ? '🔔 Setting up…' : '🔔 Notify me when Santa starts'}
            </button>
          )}
          {notifyError && (
            <p role="alert" style={{ margin: '0.4rem 0 0', fontSize: '0.8rem', color: 'var(--santa-red-text, var(--fire-red))', fontWeight: 600 }}>
              {notifyError}
            </p>
          )}
        </div>
      )}
    </>
  );
}
