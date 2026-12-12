import { useEffect, useRef, useState } from 'react';

interface UseViewerPinSharingOptions {
  demo: boolean;
  routeId: string;
  viewerPin: [number, number] | null;
  shareWaiting: boolean;
  runEnded: boolean;
  viewerPinId: string;
}

/**
 * Opt-in sharing of the viewer's waiting spot with the brigade (coarsened and
 * ephemeral, server-side). Returns whether this deployment offers the feature;
 * the caller uses it to decide whether to show the opt-in checkbox.
 */
export function useViewerPinSharing({
  demo,
  routeId,
  viewerPin,
  shareWaiting,
  runEnded,
  viewerPinId,
}: UseViewerPinSharingOptions) {
  const [pinSharingOffered, setPinSharingOffered] = useState(false);

  // Does this deployment offer viewer-spot sharing? Controls whether the opt-in
  // checkbox is shown at all (default hidden until confirmed enabled).
  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    fetch('/api/viewer-pins/config')
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((d: { enabled?: boolean }) => {
        if (!cancelled) setPinSharingOffered(!!d.enabled);
      })
      .catch(() => {
        /* leave hidden */
      });
    return () => {
      cancelled = true;
    };
  }, [demo]);

  // Push (or clear) the shared waiting spot whenever the toggle, the pin, or the
  // run state changes. Coordinates are rounded to ~110m before they leave here;
  // the server rounds again and only ever shows the brigade an aggregate.
  const hasSharedRef = useRef(false);
  useEffect(() => {
    if (demo || !pinSharingOffered) return;

    const active = shareWaiting && viewerPin && !runEnded;
    // Nothing to send: sharing is off and we never turned it on this session.
    if (!active && !hasSharedRef.current) return;
    if (active) hasSharedRef.current = true;

    const body = active
      ? JSON.stringify({
          routeId,
          pinId: viewerPinId,
          lng: Math.round(viewerPin![0] * 1000) / 1000,
          lat: Math.round(viewerPin![1] * 1000) / 1000,
        })
      : JSON.stringify({ routeId, pinId: viewerPinId });

    fetch('/api/viewer-pins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {
      /* best effort */
    });
  }, [demo, pinSharingOffered, shareWaiting, viewerPin, runEnded, routeId, viewerPinId]);

  // Best-effort clear when the tab closes / navigates away.
  useEffect(() => {
    if (demo || !pinSharingOffered) return;
    return () => {
      if (!hasSharedRef.current) return;
      try {
        navigator.sendBeacon?.(
          '/api/viewer-pins',
          new Blob([JSON.stringify({ routeId, pinId: viewerPinId })], { type: 'application/json' }),
        );
      } catch {
        /* ignore */
      }
    };
  }, [demo, pinSharingOffered, routeId, viewerPinId]);

  return pinSharingOffered;
}
