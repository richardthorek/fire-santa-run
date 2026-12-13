import { useEffect, type RefObject } from 'react';
import mapboxgl from 'mapbox-gl';
import type { Route } from '../../types';

/**
 * Map paint needs concrete colours, not `var()`, so read the brand token at
 * runtime. Keeps the route line on the same palette as the rest of the page.
 */
function readBrandToken(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/**
 * Candy-cane casing is always white. The tracker forces the dark theme while
 * open, so reading the theme here used to turn the casing dark navy on a
 * light device; white reads on both dark and light basemaps.
 */
const ROUTE_CASING_COLOR = '#FFFFFF';

interface UseRouteOverlaysOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  mapLoaded: boolean;
  route: Route | null;
  displayGeometry: Route['geometry'] | undefined;
  isSignalStale: boolean;
  liveWaypointIndex: number;
  santaMarkerRef: RefObject<mapboxgl.Marker | null>;
  waypointMarkerElsRef: RefObject<HTMLDivElement[]>;
  lastLocationRef: RefObject<[number, number] | null>;
}

/**
 * Route-related map layers and markers that follow the route data: the
 * published path, the candy-cane route line, stale-signal dimming of Santa, and
 * live waypoint progress colouring.
 */
export function useRouteOverlays({
  mapRef,
  mapLoaded,
  route,
  displayGeometry,
  isSignalStale,
  liveWaypointIndex,
  santaMarkerRef,
  waypointMarkerElsRef,
  lastLocationRef,
}: UseRouteOverlaysOptions) {
  // The path as published, drawn thin and faint under the live route after an
  // unplanned reroute. Violet with a white halo reads on light and dark basemaps.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const published = route?.publishedGeometry && route.publishedGeometry !== route.geometry
      ? route.publishedGeometry
      : null;
    if (!published) {
      if (map.getLayer('route-published-line')) map.removeLayer('route-published-line');
      if (map.getLayer('route-published-halo')) map.removeLayer('route-published-halo');
      if (map.getSource('route-published')) map.removeSource('route-published');
      return;
    }

    const feature: GeoJSON.Feature = { type: 'Feature', properties: {}, geometry: published };
    const existing = map.getSource('route-published') as mapboxgl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(feature);
      return;
    }

    map.addSource('route-published', { type: 'geojson', data: feature });
    map.addLayer({
      id: 'route-published-halo',
      type: 'line',
      source: 'route-published',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#FFFFFF', 'line-width': 6, 'line-opacity': 0.7 },
    });
    map.addLayer({
      id: 'route-published-line',
      type: 'line',
      source: 'route-published',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#7C3AED', 'line-width': 2.5, 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.9 },
    });
  }, [mapRef, mapLoaded, route?.publishedGeometry, route?.geometry]);

  // Draw (or update) the route path with candy cane styling — glow, white
  // base, red dashes. Runs whenever the resolved geometry lands, which may be
  // after the map loads when the path is fetched client-side.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !displayGeometry) return;

    const existing = map.getSource('route') as mapboxgl.GeoJSONSource | undefined;
    const feature: GeoJSON.Feature = {
      type: 'Feature',
      properties: {},
      geometry: displayGeometry,
    };

    if (existing) {
      existing.setData(feature);
      return;
    }

    map.addSource('route', { type: 'geojson', data: feature });

    // 1. Glow layer (bottom) for the magic effect
    map.addLayer({
      id: 'route-glow',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': readBrandToken('--summer-gold', '#F6A609'),
        'line-width': 20,
        'line-blur': 15,
        'line-opacity': 0.5,
      },
    });

    // 2. White base layer (candy cane base)
    map.addLayer({
      id: 'route-base',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        // White casing behind the red stripes, in both themes.
        'line-color': ROUTE_CASING_COLOR,
        'line-width': 12,
        'line-opacity': 1,
      },
    });

    // 3. Red stripes layer: tight, crisp bands with square ends, so the line
    // reads as a candy-cane wrap rather than blobby dashes.
    map.addLayer({
      id: 'route-stripes',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: {
        'line-color': readBrandToken('--santa-red', '#D8232A'),
        'line-width': 12,
        'line-dasharray': [0.8, 0.8],
        'line-opacity': 1,
      },
    });

    // Fit the view to the full path so the run's shape reads immediately —
    // unless Santa is already broadcasting and the camera is on him.
    if (!lastLocationRef.current) {
      const bounds = new mapboxgl.LngLatBounds();
      displayGeometry.coordinates.forEach((coord) => bounds.extend(coord as [number, number]));
      map.fitBounds(bounds, { padding: 60, maxZoom: 15 });
    }
  }, [mapRef, mapLoaded, displayGeometry, lastLocationRef]);

  // Dim + pulse the Santa marker while the signal is stale, so the map itself
  // signals "this position may be old" rather than just a chip out of view.
  useEffect(() => {
    const marker = santaMarkerRef.current;
    if (!marker) return;
    const el = marker.getElement();
    el.style.transition = 'opacity 0.4s ease';
    el.style.opacity = isSignalStale ? '0.5' : '1';
    el.style.animation = isSignalStale ? 'santa-stale-pulse 2s ease-in-out infinite' : '';
  });

  // Live waypoint progress from broadcasts: colour completed stops green.
  useEffect(() => {
    if (!route) return;
    waypointMarkerElsRef.current.forEach((el, index) => {
      if (!el) return;
      const done = route.waypoints[index]?.isCompleted || index < liveWaypointIndex;
      el.style.backgroundColor = done ? 'var(--christmas-green)' : 'var(--summer-gold)';
    });
  }, [route, liveWaypointIndex, waypointMarkerElsRef]);
}
