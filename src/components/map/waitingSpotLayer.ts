/**
 * "Families waiting here" markers, shared by the signed-in maps (the driver's
 * NavigationMap and the route overview's MapView) so both look and behave the
 * same. Never used on the public tracking page.
 *
 * Input is the server's coarsened, k-anonymous cells (count >= 3 per ~110 m
 * square). Each cell is snapped to the nearest point on the route line, so the
 * marker sits on the road where Santa will pass; cells that land on the same
 * spot are merged with their counts summed. The layer only ever carries a
 * count and a snapped position: no ids, no raw viewer positions.
 *
 * Look: a white disc in a green ring with the count as a large bold number,
 * plus a small elf badge (red ring, green hat) on its upper right. The elf is
 * an SVG added with map.addImage: symbol-layer text uses Mapbox glyph fonts,
 * which cannot draw emoji.
 */

import type { Map as MapboxMap, GeoJSONSource } from 'mapbox-gl';
import { calculateDistance, findClosestPointOnRoute } from '../../utils/navigation';

export interface WaitingCell {
  lng: number;
  lat: number;
  count: number;
}

export type LngLat = [number, number];

export const WAITING_SPOTS_SOURCE_ID = 'waiting-spots';
export const WAITING_SPOTS_CIRCLE_LAYER_ID = 'waiting-spots-circle';
export const WAITING_SPOTS_SYMBOL_LAYER_ID = 'waiting-spots-label';
export const WAITING_SPOT_ICON_ID = 'waiting-spot-elf';

/**
 * Snapped cells closer than this are drawn as one marker. Covers the "same
 * spot" case (two cells snapping to the same vertex or end of the route) and
 * near-misses that would otherwise sit on top of each other.
 */
export const MERGE_DISTANCE_M = 25;

/** Nearest point on a polyline to `point`. A line of fewer than two points returns the point itself (or the only vertex). */
export function snapToLine(point: LngLat, line: LngLat[]): LngLat {
  if (line.length === 0) return point;
  if (line.length === 1) return line[0];
  return findClosestPointOnRoute(point, { type: 'LineString', coordinates: line }).point;
}

/**
 * Snap every cell to the route line, then merge cells that land within
 * MERGE_DISTANCE_M of each other. Larger groups are placed first and keep
 * their position; a smaller group that lands on them adds its count.
 */
export function snapAndMergeCells(cells: WaitingCell[], line: LngLat[]): WaitingCell[] {
  const sorted = [...cells]
    .filter(c => Number.isFinite(c.lng) && Number.isFinite(c.lat) && c.count > 0)
    .sort((a, b) => b.count - a.count);
  const merged: WaitingCell[] = [];
  for (const cell of sorted) {
    const [lng, lat] = snapToLine([cell.lng, cell.lat], line);
    const hit = merged.find(m => calculateDistance([m.lng, m.lat], [lng, lat]) <= MERGE_DISTANCE_M);
    if (hit) hit.count += cell.count;
    else merged.push({ lng, lat, count: cell.count });
  }
  return merged;
}

/** One Point feature per (snapped, merged) cluster, with only a `count` property. */
export function buildWaitingSpotFeatures(cells: WaitingCell[], line: LngLat[]): GeoJSON.FeatureCollection<GeoJSON.Point, { count: number }> {
  return {
    type: 'FeatureCollection',
    features: snapAndMergeCells(cells, line).map(cell => ({
      type: 'Feature',
      properties: { count: cell.count },
      geometry: { type: 'Point', coordinates: [cell.lng, cell.lat] },
    })),
  };
}

/** The route geometry when there is one, else the straight line through the stops. */
export function waitingSpotRouteLine(
  geometry: GeoJSON.LineString | null | undefined,
  waypoints: { coordinates: LngLat }[] | undefined,
): LngLat[] {
  if (geometry && geometry.coordinates.length >= 2) return geometry.coordinates as LngLat[];
  return (waypoints ?? []).map(w => w.coordinates);
}

