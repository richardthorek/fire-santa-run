import { useCallback, useEffect, useState } from 'react';
import {
  getPushEnvironment,
  getServerPublicKey,
  subscribeToRunStart,
  unsubscribeFromRunStart,
  hasSubscribedToRoute,
  type PushEnvironmentKind,
} from '../../utils/push';

/**
 * "Notify me": web push before the run starts. The key stays null when the
 * deployment has no VAPID keys. When the server HAS push but this browser can't
 * (iOS Safari, in-app webviews), the caller shows guidance instead of hiding.
 */
export function usePushNotifications(routeId: string) {
  const [pushPublicKey, setPushPublicKey] = useState<string | null>(null);
  const [pushEnv] = useState<PushEnvironmentKind>(() => getPushEnvironment());
  const [notifyState, setNotifyState] = useState<'idle' | 'busy' | 'done'>(
    () => (hasSubscribedToRoute(routeId) ? 'done' : 'idle'),
  );
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [turningOff, setTurningOff] = useState(false);

  // Discover whether this deployment offers push (once per page). Fetched even
  // when this browser can't subscribe, so we can show install/open-in-browser
  // guidance rather than nothing. 'unsupported' browsers get no fetch.
  useEffect(() => {
    if (pushEnv === 'unsupported') return;
    let cancelled = false;
    getServerPublicKey().then((key) => {
      if (!cancelled) setPushPublicKey(key);
    });
    return () => {
      cancelled = true;
    };
  }, [pushEnv]);

  const handleNotifyMe = useCallback(async () => {
    if (!pushPublicKey) return;
    setNotifyState('busy');
    setNotifyError(null);
    try {
      await subscribeToRunStart(routeId, pushPublicKey);
      setNotifyState('done');
    } catch (err) {
      setNotifyError(err instanceof Error ? err.message : 'Could not set up notifications.');
      setNotifyState('idle');
    }
  }, [pushPublicKey, routeId]);

  const handleTurnOff = useCallback(async () => {
    setTurningOff(true);
    setNotifyError(null);
    try {
      await unsubscribeFromRunStart(routeId);
      setNotifyState('idle');
    } catch (err) {
      setNotifyError(err instanceof Error ? err.message : 'Could not turn off notifications.');
    } finally {
      setTurningOff(false);
    }
  }, [routeId]);

  return { pushPublicKey, pushEnv, notifyState, notifyError, handleNotifyMe, handleTurnOff, turningOff };
}
