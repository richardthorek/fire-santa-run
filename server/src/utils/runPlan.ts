/**
 * The organiser's run-plan email: a static map of the route with every stop,
 * then the turn-by-turn directions and the stops with their planned times.
 * Pure builders only; sending lives in emailSender.ts.
 */
import { fitMapView, type MapView } from './mapProjection.js';
import { MAP_STYLE, PRINT_COLOURS, STATIC_MAP_PADDING } from './printTheme.js';

/** Encoded-polyline precision Mapbox's Static Images API expects. */
const POLYLINE_PRECISION = 1e5;

/**
 * The Static Images API refuses requests longer than 8,192 characters
 * (docs.mapbox.com/api/maps/static-images, "Shorten Static Images API
 * requests"). Stay a little under it.
 */
export const MAX_STATIC_URL_LENGTH = 8000;

/** Mapbox pin labels run 1–99, so the plan shows at most this many stops on the map. */
export const MAX_MAP_STOPS = 60;

/**
 * The map request for the printed plan. Width and height are each limited to
 * 1–1280 by the API; @2x doubles the pixels, so this returns 1960 x 2560 px,
 * about 230 dpi across the map area of an A3 page (portrait, same aspect as the
 * map box on page 1). The large logical size also makes `auto` choose a closer
 * zoom, so streets and street names are drawn.
 */
export const MAP_IMAGE_SIZE = { width: 980, height: 1280 } as const;

/** Padding (logical px) between the outermost pin or path point and the map edge. */
const MAP_PADDING = STATIC_MAP_PADDING;
/** Static Images colours are hex without the #. */
const hexOf = (colour: string) => colour.replace('#', '');

export interface PlanStop {
  name: string;
  address?: string;
  coordinates: [number, number];
  plannedTime?: string;
  notes?: string;
}

export interface PlanStep {
  instruction: string;
  distance: number;
  /** Mapbox maneuver type ("turn", "depart", "arrive", "roundabout", ...), when saved. */
  type?: string;
  /** Mapbox maneuver modifier ("left", "slight right", "uturn", ...), when saved. */
  modifier?: string;
  /** Where the maneuver happens, [lng, lat], when saved. */
  location?: [number, number];
}

export interface RunPlanInput {
  name: string;
  brigadeName?: string;
  date: string;
  startTime: string;
  timeZoneLabel?: string;
  /** IANA zone of the run, used for the "generated on" date. */
  timeZone?: string;
  /** Total route distance in metres, when the route has been optimised. */
  distanceMetres?: number;
  /** Estimated duration in seconds, when known. */
  durationSeconds?: number;
  stops: PlanStop[];
  geometry?: { coordinates: [number, number][] };
  steps: PlanStep[];
  shareUrl?: string;
}

/** Google's encoded-polyline algorithm, as Mapbox's path overlay expects it. */
export function encodePolyline(points: [number, number][]): string {
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  const encodeSigned = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of points) {
    const latE5 = Math.round(lat * POLYLINE_PRECISION);
    const lngE5 = Math.round(lng * POLYLINE_PRECISION);
    encodeSigned(latE5 - prevLat);
    encodeSigned(lngE5 - prevLng);
    prevLat = latE5;
    prevLng = lngE5;
  }
  return out;
}

/**
 * Douglas-Peucker simplification. Keeps corners and turns, drops points that lie
 * (within `toleranceMetres`) on the straight line between their neighbours, so
 * the path still follows the roads. Distances use a local equirectangular
 * projection, which is accurate at the scale of a town run.
 */
export function simplifyPath(points: [number, number][], toleranceMetres: number): [number, number][] {
  if (points.length <= 2 || toleranceMetres <= 0) return dedupe(points);
  const meanLat = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((meanLat * Math.PI) / 180);
  const xy = points.map(([lng, lat]) => [lng * mPerDegLng, lat * mPerDegLat] as const);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  const tolSq = toleranceMetres * toleranceMetres;
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const [ax, ay] = xy[first];
    const [bx, by] = xy[last];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let maxDist = -1;
    let index = -1;
    for (let i = first + 1; i < last; i += 1) {
      const [px, py] = xy[i];
      let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
      t = Math.max(0, Math.min(1, t));
      const ex = px - (ax + t * dx);
      const ey = py - (ay + t * dy);
      const d = ex * ex + ey * ey;
      if (d > maxDist) { maxDist = d; index = i; }
    }
    if (index !== -1 && maxDist > tolSq) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return dedupe(points.filter((_, i) => keep[i] === 1));
}

/** Drops consecutive points that encode to the same 1e-5 degree position. */
function dedupe(points: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let prev = '';
  for (const p of points) {
    const key = `${Math.round(p[0] * POLYLINE_PRECISION)},${Math.round(p[1] * POLYLINE_PRECISION)}`;
    if (key !== prev) out.push(p);
    prev = key;
  }
  return out;
}

