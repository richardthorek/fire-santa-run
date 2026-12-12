import { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { MAPBOX_CONFIG, DEFAULT_CENTER, DEFAULT_MAP_STYLE } from '../config/mapbox';
import type { Waypoint } from '../types';
import { escapeHtml } from '../utils/htmlEscape';
import type { TurnArrow } from '../utils/routeLegs';

// Import Mapbox token from config
const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

if (MAPBOX_TOKEN) {
  mapboxgl.accessToken = MAPBOX_TOKEN;
}

export interface MapViewProps {
  waypoints?: Waypoint[];
  routeGeometry?: GeoJSON.LineString;
  onMapClick?: (coordinates: [number, number]) => void;
  center?: [number, number];
  zoom?: number;
  showControls?: boolean;
  interactive?: boolean;
  height?: string;
  className?: string;
  autoZoom?: boolean;
  fitBoundsPadding?: number | mapboxgl.PaddingOptions;
  brigadeStation?: {
    coordinates: [number, number];
    name: string;
  };
  /**
   * 'festive' (default) draws the candy-cane line. 'overview' draws one
   * plain dark line for the organiser's route overview.
   */
  routeStyle?: 'festive' | 'overview';
  /** Direction arrows drawn on the route line (overview style only). */
  turnArrows?: TurnArrow[];
  /** Small text labels on the map, e.g. per-leg distance and time. */
  legLabels?: { position: [number, number]; text: string }[];
}

/** Route line colour for the overview: dark slate, reads on the light basemap. */
const OVERVIEW_LINE_COLOR = '#334155';
const ROUTE_LAYER_IDS = ['route-turn-arrows', 'route-stripes', 'route-base', 'route-glow', 'route-line'];
const ARROW_IMAGE_ID = 'route-chevron';

/** A small dark disc with a white chevron pointing up (north). */
function createChevronImage(): ImageData | null {
  if (typeof document === 'undefined') return null;
  const size = 40; // drawn at 2x, added with pixelRatio 2
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = OVERVIEW_LINE_COLOR;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.3, size * 0.6);
  ctx.lineTo(size * 0.5, size * 0.38);
  ctx.lineTo(size * 0.7, size * 0.6);
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

/**
 * MapView component for displaying Mapbox map with waypoints and route
 */
export function MapView({
  waypoints = [],
  routeGeometry,
  onMapClick,
  center = DEFAULT_CENTER,
  zoom = 13,
  showControls = true,
  interactive = true,
  height = '600px',
  className = '',
  autoZoom = true,
  fitBoundsPadding = 50,
  brigadeStation,
  routeStyle = 'festive',
  turnArrows,
  legLabels,
}: MapViewProps) {
  // Latest click handler, read by the map's one-time click listener.
  const onMapClickRef = useRef(onMapClick);
  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const brigadeMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const legLabelMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const [mapLoaded, setMapLoaded] = useState(false);

  // Initialize map
  useEffect(() => {
    if (!mapContainer.current || map.current) return;

    if (!MAPBOX_TOKEN) {
      console.error('Mapbox token not configured');
      return;
    }

    try {
      map.current = new mapboxgl.Map({
        container: mapContainer.current,
        style: DEFAULT_MAP_STYLE,
        center,
        zoom,
        interactive,
        ...MAPBOX_CONFIG,
      });

      // Enable pedestrian roads visibility for the standard style
      if (map.current && DEFAULT_MAP_STYLE.includes('standard')) {
        map.current.on('styledata', () => {
          if (map.current?.getLayer('pedestrian')) {
            map.current.setLayoutProperty('pedestrian', 'visibility', 'visible');
          }
        });
      }

      if (showControls) {
        map.current.addControl(new mapboxgl.NavigationControl(), 'bottom-left');
      }

      map.current.on('load', () => {
        setMapLoaded(true);
      });

      // Handle map clicks
      // The listener is attached once, when the map is created, so it reads the
      // latest handler through a ref rather than the one passed on first render.
      if (interactive) {
        map.current.on('click', (e) => {
          onMapClickRef.current?.([e.lngLat.lng, e.lngLat.lat]);
        });
      }
    } catch (error) {
      console.error('Error initializing map:', error);
    }

    // Cleanup
    return () => {
      if (map.current) {
        map.current.remove();
        map.current = null;
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Update map center when center prop changes
  useEffect(() => {
    if (!map.current || !mapLoaded) return;
    
    // Only update if center has actually changed to avoid unnecessary re-centers
    const currentCenter = map.current.getCenter();
    if (currentCenter.lng !== center[0] || currentCenter.lat !== center[1]) {
      map.current.setCenter(center);
    }
  }, [center, mapLoaded]);

  // Update waypoint markers
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    // Remove existing markers
    markersRef.current.forEach(marker => marker.remove());
    markersRef.current = [];

    // Add new markers
    waypoints.forEach((waypoint, index) => {
      const el = document.createElement('div');
      el.className = 'waypoint-marker';
      el.innerHTML = `
        <div style="
          width: 36px;
          height: 36px;
          background: ${waypoint.isCompleted ? '#43A047' : 'white'};
          border: 3px solid ${waypoint.isCompleted ? '#43A047' : '#D32F2F'};
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 700;
          color: ${waypoint.isCompleted ? 'white' : '#D32F2F'};
          font-size: 14px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
          cursor: pointer;
        ">
          ${index + 1}
        </div>
      `;

      const marker = new mapboxgl.Marker(el)
        .setLngLat(waypoint.coordinates)
        .setPopup(
          new mapboxgl.Popup({ offset: 25 }).setHTML(`
            <div style="padding: 8px;">
              <strong>${escapeHtml(waypoint.name || `Waypoint ${index + 1}`)}</strong>
              ${waypoint.address ? `<br/><small>${escapeHtml(waypoint.address)}</small>` : ''}
            </div>
          `)
        )
        .addTo(map.current!);

      markersRef.current.push(marker);
    });

    // Fit bounds to show all waypoints
    if (waypoints.length > 0 && autoZoom) {
      const bounds = new mapboxgl.LngLatBounds();
      waypoints.forEach(wp => bounds.extend(wp.coordinates));
      map.current!.fitBounds(bounds, { padding: fitBoundsPadding, maxZoom: 15 });
    }
  }, [waypoints, mapLoaded, autoZoom, fitBoundsPadding]);

  // Update brigade station marker
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    // Remove existing brigade marker
    if (brigadeMarkerRef.current) {
      brigadeMarkerRef.current.remove();
      brigadeMarkerRef.current = null;
    }

    // Add brigade station marker if provided
    if (brigadeStation) {
      const el = document.createElement('div');
      el.style.display = 'flex';
      el.style.flexDirection = 'column';
      el.style.alignItems = 'center';
      el.style.gap = '4px';

      // Icon container
      const iconEl = document.createElement('div');
      iconEl.style.width = '48px';
      iconEl.style.height = '48px';
      iconEl.style.background = 'linear-gradient(135deg, #D32F2F 0%, #B71C1C 100%)';
      iconEl.style.border = '3px solid white';
      iconEl.style.borderRadius = '50%';
      iconEl.style.display = 'flex';
      iconEl.style.alignItems = 'center';
      iconEl.style.justifyContent = 'center';
      iconEl.style.fontSize = '24px';
      iconEl.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.3)';
      iconEl.style.cursor = 'pointer';
      iconEl.textContent = '🚒';

      // Label container
      const labelEl = document.createElement('div');
      labelEl.style.background = 'rgba(255, 255, 255, 0.95)';
      labelEl.style.padding = '4px 8px';
      labelEl.style.borderRadius = '4px';
      labelEl.style.fontSize = '10px';
      labelEl.style.fontWeight = '600';
      labelEl.style.textTransform = 'uppercase';
      labelEl.style.letterSpacing = '0.5px';
      labelEl.style.color = '#D32F2F';
      labelEl.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.2)';
      labelEl.style.whiteSpace = 'nowrap';
      labelEl.style.maxWidth = '150px';
      labelEl.style.overflow = 'hidden';
      labelEl.style.textOverflow = 'ellipsis';
      labelEl.textContent = brigadeStation.name;

      el.appendChild(iconEl);
      el.appendChild(labelEl);

      brigadeMarkerRef.current = new mapboxgl.Marker(el, { anchor: 'bottom' })
        .setLngLat(brigadeStation.coordinates)
        .addTo(map.current!);
    }
  }, [brigadeStation, mapLoaded]);

  // Update route polyline: candy cane (festive) or a plain line (overview)
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    const sourceId = 'route';
    const arrowSourceId = 'route-turn-arrows';
    const glowLayerId = 'route-glow';
    const baseLayerId = 'route-base';
    const stripesLayerId = 'route-stripes';

    // Remove existing layers
    ROUTE_LAYER_IDS.forEach((id) => {
      if (map.current!.getLayer(id)) map.current!.removeLayer(id);
    });
    if (map.current.getSource(arrowSourceId)) map.current.removeSource(arrowSourceId);
    if (map.current.getSource(sourceId)) map.current.removeSource(sourceId);

    if (routeGeometry && routeStyle === 'overview') {
      map.current.addSource(sourceId, {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: routeGeometry },
      });
      map.current.addLayer({
        id: 'route-line',
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': OVERVIEW_LINE_COLOR, 'line-width': 5, 'line-opacity': 0.9 },
      });

      if (turnArrows && turnArrows.length > 0) {
        if (!map.current.hasImage(ARROW_IMAGE_ID)) {
          const image = createChevronImage();
          if (image) map.current.addImage(ARROW_IMAGE_ID, image, { pixelRatio: 2 });
        }
        if (map.current.hasImage(ARROW_IMAGE_ID)) {
          map.current.addSource(arrowSourceId, {
            type: 'geojson',
            data: {
              type: 'FeatureCollection',
              features: turnArrows.map((a) => ({
                type: 'Feature' as const,
                properties: { bearing: a.bearing },
                geometry: { type: 'Point' as const, coordinates: a.location },
              })),
            },
          });
          map.current.addLayer({
            id: 'route-turn-arrows',
            type: 'symbol',
            source: arrowSourceId,
            layout: {
              'icon-image': ARROW_IMAGE_ID,
              'icon-rotate': ['get', 'bearing'],
              'icon-rotation-alignment': 'map',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 1],
            },
          });
        }
      }
    } else if (routeGeometry) {
      // Add route source
      map.current.addSource(sourceId, {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: routeGeometry,
        },
      });

      // 1. Add Glow Layer (bottom layer for magic effect)
      map.current.addLayer({
        id: glowLayerId,
        type: 'line',
        source: sourceId,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#F77F00', // Gold accent
          'line-width': 20,
          'line-blur': 15,
          'line-opacity': 0.5,
        },
      });

      // 2. Add White Base Layer (candy cane base)
      map.current.addLayer({
        id: baseLayerId,
        type: 'line',
        source: sourceId,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': 12,
          'line-opacity': 1,
        },
      });

      // 3. Add Red Stripes Layer (candy cane effect)
      map.current.addLayer({
        id: stripesLayerId,
        type: 'line',
        source: sourceId,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': '#D62828', // Santa red
          'line-width': 12,
          'line-dasharray': [2, 2], // Creates the candy cane dashes
          'line-opacity': 1,
        },
      });
    }

    // Fit bounds to show the route
    if (routeGeometry && autoZoom) {
      const coordinates = routeGeometry.coordinates as [number, number][];
      if (coordinates.length > 0) {
        const bounds = new mapboxgl.LngLatBounds();
        coordinates.forEach((coord) => bounds.extend(coord));
        map.current.fitBounds(bounds, { padding: fitBoundsPadding, maxZoom: 15 });
      }
    }
  }, [routeGeometry, mapLoaded, autoZoom, fitBoundsPadding, routeStyle, turnArrows]);

  // Small text labels (e.g. per-leg distance and time) as HTML markers
  useEffect(() => {
    if (!map.current || !mapLoaded) return;
    legLabelMarkersRef.current.forEach((m) => m.remove());
    legLabelMarkersRef.current = [];
    (legLabels ?? []).forEach(({ position, text }) => {
      const el = document.createElement('div');
      el.textContent = text;
      el.style.background = 'rgba(255, 255, 255, 0.95)';
      el.style.color = '#1F2937';
      el.style.border = `1px solid ${OVERVIEW_LINE_COLOR}`;
      el.style.borderRadius = '4px';
      el.style.padding = '1px 6px';
      el.style.fontSize = '11px';
      el.style.fontWeight = '600';
      el.style.whiteSpace = 'nowrap';
      el.style.pointerEvents = 'none';
      el.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.2)';
      legLabelMarkersRef.current.push(
        new mapboxgl.Marker({ element: el, anchor: 'center' }).setLngLat(position).addTo(map.current!),
      );
    });
  }, [legLabels, mapLoaded]);

  if (!MAPBOX_TOKEN) {
    return (
      <div 
        className={className}
        style={{ 
          height, 
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'center',
          backgroundColor: '#f5f5f5',
          border: '1px solid #e0e0e0',
          borderRadius: '8px',
        }}
      >
        <div style={{ textAlign: 'center', padding: '2rem' }}>
          <p style={{ color: '#d32f2f', fontWeight: 'bold', marginBottom: '0.5rem' }}>
            ⚠️ Mapbox Token Not Configured
          </p>
          <p style={{ fontSize: '14px', color: '#616161' }}>
            Please set VITE_MAPBOX_TOKEN in your .env.local file
          </p>
        </div>
      </div>
    );
  }

  return (
    <div 
      ref={mapContainer} 
      className={className}
      style={{ height, width: '100%', borderRadius: '8px', overflow: 'hidden' }}
    />
  );
}
