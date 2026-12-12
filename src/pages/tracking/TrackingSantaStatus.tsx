import { CountdownTimer } from '../../components';
import type { LocationBroadcast, Route } from '../../types';
import { formatDistance } from '../../utils/mapbox';
import { calculateDistance } from '../../utils/navigation';


interface TrackingSantaStatusProps {
  route: Route;
  currentLocation: LocationBroadcast | null;
  street: string | null | undefined;
  suburb: string | null | undefined;
  countdownComplete: boolean;
  minutesRunLate: number | null;
  runTimeZone: string;
  onCountdownComplete: () => void;
  onShare: () => void;
}

/**
 * The status line under the progress list: where Santa is, or the countdown /
 * waiting / running-late message when there is no live fix yet.
 */
export function TrackingSantaStatus({
  route,
  currentLocation,
  street,
  suburb,
  countdownComplete,
  minutesRunLate,
  runTimeZone,
  onCountdownComplete,
  onShare,
}: TrackingSantaStatusProps) {
  return (
    <>
      {currentLocation ? (
        (() => {
          // Build the location label: prefer street name, fall back to distance from next stop.
          const nextIncomplete = route.waypoints.find((w) => !w.isCompleted);
          const distanceToNext = nextIncomplete
            ? calculateDistance(currentLocation.location, nextIncomplete.coordinates)
            : null;

          let locationLabel: string;
          if (street) {
            locationLabel = `🎅 Santa is currently on ${street}`;
          } else if (distanceToNext !== null) {
            locationLabel = `🎅 Santa is ${formatDistance(distanceToNext)} from next stop`;
          } else {
            locationLabel = '🎅 Santa is on the way!';
          }

          return (
            <div style={{
              padding: '1rem',
              backgroundColor: 'rgba(255, 230, 0, 0.1)',
              borderRadius: 'var(--border-radius-xs)',
              borderLeft: '4px solid var(--summer-gold)',
            }}>
              <p style={{ 
                margin: 0, 
                fontSize: '1rem', 
                color: 'var(--neutral-900)',
                fontWeight: 600,
              }}>
                {locationLabel}
              </p>
              {suburb && (
                <p style={{
                  margin: '0.25rem 0 0',
                  fontSize: '0.875rem',
                  color: 'var(--text-secondary, var(--neutral-700))',
                }}>
                  📍 {suburb}
                </p>
              )}
              {currentLocation.nextWaypointEta && (
                <p style={{ 
                  margin: '0.5rem 0 0', 
                  fontSize: '0.875rem', 
                  color: 'var(--text-secondary, var(--neutral-700))',
                }}>
                  ⏱️ ETA to next stop: <strong>{currentLocation.nextWaypointEta}</strong>
                </p>
              )}
            </div>
          );
        })()
      ) : route.status === 'active' ? (
        <div style={{
          padding: '1rem',
          backgroundColor: 'var(--bg-card, var(--neutral-100))',
          borderRadius: 'var(--border-radius-xs)',
        }}>
          <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary, var(--neutral-700))' }}>
            ⏳ Waiting for Santa to start broadcasting...
          </p>
        </div>
      ) : countdownComplete && minutesRunLate !== null ? (
        <div style={{
          padding: '1rem',
          backgroundColor: 'rgba(255, 167, 38, 0.12)',
          borderRadius: 'var(--border-radius-xs)',
          borderLeft: '4px solid var(--summer-gold)',
        }}>
          <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--neutral-900)', fontWeight: 600 }}>
            🎅 Santa's running a little late — this page will update automatically.
          </p>
        </div>
      ) : countdownComplete ? (
        <div style={{
          padding: '1rem',
          backgroundColor: 'rgba(67, 160, 71, 0.1)',
          borderRadius: 'var(--border-radius-xs)',
          borderLeft: '4px solid var(--christmas-green)',
        }}>
          <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary, var(--neutral-700))', fontWeight: 600 }}>
            🎅 It's time! Santa's run is about to begin — stay tuned!
          </p>
        </div>
      ) : (
        <CountdownTimer
          startDate={route.date}
          startTime={route.startTime}
          timeZone={runTimeZone}
          onComplete={onCountdownComplete}
          onShare={onShare}
        />
      )}
    </>
  );
}
