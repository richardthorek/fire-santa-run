import type { CSSProperties } from 'react';

interface StopPromptProps {
  onStopNow: () => void;
  onStopIn: (hours: number) => void;
  onExtend: () => void;
}

const panelStyle: CSSProperties = {
  background: 'var(--surface, #fff)',
  borderRadius: 'var(--border-radius-lg, 16px)',
  boxShadow: 'var(--ui-shadow-lg, 0 8px 24px rgba(0,0,0,0.18))',
  padding: '16px',
  margin: '12px',
  display: 'grid',
  gap: '10px',
};

const buttonBase: CSSProperties = {
  minHeight: '44px',
  borderRadius: 'var(--border-radius, 10px)',
  border: '1px solid var(--santa-red, #D8232A)',
  background: '#fff',
  color: 'var(--santa-red, #D8232A)',
  fontWeight: 700,
  fontSize: '1rem',
  cursor: 'pointer',
};

/**
 * Shown when every stop is done. The run stays live until the driver picks
 * how it ends: stop now, stop in an hour or two (the run stays live at its
 * last stop until then), or extend. Ends at midnight regardless.
 */
export function StopPrompt({ onStopNow, onStopIn, onExtend }: StopPromptProps) {
  return (
    <div role="dialog" aria-labelledby="stop-prompt-title" style={panelStyle}>
      <h2 id="stop-prompt-title" style={{ margin: 0, fontFamily: 'var(--font-display, inherit)', fontSize: '1.2rem' }}>
        Driving finished
      </h2>
      <p style={{ margin: 0 }}>Santa is still at the last stop. When should the Santa run show as ended?</p>
      <button type="button" onClick={onStopNow} style={{ ...buttonBase, background: 'var(--santa-red, #D8232A)', color: '#fff' }}>
        Show run ended now
      </button>
      <button type="button" onClick={() => onStopIn(1)} style={buttonBase}>
        Show run ended in 1 hour
      </button>
      <button type="button" onClick={() => onStopIn(2)} style={buttonBase}>
        Show run ended in 2 hours
      </button>
      <button type="button" onClick={onExtend} style={buttonBase}>
        Extend by 1 hour
      </button>
    </div>
  );
}
