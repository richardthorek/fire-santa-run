/**
 * A run can only go live on its own date. Today is read in the run's own
 * time zone, so a run for 24 Dec in Sydney can start on 24 Dec Sydney time,
 * whatever the server's clock says.
 */

/** Today's calendar date (`YYYY-MM-DD`) in `timeZone`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
}

/** Whether a route dated `date` may go live now, in `timeZone`. */
export function canGoLiveOn(date: unknown, timeZone: string, now: Date = new Date()): boolean {
  return typeof date === 'string' && date !== '' && date === todayIn(timeZone, now);
}
