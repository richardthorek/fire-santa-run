/**
 * Route export utilities — JSON, CSV and KML. The printed run plan is a PDF
 * built on the server (GET /api/routes/:id/run-plan.pdf); see runPlanDownload.ts.
 *
 * All exporters are pure string generators so they can be unit-tested;
 * `downloadFile` handles the browser download plumbing.
 */

import type { Route, Waypoint } from '../types';
import type { Brigade } from '../storage/types';

/** Versioned envelope for JSON backups so imports can validate provenance. */
export interface RouteBackup {
  format: 'fire-santa-run-backup';
  version: 1;
  exportedAt: string;
  brigadeId?: string;
  brigadeName?: string;
  routes: Route[];
}

export const BACKUP_FORMAT = 'fire-santa-run-backup';
export const BACKUP_VERSION = 1;

/** Make a string safe for use in a downloaded filename. */
export function safeFilename(name: string): string {
  return name.replace(/[^a-z0-9-_ ]/gi, '').trim().replace(/\s+/g, '-').toLowerCase() || 'route';
}

/** Serialise one or more routes into the versioned backup envelope. */
export function routesToBackupJSON(routes: Route[], brigade?: Pick<Brigade, 'id' | 'name'> | null): string {
  const backup: RouteBackup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    brigadeId: brigade?.id ?? routes[0]?.brigadeId,
    brigadeName: brigade?.name,
    routes,
  };
  return JSON.stringify(backup, null, 2);
}

/** Escape a value for a CSV cell (RFC 4180). */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const CSV_HEADER = [
  'route_id', 'route_name', 'route_date', 'route_status', 'route_distance_m',
  'route_estimated_duration_s', 'route_actual_duration_s', 'route_view_count',
  'waypoint_order', 'waypoint_name', 'waypoint_address',
  'longitude', 'latitude', 'estimated_arrival', 'actual_arrival', 'completed', 'notes',
].join(',');

/** One CSV row per waypoint, with route metadata repeated on each row. */
export function routesToCSV(routes: Route[]): string {
  const rows: string[] = [CSV_HEADER];
  for (const route of routes) {
    const waypoints = [...route.waypoints].sort((a, b) => a.order - b.order);
    if (waypoints.length === 0) {
      rows.push([
        route.id, route.name, route.date, route.status, route.distance ?? '',
        route.estimatedDuration ?? '', route.actualDuration ?? '', route.viewCount ?? '',
        '', '', '', '', '', '', '', '', '',
      ].map(csvCell).join(','));
      continue;
    }
    for (const wp of waypoints) {
      rows.push([
        route.id, route.name, route.date, route.status, route.distance ?? '',
        route.estimatedDuration ?? '', route.actualDuration ?? '', route.viewCount ?? '',
        wp.order, wp.name ?? '', wp.address ?? '',
        wp.coordinates[0], wp.coordinates[1],
        wp.estimatedArrival ?? '', wp.actualArrival ?? '',
        wp.isCompleted ? 'yes' : 'no', wp.notes ?? '',
      ].map(csvCell).join(','));
    }
  }
  return rows.join('\r\n');
}

/** Escape XML special characters. */
function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function waypointPlacemark(wp: Waypoint, index: number): string {
  const name = xmlEscape(wp.name || `Stop ${index + 1}`);
  const descriptionParts = [wp.address, wp.notes].filter(Boolean).map(s => xmlEscape(s!));
  const description = descriptionParts.length
    ? `\n      <description>${descriptionParts.join(' — ')}</description>`
    : '';
  return `    <Placemark>
      <name>${name}</name>${description}
      <Point>
        <coordinates>${wp.coordinates[0]},${wp.coordinates[1]},0</coordinates>
      </Point>
    </Placemark>`;
}

/** Export routes as KML (Google Earth). Waypoints become Placemarks; geometry becomes a LineString path. */
export function routesToKML(routes: Route[], documentName = 'Fire Santa Run Export'): string {
  const folders = routes.map(route => {
    const waypoints = [...route.waypoints].sort((a, b) => a.order - b.order);
    const placemarks = waypoints.map((wp, i) => waypointPlacemark(wp, i)).join('\n');
    const path = route.geometry && route.geometry.coordinates.length > 1
      ? `    <Placemark>
      <name>${xmlEscape(route.name)} — path</name>
      <styleUrl>#routeLine</styleUrl>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${route.geometry.coordinates.map(([lng, lat]) => `${lng},${lat},0`).join(' ')}</coordinates>
      </LineString>
    </Placemark>`
      : '';
    return `  <Folder>
    <name>${xmlEscape(route.name)}</name>
    <description>${xmlEscape(route.description || '')} (${xmlEscape(route.date)})</description>
${[placemarks, path].filter(Boolean).join('\n')}
  </Folder>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>${xmlEscape(documentName)}</name>
  <Style id="routeLine">
    <LineStyle>
      <color>ff2f2fd3</color>
      <width>4</width>
    </LineStyle>
  </Style>
${folders}
</Document>
</kml>`;
}

/** Trigger a browser download of generated content. */
export function downloadFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Export a single route in the chosen format and download it. */
export function exportRoute(route: Route, format: 'json' | 'csv' | 'kml', brigade?: Pick<Brigade, 'id' | 'name'> | null): void {
  const base = safeFilename(route.name);
  if (format === 'json') {
    downloadFile(`${base}.json`, routesToBackupJSON([route], brigade), 'application/json');
  } else if (format === 'csv') {
    downloadFile(`${base}.csv`, routesToCSV([route]), 'text/csv');
  } else {
    downloadFile(`${base}.kml`, routesToKML([route], route.name), 'application/vnd.google-earth.kml+xml');
  }
}

/** Export all brigade routes in the chosen format and download it. */
export function exportRoutes(routes: Route[], format: 'json' | 'csv' | 'kml', brigade?: Pick<Brigade, 'id' | 'name'> | null): void {
  const base = safeFilename(brigade?.name ? `${brigade.name}-routes` : 'brigade-routes');
  if (format === 'json') {
    downloadFile(`${base}.json`, routesToBackupJSON(routes, brigade), 'application/json');
  } else if (format === 'csv') {
    downloadFile(`${base}.csv`, routesToCSV(routes), 'text/csv');
  } else {
    downloadFile(`${base}.kml`, routesToKML(routes, brigade?.name || 'Brigade routes'), 'application/vnd.google-earth.kml+xml');
  }
}
