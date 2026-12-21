/**
 * Public tracker, mobile layout: the one status line, the one Share action,
 * the one-line header and the bottom sheet.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter } from 'react-router-dom';
import {
  describeStatusLine,
  estimatedLabel,
  TrackingHeader,
  TrackingLegalLinks,
  TrackingShareButton,
  TrackingSheet,
  TrackingStatusLine,
  shareRouteOrFallback,
  ABORTED_DEFAULT_DETAIL,
  STATE_ANNOUNCEMENTS,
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
  it('a run cut short says Santa was called away, though it is stored as completed', () => {
    const s = describeStatusLine({ ...base, routeStatus: 'completed', runStatus: 'aborted' });
    expect(s.state).toBe('stopped');
  });

  it('not started: one line with the start and stop count, and the countdown', () => {
    const s = describeStatusLine(base);
    expect(s).toEqual({ tone: 'waiting', state: 'waiting', title: 'Not started yet', detail: 'Starts 12:30 pm · 5 stops', showCountdown: true });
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

  it('paused: "Paused · last seen N min ago", crew message on the second line', () => {
    const s = describeStatusLine({
      ...base, hasLocation: true, runStatus: 'paused', runStatusMessage: 'Back in 5', completedStops: 2,
      isSignalStale: true, staleMinutes: 3,
    });
    expect(s.tone).toBe('warn');
    expect(s.state).toBe('paused');
    expect(s.title).toBe('Paused · last seen 3 min ago');
    expect(s.detail).toBe('Back in 5 · 2 of 5 stops');
  });

  it('paused without a crew message keeps the default second line', () => {
    const s = describeStatusLine({ ...base, hasLocation: true, runStatus: 'paused', isSignalStale: true, staleMinutes: 4 });
    expect(s.title).toBe('Paused · last seen 4 min ago');
    expect(s.detail).toContain('quick break');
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
    const aborted = describeStatusLine({ ...base, runStatus: 'aborted' });
    expect(aborted.title).toBe('Run stopped · Santa’s been called away');
    expect(aborted.detail).toBe(ABORTED_DEFAULT_DETAIL);
    expect(aborted.showCountdown).toBe(false);
    expect(describeStatusLine({ ...base, runStatus: 'aborted', runStatusMessage: 'New time soon' }).detail).toBe('New time soon');
    expect(describeStatusLine({ ...base, routeStatus: 'completed' }).title).toBe('Run finished');
  });

  it('reconnecting shows before the start, when due, when late and before the first fix', () => {
    const waiting = describeStatusLine({ ...base, isReconnecting: true });
    expect(waiting.title).toBe('Not started yet');
    expect(waiting.detail).toBe('Reconnecting… · Starts 12:30 pm · 5 stops');
    expect(waiting.showCountdown).toBe(true);
    expect(waiting.state).toBe('reconnecting');
    expect(describeStatusLine({ ...base, isReconnecting: true, countdownComplete: true }).detail).toMatch(/^Reconnecting…/);
    expect(describeStatusLine({ ...base, isReconnecting: true, countdownComplete: true, minutesRunLate: 5 }).detail).toMatch(/^Reconnecting…/);
    expect(describeStatusLine({ ...base, isReconnecting: true, routeStatus: 'active' }).detail).toBe('Reconnecting…');
  });

  it('reconnecting shows while paused', () => {
    const s = describeStatusLine({ ...base, hasLocation: true, runStatus: 'paused', isReconnecting: true, runStatusMessage: 'Back in 5' });
    expect(s.title).toBe('Paused · reconnecting…');
    expect(s.detail).toContain('Back in 5');
    const noFix = describeStatusLine({ ...base, runStatus: 'paused', isReconnecting: true });
    expect(noFix.title).toBe('Paused · reconnecting…');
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

  it('does not make the minute-by-minute title a live region', () => {
    const stale = (n: number) => describeStatusLine({ ...base, hasLocation: true, isSignalStale: true, staleMinutes: n, completedStops: 1 });
    const props = { startDate: '2026-12-24', startTime: '19:30', timeZone: 'Australia/Sydney', onCountdownComplete: () => {} };
    const { rerender } = render(<TrackingStatusLine status={stale(3)} {...props} />);
    const title = screen.getByTestId('status-title');
    expect(title.hasAttribute('aria-live')).toBe(false);
    expect(title.closest('[aria-live]')).toBeNull();
    expect(screen.getByTestId('status-announcer').textContent).toBe('');

    // Minutes ticking over: the visible text changes, nothing is announced.
    rerender(<TrackingStatusLine status={stale(4)} {...props} />);
    expect(screen.getByTestId('status-title').textContent).toBe('Last seen 4 min ago · 1 of 5 stops');
    expect(screen.getByTestId('status-announcer').textContent).toBe('');

    // A real state change is announced once.
    rerender(<TrackingStatusLine status={describeStatusLine({ ...base, hasLocation: true, runStatus: 'paused', isSignalStale: true, staleMinutes: 4 })} {...props} />);
    expect(screen.getByTestId('status-announcer').textContent).toBe(STATE_ANNOUNCEMENTS.paused);
    rerender(<TrackingStatusLine status={describeStatusLine({ ...base, hasLocation: true, runStatus: 'paused', isSignalStale: true, staleMinutes: 5 })} {...props} />);
    expect(screen.getByTestId('status-announcer').textContent).toBe(STATE_ANNOUNCEMENTS.paused);

    // The abort is said assertively, and only once on screen.
    rerender(<TrackingStatusLine status={describeStatusLine({ ...base, runStatus: 'aborted' })} {...props} />);
    expect(screen.getByTestId('status-announcer-urgent').textContent).toBe(STATE_ANNOUNCEMENTS.stopped);
    const visible = screen.getAllByText(/been called away/).filter((el) => !el.closest('.sr-only'));
    expect(visible).toHaveLength(1);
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

describe('TrackingSheet desktop side column', () => {
  it('is always open, with no grabber or toggle, and insets the map from the right', () => {
    render(
      <TrackingSheet layout="side" open={false} onToggle={vi.fn()} status={<span>status</span>} stopsSummary="Stops" actions={<button type="button">Act</button>}>
        <p>Stop list</p>
      </TrackingSheet>,
    );
    const panel = screen.getByRole('region', { name: 'Santa run status' });
    expect(panel.getAttribute('data-map-inset')).toBe('right');
    expect(screen.queryByRole('button', { name: /santa’s route|show stops|hide stops/i })).toBeNull();
    const content = document.getElementById('tracking-sheet-content')!;
    expect(content.hidden).toBe(false);
    expect(content.textContent).toContain('Stop list');
    expect(content.contains(screen.getByRole('button', { name: 'Act' }))).toBe(false);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Stops');
  });
});

describe('TrackingSheet grabber', () => {
  const sheet = (open: boolean, onToggle: () => void) => (
    <TrackingSheet open={open} onToggle={onToggle} status={<span>status</span>} stopsSummary="Stops" actions={<button type="button">Act</button>}>
      <p>Stop list</p>
    </TrackingSheet>
  );

  it('is a named button that toggles and reports its state', () => {
    const onToggle = vi.fn();
    const { rerender } = render(sheet(false, onToggle));
    const grabber = screen.getByRole('button', { name: 'Expand Santa’s route' });
    expect(grabber.getAttribute('aria-expanded')).toBe('false');
    expect(grabber.getAttribute('aria-controls')).toBe('tracking-sheet-content');
    expect(grabber.getAttribute('aria-hidden')).toBeNull();
    fireEvent.click(grabber);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(sheet(true, onToggle));
    const open = screen.getByRole('button', { name: 'Collapse Santa’s route' });
    expect(open.getAttribute('aria-expanded')).toBe('true');
  });

  it('works from the keyboard', () => {
    const onToggle = vi.fn();
    const { rerender } = render(sheet(false, onToggle));
    const grabber = screen.getByRole('button', { name: 'Expand Santa’s route' });
    grabber.focus();
    expect(document.activeElement).toBe(grabber);
    expect(grabber.tagName).toBe('BUTTON'); // Enter and Space activate a native button
    fireEvent.keyDown(grabber, { key: 'ArrowUp' });
    expect(onToggle).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(grabber, { key: 'ArrowDown' }); // already collapsed: no-op
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(sheet(true, onToggle));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Collapse Santa’s route' }), { key: 'ArrowDown' });
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it('snaps open on a drag past the midpoint, and ignores a short drag', () => {
    const onToggle = vi.fn();
    render(sheet(false, onToggle));
    const section = screen.getByRole('region', { name: 'Santa run status' });
    section.getBoundingClientRect = () => ({ height: 260 } as DOMRect);
    section.parentElement!.getBoundingClientRect = () => ({ height: 800 } as DOMRect);
    const grabber = screen.getByRole('button', { name: 'Expand Santa’s route' });

    // Collapsed 260, open 480: midpoint 370. A 60px drag stays collapsed.
    fireEvent.pointerDown(grabber, { pointerId: 1, clientY: 600 });
    fireEvent.pointerMove(grabber, { pointerId: 1, clientY: 540 });
    fireEvent.pointerUp(grabber, { pointerId: 1, clientY: 540 });
    expect(onToggle).not.toHaveBeenCalled();

    fireEvent.pointerDown(grabber, { pointerId: 2, clientY: 600 });
    fireEvent.pointerMove(grabber, { pointerId: 2, clientY: 400 });
    fireEvent.pointerUp(grabber, { pointerId: 2, clientY: 400 });
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('legal links', () => {
  it('are at least 44px tall', () => {
    render(<MemoryRouter><TrackingLegalLinks color="gray" /></MemoryRouter>);
    for (const name of ['Privacy', 'Terms']) {
      const link = screen.getByRole('link', { name }) as HTMLElement;
      expect(link.style.minHeight).toBe('44px');
      expect(link.style.padding).not.toBe('');
    }
  });

  it('TrackingView uses them in the sheet and in archive mode', () => {
    const src = readFileSync(resolve(__dirname, '../pages/TrackingView.tsx'), 'utf-8');
    expect(src.match(/<TrackingLegalLinks /g)).toHaveLength(2);
    expect(src).not.toMatch(/to="\/(privacy|terms)"/);
    expect(src).not.toMatch(/TrackingAbortedAlert/);
  });
});
