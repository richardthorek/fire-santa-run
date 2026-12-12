/**
 * NavigationMenu component
 * The navigator's small menu, opened from the header: voice, keep screen on,
 * pause for viewers, the full stop list, leaving the navigator, and ending
 * the run (held down so a brush of the thumb can't end it).
 */

import { useEffect } from 'react';
import { List, LogOut, Moon, OctagonAlert, Pause, Play, Sun, Volume2, VolumeX } from 'lucide-react';
import { HoldToConfirmButton } from './HoldToConfirmButton';
import { TOUCH_TARGET, Z_INDEX } from '../utils/constants';
import { NIGHT } from './navigatorTheme';

export interface NavigationMenuProps {
  voiceEnabled: boolean;
  onToggleVoice: () => void;
  wakeLockSupported: boolean;
  keepScreenOn: boolean;
  onToggleKeepScreenOn: () => void;
  isPaused: boolean;
  onTogglePause: () => void;
  onShowAllStops: () => void;
  onExit: () => void;
  onEndRun: () => void;
  onClose: () => void;
}

export function NavigationMenu({
  voiceEnabled,
  onToggleVoice,
  wakeLockSupported,
  keepScreenOn,
  onToggleKeepScreenOn,
  isPaused,
  onTogglePause,
  onShowAllStops,
  onExit,
  onEndRun,
  onClose,
}: NavigationMenuProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div id="navigator-menu" role="group" aria-label="Navigator menu" style={styles.menu}>
      <button type="button" onClick={onToggleVoice} aria-pressed={voiceEnabled} style={styles.item}>
        {voiceEnabled ? <Volume2 size={20} aria-hidden="true" /> : <VolumeX size={20} aria-hidden="true" />}
        Voice {voiceEnabled ? 'on' : 'off'}
      </button>
      {wakeLockSupported ? (
        <button type="button" onClick={onToggleKeepScreenOn} aria-pressed={keepScreenOn} aria-label="Keep screen on" style={styles.item}>
          {keepScreenOn ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
          {keepScreenOn ? 'Screen stays on' : 'Screen may sleep'}
        </button>
      ) : (
        <div style={styles.note}>Keep the screen on manually on this device.</div>
      )}
      <button
        type="button"
        onClick={onTogglePause}
        aria-pressed={isPaused}
        aria-label={isPaused ? 'Resume run for viewers' : 'Pause run for viewers'}
        style={styles.item}
      >
        {isPaused ? <Play size={20} aria-hidden="true" /> : <Pause size={20} aria-hidden="true" />}
        {isPaused ? 'Resume for viewers' : 'Pause for viewers'}
      </button>
      <button type="button" onClick={onShowAllStops} style={styles.item}>
        <List size={20} aria-hidden="true" />
        All stops
      </button>
      <button type="button" onClick={onExit} style={styles.item}>
        <LogOut size={20} aria-hidden="true" />
        Exit navigator
      </button>
      <HoldToConfirmButton
        label="End run: hold for 1.5 seconds to end the run and tell viewers Santa has been called away"
        onConfirm={onEndRun}
        style={{ ...styles.item, ...styles.endRun }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
          <OctagonAlert size={20} aria-hidden="true" />
          <span aria-hidden="true">Hold to end run</span>
        </span>
      </HoldToConfirmButton>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  menu: {
    pointerEvents: 'auto',
    alignSelf: 'flex-end',
    width: 'min(280px, 100%)',
    zIndex: Z_INDEX.modal,
    display: 'flex',
    flexDirection: 'column',
    gap: '0.25rem',
    padding: '0.375rem',
    borderRadius: '14px',
    backgroundColor: NIGHT.surface,
    border: `1px solid ${NIGHT.border}`,
    boxShadow: 'var(--ui-shadow)',
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.625rem',
    width: '100%',
    minHeight: TOUCH_TARGET.recommended,
    padding: '0 0.75rem',
    border: 'none',
    borderRadius: '10px',
    background: 'transparent',
    color: NIGHT.text,
    fontSize: '0.9375rem',
    fontWeight: 700,
    textAlign: 'left',
    cursor: 'pointer',
  },
  endRun: {
    marginTop: '0.25rem',
    backgroundColor: 'var(--santa-red)',
    color: 'white',
  },
  note: {
    padding: '0.5rem 0.75rem',
    color: NIGHT.textMuted,
    fontSize: '0.8125rem',
    fontWeight: 600,
  },
};
