import { useEffect, useReducer, useRef, useState } from 'react';
import { formatCountdownClock, getCountdownTime } from '../../utils/countdown';
import { STATE_ANNOUNCEMENTS } from './statusLine';
import type { StatusLine, StatusState, StatusTone } from './statusLine';

const DOT_COLOURS: Record<StatusTone, string> = {
  waiting: '#9aa3ad',
  due: 'var(--summer-gold)',
  live: 'var(--santa-red)',
  warn: 'var(--summer-gold)',
  stopped: 'var(--neutral-600)',
};

interface StatusCountdownProps {
  startDate: string;
  startTime: string;
  timeZone: string;
  onComplete: () => void;
}

/** The tracker's only countdown: "00:13:42", ticking each second. */
function StatusCountdown({ startDate, startTime, timeZone, onComplete }: StatusCountdownProps) {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const { total } = getCountdownTime(startDate, startTime, timeZone);
  const isComplete = total === 0;

  useEffect(() => {
    if (isComplete) {
      onCompleteRef.current();
      return;
    }
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isComplete, startDate, startTime]);

  // The digits tick every second, so they are hidden from screen readers; a
  // separate region announces at most once a minute.
  const minutesLeft = Math.max(0, Math.ceil(total / 60_000));
  const announcement = minutesLeft <= 0
    ? 'Santa starts any moment now'
    : minutesLeft === 1
      ? 'Santa starts in about 1 minute'
      : `Santa starts in about ${minutesLeft} minutes`;

  return (
    <div style={{ marginLeft: 'auto', textAlign: 'right', flexShrink: 0 }} data-testid="status-countdown">
      <span className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</span>
      <div
        aria-hidden="true"
        style={{
          fontFamily: 'var(--font-mono)',
          fontWeight: 800,
          fontSize: '1.4rem',
          lineHeight: 1,
          letterSpacing: '0.02em',
          fontVariantNumeric: 'tabular-nums',
          color: 'var(--santa-red-text, var(--santa-red))',
          whiteSpace: 'nowrap',
        }}
      >
        {formatCountdownClock(total)}
      </div>
      <div
        aria-hidden="true"
        style={{ fontSize: '0.66rem', fontWeight: 600, letterSpacing: '0.06em', color: 'var(--text-secondary, var(--neutral-600))', marginTop: '0.2rem' }}
      >
        STARTS IN
      </div>
    </div>
  );
}

/**
 * Says a short message when the run's state changes (live to paused, say).
 * The visible line is not a live region, so "Last seen 4 min ago" ticking
 * over to 5 is never re-read. Nothing is said on first render. A stopped run
 * is announced assertively, as the old full-screen alert was.
 */
function StatusAnnouncer({ state }: { state: StatusState }) {
  const [previous, setPrevious] = useState(state);
  const [message, setMessage] = useState('');
  if (previous !== state) {
    setPrevious(state);
    setMessage(STATE_ANNOUNCEMENTS[state]);
  }
  return (
    <>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="status-announcer">
        {state === 'stopped' ? '' : message}
      </span>
      <span className="sr-only" aria-live="assertive" aria-atomic="true" data-testid="status-announcer-urgent">
        {state === 'stopped' ? message : ''}
      </span>
    </>
  );
}

interface TrackingStatusLineProps {
  status: StatusLine;
  startDate: string;
  startTime: string;
  timeZone: string;
  onCountdownComplete: () => void;
}

/**
 * One line for every state: a coloured dot (pulsing red while live), a bold
 * title, a small detail line and, before the start, the countdown.
 */
export function TrackingStatusLine({ status, startDate, startTime, timeZone, onCountdownComplete }: TrackingStatusLineProps) {
  return (
    <div
      data-testid="tracking-status-line"
      data-tone={status.tone}
      data-state={status.state}
      className="tracking-status-line"
      style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}
    >
      <span
        aria-hidden="true"
        className={status.tone === 'live' ? 'tracker-live-dot' : undefined}
        style={{ width: '10px', height: '10px', borderRadius: '50%', flexShrink: 0, background: DOT_COLOURS[status.tone] }}
      />
      <StatusAnnouncer state={status.state} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <p
          data-testid="status-title"
          style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, lineHeight: 1.25, color: 'var(--ink, var(--neutral-900))' }}
        >
          {status.title}
        </p>
        <p
          className="tracking-status-detail"
          title={status.detail}
          style={{
            margin: '0.1rem 0 0',
            fontSize: '0.8rem',
            fontWeight: 500,
            color: 'var(--text-secondary, var(--neutral-700))',
            // A stopped run's message is read in full; the rest stay one line.
            ...(status.tone === 'stopped'
              ? { overflowWrap: 'anywhere' as const }
              : { whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis' }),
          }}
        >
          {status.detail}
        </p>
      </div>
      {status.showCountdown && (
        <StatusCountdown startDate={startDate} startTime={startTime} timeZone={timeZone} onComplete={onCountdownComplete} />
      )}
    </div>
  );
}
