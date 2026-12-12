import { useEffect, useState } from 'react';
import type { LocationBroadcast, Route } from '../../types';
import { zonedDateTimeToEpoch } from '../../utils/countdown';
import { isRunRunningLate } from '../../utils/trackingStatus';

interface UseRunLateStatusOptions {
  demo: boolean;
  route: Route | null;
  currentLocation: LocationBroadcast | null;
  countdownComplete: boolean;
  runTimeZone: string;
}

/**
 * "Santa's running late": how many whole minutes the run's scheduled start is
 * overdue with no broadcast yet, or null until ~10 min past start (see
 * isRunRunningLate). Re-checked on a timer since nothing else re-renders the
 * page while waiting.
 */
export function useRunLateStatus({
  demo,
  route,
  currentLocation,
  countdownComplete,
  runTimeZone,
}: UseRunLateStatusOptions): number | null {
  const [minutesRunLate, setMinutesRunLate] = useState<number | null>(null);
  // Whether the check applies at all. In practice it only goes from applying to
  // not applying (a live fix arrives, the run completes, or the countdown has not
  // finished). The stored value is hidden in render rather than cleared inside the
  // effect, because clearing it there is a synchronous setState in an effect.
  const applies = !(demo || !route || currentLocation || route.status === 'completed' || !countdownComplete);

  useEffect(() => {
    if (!applies || !route) return;
    const startEpoch = zonedDateTimeToEpoch(route.date, route.startTime || '00:00', runTimeZone);
    const check = () => {
      const lateBy = Math.floor((Date.now() - startEpoch) / 60_000);
      setMinutesRunLate(isRunRunningLate(startEpoch) ? lateBy : null);
    };
    check();
    const id = setInterval(check, 30_000);
    return () => clearInterval(id);
  }, [applies, route, runTimeZone]);

  return applies ? minutesRunLate : null;
}
