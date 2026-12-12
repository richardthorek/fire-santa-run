/**
 * NavigationMap component
 * Displays the map with route, waypoints, and current location during navigation
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { MAPBOX_CONFIG, DEFAULT_MAP_STYLE } from '../config/mapbox';
import type { GeoJSON as AppGeoJSON, Route } from '../types';
import type { GeolocationCoordinates } from '../hooks/useGeolocation';
import { escapeHtml } from '../utils/htmlEscape';
import type { CameraPadding } from '../utils/navigatorLayout';

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
mapboxgl.accessToken = MAPBOX_TOKEN;

export interface NavigationMapProps {
  /** The run: its stops, and its planned path (drawn faintly). */
  route: Route;
  /** The current leg, driver to current stop (drawn bold). Null while it loads. */
  legGeometry: AppGeoJSON.LineString | null;
  userPosition: GeolocationCoordinates | null;
  completedWaypointIds: string[];
  skippedWaypointIds?: string[];
  currentStopId?: string | null;
  /**
   * Coarsened, aggregated "families waiting here" cells from opt-in viewers.
   * Rendered as soft circles sized by how many viewers snapped to each ~110m
   * grid square — never individual viewer positions.
   */
  viewerCells?: { lng: number; lat: number; count: number }[];
  /**
   * Camera padding: the measured header (top) and driving panel (bottom), so
   * the truck is centred in the part of the map that is actually visible.
   */
  padding: CameraPadding;
}

/** Follow-camera settings, shared by the GPS follow and the Re-centre button. */
const FOLLOW_ZOOM = 17;
const FOLLOW_PITCH = 50;

