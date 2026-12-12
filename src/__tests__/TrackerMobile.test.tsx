/**
 * Public tracker, mobile layout: the one status line, the one Share action,
 * the one-line header and the bottom sheet.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  describeStatusLine,
  estimatedLabel,
  TrackingHeader,
  TrackingShareButton,
  TrackingSheet,
  TrackingStatusLine,
  shareRouteOrFallback,
} from '../pages/tracking';
import type { StatusLineInput } from '../pages/tracking';
import type { Route } from '../types';

const route = {
  id: 'r1',
  name: 'Northside Santa Run',
  date: '2026-12-24',
  startTime: '19:30',
  timeZone: 'Australia/Sydney',
  status: 'published',
  shareableLink: 'https://santa.example/track/r1',
  waypoints: [],
} as unknown as Route;

const base: StatusLineInput = {
  routeStatus: 'published',
  runStatus: null,
  runStatusMessage: null,
  hasLocation: false,
  street: null,
  suburb: null,
  distanceToNext: null,
  nextStopEta: null,
  completedStops: 0,
  totalStops: 5,
  countdownComplete: false,
  minutesRunLate: null,
  startClock: '12:30 pm',
  isSignalStale: false,
  staleMinutes: 0,
  isReconnecting: false,
  viewerCount: null,
};

describe('describeStatusLine', () => {
  it('not started: one line with the start and stop count, and the countdown', () => {
    const s = describeStatusLine(base);
    expect(s).toEqual({ tone: 'waiting', title: 'Not started yet', detail: 'Starts 12:30 pm · 5 stops', showCountdown: true });
  });

  it('due: starting any minute, no countdown', () => {
    const s = describeStatusLine({ ...base, countdownComplete: true });
    expect(s.tone).toBe('due');
    expect(s.title).toBe('Starting any minute');
    expect(s.showCountdown).toBe(false);
  });

  it('late: running a little late, in the same line', () => {
    const s = describeStatusLine({ ...base, countdownComplete: true, minutesRunLate: 12 });
    expect(s.title).toBe('Running a little late');
    expect(s.detail).toContain('Was due 12:30 pm');
    expect(s.showCountdown).toBe(false);
  });

  it('active but no fix yet: waiting for the signal', () => {
    const s = describeStatusLine({ ...base, routeStatus: 'active' });
    expect(s.title).toBe('Starting now · 5 stops');
    expect(s.detail).toBe('Waiting for Santa’s signal');
  });

  it('live: progress, street, estimated next-stop time and viewer count', () => {
    const s = describeStatusLine({
      ...base,
      routeStatus: 'active',
      hasLocation: true,
      street: 'Main Rd',
      nextStopEta: '12:40 PM',
      completedStops: 2,
      viewerCount: 12,
    });
    expect(s.tone).toBe('live');
    expect(s.title).toBe('Live now · 2 of 5 stops');
    expect(s.detail).toBe('On Main Rd · next stop est. 12:40 pm · 12 watching');
    expect(s.showCountdown).toBe(false);
  });

  it('live without a street falls back to the distance from the next stop', () => {
    const s = describeStatusLine({ ...base, hasLocation: true, distanceToNext: '350 m', completedStops: 1 });
    expect(s.detail).toBe('350 m from next stop');
  });

  it('paused: shown in the status line with the crew message', () => {
    const s = describeStatusLine({ ...base, hasLocation: true, runStatus: 'paused', runStatusMessage: 'Back in 5', completedStops: 2 });
    expect(s.tone).toBe('warn');
    expect(s.title).toBe('Paused · 2 of 5 stops');
    expect(s.detail).toBe('Back in 5');
  });

  it('stale signal: last seen, in the status line', () => {
    const s = describeStatusLine({ ...base, hasLocation: true, isSignalStale: true, staleMinutes: 3, completedStops: 2 });
    expect(s.tone).toBe('warn');
    expect(s.title).toBe('Last seen 3 min ago · 2 of 5 stops');
    expect(s.detail).toContain('signal may be patchy');
  });

  it('reconnecting wins over a stale signal', () => {
    const s = describeStatusLine({ ...base, hasLocation: true, isSignalStale: true, isReconnecting: true, staleMinutes: 3 });
    expect(s.title.startsWith('Reconnecting…')).toBe(true);
  });

  it('aborted and finished runs have no countdown', () => {
    expect(describeStatusLine({ ...base, runStatus: 'aborted' }).title).toBe('Run stopped');
    expect(describeStatusLine({ ...base, routeStatus: 'completed' }).title).toBe('Run finished');
  });
});

describe('estimatedLabel', () => {
  it('labels stop times as estimates', () => {
    expect(estimatedLabel('12:40 pm')).toBe('Est. 12:40 pm');
    expect(estimatedLabel('12:40 PM', true)).toBe('est. 12:40 pm');
  });
});

describe('TrackingStatusLine', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the countdown only before the start', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T07:00:00Z')); // 6 pm Sydney, 90 min before
    const onDone = vi.fn();
    const { rerender } = render(
      <TrackingStatusLine status={describeStatusLine(base)} startDate="2026-12-24" startTime="19:30" timeZone="Australia/Sydney" onCountdownComplete={onDone} />,
    );
    expect(screen.getByText('Not started yet')).toBeTruthy();
    expect(screen.getByTestId('status-countdown').textContent).toContain('01:30:00');
    expect(screen.getAllByText(/Not started yet/)).toHaveLength(1);

    rerender(
      <TrackingStatusLine
        status={describeStatusLine({ ...base, hasLocation: true, completedStops: 2, street: 'Main Rd' })}
        startDate="2026-12-24"
        startTime="19:30"
        timeZone="Australia/Sydney"
        onCountdownComplete={onDone}
      />,
    );
    expect(screen.queryByTestId('status-countdown')).toBeNull();
    expect(screen.getByText('Live now · 2 of 5 stops')).toBeTruthy();
    expect(screen.getByTestId('tracking-status-line').querySelector('.tracker-live-dot')).not.toBeNull();
  });

  it('reports completion when the start has passed', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T09:00:00Z'));
    const onDone = vi.fn();
    render(
      <TrackingStatusLine status={describeStatusLine(base)} startDate="2026-12-24" startTime="19:30" timeZone="Australia/Sydney" onCountdownComplete={onDone} />,
    );
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('TrackingHeader', () => {
  it('holds the title and a short date only', () => {
    const { container } = render(<TrackingHeader route={route} demo={false} runTimeZone="Australia/Sydney" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Northside Santa Run');
    expect(container.textContent).toMatch(/Thu 24 Dec · \d{1,2}:\d{2}\s?[ap]m/i);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/Not started yet/)).toBeNull();
    expect(screen.queryByText('DEMO')).toBeNull();
    expect(container.querySelector('[data-map-inset="top"]')).not.toBeNull();
  });

  it('shows the DEMO pill in demo mode only', () => {
    render(<TrackingHeader route={route} demo runTimeZone="Australia/Sydney" />);
    expect(screen.getByText('DEMO')).toBeTruthy();
  });
});

describe('single Share action', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    // @ts-expect-error test cleanup of an optional browser API
    delete navigator.share;
  });

  it('uses native share first and does not open the modal', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share });
    const fallback = vi.fn();
    render(<TrackingShareButton route={route} onFallback={fallback} />);
    fireEvent.click(screen.getByRole('button', { name: /share/i }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0].text).toContain('https://santa.example/track/r1');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('falls back to the ShareModal without native share', async () => {
    const fallback = vi.fn();
    render(<TrackingShareButton route={route} onFallback={fallback} />);
    fireEvent.click(screen.getByRole('button', { name: /share/i }));
    await waitFor(() => expect(fallback).toHaveBeenCalledTimes(1));
  });

  it('falls back when native share fails, but not when the viewer cancels', async () => {
    const fallback = vi.fn();
    Object.assign(navigator, { share: vi.fn().mockRejectedValue(new Error('nope')) });
    expect(await shareRouteOrFallback(route, fallback)).toBe('fallback');
    expect(fallback).toHaveBeenCalledTimes(1);

    Object.assign(navigator, { share: vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')) });
    expect(await shareRouteOrFallback(route, fallback)).toBe('cancelled');
    expect(fallback).toHaveBeenCalledTimes(1);
  });
});

describe('TrackingSheet', () => {
  it('toggles the stops and keeps the actions outside the scrolling content', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <TrackingSheet open={false} onToggle={onToggle} status={<span>status</span>} stopsSummary="First stop" actions={<button type="button">Act</button>}>
        <p>Stop list</p>
      </TrackingSheet>,
    );
    const toggle = screen.getByRole('button', { name: /show stops/i });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById('tracking-sheet-content')!.hidden).toBe(true);
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalled();

    rerender(
      <TrackingSheet open onToggle={onToggle} status={<span>status</span>} stopsSummary="Stops" actions={<button type="button">Act</button>}>
        <p>Stop list</p>
      </TrackingSheet>,
    );
    expect(screen.getByRole('button', { name: /hide stops/i }).getAttribute('aria-expanded')).toBe('true');
    const content = document.getElementById('tracking-sheet-content')!;
    expect(content.hidden).toBe(false);
    expect(content.textContent).toContain('Stop list');
    expect(content.contains(screen.getByRole('button', { name: 'Act' }))).toBe(false);
  });
});
