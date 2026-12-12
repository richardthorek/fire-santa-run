import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { NavigationPanel, type NavigationPanelProps } from '../NavigationPanel';
import { legStatusText } from '../../utils/navigation';
import { NavigationHeader } from '../NavigationHeader';
import { ARRIVAL_RADIUS_M } from '../../utils/navigation';
import type { Waypoint } from '../../types';

const stop: Waypoint = { id: 'wp-1', name: 'Oak St', coordinates: [151.2, -33.86], order: 1, isCompleted: false };

function renderPanel(overrides: Partial<NavigationPanelProps> = {}) {
  const props: NavigationPanelProps = {
    instruction: 'Turn left onto Pine St',
    instructionKind: 'step',
    maneuverType: 'turn',
    maneuverModifier: 'left',
    distanceToManeuver: 120,
    thenInstruction: 'Turn right onto Elm St',
    thenManeuverType: 'turn',
    thenManeuverModifier: 'right',
    nextWaypoint: stop,
    nextWaypointNumber: 2,
    totalWaypoints: 5,
    distanceToWaypoint: 640,
    minutesToWaypoint: 3,
    eta: '6:42 PM',
    canCompleteWaypoint: false,
    onCompleteWaypoint: vi.fn(),
    onSkip: vi.fn(),
    onShowAllStops: vi.fn(),
    onStopNavigation: vi.fn(),
    completedWaypoints: 1,
    ...overrides,
  };
  render(<NavigationPanel {...props} />);
  return props;
}

describe('NavigationPanel', () => {
  afterEach(cleanup);

  it('shows the directions, one "then" line, and the next destination', () => {
    renderPanel();
    expect(screen.getByText('In 120m')).toBeTruthy();
    expect(screen.getByText('Turn left onto Pine St')).toBeTruthy();
    expect(screen.getByText('Turn right onto Elm St')).toBeTruthy();
    expect(screen.getByText('STOP 2 OF 5')).toBeTruthy();
    expect(screen.getByText('Oak St')).toBeTruthy();
    expect(screen.getByText('640m')).toBeTruthy();
    expect(screen.getByText('3 min · 6:42 PM')).toBeTruthy();
  });

  it('shows the "Head to" opening without a separate turn distance', () => {
    renderPanel({ instruction: 'Head to Oak St · 640m', instructionKind: 'head-to', thenInstruction: null });
    expect(screen.getByText('Head to Oak St · 640m')).toBeTruthy();
    expect(screen.queryByText(/^In /)).toBeNull();
  });

  it(`uses the ${ARRIVAL_RADIUS_M} m arrival radius in the Done hint`, () => {
    renderPanel();
    expect(screen.getByText(`Get within ${ARRIVAL_RADIUS_M} m of the stop`)).toBeTruthy();
    expect(screen.queryByText(/100 m/)).toBeNull();
    const done = screen.getByRole('button', { name: /^Done:/ }) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
  });

  it('has Done (primary) and Skip buttons, each at least 44px tall', () => {
    const props = renderPanel({ canCompleteWaypoint: true });
    const done = screen.getByRole('button', { name: 'Mark Oak St as done' });
    const skip = screen.getByRole('button', { name: 'Skip Oak St' });
    for (const button of [done, skip]) {
      expect(parseInt(button.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    }
    expect(Number(done.style.flexGrow || done.style.flex.split(' ')[0])).toBeGreaterThan(
      Number(skip.style.flexGrow || skip.style.flex.split(' ')[0]),
    );
    fireEvent.click(done);
    fireEvent.click(skip);
    expect(props.onCompleteWaypoint).toHaveBeenCalledTimes(1);
    expect(props.onSkip).toHaveBeenCalledTimes(1);
  });

  it('pins Done and Skip below the scrolling directions, so they never scroll out of view', () => {
    renderPanel({ canCompleteWaypoint: true, pendingSkipName: 'Elm St', onUndoSkip: vi.fn() });
    const scroll = screen.getByTestId('nav-panel-scroll');
    const actions = screen.getByTestId('nav-panel-actions');
    // Directions, destination and status live in the scroll area...
    expect(scroll.style.overflowY).toBe('auto');
    expect(scroll.style.minHeight).toBe('0px');
    expect(scroll.contains(screen.getByText('Turn left onto Pine St'))).toBe(true);
    expect(scroll.contains(screen.getByRole('button', { name: 'All stops' }))).toBe(true);
    // ...and Done / Skip (and the undo notice) sit outside it, at the bottom, never shrinking.
    expect(scroll.contains(actions)).toBe(false);
    expect(actions.parentElement).toBe(scroll.parentElement);
    expect(actions.parentElement?.lastElementChild).toBe(actions);
    expect(actions.style.flexShrink).toBe('0');
    expect(scroll.contains(screen.getByRole('button', { name: 'Undo' }))).toBe(false);
    expect(actions.contains(screen.getByRole('button', { name: 'Mark Oak St as done' }))).toBe(true);
    expect(actions.contains(screen.getByRole('button', { name: 'Skip Oak St' }))).toBe(true);
    // The panel itself never grows past the box the navigator gives it.
    const panel = actions.parentElement as HTMLElement;
    expect(panel.style.maxHeight).toBe('100%');
    expect(panel.style.overflow).toBe('hidden');
  });

  it('keeps the full stop list behind an "All stops" link', () => {
    const props = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'All stops' }));
    expect(props.onShowAllStops).toHaveBeenCalledTimes(1);
  });
});

describe('NavigationHeader', () => {
  afterEach(cleanup);

  it('is compact: stop number, leg status and a menu button, no turn distance', () => {
    render(
      <NavigationHeader
        stopNumber={2}
        totalStops={5}
        stopName="Oak St"
        status="off-route"
        menuOpen={false}
        onToggleMenu={() => {}}
      />,
    );
    expect(screen.getByText('STOP 2 OF 5')).toBeTruthy();
    expect(screen.getByText(legStatusText('off-route', 'Oak St'))).toBeTruthy();
    expect(screen.getByRole('button', { name: /Open menu/ })).toBeTruthy();
    expect(screen.queryByText(/\d+\s?m\b/)).toBeNull();
  });
});
