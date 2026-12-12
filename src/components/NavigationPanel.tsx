/**
 * NavigationPanel component
 * Bottom panel showing waypoint info, ETA, and controls.
 *
 * Night theme: the navigator is used in a truck cab after dark, so the panel
 * uses dark surfaces with light, high-contrast text (local styles below, not
 * the app-wide colour tokens). The primary action, "Arrived", is one large
 * full-width button.
 */

import type { Waypoint } from '../types';
import { formatDistance } from '../utils/mapbox';
import { ProgressBar } from './ProgressBar';
import { TOUCH_TARGET } from '../utils/constants';
import { useMemo, useState } from 'react';
import { useDialog } from './ui/dialogContext';
import { useMediaQuery } from '../hooks/useMediaQuery';

/**
 * Night palette for the navigator. Every text/background pair here is at
 * least WCAG AA (most AAA) against NIGHT.surface / NIGHT.raised.
 */
const NIGHT = {
  surface: 'rgba(17, 21, 27, 0.97)',
  raised: '#1F262F',
  border: '#3A4552',
  text: '#F5F7FA', // ~17:1 on surface
  textMuted: '#C9D1DA', // ~12:1 on surface
  accentGreen: '#81C784', // ~9:1 on surface
  accentAmber: '#FFCC80', // ~12:1 on surface
  accentRed: '#FF8A80', // ~8:1 on surface
  arrived: '#2E7D32', // white text 5.1:1
  arrivedDark: '#1B5E20',
  disabledBg: '#2A323C',
  disabledText: '#E3E8EE', // ~11:1 on disabledBg
  danger: '#FF8A80',
} as const;

