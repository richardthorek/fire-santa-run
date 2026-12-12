import { useEffect, useRef } from 'react';
import type { LocationBroadcast, Route } from '../../types';
import { DEMO_ROUTE, startDemoSimulator } from '../../utils/demoRoute';

interface UseDemoSimulatorOptions {
  demo: boolean;
  displayGeometry: Route['geometry'] | undefined;
  mapLoaded: boolean;
  onLocationUpdate: (location: LocationBroadcast) => void;
  onLapRestart: () => void;
}

/**
 * Demo mode: march Santa along the displayed path once it resolves. The latest
 * callbacks are kept in a ref (synced after each commit) so the interval always
 * calls the current closure without restarting the simulator on every render.
 */
export function useDemoSimulator({
  demo,
  displayGeometry,
  mapLoaded,
  onLocationUpdate,
  onLapRestart,
}: UseDemoSimulatorOptions) {
  const latestRef = useRef({ onLocationUpdate, onLapRestart });
  useEffect(() => {
    latestRef.current = { onLocationUpdate, onLapRestart };
  });

  useEffect(() => {
    if (!demo || !displayGeometry || !mapLoaded) return;
    const stop = startDemoSimulator({
      coordinates: displayGeometry.coordinates as [number, number][],
      waypoints: DEMO_ROUTE.waypoints,
      onUpdate: (b) => latestRef.current.onLocationUpdate(b),
      // Real runs never go backwards, but the demo deliberately loops — reset
      // progress for the new lap instead of showing every stop as "done" forever.
      onLapRestart: () => latestRef.current.onLapRestart(),
    });
    return stop;
  }, [demo, displayGeometry, mapLoaded]);
}