export interface StaticMapRequest {
  url: string;
  /** Points in the route geometry before simplification. */
  pointsBefore: number;
  /** Points drawn on the map after simplification. */
  pointsAfter: number;
  /** Douglas-Peucker tolerance used, in metres (0 means no simplification was needed). */
  toleranceMetres: number;
  /** Length of the URL with the unsimplified route line. */
  rawUrlLength: number;
  /** Numbered pins drawn. */
  pins: number;
  /**
   * full: every stop numbered (first 60) and the route line.
   * compact: the same pins at 4 decimal places (about 10 m) and a coarser line,
   *   in half the URL budget.
   * ends: only the start and finish pins and the route line.
   */
  variant: 'full' | 'compact' | 'ends';
}

/** The URL budget of each fallback request, shortest last. */
const COMPACT_URL_LENGTH = Math.floor(MAX_STATIC_URL_LENGTH / 2);

/**
 * The Mapbox Static Images requests for the run, best first. Each draws the route
 * as a violet line and numbered stops; the line is simplified with the smallest
 * Douglas-Peucker tolerance whose URL fits its budget, found by binary search, so
 * it follows the streets instead of cutting across blocks. The later requests
 * are simpler overlays to try if Mapbox refuses the first, so the plan still
 * gets a map rather than none.
 * Built and fetched on the server only: the token never reaches the browser.
 */
export function buildStaticMapRequests(input: RunPlanInput, accessToken: string): StaticMapRequest[] {
  const path = (input.geometry?.coordinates?.length ?? 0) >= 2
    ? input.geometry!.coordinates
    : input.stops.map(s => s.coordinates);
  if (path.length < 2) return [];
  const raw = dedupe(path as [number, number][]);
  const { width, height } = MAP_IMAGE_SIZE;

  const pinsFor = (decimals: number, endsOnly: boolean) => {
    const scale = 10 ** decimals;
    const round = (n: number) => Math.round(n * scale) / scale;
    const stops = input.stops.slice(0, MAX_MAP_STOPS);
    const last = Math.min(input.stops.length, MAX_MAP_STOPS) - 1;
    return stops.flatMap((stop, index) => {
      if (endsOnly && index !== 0 && index !== last) return [];
      // The shared stop-marker colours: green start, brand red after.
      const colour = hexOf(index === 0 ? PRINT_COLOURS.start : PRINT_COLOURS.brand);
      const [lng, lat] = stop.coordinates;
      return [`pin-s-${index + 1}+${colour}(${round(lng)},${round(lat)})`];
    });
  };

  const build = (variant: StaticMapRequest['variant'], pins: string[], budget: number): StaticMapRequest | null => {
    const urlFor = (line: [number, number][]) => {
      const overlay = [`path-4+${hexOf(PRINT_COLOURS.routeLine)}-0.85(${encodeURIComponent(encodePolyline(line))})`, ...pins].join(',');
      return `https://api.mapbox.com/styles/v1/${MAP_STYLE}/static/${overlay}/auto/${width}x${height}@2x?padding=${MAP_PADDING}&access_token=${encodeURIComponent(accessToken)}`;
    };
    const rawUrlLength = urlFor(raw).length;
    let best = raw;
    let tolerance = 0;
    if (rawUrlLength > budget) {
      // Smallest tolerance (to 0.1 m) that fits. Larger tolerance never adds points.
      let lo = 0;
      let hi = 1;
      while (urlFor(simplifyPath(raw, hi)).length > budget && hi < 50_000) hi *= 2;
      best = simplifyPath(raw, hi);
      tolerance = hi;
      while (hi - lo > 0.1) {
        const mid = (lo + hi) / 2;
        const candidate = simplifyPath(raw, mid);
        if (urlFor(candidate).length <= budget) {
          hi = mid;
          best = candidate;
          tolerance = mid;
        } else {
          lo = mid;
        }
      }
    }
    const url = urlFor(best);
    if (url.length > budget) return null;
    return { url, pointsBefore: path.length, pointsAfter: best.length, toleranceMetres: tolerance, rawUrlLength, pins: pins.length, variant };
  };

  const requests = [
    build('full', pinsFor(5, false), MAX_STATIC_URL_LENGTH),
    build('compact', pinsFor(4, false), COMPACT_URL_LENGTH),
    build('ends', pinsFor(5, true), COMPACT_URL_LENGTH),
  ].filter((r): r is StaticMapRequest => r !== null);
  // Drop a fallback that would send the same URL again.
  return requests.filter((r, i) => requests.findIndex(o => o.url === r.url) === i);
}

/**
 * Padding (logical px) around the route on the printed base map. Wider than the
 * email map's, so a pin drawn above its stop and an arrow at the edge still fit.
 */
export const BASE_MAP_PADDING = 64;

/** Every point a printed map must show: the route line and all the stops. */
export function routeMapPoints(input: Pick<RunPlanInput, 'stops' | 'geometry'>): [number, number][] {
  return [...(input.geometry?.coordinates ?? []), ...input.stops.map(s => s.coordinates)];
}

export interface BaseMapRequest {
  url: string;
  view: MapView;
}

