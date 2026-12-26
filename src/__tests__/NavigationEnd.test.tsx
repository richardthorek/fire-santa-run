/**
 * Ending a run from the navigator: the run must be stored as finished even
 * when the save fails, and viewers must be told before the save is tried.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Route } from '../types';

const h = vi.hoisted(() => ({
  saveRoute: vi.fn(),
  enqueueAction: vi.fn(),
  broadcastRunCompleted: vi.fn(),
  broadcastRunStatus: vi.fn(),
  navOptions: null as null | { onRouteComplete: (n: number, r: unknown) => Promise<void> },
  toggleMenu: null as null | (() => void),
  endRun: null as null | (() => void),
}));

vi.mock('../storage/syncQueue', () => ({ enqueueAction: h.enqueueAction }));
vi.mock('../hooks', () => ({
  useNavigation: (options: { route: Route; onRouteComplete: (n: number, r: unknown) => Promise<void> }) => {
    h.navOptions = options;
    return {
      navigationState: { isNavigating: true, completedWaypointIds: [], skippedWaypointIds: [], nextWaypoint: null },
      position: { coordinates: [151, -33], timestamp: 1, heading: null, speed: null, accuracy: 5 }, locationError: null, permission: 'granted', updatedRoute: options.route, leg: null,
      startNavigation: vi.fn(), stopNavigation: vi.fn(), completeWaypoint: vi.fn(), skipWaypoint: vi.fn(),
    };
  },
  useRoutes: () => ({ saveRoute: h.saveRoute }),
  useLocationBroadcast: () => ({
    isOnline: true, viewerCount: 0, viewerPins: null, broadcastRunCompleted: h.broadcastRunCompleted,
    broadcastRunStatus: h.broadcastRunStatus, sendRouteUpdate: vi.fn(), broadcastHealth: 'ok', lastSuccessfulBroadcastAt: null,
  }),
  useMediaSession: vi.fn(),
  useSessionExpiry: () => ({ remainingMs: null }),
  useSessionKeepAlive: vi.fn(),
}));
vi.mock('../components/NavigationMap', () => ({ NavigationMap: () => null }));
vi.mock('../components/NavigationHeader', () => ({
  NavigationHeader: ({ onToggleMenu }: { onToggleMenu: () => void }) => { h.toggleMenu = onToggleMenu; return null; },
}));
vi.mock('../components/NavigationPanel', () => ({ NavigationPanel: () => null }));
vi.mock('../components/NavigationMenu', () => ({
  NavigationMenu: ({ onEndRun }: { onEndRun: () => void }) => { h.endRun = onEndRun; return null; },
}));
vi.mock('../components/ui/dialogContext', () => ({ useDialog: () => ({ confirm: vi.fn(), alert: vi.fn() }) }));

import { NavigationView } from '../pages/NavigationView';

const route = {
  id: 'r1', brigadeId: 'b1', name: 'Run', date: '2026-12-24', startTime: '17:00', status: 'active',
  startedAt: new Date(Date.now() - 600_000).toISOString(), waypoints: [], createdAt: '',
} as Route;

const open = (r: Route, onComplete = vi.fn(), onExit = vi.fn()) => {
  render(<MemoryRouter><NavigationView route={r} onComplete={onComplete} onExit={onExit} /></MemoryRouter>);
  return { onComplete, onExit };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.saveRoute.mockResolvedValue(undefined);
});

describe('ending a run from the navigator', () => {
  it('keeps the run live after the last stop until the driver chooses to stop', async () => {
    const { onExit } = open(route);
    await act(async () => { await h.navOptions!.onRouteComplete(0, route); });

    expect(screen.getByRole('dialog', { name: 'Driving finished' })).toBeTruthy();
    expect(h.saveRoute).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });

  it('stop in an hour leaves the navigator and keeps the run live until then', async () => {
    const { onExit } = open(route);
    await act(async () => { await h.navOptions!.onRouteComplete(0, route); });
    fireEvent.click(screen.getByRole('button', { name: 'Show run ended in 1 hour' }));

    expect(h.broadcastRunStatus).toHaveBeenLastCalledWith('active', undefined, expect.any(String));
    expect(h.saveRoute).not.toHaveBeenCalled();
    expect(onExit).toHaveBeenCalled();
  });

  it('tells viewers, then queues the finished run when the save fails', async () => {
    h.saveRoute.mockRejectedValue(new Error('no signal'));
    const { onComplete } = open(route);
    await act(async () => { await h.navOptions!.onRouteComplete(1, route); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show run ended now' })); });

    expect(h.broadcastRunCompleted.mock.invocationCallOrder[0]).toBeLessThan(h.saveRoute.mock.invocationCallOrder[0]);
    expect(h.enqueueAction).toHaveBeenCalledWith({
      type: 'save-route', brigadeId: 'b1', payload: expect.objectContaining({ id: 'r1', status: 'completed' }),
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('stores a run that was called away as ended early', async () => {
    const { onExit } = open(route);
    act(() => h.toggleMenu!());
    act(() => h.endRun!());
    expect(h.broadcastRunStatus).toHaveBeenCalledWith('aborted', expect.any(String));
    await waitFor(() => expect(h.saveRoute).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed', endedEarly: true, actualDuration: expect.any(Number) }),
    ));
    expect(onExit).toHaveBeenCalled();
  });

  it('does not complete a planned run that was never started', () => {
    open({ ...route, status: 'published' });
    act(() => h.toggleMenu!());
    act(() => h.endRun!());
    expect(h.saveRoute).not.toHaveBeenCalled();
  });
});
