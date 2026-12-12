import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NextRunStrip } from '../NextRunStrip';
import type { Route } from '../../types';

const route = {
  id: 'r1',
  brigadeId: 'b1',
  name: 'Northside Santa Run',
  status: 'published',
  date: '2099-12-24',
  startTime: '19:30',
  timeZone: 'Australia/Sydney',
  waypoints: [],
} as unknown as Route;

describe('NextRunStrip', () => {
  afterEach(cleanup);

  it('shows the run on one strip with Open run as the primary action', () => {
    render(<MemoryRouter><NextRunStrip route={route} /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Northside Santa Run' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open run' }).getAttribute('href')).toBe('/routes/r1');
    expect(screen.getByText(/^in \d+d \d+h$/)).toBeTruthy();
  });

  it('keeps share and run-plan actions collapsed behind More', () => {
    const onShare = vi.fn();
    render(<MemoryRouter><NextRunStrip route={route} onShare={onShare} /></MemoryRouter>);
    const more = screen.getByRole('button', { name: /More/ });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /Share Northside/ })).toBeNull();
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /Share Northside/ }));
    expect(onShare).toHaveBeenCalledWith(route);
    expect(screen.getByRole('button', { name: /Email me the plan/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeTruthy();
  });
});