/**
 * The printed PDFs' base map: streets only, no overlay, at an explicit centre
 * and zoom that fit the whole route (see fitMapView), so the route, pins and
 * turn arrows can be drawn over it as vector shapes in exactly the right place.
 * The URL carries the token: build and fetch it on the server only, never log it.
 */
export function buildBaseMapRequest(points: [number, number][], accessToken: string): BaseMapRequest | null {
  const view = fitMapView(points, MAP_IMAGE_SIZE, BASE_MAP_PADDING, 2);
  if (!view) return null;
  const { width, height } = MAP_IMAGE_SIZE;
  const url = `https://api.mapbox.com/styles/v1/${MAP_STYLE}/static/${view.centre[0]},${view.centre[1]},${view.zoom},0/${width}x${height}@2x?access_token=${encodeURIComponent(accessToken)}`;
  return url.length <= MAX_STATIC_URL_LENGTH ? { url, view } : null;
}

/** The best Static Images request for the run; see buildStaticMapRequests. */
export function buildStaticMapRequest(input: RunPlanInput, accessToken: string): StaticMapRequest | null {
  return buildStaticMapRequests(input, accessToken)[0] ?? null;
}

/** The Static Images URL alone; see buildStaticMapRequest. */
export function buildStaticMapUrl(input: RunPlanInput, accessToken: string): string | null {
  return buildStaticMapRequest(input, accessToken)?.url ?? null;
}

/** Escapes text that comes from the organiser before it goes into HTML. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDistance(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
}

export function buildRunPlanSubject(input: RunPlanInput): string {
  return `Run plan: ${input.name} (${input.date})`;
}

/** The email body. `mapCid` names the inline map image, or is null if there is no map. */
export function buildRunPlanHtml(input: RunPlanInput, mapCid: string | null): string {
  const e = escapeHtml;
  const stopRows = input.stops.map((stop, index) => `
      <tr>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb">${index + 1}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb"><strong>${e(stop.name)}</strong>${stop.address ? `<br><span style="color:#6b7280">${e(stop.address)}</span>` : ''}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;white-space:nowrap">${stop.plannedTime ? e(stop.plannedTime) : ''}</td>
      </tr>`).join('');
  const stepRows = input.steps.map((step, index) => `
      <tr>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb">${index + 1}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb">${e(step.instruction)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;white-space:nowrap;color:#6b7280">${formatDistance(step.distance)}</td>
      </tr>`).join('');
  const map = mapCid
    ? `<img src="cid:${mapCid}" alt="Map of the run route" width="600" style="width:100%;max-width:600px;border-radius:8px;display:block">`
    : '<p style="color:#6b7280">The map could not be drawn for this email. The stops and directions below are complete.</p>';
  const share = input.shareUrl ? `<p>Public tracking link: <a href="${e(input.shareUrl)}">${e(input.shareUrl)}</a></p>` : '';

  return `<!doctype html>
<html><body style="margin:0;padding:16px;background:#f4f6f9;font-family:Arial,Helvetica,sans-serif;color:#0c1220">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:12px;padding:20px">
    <h1 style="font-size:22px;margin:0 0 4px;color:#d8232a">${e(input.name)}</h1>
    <p style="margin:0 0 16px;color:#4a5568">${e(input.date)} at ${e(input.startTime)}${input.timeZoneLabel ? ` ${e(input.timeZoneLabel)}` : ''}</p>
    ${map}
    ${share}
    <h2 style="font-size:17px;margin:20px 0 6px">Stops</h2>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead><tr><th align="left" style="padding:6px 10px">#</th><th align="left" style="padding:6px 10px">Stop</th><th align="left" style="padding:6px 10px">Planned</th></tr></thead>
      <tbody>${stopRows}</tbody>
    </table>
    <h2 style="font-size:17px;margin:20px 0 6px">Turn by turn</h2>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead><tr><th align="left" style="padding:6px 10px">#</th><th align="left" style="padding:6px 10px">Direction</th><th align="left" style="padding:6px 10px">Distance</th></tr></thead>
      <tbody>${stepRows}</tbody>
    </table>
    <p style="margin-top:20px;font-size:12px;color:#6b7280">Check the route before the night. Roadworks and closures can change between now and the run.</p>
  </div>
</body></html>`;
}

export function buildRunPlanText(input: RunPlanInput): string {
  const stops = input.stops.map((stop, i) => `${i + 1}. ${stop.name}${stop.address ? ` (${stop.address})` : ''}${stop.plannedTime ? ` — ${stop.plannedTime}` : ''}`);
  const steps = input.steps.map((step, i) => `${i + 1}. ${step.instruction} (${formatDistance(step.distance)})`);
  return [
    input.name,
    `${input.date} at ${input.startTime}${input.timeZoneLabel ? ` ${input.timeZoneLabel}` : ''}`,
    '',
    'Stops',
    ...stops,
    '',
    'Turn by turn',
    ...steps,
  ].join('\n');
}
