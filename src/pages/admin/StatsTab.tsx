/**
 * Run calendar and viewer stats for the admin portal. Week timeline is the
 * default; month grid is one toggle away. Selecting a run opens its breakdown.
 * Times are shown in each run's own time zone.
 */

import { useEffect, useMemo, useState } from 'react';
import { adminApi, AdminApiError, type AdminRunDetail, type AdminRunStat, type AdminRunStatsResponse } from './adminApi';
import {
  assignLanes,
  barPosition,
  monthWeeks,
  rangeFor,
  shiftAnchor,
  todayIso,
  weekDays,
  type StatsView,
} from './statsLayout';
import './StatsTab.css';

const STATUS_LABEL: Record<AdminRunStat['status'], string> = {
  draft: 'Draft',
  published: 'Published',
  active: 'Live',
  completed: 'Completed',
};

const AXIS_HOURS = [6, 9, 12, 15, 18, 21];

function dayLabel(day: string, long = false): string {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString('en-AU', { weekday: long ? 'long' : 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function monthLabel(anchor: string): string {
  const d = new Date(`${anchor}T00:00:00Z`);
  return d.toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function runTitle(r: AdminRunStat): string {
  return `${r.brigadeName}: ${r.name || 'Untitled run'}`;
}

function runAria(r: AdminRunStat): string {
  const time = r.startTime ? ` at ${r.startTime}` : '';
  return `${runTitle(r)}, ${STATUS_LABEL[r.status]}${time}, ${r.uniqueViewers} unique viewers`;
}

export function StatsTab() {
  const [view, setView] = useState<StatsView>('week');
  const [anchor, setAnchor] = useState<string>(() => todayIso());
  const range = useMemo(() => rangeFor(view, anchor), [view, anchor]);
  const requestKey = `${range.from}|${range.to}`;

  const [stats, setStats] = useState<{ key: string; data: AdminRunStatsResponse | null; error: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    adminApi
      .runStats(range.from, range.to)
      .then((data) => {
        if (!cancelled) setStats({ key: requestKey, data, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setStats({ key: requestKey, data: null, error: e instanceof AdminApiError ? e.message : 'Failed to load run stats' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [range.from, range.to, requestKey]);

  const current = stats && stats.key === requestKey ? stats : null;
  const runs = useMemo(() => current?.data?.runs ?? [], [current]);
  const byDate = useMemo(() => {
    const map = new Map<string, AdminRunStat[]>();
    for (const r of runs) {
      const list = map.get(r.date) ?? [];
      list.push(r);
      map.set(r.date, list);
    }
    return map;
  }, [runs]);

  const [selected, setSelected] = useState<{ routeId: string; brigadeId: string } | null>(null);

  return (
    <div className="apst">
      <div className="apst__controls">
        <div className="apst__toggle" role="group" aria-label="Calendar view">
          <button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>Week timeline</button>
          <button type="button" aria-pressed={view === 'month'} onClick={() => setView('month')}>Month</button>
        </div>
        <div className="apst__nav">
          <button type="button" onClick={() => setAnchor(shiftAnchor(view, anchor, -1))} aria-label={view === 'week' ? 'Previous week' : 'Previous month'}>‹</button>
          <span className="apst__range" aria-live="polite">
            {view === 'week' ? `${dayLabel(range.from, true)} to ${dayLabel(range.to, true)}` : monthLabel(anchor)}
          </span>
          <button type="button" onClick={() => setAnchor(shiftAnchor(view, anchor, 1))} aria-label={view === 'week' ? 'Next week' : 'Next month'}>›</button>
          <button type="button" onClick={() => setAnchor(todayIso())}>Today</button>
        </div>
      </div>

      {current?.data && (
        <dl className="apst__totals">
          <div><dt>Runs</dt><dd>{current.data.totals.runs}</dd></div>
          <div><dt>Viewer sessions</dt><dd>{current.data.totals.viewerSessions}</dd></div>
          <div>
            <dt>Unique viewers, summed per run</dt>
            <dd>{current.data.totals.uniqueViewersSummed}</dd>
          </div>
        </dl>
      )}

      <ul className="apst__legend" aria-label="Status key">
        {(Object.keys(STATUS_LABEL) as AdminRunStat['status'][]).map((s) => (
          <li key={s} className={`apst__chip apst__chip--${s}`}>{STATUS_LABEL[s]}</li>
        ))}
      </ul>

      {!current && !stats?.error && <div className="apst__state">Loading runs…</div>}
      {stats?.error && <div className="apst__state apst__state--error" role="alert">{stats.error}</div>}

      {current?.data && runs.length === 0 && (
        <div className="apst__state">No runs in this period.</div>
      )}

      {current?.data && runs.length > 0 && view === 'week' && (
        <>
          <WeekTimeline days={weekDays(anchor)} byDate={byDate} onSelect={setSelected} selected={selected} />
          <WeekList days={weekDays(anchor)} byDate={byDate} onSelect={setSelected} selected={selected} />
        </>
      )}
      {current?.data && runs.length > 0 && view === 'month' && (
        <MonthGrid anchor={anchor} byDate={byDate} onSelect={setSelected} selected={selected} />
      )}

      {selected && <RunDetail key={`${selected.brigadeId}/${selected.routeId}`} routeId={selected.routeId} brigadeId={selected.brigadeId} onClose={() => setSelected(null)} />}
    </div>
  );
}

interface ViewProps {
  byDate: Map<string, AdminRunStat[]>;
  onSelect: (sel: { routeId: string; brigadeId: string }) => void;
  selected: { routeId: string; brigadeId: string } | null;
}

function WeekTimeline({ days, byDate, onSelect, selected }: ViewProps & { days: string[] }) {
  return (
    <div className="apst__timeline" role="region" aria-label="Week timeline">
      <div className="apst__axis" aria-hidden="true">
        {AXIS_HOURS.map((h) => {
          const left = ((h * 60 - 360) / 960) * 100;
          return <span key={h} style={{ left: `${left}%` }}>{String(h).padStart(2, '0')}:00</span>;
        })}
      </div>
      {days.map((day) => {
        const timed = (byDate.get(day) ?? [])
          .map((r) => ({ r, pos: barPosition(r.startTime, r.endTime) }))
          .filter((x): x is { r: AdminRunStat; pos: NonNullable<ReturnType<typeof barPosition>> } => x.pos !== null)
          .sort((a, b) => a.pos.startMin - b.pos.startMin);
        const lanes = assignLanes(timed.map((x) => ({ ...x, startMin: x.pos.startMin, endMin: x.pos.endMin })));
        const laneCount = Math.max(1, ...lanes.map((l) => l.lane + 1));
        const untimed = (byDate.get(day) ?? []).filter((r) => barPosition(r.startTime, r.endTime) === null);
        return (
          <div className="apst__row" key={day}>
            <div className="apst__day">{dayLabel(day)}</div>
            <div className="apst__track" style={{ height: `${laneCount * 40 + 8}px` }}>
              {lanes.map(({ r, pos, lane }) => (
                <button
                  type="button"
                  key={`${r.brigadeId}/${r.routeId}`}
                  className={`apst__bar apst__chip--${r.status}${selected?.routeId === r.routeId ? ' apst__bar--selected' : ''}`}
                  style={{ left: `${pos.leftPct}%`, width: `${pos.widthPct}%`, top: `${lane * 40 + 4}px` }}
                  aria-label={runAria(r)}
                  aria-pressed={selected?.routeId === r.routeId}
                  onClick={() => onSelect({ routeId: r.routeId, brigadeId: r.brigadeId })}
                >
                  <span className="apst__bar-title">{runTitle(r)}</span>
                  <span className="apst__bar-meta">{r.startTime} · {r.uniqueViewers} viewers</span>
                </button>
              ))}
            </div>
            {untimed.length > 0 && (
              <ul className="apst__untimed" aria-label={`Runs on ${dayLabel(day)} without a start time`}>
                {untimed.map((r) => (
                  <li key={`${r.brigadeId}/${r.routeId}`}>
                    <button type="button" className={`apst__chip apst__chip--${r.status}`} aria-label={runAria(r)} onClick={() => onSelect({ routeId: r.routeId, brigadeId: r.brigadeId })}>
                      {runTitle(r)} · {r.uniqueViewers} viewers
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Phone layout for the week: one stacked list per day, since the timeline can't fit a phone width. CSS shows one or the other. */
function WeekList({ days, byDate, onSelect, selected }: ViewProps & { days: string[] }) {
  return (
    <div className="apst__list" role="region" aria-label="Week runs">
      {days.map((day) => {
        const runs = byDate.get(day) ?? [];
        return (
          <section className="apst__list-day" key={day} aria-labelledby={`apst-list-${day}`}>
            <h4 id={`apst-list-${day}`} className="apst__list-head">{dayLabel(day, true)}</h4>
            {runs.length === 0 ? (
              <p className="apst__muted apst__list-empty">No runs</p>
            ) : (
              <ul className="apst__list-runs">
                {runs.map((r) => (
                  <li key={`${r.brigadeId}/${r.routeId}`}>
                    <button
                      type="button"
                      className={`apst__run apst__chip--${r.status}${selected?.routeId === r.routeId ? ' apst__bar--selected' : ''}`}
                      aria-label={runAria(r)}
                      aria-pressed={selected?.routeId === r.routeId}
                      onClick={() => onSelect({ routeId: r.routeId, brigadeId: r.brigadeId })}
                    >
                      <span className="apst__run-time">{r.startTime || 'No start time'}{r.endTime ? `–${r.endTime}` : ''}</span>
                      <span className="apst__run-title">{runTitle(r)}</span>
                      <span className="apst__run-meta">{STATUS_LABEL[r.status]} · {r.uniqueViewers} viewers</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function MonthGrid({ anchor, byDate, onSelect, selected }: ViewProps & { anchor: string }) {
  const weeks = monthWeeks(anchor);
  const monthPrefix = anchor.slice(0, 7);
  return (
    <div className="apst__month" role="region" aria-label="Month calendar">
      <div className="apst__weekday-row" aria-hidden="true">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}
      </div>
      {weeks.map((week) => (
        <div className="apst__week" key={week[0]}>
          {week.map((day) => {
            const inMonth = day.startsWith(monthPrefix);
            const list = byDate.get(day) ?? [];
            return (
              <div key={day} className={`apst__cell${inMonth ? '' : ' apst__cell--outside'}`}>
                <span className="apst__cell-day">{Number(day.slice(8))}</span>
                {list.map((r) => (
                  <button
                    type="button"
                    key={`${r.brigadeId}/${r.routeId}`}
                    className={`apst__chip apst__chip--${r.status}${selected?.routeId === r.routeId ? ' apst__chip--selected' : ''}`}
                    aria-label={runAria(r)}
                    aria-pressed={selected?.routeId === r.routeId}
                    onClick={() => onSelect({ routeId: r.routeId, brigadeId: r.brigadeId })}
                  >
                    {r.startTime ? `${r.startTime} ` : ''}{r.brigadeName} · {r.uniqueViewers}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function RunDetail({ routeId, brigadeId, onClose }: { routeId: string; brigadeId: string; onClose: () => void }) {
  const [state, setState] = useState<{ key: string; data: AdminRunDetail | null; error: string | null }>({ key: '', data: null, error: null });
  const key = `${brigadeId}/${routeId}`;

  useEffect(() => {
    let cancelled = false;
    adminApi
      .runStatDetail(routeId, brigadeId)
      .then((data) => {
        if (!cancelled) setState({ key, data, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState({ key, data: null, error: e instanceof AdminApiError ? e.message : 'Failed to load run' });
      });
    return () => {
      cancelled = true;
    };
  }, [routeId, brigadeId, key]);

  const loaded = state.key === key ? state : null;
  const data = loaded?.data;
  const maxHour = Math.max(1, ...(data?.summary.viewsByHour.map((h) => h.count) ?? [1]));
  const sources = data ? Object.entries(data.summary.viewersBySource).sort((a, b) => b[1] - a[1]) : [];

  return (
    <section className="apst__detail" aria-labelledby="apst-detail-title">
      <div className="apst__detail-head">
        <h3 id="apst-detail-title">{data ? data.route.name || 'Untitled run' : 'Run'}</h3>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {!loaded && <p className="apst__state">Loading run…</p>}
      {loaded?.error && <p className="apst__state apst__state--error" role="alert">{loaded.error}</p>}
      {data && (
        <>
          <p className="apst__muted">
            {dayLabel(data.route.date, true)}
            {data.route.startTime ? `, ${data.route.startTime}` : ''}
            {data.route.endTime ? `–${data.route.endTime}` : ''}
            {data.route.timeZone ? ` (${data.route.timeZone})` : ''} · {STATUS_LABEL[data.route.status as AdminRunStat['status']] ?? data.route.status}
          </p>
          <dl className="apst__totals">
            <div><dt>Unique viewers</dt><dd>{data.summary.uniqueViewers}</dd></div>
            <div><dt>Viewer sessions</dt><dd>{data.summary.viewerSessions}</dd></div>
            <div><dt>Peak at once</dt><dd>{data.summary.peakConcurrentViewers}</dd></div>
            <div><dt>Average watch</dt><dd>{formatDuration(data.summary.averageViewDurationSec)}</dd></div>
          </dl>
          <h4>Joins by hour</h4>
          {data.summary.viewsByHour.length === 0 ? (
            <p className="apst__muted">No viewers yet.</p>
          ) : (
            <ul className="apst__hours">
              {data.summary.viewsByHour.map((h) => (
                <li key={h.hour}>
                  <span>{h.hour.slice(11, 16)}</span>
                  <span className="apst__hour-bar" style={{ width: `${(h.count / maxHour) * 100}%` }} aria-hidden="true" />
                  <span>{h.count}</span>
                </li>
              ))}
            </ul>
          )}
          <h4>Where viewers came from</h4>
          {sources.length === 0 ? (
            <p className="apst__muted">No viewers yet.</p>
          ) : (
            <ul className="apst__sources">
              {sources.map(([source, count]) => <li key={source}><span>{source}</span><span>{count}</span></li>)}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function formatDuration(seconds: number): string {
  if (!seconds) return '—';
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m ? `${m}m ${s}s` : `${s}s`;
}