/** Elf badge, drawn at 2x (48 px) and added with pixelRatio 2, so it shows at 24 css px. */
export const ELF_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <circle cx="24" cy="24" r="22" fill="#FFFFFF" stroke="#C62828" stroke-width="4"/>
  <path d="M13 41c0-7 5-11 11-11s11 4 11 11z" fill="#2E7D32"/>
  <path d="M21 30l3 4 3-4z" fill="#C62828"/>
  <circle cx="24" cy="23" r="6.5" fill="#F5C9A1"/>
  <path d="M15 19c2-6 6-10 15-12-2 3-3 7-3 12z" fill="#2E7D32"/>
  <rect x="15" y="17.5" width="13" height="3.5" rx="1.75" fill="#FFFFFF"/>
  <circle cx="31" cy="7" r="3" fill="#FFFFFF"/>
  <circle cx="16.5" cy="23.5" r="2" fill="#F5C9A1"/>
  <circle cx="31.5" cy="23.5" r="2" fill="#F5C9A1"/>
</svg>`;

let iconLoading: Promise<HTMLImageElement> | null = null;

function loadElfIcon(): Promise<HTMLImageElement> {
  if (!iconLoading) {
    iconLoading = new Promise((resolve, reject) => {
      const img = new Image(48, 48);
      img.onload = () => resolve(img);
      img.onerror = () => {
        iconLoading = null;
        reject(new Error('Failed to load waiting-spot icon'));
      };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(ELF_ICON_SVG)}`;
    });
  }
  return iconLoading;
}

function ensureElfIcon(map: MapboxMap): void {
  if (map.hasImage(WAITING_SPOT_ICON_ID)) return;
  loadElfIcon()
    .then(img => {
      // The map may have been removed (or the image added) while loading.
      try {
        if (!map.hasImage(WAITING_SPOT_ICON_ID)) map.addImage(WAITING_SPOT_ICON_ID, img, { pixelRatio: 2 });
      } catch {
        /* map gone */
      }
    })
    .catch(() => {
      /* the count still shows without the badge */
    });
}

/**
 * Draw or update the waiting-spot markers. Safe to call on every change of
 * cells or route: the source and layers are created once, then only the data
 * is replaced.
 */
export function addOrUpdateWaitingSpots(map: MapboxMap, cells: WaitingCell[], routeLine: LngLat[]): void {
  const data = buildWaitingSpotFeatures(cells, routeLine);
  ensureElfIcon(map);

  const existing = map.getSource(WAITING_SPOTS_SOURCE_ID) as GeoJSONSource | undefined;
  if (existing) {
    existing.setData(data);
    // Keep the markers above route layers that were redrawn since.
    if (map.getLayer(WAITING_SPOTS_CIRCLE_LAYER_ID)) map.moveLayer(WAITING_SPOTS_CIRCLE_LAYER_ID);
    if (map.getLayer(WAITING_SPOTS_SYMBOL_LAYER_ID)) map.moveLayer(WAITING_SPOTS_SYMBOL_LAYER_ID);
    return;
  }

  map.addSource(WAITING_SPOTS_SOURCE_ID, { type: 'geojson', data });
  map.addLayer({
    id: WAITING_SPOTS_CIRCLE_LAYER_ID,
    type: 'circle',
    source: WAITING_SPOTS_SOURCE_ID,
    paint: {
      // 16 px radius (32 px wide) at count 1, growing gently with the crowd.
      'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 16, 10, 19, 50, 24],
      'circle-color': '#FFFFFF',
      'circle-stroke-color': '#1B5E20',
      'circle-stroke-width': 3,
      'circle-pitch-alignment': 'viewport',
      'circle-emissive-strength': 1,
    },
  });
  map.addLayer({
    id: WAITING_SPOTS_SYMBOL_LAYER_ID,
    type: 'symbol',
    source: WAITING_SPOTS_SOURCE_ID,
    layout: {
      'text-field': ['to-string', ['get', 'count']],
      'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
      'text-size': ['interpolate', ['linear'], ['get', 'count'], 1, 16, 10, 18, 50, 20],
      'text-allow-overlap': true,
      'text-ignore-placement': true,
      'icon-image': WAITING_SPOT_ICON_ID,
      'icon-size': 1,
      // Badge on the upper right of the disc, overlapping its ring.
      'icon-offset': [15, -15],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-sort-key': ['get', 'count'],
    },
    paint: {
      'text-color': '#1B5E20',
      'text-halo-color': '#FFFFFF',
      'text-halo-width': 1,
      'text-emissive-strength': 1,
      'icon-emissive-strength': 1,
    },
  });
}
