import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import mapboxgl from 'mapbox-gl';
import type { LocationBroadcast, Route } from '../../types';
import { alongPathDistance } from '../../utils/navigation';

/** Fallback parade pace when the truck isn't reporting speed: ~12 km/h. */
const DEFAULT_PARADE_SPEED_MS = 3.4;

interface UseViewerPinOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  currentLocation: LocationBroadcast | null;
  displayGeometry: Route['geometry'] | undefined;
}

/**
 * "My spot": the viewer's own location pin (🏠) and the personal ETA derived
 * from it. Sharing the spot with the brigade is handled by useViewerPinSharing.
 */
export function useViewerPin({ mapRef, currentLocation, displayGeometry }: UseViewerPinOptions) {
  const pinMarkerRef = useRef<mapboxgl.Marker | null>(null);
  // "My spot": the viewer's own location pin for a personal Santa ETA.
  const [viewerPin, setViewerPin] = useState<[number, number] | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  // Opt-in: also share this spot with the brigade (coarsened, ephemeral). The
  // pin id is per-tab and survives a refresh so the server updates one pin.
  const [shareWaiting, setShareWaiting] = useState(false);
  const [viewerPinId] = useState<string>(() => {
    try {
      const key = 'santa-viewer-pin-id';
      const existing = sessionStorage.getItem(key);
      if (existing) return existing;
      const fresh = crypto.randomUUID();
      sessionStorage.setItem(key, fresh);
      return fresh;
    } catch {
      return crypto.randomUUID();
    }
  });

  // Drop / clear the viewer's home pin (🏠) for a personal ETA.
  const setMySpot = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setPinError('Location is not available on this device.');
      return;
    }
    setPinBusy(true);
    setPinError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setViewerPin([pos.coords.longitude, pos.coords.latitude]);
        setPinBusy(false);
      },
      () => {
        setPinError("We couldn't get your location — check location permissions and try again.");
        setPinBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, []);

  const clearMySpot = useCallback(() => {
    setViewerPin(null);
    setPinError(null);
    setShareWaiting(false);
    pinMarkerRef.current?.remove();
    pinMarkerRef.current = null;
  }, []);

  // Keep the 🏠 marker in sync with the pin.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !viewerPin) return;
    if (pinMarkerRef.current) {
      pinMarkerRef.current.setLngLat(viewerPin);
      return;
    }
    const el = document.createElement('div');
    el.textContent = '🏠';
    el.style.fontSize = '32px';
    el.style.lineHeight = '1';
    el.style.filter = 'drop-shadow(0 2px 4px rgba(0,0,0,0.4))';
    el.setAttribute('aria-hidden', 'true');
    pinMarkerRef.current = new mapboxgl.Marker(el).setLngLat(viewerPin).addTo(map);
  }, [mapRef, viewerPin]);

  // Personal ETA: distance from Santa to the pin measured along the route path
  // (straight-line lies on looping parade routes), at live speed when the truck
  // reports one, else a typical parade pace.
  const mySpotEta = useMemo(() => {
    if (!viewerPin || !currentLocation || !displayGeometry) return null;
    const along = alongPathDistance(displayGeometry, currentLocation.location, viewerPin);
    const speed = currentLocation.speed && currentLocation.speed > 1 ? currentLocation.speed : DEFAULT_PARADE_SPEED_MS;
    const minutes = Math.max(1, Math.round(along.meters / speed / 60));
    return { ...along, minutes };
  }, [viewerPin, currentLocation, displayGeometry]);

  return {
    viewerPin,
    pinBusy,
    pinError,
    shareWaiting,
    setShareWaiting,
    viewerPinId,
    setMySpot,
    clearMySpot,
    mySpotEta,
  };
}
