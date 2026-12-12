import { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { MAPBOX_CONFIG, DEFAULT_CENTER, DEFAULT_MAP_STYLE } from '../config/mapbox';
import type { Waypoint } from '../types';
import { escapeHtml } from '../utils/htmlEscape';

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

  // Update route polyline with candy cane styling
  useEffect(() => {
    if (!map.current || !mapLoaded) return;

    const sourceId = 'route';
    const glowLayerId = 'route-glow';
    const baseLayerId = 'route-base';
    const stripesLayerId = 'route-stripes';

    // Remove existing layers
    if (map.current.getLayer(stripesLayerId)) map.current.removeLayer(stripesLayerId);
    if (map.current.getLayer(baseLayerId)) map.current.removeLayer(baseLayerId);
    if (map.current.getLayer(glowLayerId)) map.current.removeLayer(glowLayerId);
    if (map.current.getSource(sourceId)) map.current.removeSource(sourceId);

    if (routeGeometry) {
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

      // Fit bounds to show the route
      if (autoZoom) {
        const coordinates = routeGeometry.coordinates as [number, number][];
        if (coordinates.length > 0) {
          const bounds = new mapboxgl.LngLatBounds();
          coordinates.forEach((coord) => bounds.extend(coord));
          map.current.fitBounds(bounds, { padding: fitBoundsPadding, maxZoom: 15 });
        }
      }
    }
  }, [routeGeometry, mapLoaded, autoZoom, fitBoundsPadding]);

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
