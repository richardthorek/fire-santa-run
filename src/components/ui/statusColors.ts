/**
 * The ONE status colour map. Every status pill, dot or chip in the app should
 * read its colours from here so a status looks the same on every screen.
 *
 * Decision: Live is RED (the brand "Santa is out now" colour) with a pulsing
 * dot. Done is green, published is blue, draft and archived are neutral.
 *
 * Values are design-token references only (src/index.css), so dark mode
 * follows the tokens automatically.
 */
import type { RouteStatus } from '../../types';

export type BadgeStatus = 'draft' | 'published' | 'live' | 'done' | 'archived';

export interface StatusColors {
  background: string;
  color: string;
  border: string;
  /** Show a pulsing dot (only Live). */
  pulse: boolean;
}

export const STATUS_COLORS: Readonly<Record<BadgeStatus, StatusColors>> = {
  draft: { background: 'var(--hairline)', color: 'var(--slate-500)', border: 'var(--hairline)', pulse: false },
  published: { background: 'var(--surface-info)', color: 'var(--text-info-strong)', border: 'var(--surface-info)', pulse: false },
  live: { background: 'var(--santa-red)', color: 'var(--snow)', border: 'var(--santa-red)', pulse: true },
  done: { background: 'var(--surface-success)', color: 'var(--text-success-strong)', border: 'var(--surface-success)', pulse: false },
  archived: { background: 'var(--paper)', color: 'var(--slate-500)', border: 'var(--hairline)', pulse: false },
};

export const STATUS_LABELS: Readonly<Record<BadgeStatus, string>> = {
  draft: 'Draft',
  published: 'Published',
  live: 'Live',
  done: 'Completed',
  archived: 'Archived',
};

/** Map the stored route status onto the shared badge status. */
export function routeStatusToBadge(status: RouteStatus): BadgeStatus {
  switch (status) {
    case 'active':
      return 'live';
    case 'completed':
      return 'done';
    default:
      return status;
  }
}