/** Minimum height of the Arrived button: a large thumb target. */
const ARRIVED_BUTTON_HEIGHT = '64px';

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
  /** Name of a stop whose skip is waiting out its undo window, or null. */
  pendingSkipName?: string | null;
  /** Cancel the pending skip. */
  onUndoSkip?: () => void;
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
  pendingSkipName = null,
  onUndoSkip,
}: NavigationPanelProps) {
  const dialog = useDialog();
  // On phones the panel starts collapsed: the current stop and the Arrived
  // button stay visible, and the map gets the rest of the screen.
  const isNarrow = useMediaQuery('(max-width: 640px)');
  const [expanded, setExpanded] = useState(false);
  const compact = isNarrow && !expanded;
  // Find waypoint after next - memoized to avoid recalculation on every render
  const waypointAfterNext = useMemo(
    () => nextWaypoint
      ? waypoints.find(wp => !wp.isCompleted && wp.order > nextWaypoint.order)
      : null,
    [nextWaypoint, waypoints]
  );
  const skipPending = pendingSkipName !== null;

  const handleStop = async () => {
    // One-tap exit is too easy to hit by accident on the move.
    const ok = await dialog.confirm({
      title: 'Stop navigation?',
      message: 'You will leave the navigator.',
      confirmLabel: 'Stop',
      danger: true,
    });
    if (ok) onStopNavigation();
  };

  return (
    <div
      style={{
        position: 'relative',
        pointerEvents: 'auto',
        backgroundColor: NIGHT.surface,
        color: NIGHT.text,
        backdropFilter: 'blur(10px)',
        padding: '0.875rem',
        boxShadow: '0 -4px 16px rgba(0,0,0,0.45)',
        border: `1px solid ${NIGHT.border}`,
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
            marginBottom: '0.5rem',
            padding: '0.4rem',
            background: 'transparent',
            border: 'none',
            color: NIGHT.textMuted,
            fontSize: '0.875rem',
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
      <div style={{ marginBottom: '0.875rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
            marginBottom: '0.5rem',
          }}
        >
          <span style={{ fontSize: '0.875rem', fontWeight: 700, color: NIGHT.textMuted }}>
            Route progress
          </span>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            {/* Null until the run is under way (the hook only reports a
                variance once a stop has been completed on a live run). */}
            {scheduleVarianceMinutes !== null && (() => {
              const onTime = scheduleVarianceMinutes === 0;
              const ahead = scheduleVarianceMinutes > 0;
              const mins = Math.abs(scheduleVarianceMinutes);
              const label = onTime
                ? 'On schedule'
                : ahead
                  ? `${mins} minute${mins === 1 ? '' : 's'} ahead of schedule`
                  : `${mins} minute${mins === 1 ? '' : 's'} behind schedule`;
              const fg = onTime ? NIGHT.text : ahead ? NIGHT.accentGreen : NIGHT.accentRed;
              return (
                <span
                  role="status"
                  aria-label={label}
                  title={label}
                  style={{
                    fontSize: '0.8125rem',
                    fontWeight: 700,
                    color: fg,
                    backgroundColor: NIGHT.raised,
                    border: `1px solid ${NIGHT.border}`,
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
                style={{ fontSize: '0.8125rem', color: NIGHT.accentAmber, fontWeight: 700 }}
              >
                <span aria-hidden="true">🔄 </span>{rerouteCount} reroute{rerouteCount === 1 ? '' : 's'}
              </span>
            )}
            {viewerCount !== null && viewerCount > 0 && (
              <span
                aria-label={`${viewerCount} ${viewerCount === 1 ? 'person is' : 'people are'} watching live`}
                title={`${viewerCount} ${viewerCount === 1 ? 'person is' : 'people are'} watching live`}
                style={{ fontSize: '0.8125rem', color: NIGHT.accentGreen, fontWeight: 700 }}
              >
                <span aria-hidden="true">👀 </span>{viewerCount} watching
              </span>
            )}
            {waitingCount !== null && waitingCount > 0 && (
              <span
                aria-label={`${waitingCount} ${waitingCount === 1 ? 'group has' : 'groups have'} shared a waiting spot`}
                title={`${waitingCount} ${waitingCount === 1 ? 'group has' : 'groups have'} shared where they're waiting`}
                style={{ fontSize: '0.8125rem', color: NIGHT.accentAmber, fontWeight: 700 }}
              >
                <span aria-hidden="true">📍 </span>{waitingCount} waiting
              </span>
            )}
            <span style={{ fontSize: '0.875rem', color: NIGHT.text, fontWeight: 600 }}>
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
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
            {/* Current Waypoint - 2/3 width */}
            <div
              style={{
                flex: '2',
                minWidth: 0,
                backgroundColor: NIGHT.raised,
                padding: '0.75rem 0.875rem',
                borderRadius: '12px',
                border: `2px solid ${NIGHT.accentGreen}`,
              }}
            >
              <div style={{ fontSize: '0.75rem', color: NIGHT.textMuted, marginBottom: '0.25rem', fontWeight: 700, letterSpacing: '0.04em' }}>
                CURRENT STOP {nextWaypoint.order}/{totalWaypoints}
              </div>
              <div style={{ fontSize: '1.125rem', fontWeight: 'bold', color: NIGHT.text, marginBottom: '0.375rem', lineHeight: '1.3', overflowWrap: 'anywhere' }}>
                {nextWaypoint.name || nextWaypoint.address || 'Unnamed Waypoint'}
              </div>
              <div style={{ display: 'flex', gap: '1rem', fontSize: '0.9375rem', color: NIGHT.text, fontWeight: 600 }}>
                <div>
                  <span aria-hidden="true">📍</span> {formatDistance(distanceToWaypoint)}
                </div>
                {eta && (
                  <div>
                    <span aria-hidden="true">🕐</span> {eta}
                  </div>
                )}
              </div>
            </div>

            {/* Next Waypoint Preview - 1/3 width; tapping it skips the current stop */}
            {waypointAfterNext && !compact && (
              <button
                onClick={onSkipToNext}
                disabled={skipPending}
                aria-label={`Skip ahead to ${waypointAfterNext.name || waypointAfterNext.address || `stop ${waypointAfterNext.order}`}`}
                style={{
                  flex: '1',
                  minWidth: 0,
                  backgroundColor: NIGHT.raised,
                  color: NIGHT.text,
                  padding: '0.75rem 0.5rem',
                  borderRadius: '12px',
                  border: `2px solid ${NIGHT.accentAmber}`,
                  cursor: skipPending ? 'not-allowed' : 'pointer',
                  opacity: skipPending ? 0.6 : 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: TOUCH_TARGET.minimum,
                }}
              >
                <div style={{ fontSize: '0.75rem', color: NIGHT.accentAmber, marginBottom: '0.25rem', fontWeight: 700 }}>
                  NEXT
                </div>
                <div aria-hidden="true" style={{ fontSize: '1.25rem', marginBottom: '0.25rem' }}>
                  →
                </div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 'bold', textAlign: 'center', lineHeight: '1.2', overflowWrap: 'anywhere' }}>
                  {waypointAfterNext.name || waypointAfterNext.address || `Stop ${waypointAfterNext.order}`}
                </div>
              </button>
            )}
          </div>

          {/* Skip undo notice: the skip only happens once this goes away. */}
          {skipPending && (
            <div
              role="status"
              aria-live="polite"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                marginBottom: '0.75rem',
                padding: '0.5rem 0.5rem 0.5rem 0.875rem',
                borderRadius: '12px',
                backgroundColor: NIGHT.raised,
                border: `2px solid ${NIGHT.accentAmber}`,
                color: NIGHT.text,
                fontSize: '0.9375rem',
                fontWeight: 600,
              }}
            >
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>Skipping {pendingSkipName}</span>
              <button
                type="button"
                onClick={onUndoSkip}
                style={{
                  flexShrink: 0,
                  padding: '0.5rem 1.125rem',
                  fontSize: '1rem',
                  fontWeight: 800,
                  border: 'none',
                  borderRadius: '10px',
                  cursor: 'pointer',
                  backgroundColor: NIGHT.accentAmber,
                  color: '#1A1205',
                  minHeight: TOUCH_TARGET.recommended,
                }}
              >
                Undo
              </button>
            </div>
          )}

          {/* Primary action: one large full-width thumb target. */}
          <button
            onClick={onCompleteWaypoint}
            disabled={!canCompleteWaypoint}
            aria-label={
              canCompleteWaypoint
                ? `Mark ${nextWaypoint.name || 'current stop'} as arrived`
                : 'Arrived: get closer to the stop to mark it as arrived'
            }
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              minHeight: ARRIVED_BUTTON_HEIGHT,
              padding: '0.625rem 1rem',
              fontSize: '1.25rem',
              fontWeight: 800,
              borderRadius: '14px',
              cursor: canCompleteWaypoint ? 'pointer' : 'not-allowed',
              // Disabled stays readable: light text on a dark fill with a
              // dashed outline, plus a line saying what to do.
              background: canCompleteWaypoint
                ? `linear-gradient(135deg, ${NIGHT.arrived} 0%, ${NIGHT.arrivedDark} 100%)`
                : NIGHT.disabledBg,
              color: canCompleteWaypoint ? '#FFFFFF' : NIGHT.disabledText,
              border: canCompleteWaypoint ? '2px solid transparent' : `2px dashed ${NIGHT.border}`,
              boxShadow: canCompleteWaypoint ? '0 2px 8px rgba(0,0,0,0.4)' : 'none',
              // Override the global button:disabled fade (opacity 0.6).
              opacity: 1,
            }}
          >
            <span>✓ Arrived</span>
            {!canCompleteWaypoint && (
              <span style={{ fontSize: '0.8125rem', fontWeight: 600, marginTop: '0.125rem' }}>
                Get within 100 m of the stop
              </span>
            )}
          </button>

          {/* Secondary actions, smaller and apart from Arrived. */}
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.625rem' }}>
            {/* Manual fallback: advance to the next stop when GPS hasn't
                auto-detected arrival (pin set back from the road, weak signal). */}
            <button
              onClick={onSkipToNext}
              disabled={skipPending}
              aria-label={`Mark ${nextWaypoint.name || 'this stop'} done and move to the next stop`}
              style={{
                flex: 1,
                padding: '0.5rem 0.75rem',
                fontSize: '0.9375rem',
                fontWeight: 700,
                border: `1px solid ${NIGHT.border}`,
                borderRadius: '12px',
                background: 'transparent',
                color: NIGHT.text,
                cursor: skipPending ? 'not-allowed' : 'pointer',
                opacity: skipPending ? 0.6 : 1,
                minHeight: TOUCH_TARGET.recommended,
              }}
            >
              Skip stop ⏭
            </button>
            <button
              onClick={handleStop}
              aria-label="Stop navigation"
              style={{
                padding: '0.5rem 1rem',
                fontSize: '0.9375rem',
                fontWeight: 700,
                border: `2px solid ${NIGHT.danger}`,
                borderRadius: '12px',
                cursor: 'pointer',
                backgroundColor: 'transparent',
                color: NIGHT.danger,
                minWidth: '96px',
                minHeight: TOUCH_TARGET.recommended,
              }}
            >
              Stop
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div style={{ marginBottom: '1rem', textAlign: 'center', color: NIGHT.text }}>
            <div aria-hidden="true" style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>🎉</div>
            <div style={{ fontWeight: 700 }}>All stops completed!</div>
          </div>
          <button
            onClick={onStopNavigation}
            style={{
              width: '100%',
              padding: '1rem',
              fontSize: '1.125rem',
              fontWeight: 'bold',
              border: 'none',
              borderRadius: '14px',
              cursor: 'pointer',
              background: 'linear-gradient(135deg, #D32F2F 0%, #B71C1C 100%)',
              color: 'white',
              boxShadow: '0 2px 4px rgba(0,0,0,0.3)',
              minHeight: ARRIVED_BUTTON_HEIGHT,
            }}
          >
            Exit Navigation
          </button>
        </div>
      )}
    </div>
  );
}
