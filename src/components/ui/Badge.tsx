import type { ReactNode } from 'react';
import { STATUS_COLORS, STATUS_LABELS, type BadgeStatus } from './statusColors';
import './ui.css';

export interface BadgeProps {
  status: BadgeStatus;
  /** Defaults to the standard label for the status. */
  children?: ReactNode;
  /** Optional leading icon (ignored for Live, which shows the pulsing dot). */
  icon?: ReactNode;
  className?: string;
}

/** Status pill. Colours come from the single STATUS_COLORS map. */
export function Badge({ status, children, icon, className = '' }: BadgeProps) {
  const colors = STATUS_COLORS[status];
  return (
    <span
      className={`ui-badge ui-badge--${status} ${className}`.trim()}
      data-status={status}
      style={{
        backgroundColor: colors.background,
        color: colors.color,
        borderColor: colors.border,
      }}
    >
      {colors.pulse ? <span className="ui-badge__dot" aria-hidden="true" /> : icon}
      <span>{children ?? STATUS_LABELS[status]}</span>
    </span>
  );
}
