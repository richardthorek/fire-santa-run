/**
 * NavigationPanel component
 * Bottom panel showing waypoint info, ETA, and controls
 */

import type { Waypoint } from '../types';
import { formatDistance } from '../utils/mapbox';
import { ProgressBar } from './ProgressBar';
import { TOUCH_TARGET } from '../utils/constants';
import { useMemo, useState } from 'react';
import { useDialog } from './ui/dialogContext';
import { useMediaQuery } from '../hooks/useMediaQuery';

export interface NavigationPanelProps {
  nextWaypoint: Waypoint | null;
  distanceToWaypoint: number;
  eta: string | null;
  /** Minutes ahead (positive) or behind (negative) schedule. Null until first waypoint is completed. */
  scheduleVarianceMinutes?: number | null;
  routeProgress: number;
  canCompleteWaypoint: boolean;
  onCompleteWaypoint: () => void;
  onSkipToNext: () => void;
  onStopNavigation: () => void;
  completedWaypoints: number;
  totalWaypoints: number;
  waypoints: Waypoint[];
  /** Live count of public viewers watching this run. Null until the first push. */
  viewerCount?: number | null;
  /** How many opt-in viewers have shared a waiting spot along the route. */
  waitingCount?: number | null;
  rerouteCount?: number;
}