export function NavigationMap({
  route,
  legGeometry,
  userPosition,
  completedWaypointIds,
  skippedWaypointIds = [],
  currentStopId = null,
  viewerCells = [],
  padding,
}: NavigationMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const waypointMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const [mapLoaded, setMapLoaded] = useState(false);
  // Whether the camera is following the truck. Cleared whenever the camera is
  // moved by anything other than the follow camera (drag, pinch, wheel,
  // rotate, double-tap); restored by the Re-centre button, which shows
  // whenever this is false.
  const [isFollowing, setIsFollowing] = useState(true);

  // Initialize the map ONCE. The `route` object identity changes on every ETA
  // recalculation (~30s) and every reroute — keying the map on it tore the map
  // down and rebuilt it repeatedly, orphaning the Santa/waypoint markers
  // (their refs pointed at a removed map, so they were never re-added). All
  // route/waypoint/position updates are handled by the effects below instead.
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: DEFAULT_MAP_STYLE,
      center: route.waypoints[0]?.coordinates || [151.2093, -33.8688], // Default to Sydney
      zoom: 14,
      pitch: 45, // 3D perspective for navigation
      bearing: 0,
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

    map.on('load', () => setMapLoaded(true));

    // Stop auto-following as soon as the driver interacts with the map by
    // hand (drag or pinch/scroll zoom) — `originalEvent` is only set on
    // user-initiated moves, not on our own programmatic easeTo calls below,
    // so this doesn't fight the follow camera on every GPS tick.
    const handleMoveStart = (event: mapboxgl.MapboxEvent) => {
      if ('originalEvent' in event && event.originalEvent) {
        setIsFollowing(false);
      }
    };
    map.on('movestart', handleMoveStart);

    mapRef.current = map;

    return () => {
      map.off('movestart', handleMoveStart);
      map.remove();
      mapRef.current = null;
      userMarkerRef.current = null;
      waypointMarkersRef.current = [];
      setMapLoaded(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draw / update the planned path (faint) and the current leg (bold). The
  // instructions come from the leg, so the leg is what stands out.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const setLine = (id: string, geometry: AppGeoJSON.LineString | null | undefined, paint: mapboxgl.LinePaint) => {
      const data: GeoJSON.Feature | GeoJSON.FeatureCollection = geometry
        ? { type: 'Feature', properties: {}, geometry }
        : { type: 'FeatureCollection', features: [] };
      const existing = map.getSource(id) as mapboxgl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(data);
        return;
      }
      map.addSource(id, { type: 'geojson', data });
      map.addLayer({
        id,
        type: 'line',
        source: id,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint,
      });
    };

    setLine('planned-route', route.geometry, {
      'line-color': '#B71C1C',
      'line-width': 4,
      'line-opacity': 0.35,
      'line-dasharray': [1.5, 1.5],
    });
    setLine('leg-outline', legGeometry, { 'line-color': '#7F0000', 'line-width': 10, 'line-opacity': 0.5 });
    setLine('leg', legGeometry, { 'line-color': '#D32F2F', 'line-width': 6, 'line-opacity': 0.95 });
  }, [mapLoaded, route.geometry, legGeometry]);

  // Add/update waypoint markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    // Clear existing markers
    waypointMarkersRef.current.forEach(marker => marker.remove());
    waypointMarkersRef.current = [];

    // Add waypoint markers
    route.waypoints.forEach((waypoint, index) => {
      const isSkipped = skippedWaypointIds.includes(waypoint.id);
      const isCompleted = completedWaypointIds.includes(waypoint.id) && !isSkipped;
      const isCurrent = waypoint.id === currentStopId;

      const el = document.createElement('div');
      el.style.width = '32px';
      el.style.height = '32px';
      el.style.borderRadius = '50%';
      el.style.backgroundColor = isCompleted ? '#43A047' : isSkipped ? '#757575' : isCurrent ? '#D32F2F' : '#FFA726';
      el.style.border = isCurrent ? '4px solid white' : '3px solid white';
      el.style.boxShadow = '0 2px 4px rgba(0,0,0,0.3)';
      el.style.display = 'flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      el.style.fontSize = '14px';
      el.style.fontWeight = 'bold';
      el.style.color = 'white';
      el.textContent = isCompleted ? '✓' : isSkipped ? '–' : `${index + 1}`;

      const marker = new mapboxgl.Marker({ element: el })
        .setLngLat(waypoint.coordinates)
        .setPopup(
          new mapboxgl.Popup({ offset: 25 }).setHTML(
            `<strong>${escapeHtml(waypoint.name || waypoint.address || 'Waypoint')}</strong>${
              waypoint.notes ? `<br/>${escapeHtml(waypoint.notes)}` : ''
            }`
          )
        )
        .addTo(map);

      waypointMarkersRef.current.push(marker);
    });
  }, [mapLoaded, route.waypoints, completedWaypointIds, skippedWaypointIds, currentStopId]);

  // "Families waiting here" heat cells — soft circles under everything else.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: viewerCells.map(cell => ({
        type: 'Feature',
        properties: { count: cell.count },
        geometry: { type: 'Point', coordinates: [cell.lng, cell.lat] },
      })),
    };

    const existing = map.getSource('viewer-pins') as mapboxgl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(data);
      return;
    }

    map.addSource('viewer-pins', { type: 'geojson', data });
    map.addLayer({
      id: 'viewer-pins',
      type: 'circle',
      source: 'viewer-pins',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 7, 10, 22],
        'circle-color': '#FFA726',
        'circle-opacity': 0.3,
        'circle-stroke-color': '#F57C00',
        'circle-stroke-width': 1.5,
        'circle-stroke-opacity': 0.6,
      },
    });
  }, [mapLoaded, viewerCells]);

  // "You are here" heading arrow — like a phone nav app. The map turns so the
  // direction of travel is up; the arrow stays pointing up the screen.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !userPosition) return;

    if (!userMarkerRef.current) {
      const el = document.createElement('div');
      el.style.width = '40px';
      el.style.height = '40px';
      el.style.filter = 'drop-shadow(0 2px 3px rgba(0,0,0,0.35))';
      el.innerHTML = `
        <svg width="40" height="40" viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <circle cx="20" cy="20" r="12" fill="#ffffff" />
          <path d="M20 7 L28 27 L20 22.5 L12 27 Z" fill="#D32F2F" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round" />
        </svg>`;

      userMarkerRef.current = new mapboxgl.Marker({ element: el })
        .setLngLat(userPosition.coordinates)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userPosition.coordinates);
    }

    if (!isFollowing) return; // Driver is panning/zooming by hand — don't fight them.

    // One easeTo with centre, bearing, zoom and padding together (separate
    // calls cancel each other mid-flight). The padding is the measured header
    // and driving panel, so the truck is centred in the visible map area
    // rather than pushed down by a fixed offset behind the panel.
    map.easeTo({
      center: userPosition.coordinates,
      bearing: userPosition.heading !== null && userPosition.heading >= 0 ? userPosition.heading : map.getBearing(),
      zoom: FOLLOW_ZOOM,
      pitch: FOLLOW_PITCH,
      padding,
      duration: 1000,
    });
  }, [mapLoaded, userPosition, isFollowing, padding]);

  const handleRecenter = useCallback(() => {
    setIsFollowing(true);
    const map = mapRef.current;
    if (map && userPosition) {
      map.easeTo({
        center: userPosition.coordinates,
        bearing: userPosition.heading !== null && userPosition.heading >= 0 ? userPosition.heading : map.getBearing(),
        zoom: FOLLOW_ZOOM,
        pitch: FOLLOW_PITCH,
        padding,
        duration: 600,
      });
    }
  }, [userPosition, padding]);

  return (
    <div style={{ position: 'relative', flex: 1, width: '100%', height: '100%' }}>
      <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />
      {!isFollowing && (
        <button
          onClick={handleRecenter}
          aria-label="Re-centre map on your location"
          style={{
            position: 'absolute',
            // Just above the driving panel, inside the visible map area.
            bottom: `${padding.bottom + 8}px`,
            right: '1rem',
            minWidth: '48px',
            minHeight: '48px',
            borderRadius: '24px',
            border: 'none',
            background: 'var(--santa-red)',
            color: 'var(--snow)',
            fontWeight: 700,
            fontSize: '0.8125rem',
            padding: '0 1rem',
            boxShadow: 'var(--ui-shadow)',
            cursor: 'pointer',
            zIndex: 999,
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem',
          }}
        >
          <span aria-hidden="true">🎯</span> Re-centre
        </button>
      )}
    </div>
  );
}
