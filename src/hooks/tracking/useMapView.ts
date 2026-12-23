import { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import { MAPBOX_CONFIG, DEFAULT_MAP_STYLE } from '../../config/mapbox';
import type { Route } from '../../types';
import { escapeHtml } from '../../utils/htmlEscape';
import { framePadding } from './mapInsets';

/**
 * Bounds that frame the whole run: every stop, the drawn path and, once known,
 * Santa himself. Returns null when there is nothing to frame.
 */
export function routeBounds(
  route: Pick<Route, 'waypoints' | 'geometry'>,
  extra?: [number, number] | null,
): mapboxgl.LngLatBounds | null {
  const points: [number, number][] = [
    ...route.waypoints.map((w) => w.coordinates),
    ...((route.geometry?.coordinates ?? []) as [number, number][]),
  ];
  if (extra) points.push(extra);
  if (points.length === 0) return null;
  const bounds = new mapboxgl.LngLatBounds(points[0], points[0]);
  points.forEach((p) => bounds.extend(p));
  return bounds;
}

/**
 * Padding that keeps the framed route clear of the floating header (top) and
 * the bottom sheet. Uses their measured heights; see mapInsets.ts.
 */
export { framePadding };

/** Fit the camera to the route (and Santa, when given). */
export function frameRoute(
  map: mapboxgl.Map,
  route: Pick<Route, 'waypoints' | 'geometry'>,
  santa?: [number, number] | null,
  duration = 0,
) {
  const bounds = routeBounds(route, santa);
  if (!bounds) return;
  map.fitBounds(bounds, { padding: framePadding(map.getContainer()), maxZoom: 16, duration });
}

/**
 * Owns the Mapbox instance: creation, the load-time waypoint markers, the
 * follow/pause state driven by viewer gestures, and teardown.
 */
export function useMapView(route: Route | null) {
  const [mapLoaded, setMapLoaded] = useState(false);
  // Whether the camera follows Santa. Panning/zooming the map pauses following;
  // a floating button lets the viewer re-engage.
  const [isFollowing, setIsFollowing] = useState(true);
  const isFollowingRef = useRef(true);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const santaMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const waypointMarkerElsRef = useRef<HTMLDivElement[]>([]);
  const lastLocationRef = useRef<[number, number] | null>(null);

  // Route refreshes (status polls, reroute updates, completion) hand back a new
  // route object for the same run. The map is keyed on the run id instead, so a
  // refresh no longer tears down and rebuilds the live map under the Santa marker.
  const routeRef = useRef(route);
  useEffect(() => {
    routeRef.current = route;
  });
  const routeId = route?.id;
  const hasRoute = route != null;

  // Initialize map
  useEffect(() => {
    const current = routeRef.current;
    if (!mapContainerRef.current || !current || mapRef.current) return;

    const mapboxToken = import.meta.env.VITE_MAPBOX_TOKEN;
    if (!mapboxToken) {
      console.error('Mapbox token not configured');
      return;
    }

    mapboxgl.accessToken = mapboxToken;

    // Frame the whole run (stops and drawn path) clear of the header and sheet.
    const bounds = routeBounds(current);

    // Create map
    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: DEFAULT_MAP_STYLE,
      ...(bounds
        ? { bounds, fitBoundsOptions: { padding: framePadding(mapContainerRef.current), maxZoom: 16 } }
        : {}),
      ...MAPBOX_CONFIG,
    });

    // Enable pedestrian roads visibility for the standard style
    if (DEFAULT_MAP_STYLE.includes('standard')) {
      map.on('styledata', () => {
        if (map.getLayer('pedestrian')) {
          map.setLayoutProperty('pedestrian', 'visibility', 'visible');
        }
      });
    }

    map.on('load', () => {
      setMapLoaded(true);

      // Add waypoint markers with improved styling
      waypointMarkerElsRef.current = [];
      current.waypoints.forEach((waypoint, index) => {
        const el = document.createElement('div');
        el.className = 'waypoint-marker';
        el.style.width = '36px';
        el.style.height = '36px';
        el.style.borderRadius = '50%';
        el.style.backgroundColor = waypoint.isCompleted ? 'var(--christmas-green)' : 'var(--summer-gold)';
        el.style.color = 'var(--summer-gold-ink)'; // white was 2:1 on gold
        el.style.display = 'flex';
        el.style.alignItems = 'center';
        el.style.justifyContent = 'center';
        el.style.fontWeight = 'bold';
        el.style.fontSize = '16px';
        el.style.border = '3px solid white';
        el.style.boxShadow = '0 4px 8px rgba(0,0,0,0.3)';
        el.textContent = (index + 1).toString();
        waypointMarkerElsRef.current[index] = el;

        const stopName = escapeHtml(waypoint.name || `Stop ${index + 1}`);
        const stopAddress = waypoint.address ? escapeHtml(waypoint.address) : '';
        new mapboxgl.Marker(el)
          .setLngLat(waypoint.coordinates)
          .setPopup(
            new mapboxgl.Popup({
              offset: 25,
              className: 'festive-popup',
            }).setHTML(
              `<div style="padding: 0.75rem; font-family: var(--font-body);">
                <strong style="color: #D8232A; font-size: 1rem;">${stopName}</strong>
                ${stopAddress ? `<br/><small style="color: var(--neutral-700);">${stopAddress}</small>` : ''}
                ${waypoint.isCompleted ? '<br/><span style="color: var(--christmas-green-dark); font-weight: 600;">✓ Completed</span>' : ''}
              </div>`
            )
          )
          .addTo(map);
      });
    });

    // Panning/zooming by the viewer pauses auto-follow so they can explore the
    // route freely without the camera snapping back on the next update.
    const pauseFollowing = () => {
      isFollowingRef.current = false;
      setIsFollowing(false);
    };
    map.on('dragstart', pauseFollowing);
    map.on('wheel', pauseFollowing);
    map.on('pitchstart', pauseFollowing);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      santaMarkerRef.current = null;
      waypointMarkerElsRef.current = [];
      setMapLoaded(false);
    };
  }, [routeId, hasRoute]);

  return {
    mapContainerRef,
    mapRef,
    santaMarkerRef,
    waypointMarkerElsRef,
    lastLocationRef,
    mapLoaded,
    isFollowing,
    setIsFollowing,
    isFollowingRef,
  };
}
