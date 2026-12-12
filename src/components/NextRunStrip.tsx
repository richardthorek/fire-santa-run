import { useEffect, useId, useReducer, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, Circle, Download, Mail, QrCode } from 'lucide-react';
import type { Route } from '../types';
import { getRunReadiness, formatRouteDateTime } from '../utils/routeHelpers';
import { formatCountdownCompact, getCountdownTime } from '../utils/countdown';
import { getApiAuthHeaders } from '../auth/apiToken';
import './NextRunStrip.css';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

type PlanEmailState = { status: 'idle' | 'sending' | 'sent' | 'error'; message?: string };

/** Sends the run plan: to the signed-in organiser by default, or to `to` when given. */
async function requestRunPlanEmail(route: Route, to?: string): Promise<PlanEmailState> {
  try {
    const response = await fetch(`${API_BASE_URL}/routes/${encodeURIComponent(route.id)}/run-plan-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await getApiAuthHeaders()) },
      body: JSON.stringify({ brigadeId: route.brigadeId, ...(to ? { to } : {}) }),
    });
    const body = await response.json().catch(() => ({})) as { to?: string; message?: string };
    if (!response.ok) return { status: 'error', message: body.message || 'The plan could not be sent.' };
    return { status: 'sent', message: `Sent to ${body.to}.` };
  } catch {
    return { status: 'error', message: 'The plan could not be sent. Check your connection and try again.' };
  }
}

/** Downloads the run plan PDF through the browser, with the sign-in header. */
async function downloadRunPlanPdf(route: Route): Promise<PlanEmailState> {
  try {
    const response = await fetch(
      `${API_BASE_URL}/routes/${encodeURIComponent(route.id)}/run-plan.pdf?brigadeId=${encodeURIComponent(route.brigadeId)}`,
      { headers: await getApiAuthHeaders() },
    );
    if (!response.ok) return { status: 'error', message: 'The PDF could not be made. Try again.' };
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${route.name || 'run'}-run-plan.pdf`.replace(/[^A-Za-z0-9 ._-]+/g, '');
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return { status: 'sent', message: 'PDF downloaded. Print it for the truck.' };
  } catch {
    return { status: 'error', message: 'The PDF could not be made. Check your connection and try again.' };
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Re-renders once a second while a countdown is running. */
function useSecondTick(enabled: boolean) {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [enabled]);
}

export interface NextRunStripProps {
  route: Route;
  /** Opens the share sheet (tracking link + QR code) for this run. */
  onShare?: (route: Route) => void;
}

/**
 * Compact "Up next" strip for the dashboard: the next run's title, start time
 * and countdown on one line with "Open run" as the single primary action.
 * Sharing, the run plan (email / PDF / send to someone) and the readiness
 * checklist sit in a collapsed row behind "More".
 */
export function NextRunStrip({ route, onShare }: NextRunStripProps) {
  const isLive = route.status === 'active';
  const countdown = getCountdownTime(route.date, route.startTime, route.timeZone);
  useSecondTick(!isLive && countdown.total > 0);

  const readiness = getRunReadiness(route);
  const toDo = readiness.filter(item => !item.done).length;
  const [open, setOpen] = useState(false);
  const [planEmail, setPlanEmail] = useState<PlanEmailState>({ status: 'idle' });
  const [otherAddress, setOtherAddress] = useState('');
  const otherAddressValid = EMAIL_PATTERN.test(otherAddress.trim());
  const busy = planEmail.status === 'sending';
  const panelId = useId();
  const addressId = useId();
  const runName = route.name || 'Untitled run';

  return (
    <section className={`upnext ${isLive ? 'upnext--live' : ''}`} aria-labelledby="upnext-title">
      <div className="upnext__main">
        <div className="upnext__line">
          <span className="upnext__eyebrow">{isLive ? 'Live now' : 'Up next'}</span>
          <h2 id="upnext-title" className="upnext__title" title={runName}>{runName}</h2>
          <span className="upnext__meta">{formatRouteDateTime(route.date, route.startTime)}</span>
          {!isLive && (
            <span className="upnext__countdown">
              {/* Ticks every second, so it is not a live region. */}
              {formatCountdownCompact(countdown.total)}
            </span>
          )}
          <span className={`upnext__ready ${toDo === 0 ? 'upnext__ready--ok' : 'upnext__ready--todo'}`}>
            {toDo === 0 ? 'Ready to go' : `${toDo} to do`}
          </span>
        </div>
        <div className="upnext__actions">
          <Link to={`/routes/${route.id}`} className="ui-btn ui-btn--primary ui-btn--sm upnext__open">
            {isLive ? 'Open live run' : 'Open run'}
          </Link>
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen(v => !v)}
          >
            More
            <span className="sr-only"> for {runName}: share, run plan and checklist</span>
            <ChevronDown size={16} aria-hidden="true" className={`upnext__chevron ${open ? 'upnext__chevron--open' : ''}`} />
          </button>
        </div>
      </div>

      <div id={panelId} className="upnext__more" hidden={!open}>
        <div className="upnext__more-actions">
          {onShare && (
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm upnext__more-btn"
              onClick={() => onShare(route)}
              aria-label={`Share ${runName}: tracking link and QR code`}
            >
              <QrCode size={18} aria-hidden="true" /> Share &amp; QR
            </button>
          )}
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--sm upnext__more-btn"
            disabled={busy}
            onClick={async () => {
              setPlanEmail({ status: 'sending' });
              setPlanEmail(await requestRunPlanEmail(route));
            }}
          >
            <Mail size={18} aria-hidden="true" /> {busy ? 'Sending…' : 'Email me the plan'}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--sm upnext__more-btn"
            disabled={busy}
            onClick={async () => {
              setPlanEmail({ status: 'sending' });
              setPlanEmail(await downloadRunPlanPdf(route));
            }}
          >
            <Download size={18} aria-hidden="true" /> Download PDF
          </button>
        </div>

        <details className="upnext__send">
          <summary>Send the plan to someone else</summary>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!otherAddressValid || busy) return;
              setPlanEmail({ status: 'sending' });
              setPlanEmail(await requestRunPlanEmail(route, otherAddress.trim()));
            }}
            className="upnext__send-form"
          >
            <label htmlFor={addressId}>Send to</label>
            <input
              id={addressId}
              type="email"
              value={otherAddress}
              onChange={(event) => setOtherAddress(event.target.value)}
              placeholder="name@example.com"
              autoComplete="email"
            />
            <button
              type="submit"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={!otherAddressValid || busy}
            >
              Send
            </button>
          </form>
        </details>

        <div className="upnext__checklist">
          <p className="upnext__checklist-title">{toDo === 0 ? 'Ready to go' : 'Still to do before the night'}</p>
          <ul>
            {readiness.map(item => (
              <li key={item.label}>
                {item.done
                  ? <Check size={18} aria-hidden="true" className="upnext__check upnext__check--done" />
                  : <Circle size={18} aria-hidden="true" className="upnext__check" />}
                <span>
                  {item.label}
                  <span className="sr-only">{item.done ? ' (done)' : ' (to do)'}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <p
        role="status"
        aria-live="polite"
        className={`upnext__status ${planEmail.status === 'error' ? 'upnext__status--error' : ''}`}
      >
        {planEmail.message ?? ''}
      </p>
    </section>
  );
}
