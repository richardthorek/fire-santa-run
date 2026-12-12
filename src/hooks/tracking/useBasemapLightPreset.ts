import { useEffect, useRef, type RefObject } from 'react';
import type { Map as MapboxMap } from 'mapbox-gl';
import { DEFAULT_MAP_STYLE, lightPresetForHour } from '../../config/mapbox';

interface UseBasemapLightPresetOptions {
  mapRef: RefObject<MapboxMap | null>;
  mapLoaded: boolean;
  nowTick: number;
  runTimeZone: string;
}

export function useBasemapLightPreset({ mapRef, mapLoaded, nowTick, runTimeZone }: UseBasemapLightPresetOptions) {
  // The Standard basemap follows the time of day where the run is: dawn, day,
  // dusk or night. Re-checked on the existing clock tick, changed only when the
  // preset does.
  const lightPresetRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapLoaded || !map || !DEFAULT_MAP_STYLE.includes('standard')) return;
    const hour = Number(
      new Intl.DateTimeFormat('en-AU', { hour: 'numeric', hourCycle: 'h23', timeZone: runTimeZone })
        .formatToParts(new Date(nowTick))
        .find(part => part.type === 'hour')?.value,
    );
    const preset = lightPresetForHour(hour);
    if (lightPresetRef.current === preset) return;
    lightPresetRef.current = preset;
    map.setConfigProperty('basemap', 'lightPreset', preset);
  }, [mapRef, mapLoaded, nowTick, runTimeZone]);
}
