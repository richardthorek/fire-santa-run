import type { RouteStatus, RunStatus } from '../../types';

/**
 * The tracker's one status line. Every state the public page can be in
 * (waiting, due, late, live, paused, patchy signal) is described here as a
 * coloured dot, a bold line and a small second line, so there is never more
 * than one "not started" or "late" message on screen.
 */

export type StatusTone = 'waiting' | 'due' | 'live' | 'warn' | 'stopped';

export interface StatusLine {
  tone: StatusTone;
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
    routeStatus, runStatus, runStatusMessage, hasLocation, street, suburb, distanceToNext,
    nextStopEta, completedStops, totalStops, countdownComplete, minutesRunLate, startClock,
    isSignalStale, staleMinutes, isReconnecting, viewerCount,
  } = input;

  const progress = `${completedStops} of ${totalStops} ${stopsWord(totalStops)}`;
  const plannedStops = `${totalStops} ${stopsWord(totalStops)}`;
  const watching = viewerCount && viewerCount > 0 ? `${viewerCount} watching` : null;

  if (routeStatus === 'completed' || runStatus === 'completed') {
    return { tone: 'stopped', title: 'Run finished', detail: progress, showCountdown: false };
  }

  if (runStatus === 'aborted') {
    return { tone: 'stopped', title: 'Run stopped', detail: runStatusMessage || 'Santa has been called away', showCountdown: false };
  }

  if (runStatus === 'paused') {
    return {
      tone: 'warn',
      title: join('Paused', progress),
      detail: runStatusMessage || (isSignalStale ? `Last seen ${staleMinutes} min ago` : 'Santa’s taking a quick break, back shortly'),
      showCountdown: false,
    };
  }

  if (hasLocation) {
    const where = street ? `On ${street}` : suburb ? `Near ${suburb}` : distanceToNext ? `${distanceToNext} from next stop` : 'On the way';
    const next = nextStopEta ? `next stop ${estimatedLabel(nextStopEta, true)}` : null;

    if (isReconnecting) {
      return { tone: 'warn', title: join('Reconnecting…', progress), detail: join(where, watching), showCountdown: false };
    }
    if (isSignalStale) {
      return {
        tone: 'warn',
        title: join(`Last seen ${staleMinutes} min ago`, progress),
        detail: join('Santa’s signal may be patchy', watching),
        showCountdown: false,
      };
    }
    return { tone: 'live', title: join('Live now', progress), detail: join(where, next, watching), showCountdown: false };
  }

  if (routeStatus === 'active') {
    return {
      tone: 'due',
      title: join('Starting now', plannedStops),
      detail: isReconnecting ? 'Reconnecting…' : 'Waiting for Santa’s signal',
      showCountdown: false,
    };
  }

  if (countdownComplete && minutesRunLate !== null) {
    return {
      tone: 'due',
      title: 'Running a little late',
      detail: join(`Was due ${startClock}`, 'this page updates itself'),
      showCountdown: false,
    };
  }

  if (countdownComplete) {
    return { tone: 'due', title: 'Starting any minute', detail: join(`Starts ${startClock}`, plannedStops), showCountdown: false };
  }

  return { tone: 'waiting', title: 'Not started yet', detail: join(`Starts ${startClock}`, plannedStops), showCountdown: true };
}
