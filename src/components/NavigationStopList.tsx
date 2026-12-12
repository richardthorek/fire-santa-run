/**
 * NavigationStopList component
 * The full list of stops for the run, opened from the driving panel's
 * "All stops" link or the menu. Kept off the main screen so the map and the
 * directions get the room.
 */

import { useEffect, useRef } from 'react';
import type { Waypoint } from '../types';
import { stopDisplayName } from '../utils/navigation';
import { TOUCH_TARGET, Z_INDEX } from '../utils/constants';
import { NIGHT } from './navigatorTheme';

export interface NavigationStopListProps {
  waypoints: Waypoint[];
  currentStopId: string | null;
  skippedWaypointIds: string[];
  onClose: () => void;
}

export function NavigationStopList({ waypoints, currentStopId, skippedWaypointIds, onClose }: NavigationStopListProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="navigator-stop-list-title" style={styles.backdrop}>
      <div style={styles.sheet}>
        <div style={styles.header}>
          <h2 id="navigator-stop-list-title" style={styles.title}>All stops</h2>
          <button ref={closeRef} type="button" onClick={onClose} style={styles.close}>
            Close
          </button>
        </div>
        <ol style={styles.list}>
          {waypoints.map((wp, index) => {
            const skipped = skippedWaypointIds.includes(wp.id);
            const current = wp.id === currentStopId;
            const state = skipped ? 'Skipped' : wp.isCompleted ? 'Done' : current ? 'Next' : '';
            return (
              <li
                key={wp.id}
                aria-current={current ? 'step' : undefined}
                style={{
                  ...styles.row,
                  ...(current ? { border: `2px solid ${NIGHT.accentGreen}` } : null),
                }}
              >
                <span style={styles.number}>{index + 1}</span>
                <span style={styles.name}>{stopDisplayName(wp, index + 1)}</span>
                {state && (
                  <span
                    style={{
                      ...styles.state,
                      color: skipped ? NIGHT.accentAmber : wp.isCompleted ? NIGHT.accentGreen : NIGHT.text,
                    }}
                  >
                    {state}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: Z_INDEX.modal,
    background: 'rgba(0,0,0,0.55)',
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: '640px',
    maxHeight: '80%',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: NIGHT.surface,
    color: NIGHT.text,
    borderRadius: '16px 16px 0 0',
    border: `1px solid ${NIGHT.border}`,
    padding: '0.75rem 0.875rem calc(0.75rem + env(safe-area-inset-bottom, 0px))',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '0.5rem',
  },
  title: { margin: 0, fontSize: '1.125rem', fontWeight: 800, color: NIGHT.text },
  close: {
    minHeight: TOUCH_TARGET.recommended,
    padding: '0 1rem',
    borderRadius: '12px',
    border: `1px solid ${NIGHT.border}`,
    background: 'transparent',
    color: NIGHT.text,
    fontWeight: 700,
    cursor: 'pointer',
  },
  list: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.375rem',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.5rem 0.75rem',
    borderRadius: '10px',
    backgroundColor: NIGHT.raised,
    border: `2px solid transparent`,
  },
  number: {
    flexShrink: 0,
    width: '28px',
    height: '28px',
    borderRadius: '50%',
    backgroundColor: NIGHT.border,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 800,
    fontSize: '0.875rem',
  },
  name: { flex: 1, minWidth: 0, fontWeight: 700, overflowWrap: 'anywhere' },
  state: { flexShrink: 0, fontSize: '0.8125rem', fontWeight: 800 },
};
