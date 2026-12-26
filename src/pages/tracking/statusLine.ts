import type { RouteStatus, RunStatus } from '../../types';

/**
 * The tracker's one status line. Every state the public page can be in
 * (waiting, due, late, live, paused, patchy signal) is described here as a
 * coloured dot, a bold line and a small second line, so there is never more
 * than one "not started" or "late" message on screen.
 */

export type StatusTone = 'waiting' | 'due' | 'live' | 'warn' | 'stopped';

/**
 * Which state the line describes. Screen readers hear a short message only
 * when this changes, never when the minutes in "last seen" tick over.
 */
export type StatusState =
  | 'waiting' | 'due' | 'late' | 'starting' | 'live' | 'stale' | 'reconnecting'
  | 'paused' | 'stopped' | 'finished';

/** Short screen-reader message for each state change. */
export const STATE_ANNOUNCEMENTS: Record<StatusState, string> = {
  waiting: 'Santa’s run has not started yet',
  due: 'Santa is due to start any minute',
  late: 'Santa’s run is running a little late',
  starting: 'Santa’s run is starting',
  live: 'Santa is live on the map',
  stale: 'Santa’s signal may be patchy',
  reconnecting: 'Reconnecting to Santa’s signal',
  paused: 'Santa’s run is paused',
  stopped: 'Santa’s been called away. The run has stopped',
  finished: 'Santa’s run has finished',
};

/** The abort wording, kept from the old full-screen alert. */
export const ABORTED_TITLE = 'Run stopped · Santa’s been called away';
export const ABORTED_DEFAULT_DETAIL =
  'The crew has been called to help with something urgent, so tonight’s run has stopped. We’ll share a new time as soon as we can — thank you for understanding.';

export interface StatusLine {
  tone: StatusTone;
  state: StatusState;
  /** Bold first line, e.g. "Live now · 2 of 5 stops". */
  title: string;
  /** Small second line, e.g. "On Main Rd · next stop est. 12:40 pm · 12 watching". */
  detail: string;
  /** Whether the countdown shows at the right. Only before the start time. */
  showCountdown: boolean;
}

export interface StatusLineInput {
  routeStatus: RouteStatus;
  runStatus: RunStatus | null;
  runStatusMessage: string | null;
  /** Clock time the live run is due to end, e.g. "9:30 pm", when it is set. */
  endClock?: string | null;
  /** A live position has arrived. */
  hasLocation: boolean;
  street?: string | null;
  suburb?: string | null;
  /** "350 m", when there is no street name to show. */
  distanceToNext?: string | null;
  nextStopEta?: string | null;
  completedStops: number;
  totalStops: number;
  countdownComplete: boolean;
  minutesRunLate: number | null;
  /** Start time on the viewer's clock, e.g. "12:30 pm". */
  startClock: string;
  isSignalStale: boolean;
  staleMinutes: number;
  isReconnecting: boolean;
  viewerCount: number | null;
}

/**
 * Stop times are planned or predicted, never firm, so they are always shown
 * as estimates: "Est. 12:40 pm", or "est. 12:40 pm" inside a sentence.
 */
export function estimatedLabel(time: string, inline = false): string {
  const clock = time.trim().replace(/\b(AM|PM)\b/g, (m) => m.toLowerCase());
  return `${inline ? 'est.' : 'Est.'} ${clock}`;
}

function stopsWord(n: number): string {
  return n === 1 ? 'stop' : 'stops';
}

function join(...parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join(' · ');
}

export function describeStatusLine(input: StatusLineInput): StatusLine {
  const {
    routeStatus, runStatus, runStatusMessage, endClock, hasLocation, street, suburb, distanceToNext,
    nextStopEta, completedStops, totalStops, countdownComplete, minutesRunLate, startClock,
    isSignalStale, staleMinutes, isReconnecting, viewerCount,
  } = input;

  const progress = `${completedStops} of ${totalStops} ${stopsWord(totalStops)}`;
  const plannedStops = `${totalStops} ${stopsWord(totalStops)}`;
  const watching = viewerCount && viewerCount > 0 ? `${viewerCount} watching` : null;

  const reconnecting = isReconnecting ? 'Reconnecting…' : null;

  // The status line is the only place the abort is shown (no floating alert).
  // Checked first: a run cut short is also stored as completed.
  if (runStatus === 'aborted') {
    return {
      tone: 'stopped',
      state: 'stopped',
      title: ABORTED_TITLE,
      detail: runStatusMessage || ABORTED_DEFAULT_DETAIL,
      showCountdown: false,
    };
  }

  if (routeStatus === 'completed' || runStatus === 'completed') {
    return { tone: 'stopped', state: 'finished', title: 'Run finished', detail: progress, showCountdown: false };
  }

  if (runStatus === 'paused') {
    // "Paused · last seen 3 min ago"; the crew's own message is the second line.
    const lastSeen = hasLocation
      ? (isSignalStale ? `last seen ${staleMinutes} min ago` : 'last seen just now')
      : null;
    return {
      tone: 'warn',
      state: isReconnecting ? 'reconnecting' : 'paused',
      title: join('Paused', isReconnecting ? 'reconnecting…' : lastSeen),
      detail: join(runStatusMessage || 'Santa’s taking a quick break, back shortly', progress),
      showCountdown: false,
    };
  }

  if (hasLocation) {
    const where = street ? `On ${street}` : suburb ? `Near ${suburb}` : distanceToNext ? `${distanceToNext} from next stop` : 'On the way';
    const next = nextStopEta ? `next stop ${estimatedLabel(nextStopEta, true)}` : null;

    if (isReconnecting) {
      return { tone: 'warn', state: 'reconnecting', title: join('Reconnecting…', progress), detail: join(where, watching), showCountdown: false };
    }
    if (isSignalStale) {
      return {
        tone: 'warn',
        state: 'stale',
        title: join(`Last seen ${staleMinutes} min ago`, progress),
        detail: join('Santa’s signal may be patchy', watching),
        showCountdown: false,
      };
    }
    const until = endClock ? `live until ${endClock}` : null;
    return { tone: 'live', state: 'live', title: join('Live now', progress), detail: join(where, next, until, watching), showCountdown: false };
  }

  // Before the first fix, reconnecting leads the second line in every state.
  if (routeStatus === 'active') {
    return {
      tone: 'due',
      state: isReconnecting ? 'reconnecting' : 'starting',
      title: join('Starting now', plannedStops),
      detail: reconnecting ?? 'Waiting for Santa’s signal',
      showCountdown: false,
    };
  }

  if (countdownComplete && minutesRunLate !== null) {
    return {
      tone: 'due',
      state: isReconnecting ? 'reconnecting' : 'late',
      title: 'Running a little late',
      detail: join(reconnecting, `Was due ${startClock}`, !reconnecting && 'this page updates itself'),
      showCountdown: false,
    };
  }

  if (countdownComplete) {
    return {
      tone: 'due',
      state: isReconnecting ? 'reconnecting' : 'due',
      title: 'Starting any minute',
      detail: join(reconnecting, `Starts ${startClock}`, plannedStops),
      showCountdown: false,
    };
  }

  return {
    tone: 'waiting',
    state: isReconnecting ? 'reconnecting' : 'waiting',
    title: 'Not started yet',
    detail: join(reconnecting, `Starts ${startClock}`, plannedStops),
    showCountdown: true,
  };
}
