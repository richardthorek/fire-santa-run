/**
 * NavigationPanel component
 * The driving panel under the map: turn-by-turn directions for the current
 * leg, the next destination, and the Done / Skip buttons.
 *
 * Night theme: the navigator is used in a truck cab after dark, so the panel
 * uses dark surfaces with light, high-contrast text (local styles below, not
 * the app-wide colour tokens).
 */

import type { Waypoint } from '../types';
import { formatDistance } from '../utils/mapbox';
import { ARRIVAL_HINT, stopDisplayName } from '../utils/navigation';
import { TOUCH_TARGET } from '../utils/constants';
import { ManeuverIcon } from './ManeuverIcon';
import { NIGHT } from './navigatorTheme';


/** Height of the Done and Skip buttons: a large thumb target (>= 44px). */
const ACTION_BUTTON_HEIGHT = '56px';

export interface NavigationPanelProps {
  /** Current instruction from the current leg ("Head to <stop> · <distance>" at its start). */
  instruction: string;
  instructionKind: 'head-to' | 'step';
  maneuverType: string;
  maneuverModifier?: string;
  distanceToManeuver: number;
  /** The instruction after the current one on the same leg. */
  thenInstruction?: string | null;
  thenManeuverType?: string;
  thenManeuverModifier?: string;
  /** Directions for the current leg are being fetched. */
  isLoadingLeg?: boolean;
  nextWaypoint: Waypoint | null;
  /** 1-based stop number. */
  nextWaypointNumber: number | null;
  totalWaypoints: number;
  distanceToWaypoint: number;
  minutesToWaypoint?: number | null;
  eta: string | null;
  /** Minutes ahead (positive) or behind (negative) schedule. */
  scheduleVarianceMinutes?: number | null;
  canCompleteWaypoint: boolean;
  onCompleteWaypoint: () => void;
  onSkip: () => void;
  onShowAllStops: () => void;
  onStopNavigation: () => void;
  completedWaypoints: number;
  /** Live count of public viewers watching this run. */
  viewerCount?: number | null;
  /** How many opt-in viewers have shared a waiting spot along the route. */
  waitingCount?: number | null;
  rerouteCount?: number;
  /** Name of a stop whose skip is waiting out its undo window, or null. */
  pendingSkipName?: string | null;
  onUndoSkip?: () => void;
}

