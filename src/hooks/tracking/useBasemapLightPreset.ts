import { useEffect, useRef, type RefObject } from 'react';
import type { Map as MapboxMap } from 'mapbox-gl';
import { DEFAULT_MAP_STYLE, lightPresetForDevice } from '../../config/mapbox';

const DARK_QUERY = '(prefers-color-scheme: dark)';

interface UseBasemapLightPresetOptions {
  mapRef: RefObject<MapboxMap | null>;
  mapLoaded: boolean;
}

export function useBasemapLightPreset({ mapRef, mapLoaded }: UseBasemapLightPresetOptions) {
  // The Standard basemap follows the device's light or dark setting: 'night'
  // on a dark device, 'day' on a light one. Re-applied when the setting
  // changes, and only when the preset does.
  const lightPresetRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapLoaded || !map || !DEFAULT_MAP_STYLE.includes('standard')) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(DARK_QUERY);

    const apply = (prefersDark: boolean) => {
      const preset = lightPresetForDevice(prefersDark);
      if (lightPresetRef.current === preset) return;
      lightPresetRef.current = preset;
      map.setConfigProperty('basemap', 'lightPreset', preset);
    };
    apply(media.matches);

    const onChange = (event: MediaQueryListEvent) => apply(event.matches);
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
    // Older Safari only has the deprecated listener API.
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }, [mapRef, mapLoaded]);
}
