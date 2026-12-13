// Placeholder token used as a last-resort fallback. Treated as "not configured"
// by the environment validator (src/config/env.ts).
export const EXAMPLE_MAPBOX_TOKEN = 'pk.eyJ1IjoiZXhhbXBsZSIsImEiOiJjbGV4YW1wbGUifQ.example';

export const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN || EXAMPLE_MAPBOX_TOKEN;

// Default center for Australia (central Australia for fallback when no other location available)
export const DEFAULT_CENTER: [number, number] = [133.7751, -25.2744]; // Central Australia

// Zoom levels for different map contexts
export const DEFAULT_ZOOM = 13; // General default zoom for typical map views (street level)
export const AUSTRALIA_FALLBACK_ZOOM = 5; // Wider zoom to show more of Australia when using national fallback

// Mapbox configuration options
// Note: collectResourceTiming is set to false in all map initializations
// to prevent ERR_BLOCKED_BY_CLIENT errors when browser extensions block
// requests to events.mapbox.com (Mapbox's telemetry endpoint)
export const MAPBOX_CONFIG = {
  collectResourceTiming: false, // Disable telemetry/analytics
};

// Australian bounds for map restrictions
export const AUSTRALIA_BOUNDS: [[number, number], [number, number]] = [
  [112.9, -44.0], // Southwest coordinates
  [154.0, -10.0]  // Northeast coordinates
];

export const MAP_STYLES = {
  standard: 'mapbox://styles/mapbox/standard',
  streets: 'mapbox://styles/mapbox/streets-v12',
  satellite: 'mapbox://styles/mapbox/satellite-streets-v12',
  outdoors: 'mapbox://styles/mapbox/outdoors-v12',
};

// Default map style for navigation (standard with 3D buildings and pedestrian roads visible)
export const DEFAULT_MAP_STYLE = MAP_STYLES.standard;

/** Light presets the Standard basemap offers. */
export type MapLightPreset = 'dawn' | 'day' | 'dusk' | 'night';

/**
 * The basemap light preset for a local hour (0-23), so the map looks like the
 * time of day where the run is. Fixed hours approximate Australian sunrise and
 * sunset; they don't track the season.
 */
export function lightPresetForHour(hour: number): MapLightPreset {
  if (hour >= 5 && hour < 7) return 'dawn';
  if (hour >= 7 && hour < 17) return 'day';
  if (hour >= 17 && hour < 19) return 'dusk';
  return 'night';
}

/**
 * The basemap light preset for the device's light or dark setting: 'night'
 * when the device prefers dark, 'day' otherwise. The live map uses this.
 */
export function lightPresetForDevice(prefersDark: boolean): MapLightPreset {
  return prefersDark ? 'night' : 'day';
}