export function NavigationPanel({
  instruction,
  instructionKind,
  maneuverType,
  maneuverModifier,
  distanceToManeuver,
  thenInstruction = null,
  thenManeuverType,
  thenManeuverModifier,
  isLoadingLeg = false,
  nextWaypoint,
  nextWaypointNumber,
  totalWaypoints,
  distanceToWaypoint,
  minutesToWaypoint = null,
  eta,
  scheduleVarianceMinutes = null,
  canCompleteWaypoint,
  onCompleteWaypoint,
  onSkip,
  onShowAllStops,
  onStopNavigation,
  completedWaypoints,
  viewerCount = null,
  waitingCount = null,
  rerouteCount = 0,
  pendingSkipName = null,
  onUndoSkip,
}: NavigationPanelProps) {
  const skipPending = pendingSkipName !== null;
  const showViewers = viewerCount !== null && viewerCount > 0;
  const showWaiting = waitingCount !== null && waitingCount > 0;

  if (!nextWaypoint) {
    return (
      <div style={styles.panel}>
        <div style={{ marginBottom: '1rem', textAlign: 'center', color: NIGHT.text }}>
          <div aria-hidden="true" style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>🎉</div>
          <div style={{ fontWeight: 700 }}>All stops completed!</div>
        </div>
        <button onClick={onStopNavigation} style={styles.exitButton}>
          Exit Navigation
        </button>
      </div>
    );
  }

  const stopName = stopDisplayName(nextWaypoint, nextWaypointNumber ?? undefined);

  return (
    <div style={styles.panel}>
      {/* Directions, destination and status scroll (or shrink) when the panel
          is short, so Done and Skip below always stay on screen. */}
      <div data-testid="nav-panel-scroll" style={styles.scrollArea}>
        {/* (a) Turn-by-turn directions for the current leg. */}
        <section aria-label="Directions" style={styles.directions}>
          <div style={styles.directionsRow}>
            <div style={styles.iconBox}>
              <ManeuverIcon type={maneuverType} modifier={maneuverModifier} size={32} />
            </div>
            <div role="status" aria-live="polite" style={{ flex: 1, minWidth: 0 }}>
              {instructionKind === 'step' && (
                <div style={styles.distance}>In {formatDistance(distanceToManeuver)}</div>
              )}
              <div style={styles.instruction}>{instruction || `Head to ${stopName}`}</div>
              {isLoadingLeg && (
                <div style={styles.muted}>Getting directions…</div>
              )}
            </div>
          </div>
          {thenInstruction && (
            <div style={styles.thenRow}>
              <span style={styles.thenLabel}>Then</span>
              <span aria-hidden="true" style={styles.thenIcon}>
                <ManeuverIcon type={thenManeuverType ?? 'continue'} modifier={thenManeuverModifier} size={18} />
              </span>
              <span style={styles.thenText}>{thenInstruction}</span>
            </div>
          )}
        </section>

        {/* (b) Next destination. */}
        <section aria-label="Next destination" style={styles.destination}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={styles.kicker}>
              STOP {nextWaypointNumber ?? '–'} OF {totalWaypoints}
            </div>
            <div style={styles.stopName}>{stopName}</div>
          </div>
          <div style={styles.destinationStats}>
            <div style={{ fontWeight: 800 }}>{formatDistance(distanceToWaypoint)}</div>
            {minutesToWaypoint !== null && (
              <div style={styles.muted}>
                {minutesToWaypoint < 1 ? '<1 min' : `${minutesToWaypoint} min`}
                {eta ? ` · ${eta}` : ''}
              </div>
            )}
          </div>
        </section>

        {/* Secondary row: progress, schedule, reroutes, the full stop list. */}
        <div style={styles.secondary}>
          <span>
            {completedWaypoints}/{totalWaypoints} done
          </span>
          {scheduleVarianceMinutes !== null && (
            <span
              style={{
                color:
                  scheduleVarianceMinutes === 0
                    ? NIGHT.text
                    : scheduleVarianceMinutes > 0
                      ? NIGHT.accentGreen
                      : NIGHT.accentRed,
              }}
            >
              {scheduleVarianceMinutes === 0
                ? 'On time'
                : `${Math.abs(scheduleVarianceMinutes)} min ${scheduleVarianceMinutes > 0 ? 'ahead' : 'behind'}`}
            </span>
          )}
          {rerouteCount > 0 && (
            <span style={{ color: NIGHT.accentAmber }}>
              {rerouteCount} reroute{rerouteCount === 1 ? '' : 's'}
            </span>
          )}
          <button type="button" onClick={onShowAllStops} style={styles.linkButton}>
            All stops
          </button>
        </div>
      </div>

      {/* Live counts: pinned just above Done / Skip (outside the scroll area)
          so the driver always sees them, even when the panel is short. */}
      {(showViewers || showWaiting) && (
        <div data-testid="nav-panel-live-counts" style={styles.liveCounts}>
          {showViewers && (
            <span style={{ color: NIGHT.accentGreen }}>{viewerCount} watching</span>
          )}
          {showWaiting && (
            <span style={{ color: NIGHT.accentAmber }}>{waitingCount} waiting</span>
          )}
        </div>
      )}

      {/* Skip undo notice: the skip only happens once this goes away. Pinned. */}
      {skipPending && (
        <div role="status" aria-live="polite" style={styles.undo}>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>Skipping {pendingSkipName}</span>
          <button type="button" onClick={onUndoSkip} style={styles.undoButton}>
            Undo
          </button>
        </div>
      )}

      {/* (c) Done (primary) and Skip, pinned to the bottom of the panel. */}
      <div data-testid="nav-panel-actions" style={styles.actions}>
        <button
          type="button"
          onClick={onSkip}
          disabled={skipPending}
          aria-label={`Skip ${stopName}`}
          style={{
            ...styles.skipButton,
            cursor: skipPending ? 'not-allowed' : 'pointer',
            opacity: skipPending ? 0.6 : 1,
          }}
        >
          Skip
        </button>
        <button
          type="button"
          onClick={onCompleteWaypoint}
          disabled={!canCompleteWaypoint}
          aria-label={canCompleteWaypoint ? `Mark ${stopName} as done` : `Done: ${ARRIVAL_HINT.toLowerCase()}`}
          style={{
            ...styles.doneButton,
            cursor: canCompleteWaypoint ? 'pointer' : 'not-allowed',
            background: canCompleteWaypoint
              ? `linear-gradient(135deg, ${NIGHT.arrived} 0%, ${NIGHT.arrivedDark} 100%)`
              : NIGHT.disabledBg,
            color: canCompleteWaypoint ? '#FFFFFF' : NIGHT.disabledText,
            border: canCompleteWaypoint ? '2px solid transparent' : `2px dashed ${NIGHT.border}`,
          }}
        >
          <span>✓ Done</span>
          {!canCompleteWaypoint && <span style={styles.doneHint}>{ARRIVAL_HINT}</span>}
        </button>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  panel: {
    pointerEvents: 'auto',
    backgroundColor: NIGHT.surface,
    color: NIGHT.text,
    padding: '0.75rem 0.875rem calc(0.75rem + env(safe-area-inset-bottom, 0px))',
    boxShadow: '0 -4px 16px rgba(0,0,0,0.45)',
    borderTop: `1px solid ${NIGHT.border}`,
    borderRadius: '16px 16px 0 0',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.625rem',
    // Fill at most the height the navigator gives the panel; only the
    // scroll area inside gives way, never the Done / Skip row.
    maxHeight: '100%',
    minHeight: 0,
    boxSizing: 'border-box',
    overflow: 'hidden',
  },
  scrollArea: {
    flex: '1 1 auto',
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.625rem',
  },
  directions: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.375rem',
  },
  directionsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
  },
  iconBox: {
    flexShrink: 0,
    width: '52px',
    height: '52px',
    borderRadius: '12px',
    backgroundColor: 'var(--santa-red)',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  distance: {
    fontSize: '1rem',
    fontWeight: 800,
    color: NIGHT.accentAmber,
    fontVariantNumeric: 'tabular-nums',
  },
  instruction: {
    fontSize: '1.1875rem',
    fontWeight: 800,
    lineHeight: 1.25,
    overflowWrap: 'anywhere',
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  },
  muted: {
    fontSize: '0.8125rem',
    color: NIGHT.textMuted,
    fontWeight: 600,
  },
  thenRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    padding: '0.375rem 0.625rem',
    borderRadius: '10px',
    backgroundColor: NIGHT.raised,
    fontSize: '0.875rem',
    fontWeight: 600,
    minWidth: 0,
  },
  thenLabel: { color: NIGHT.textMuted, fontWeight: 700, flexShrink: 0 },
  thenIcon: { display: 'flex', flexShrink: 0 },
  thenText: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  destination: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.5rem 0.75rem',
    borderRadius: '12px',
    backgroundColor: NIGHT.raised,
    border: `2px solid ${NIGHT.accentGreen}`,
  },
  kicker: {
    fontSize: '0.75rem',
    color: NIGHT.textMuted,
    fontWeight: 700,
    letterSpacing: '0.04em',
  },
  stopName: {
    fontSize: '1.0625rem',
    fontWeight: 800,
    lineHeight: 1.25,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  destinationStats: {
    flexShrink: 0,
    textAlign: 'right',
    fontSize: '0.9375rem',
    fontVariantNumeric: 'tabular-nums',
  },
  undo: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '0.75rem',
    padding: '0.375rem 0.375rem 0.375rem 0.875rem',
    borderRadius: '12px',
    backgroundColor: NIGHT.raised,
    border: `2px solid ${NIGHT.accentAmber}`,
    fontSize: '0.9375rem',
    fontWeight: 600,
  },
  undoButton: {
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
  },
  actions: {
    flexShrink: 0,
    display: 'flex',
    gap: '0.625rem',
  },
  skipButton: {
    flex: 1,
    minHeight: ACTION_BUTTON_HEIGHT,
    padding: '0.5rem 0.75rem',
    fontSize: '1.0625rem',
    fontWeight: 800,
    border: `2px solid ${NIGHT.border}`,
    borderRadius: '14px',
    background: 'transparent',
    color: NIGHT.text,
  },
  doneButton: {
    flex: 2,
    minHeight: ACTION_BUTTON_HEIGHT,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0.375rem 0.75rem',
    fontSize: '1.1875rem',
    fontWeight: 800,
    borderRadius: '14px',
    // Override the global button:disabled fade (opacity 0.6).
    opacity: 1,
  },
  doneHint: {
    fontSize: '0.75rem',
    fontWeight: 600,
    marginTop: '0.125rem',
  },
  secondary: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: '0.875rem',
    rowGap: '0.25rem',
    fontSize: '0.8125rem',
    fontWeight: 700,
    color: NIGHT.textMuted,
  },
  // One small line (12px) so it costs little height on a phone.
  liveCounts: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    columnGap: '0.875rem',
    fontSize: '0.75rem',
    lineHeight: 1.25,
    fontWeight: 700,
    whiteSpace: 'nowrap',
    // Sit a little closer to the buttons than the panel's normal gap.
    marginBottom: '-0.25rem',
  },
  linkButton: {
    marginLeft: 'auto',
    minHeight: TOUCH_TARGET.minimum,
    padding: '0 0.5rem',
    background: 'transparent',
    border: 'none',
    color: NIGHT.text,
    fontSize: '0.875rem',
    fontWeight: 800,
    textDecoration: 'underline',
    cursor: 'pointer',
  },
  exitButton: {
    width: '100%',
    padding: '1rem',
    fontSize: '1.125rem',
    fontWeight: 'bold',
    border: 'none',
    borderRadius: '14px',
    cursor: 'pointer',
    background: 'linear-gradient(135deg, #D32F2F 0%, #B71C1C 100%)',
    color: 'white',
    minHeight: ACTION_BUTTON_HEIGHT,
  },
};
