/**
 * NavigationHeader component
 * Compact bar over the top of the navigator map: which stop the truck is
 * heading to, whether it is on the current leg, and the menu button.
 *
 * Turn-by-turn directions live in the driving panel under the map. The
 * off-route state here is about the CURRENT LEG only and never shows a turn
 * distance.
 */

import { Menu, X } from 'lucide-react';
import { FLOATING_PANEL, TOUCH_TARGET, Z_INDEX } from '../utils/constants';
import { legStatusText, type NavigationLegStatus } from '../utils/navigation';
import { NAV } from './navigatorTheme';


export interface NavigationHeaderProps {
  /** 1-based number of the stop being driven to, or null when all are done. */
  stopNumber: number | null;
  totalStops: number;
  stopName: string | null;
  status: NavigationLegStatus;
  isPaused?: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
}

export function NavigationHeader({
  stopNumber,
  totalStops,
  stopName,
  status,
  isPaused = false,
  menuOpen,
  onToggleMenu,
}: NavigationHeaderProps) {
  const offLeg = status === 'off-route' || status === 'rerouting';
  return (
    <div
      role="region"
      aria-label="Run status"
      style={{
        position: 'relative',
        zIndex: Z_INDEX.floatingPanel,
        pointerEvents: 'auto',
        // Off route: deep orange with white text (AA) in both themes.
        backgroundColor: offLeg ? 'rgba(191, 54, 12, 0.96)' : NAV.overlaySurface,
        backdropFilter: FLOATING_PANEL.backdrop.blur,
        color: offLeg ? '#F5F7FA' : NAV.text,
        padding: '0.375rem 0.375rem 0.375rem 0.875rem',
        display: 'flex',
        alignItems: 'center',
        gap: '0.5rem',
        boxShadow: FLOATING_PANEL.shadow.standard,
        borderRadius: FLOATING_PANEL.borderRadius.standard,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.04em', opacity: 0.9 }}>
          {stopNumber !== null ? `STOP ${stopNumber} OF ${totalStops}` : `${totalStops} STOPS`}
          {isPaused ? ' · PAUSED' : ''}
        </div>
        <div
          role="status"
          aria-live="polite"
          style={{
            fontSize: '0.9375rem',
            fontWeight: 800,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {legStatusText(status, stopName)}
        </div>
      </div>
      <button
        type="button"
        onClick={onToggleMenu}
        aria-expanded={menuOpen}
        aria-controls="navigator-menu"
        aria-label={menuOpen ? 'Close menu' : 'Open menu: voice, screen, pause and end run'}
        style={{
          flexShrink: 0,
          width: TOUCH_TARGET.recommended,
          height: TOUCH_TARGET.recommended,
          borderRadius: '12px',
          border: `1px solid ${offLeg ? 'rgba(255,255,255,0.35)' : NAV.controlBorder}`,
          background: offLeg ? 'rgba(255,255,255,0.12)' : NAV.controlBg,
          color: 'inherit',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          padding: 0,
        }}
      >
        {menuOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
      </button>
    </div>
  );
}
