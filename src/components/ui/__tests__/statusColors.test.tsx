import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { STATUS_COLORS, STATUS_LABELS, routeStatusToBadge, type BadgeStatus } from '../statusColors';
import { Badge } from '../Badge';
import { RouteStatusBadge } from '../../RouteStatusBadge';

const ALL: BadgeStatus[] = ['draft', 'published', 'live', 'done', 'archived'];

describe('STATUS_COLORS', () => {
  it('defines colours and a label for every status', () => {
    for (const status of ALL) {
      expect(STATUS_COLORS[status].background).toMatch(/^var\(--/);
      expect(STATUS_COLORS[status].color).toMatch(/^var\(--/);
      expect(STATUS_LABELS[status]).toBeTruthy();
    }
  });

  it('makes Live red with a pulse, and only Live pulses', () => {
    expect(STATUS_COLORS.live.background).toBe('var(--santa-red)');
    expect(STATUS_COLORS.live.pulse).toBe(true);
    expect(ALL.filter((s) => STATUS_COLORS[s].pulse)).toEqual(['live']);
  });

  it('never uses green for Live', () => {
    const live = Object.values(STATUS_COLORS.live).join(' ');
    expect(live).not.toMatch(/green|success/);
  });

  it('maps stored route statuses onto badge statuses', () => {
    expect(routeStatusToBadge('active')).toBe('live');
    expect(routeStatusToBadge('completed')).toBe('done');
    expect(routeStatusToBadge('draft')).toBe('draft');
    expect(routeStatusToBadge('published')).toBe('published');
    expect(routeStatusToBadge('archived')).toBe('archived');
  });
});

describe('Badge and RouteStatusBadge', () => {
  it('RouteStatusBadge renders an active route as the red Live badge', () => {
    const { container } = render(<RouteStatusBadge status="active" />);
    expect(screen.getByText('Live')).toBeTruthy();
    const pill = container.querySelector('[data-status="live"]') as HTMLElement;
    expect(pill.style.backgroundColor).toBe('var(--santa-red)');
    expect(container.querySelector('.ui-badge__dot')).not.toBeNull();
  });

  it('Badge uses the same map as RouteStatusBadge', () => {
    const { container } = render(<Badge status="live" />);
    const pill = container.querySelector('[data-status="live"]') as HTMLElement;
    expect(pill.style.backgroundColor).toBe(STATUS_COLORS.live.background);
  });
});