export function NavigationPanel({
  nextWaypoint,
  distanceToWaypoint,
  eta,
  scheduleVarianceMinutes = null,
  routeProgress,
  canCompleteWaypoint,
  onCompleteWaypoint,
  onSkipToNext,
  onStopNavigation,
  completedWaypoints,
  totalWaypoints,
  waypoints,
  viewerCount = null,
  waitingCount = null,
  rerouteCount = 0,
}: NavigationPanelProps) {
  // Find waypoint after next - memoized to avoid recalculation on every render
  const dialog = useDialog();
  // On phones the panel starts collapsed: the current stop and the Arrived
  // button stay visible, and the map gets the rest of the screen.
  const isNarrow = useMediaQuery('(max-width: 640px)');
  const [expanded, setExpanded] = useState(false);
  const compact = isNarrow && !expanded;
  const waypointAfterNext = useMemo(
    () => nextWaypoint 
      ? waypoints.find(wp => !wp.isCompleted && wp.order > nextWaypoint.order)
      : null,
    [nextWaypoint, waypoints]
  );

  return (
    <div
      style={{
        position: 'absolute',
        bottom: '1rem',
        left: '1rem',
        right: '1rem',
        zIndex: 1000,
        backgroundColor: 'rgba(255, 255, 255, 0.95)',
        backdropFilter: 'blur(10px)',
        padding: '1rem',
        boxShadow: '0 -4px 12px rgba(0,0,0,0.15)',
        borderRadius: '16px',
      }}
    >
      {isNarrow && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          style={{
            width: '100%',
            marginBottom: compact ? 0 : '0.75rem',
            padding: '0.4rem',
            background: 'transparent',
            border: 'none',
            color: '#424242',
            fontSize: '0.8125rem',
            fontWeight: 700,
            cursor: 'pointer',
            minHeight: TOUCH_TARGET.minimum,
          }}
        >
          {expanded ? 'Hide route details ▾' : 'Show route details ▴'}
        </button>
      )}

      {/* Progress Bar */}
      {!compact && (
      <div style={{ marginBottom: '1rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '0.5rem',
          }}
        >
          <span style={{ fontSize: '0.875rem', fontWeight: 600, color: '#616161' }}>
            Route Progress
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            {scheduleVarianceMinutes !== null && (() => {
              const onTime = scheduleVarianceMinutes === 0;
              const ahead = scheduleVarianceMinutes > 0;
              const mins = Math.abs(scheduleVarianceMinutes);
              const label = onTime
                ? 'On schedule'
                : ahead
                  ? `${mins} minute${mins === 1 ? '' : 's'} ahead of schedule`
                  : `${mins} minute${mins === 1 ? '' : 's'} behind schedule`;
              // Darkened text colours meet WCAG AA on the pale pill backgrounds.
              const fg = onTime ? '#424242' : ahead ? '#2E7D32' : '#B71C1C';
              const bg = onTime ? '#EEEEEE' : ahead ? '#E8F5E9' : '#FFEBEE';
              return (
                <span
                  role="status"
                  aria-label={label}
                  title={label}
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    color: fg,
                    backgroundColor: bg,
                    padding: '2px 8px',
                    borderRadius: '10px',
                  }}
                >
                  <span aria-hidden="true">{onTime ? '●' : ahead ? '▲' : '▼'} </span>
                  {onTime ? 'On time' : `${mins} min ${ahead ? 'ahead' : 'behind'}`}
                </span>
              );
            })()}
            {rerouteCount > 0 && (
              <span
                aria-label={`${rerouteCount} reroute${rerouteCount === 1 ? '' : 's'} during this run`}
                title={`${rerouteCount} reroute${rerouteCount === 1 ? '' : 's'} during this run`}
                style={{ fontSize: '0.75rem', color: '#BF360C', fontWeight: 600 }}
              >
                <span aria-hidden="true">🔄 </span>{rerouteCount} reroute{rerouteCount === 1 ? '' : 's'}
              </span>
            )}
            {viewerCount !== null && viewerCount > 0 && (
              <span
                aria-label={`${viewerCount} ${viewerCount === 1 ? 'person is' : 'people are'} watching live`}
                title={`${viewerCount} ${viewerCount === 1 ? 'person is' : 'people are'} watching live`}
                style={{ fontSize: '0.75rem', color: '#2E7D32', fontWeight: 700 }}
              >
                <span aria-hidden="true">👀 </span>{viewerCount} watching
              </span>
            )}
            {waitingCount !== null && waitingCount > 0 && (
              <span
                aria-label={`${waitingCount} ${waitingCount === 1 ? 'group has' : 'groups have'} shared a waiting spot`}
                title={`${waitingCount} ${waitingCount === 1 ? 'group has' : 'groups have'} shared where they're waiting`}
                style={{ fontSize: '0.75rem', color: '#BF360C', fontWeight: 700 }}
              >
                <span aria-hidden="true">📍 </span>{waitingCount} waiting
              </span>
            )}
            <span style={{ fontSize: '0.875rem', color: '#616161' }}>
              {completedWaypoints} / {totalWaypoints} stops
            </span>
          </div>
        </div>
        <ProgressBar progress={routeProgress} height={8} />
      </div>
      )}

      {/* Waypoints Display */}
      {nextWaypoint ? (
        <div>
          {/* Current and Next Waypoint Row */}
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
            {/* Current Waypoint - 2/3 width */}
            <div
              style={{
                flex: '2',
                backgroundColor: '#F5F5F5',
                padding: '1rem',
                borderRadius: '12px',
                border: '2px solid #43A047',
              }}
            >
              <div style={{ fontSize: '0.75rem', color: '#616161', marginBottom: '0.25rem', fontWeight: 600 }}>
                CURRENT STOP {nextWaypoint.order}/{totalWaypoints}
              </div>
              <div style={{ fontSize: '1.125rem', fontWeight: 'bold', color: '#212121', marginBottom: '0.5rem', lineHeight: '1.3' }}>
                {nextWaypoint.name || nextWaypoint.address || 'Unnamed Waypoint'}
              </div>
              <div style={{ display: 'flex', gap: '1rem', fontSize: '0.875rem', color: '#616161' }}>
                <div>
                  <span style={{ fontWeight: 600 }}>📍</span> {formatDistance(distanceToWaypoint)}
                </div>
                {eta && (
                  <div>
                    <span style={{ fontWeight: 600 }}>🕐</span> {eta}
                  </div>
                )}
              </div>
            </div>

            {/* Next Waypoint Preview - 1/3 width with NEXT button */}
            {waypointAfterNext && !compact && (
              <button
                onClick={onSkipToNext}
                aria-label={`Skip ahead to ${waypointAfterNext.name || waypointAfterNext.address || `stop ${waypointAfterNext.order}`}`}
                style={{
                  flex: '1',
                  backgroundColor: '#FFA726',
                  padding: '1rem',
                  borderRadius: '12px',
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 2px 8px rgba(255, 167, 38, 0.3)',
                  transition: 'all 0.2s',
                  minHeight: TOUCH_TARGET.minimum,
                }}
                onMouseDown={(e) => {
                  e.currentTarget.style.transform = 'scale(0.95)';
                }}
                onMouseUp={(e) => {
                  e.currentTarget.style.transform = 'scale(1)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'scale(1)';
                }}
                onTouchStart={(e) => {
                  e.currentTarget.style.transform = 'scale(0.95)';
                }}
                onTouchEnd={(e) => {
                  e.currentTarget.style.transform = 'scale(1)';
                }}
              >
                <div style={{ fontSize: '0.7rem', color: '#424242', marginBottom: '0.25rem', fontWeight: 600 }}>
                  NEXT
                </div>
                <div style={{ fontSize: '1.5rem', marginBottom: '0.25rem', color: '#212121' }}>
                  →
                </div>
                <div style={{ fontSize: '0.75rem', color: '#212121', fontWeight: 'bold', textAlign: 'center', lineHeight: '1.2' }}>
                  {waypointAfterNext.name || waypointAfterNext.address || `Stop ${waypointAfterNext.order}`}
                </div>
              </button>
            )}
          </div>

          {/* Action Buttons Row */}
          <div style={{ display: 'flex', gap: '0.75rem' }}>
            <button
              onClick={onCompleteWaypoint}
              disabled={!canCompleteWaypoint}
              aria-label={
                canCompleteWaypoint
                  ? `Mark ${nextWaypoint.name || 'current stop'} as arrived`
                  : 'Get closer to the stop to mark it as arrived'
              }
              title={canCompleteWaypoint ? undefined : 'Get closer to the stop to enable'}
              style={{
                flex: 1,
                padding: '1rem',
                fontSize: '1rem',
                fontWeight: 'bold',
                border: 'none',
                borderRadius: '12px',
                cursor: canCompleteWaypoint ? 'pointer' : 'not-allowed',
                background: canCompleteWaypoint
                  ? 'linear-gradient(135deg, #2E7D32 0%, #1B5E20 100%)'
                  : '#E0E0E0',
                color: canCompleteWaypoint ? 'white' : '#9E9E9E',
                boxShadow: canCompleteWaypoint ? '0 2px 4px rgba(0,0,0,0.1)' : 'none',
                transition: 'all 0.2s',
                minHeight: TOUCH_TARGET.minimum,
              }}
            >
              ✓ Arrived
            </button>
            <button
              onClick={async () => {
                // One-tap exit is too easy to hit by accident on the move.
                const ok = await dialog.confirm({
                  title: 'Stop navigation?',
                  message: 'You will leave the navigator.',
                  confirmLabel: 'Stop',
                  danger: true,
                });
                if (ok) onStopNavigation();
              }}
              aria-label="Stop navigation"
              style={{
                padding: '1rem',
                fontSize: '1rem',
                fontWeight: 'bold',
                border: '2px solid #D32F2F',
                borderRadius: '12px',
                cursor: 'pointer',
                backgroundColor: 'white',
                color: '#D32F2F',
                minWidth: '100px',
                minHeight: TOUCH_TARGET.minimum,
                transition: 'all 0.2s',
              }}
            >
              Stop
            </button>
          </div>

          {/* Manual fallback: advance to the next stop when GPS hasn't
              auto-detected arrival (pin set back from the road, weak signal). */}
          <button
            onClick={onSkipToNext}
            aria-label={`Mark ${nextWaypoint.name || 'this stop'} done and move to the next stop`}
            style={{
              width: '100%',
              marginTop: '0.5rem',
              padding: '0.6rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              border: 'none',
              background: 'none',
              color: '#616161',
              cursor: 'pointer',
              textDecoration: 'underline',
              minHeight: TOUCH_TARGET.minimum,
            }}
          >
            Skip to next stop ⏭
          </button>
        </div>
      ) : (
        <div>
          <div style={{ marginBottom: '1rem', textAlign: 'center', color: '#616161' }}>
            <div style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>🎉</div>
            <div>All stops completed!</div>
          </div>
          <button
            onClick={onStopNavigation}
            style={{
              width: '100%',
              padding: '1rem',
              fontSize: '1rem',
              fontWeight: 'bold',
              border: 'none',
              borderRadius: '12px',
              cursor: 'pointer',
              background: 'linear-gradient(135deg, #D32F2F 0%, #B71C1C 100%)',
              color: 'white',
              boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
              minHeight: TOUCH_TARGET.minimum,
            }}
          >
            Exit Navigation
          </button>
        </div>
      )}
    </div>
  );
}
