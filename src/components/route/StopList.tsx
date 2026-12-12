import type { Waypoint } from '../../types';
import type { RouteLeg } from '../../utils/routeLegs';
import { formatDistance, formatDuration } from '../../utils/mapbox';

export interface StopListProps {
  /** Stops in visiting order. */
  stops: Waypoint[];
  legs: RouteLeg[];
  /** Planned arrival time per stop, already formatted ('—' when unknown). */
  arrivals: string[];
  /** Index of the next stop to visit, highlighted; null for none. */
  nextIndex: number | null;
  stopDurationMinutes: number;
  /** Tap on a stop: show it on the map. */
  onSelect: (index: number) => void;
}

/** Text for one leg, e.g. "~2.3 km · 27 min" (~ = straight-line estimate). */
function legText(leg: RouteLeg): string {
  return `${leg.approximate ? '~' : ''}${formatDistance(leg.distance)} · ${formatDuration(leg.duration)}`;
}

/**
 * The stop list: number, name, planned arrival, and the drive to the next
 * stop between rows. This is the one place leg times are shown.
 */
export function StopList({ stops, legs, arrivals, nextIndex, stopDurationMinutes, onSelect }: StopListProps) {
  if (stops.length === 0) {
    return <p className="rd-note">No stops added yet. Edit the route to add stops.</p>;
  }
  return (
    <>
      <ol className="rd-stops" aria-label="Stops">
        {stops.map((stop, index) => {
          const name = stop.name || stop.address || `Stop ${index + 1}`;
          const leg = legs[index];
          return (
            <li key={stop.id}>
              <button
                type="button"
                className="rd-stop"
                data-done={stop.isCompleted ? 'true' : undefined}
                data-next={index === nextIndex ? 'true' : undefined}
                aria-label={`Stop ${index + 1}: ${name}${arrivals[index] !== '—' ? `, arrives ${arrivals[index]}` : ''}. Show on map`}
                onClick={() => onSelect(index)}
              >
                <span className="rd-stop__num" aria-hidden="true">{index + 1}</span>
                <span className="rd-stop__text">
                  <span className="rd-stop__name" style={{ display: 'block' }}>{name}</span>
                  {stop.notes && <span className="rd-stop__notes" style={{ display: 'block' }}>{stop.notes}</span>}
                </span>
                <span className="rd-stop__time">{arrivals[index]}</span>
              </button>
              {leg && (
                <div
                  className="rd-leg"
                  title={leg.approximate ? 'Straight-line estimate: directions for this leg are not available' : undefined}
                >
                  <span className="sr-only">Drive to next stop: </span>
                  {legText(leg)}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {legs.length > 0 && (
        <p className="rd-note">Times include {stopDurationMinutes} min at each stop.</p>
      )}
    </>
  );
}
