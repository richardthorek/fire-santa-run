import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../../auth/apiToken', () => ({ getApiAuthHeaders: async () => ({}) }));

import { PrintMenu } from '../PrintMenu';
import type { Route } from '../../types';

const route = { id: 'r1', brigadeId: 'b1', name: 'Northside Santa Run', status: 'published' } as unknown as Route;

describe('PrintMenu', () => {
  afterEach(cleanup);

  it('puts the run plan, the poster and the turn-by-turn list in one place, with the same PDF controls', () => {
    render(<PrintMenu route={route} canPrintTurnByTurn onOpenTurnByTurn={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Run plan' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Poster' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download PDF (A3): run plan' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download PDF (A3): poster' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /No A3 printer\? Download the A4 version/ })).toHaveLength(2);
  });

  it('opens the turn-by-turn list, and disables it with no directions', () => {
    const open = vi.fn();
    const { rerender } = render(<PrintMenu route={route} canPrintTurnByTurn onOpenTurnByTurn={open} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Open the list to print/ }));
    expect(open).toHaveBeenCalled();
    rerender(<PrintMenu route={route} canPrintTurnByTurn={false} onOpenTurnByTurn={open} onClose={() => {}} />);
    expect((screen.getByRole('button', { name: /Open the list to print/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
