/**
 * Builds a run's plan (map, PDF, email) and sends it. Used by the organiser's
 * "email me the plan" button, the dashboard's other-address send, the PDF
 * download, and the automatic email 24 hours before the run.
 */
import { buildBaseMapRequest, buildRunPlanHtml, buildRunPlanSubject, buildRunPlanText, buildStaticMapRequests, routeMapPoints, type RunPlanInput } from './runPlan.js';
import type { RouteMapImage } from './routeMapDrawing.js';
import { buildRunPlanPdf, type RunPlanPaper } from './runPlanPdf.js';
import { formatClock, resolveRouteTimeZone, shortTimeZoneName } from './timeZone.js';
import { zonedDateTimeToEpoch } from './zonedTime.js';
import { sendRunPlanEmail, type SendResult } from './emailSender.js';

/** A stop as stored on a run. */
export interface PlanWaypoint {
  name?: string;
  address?: string;
  coordinates: [number, number];
  estimatedArrival?: string;
  notes?: string;
}

/** One turn-by-turn step as stored on a run. */
export interface PlanNavigationStep {
  instruction: string;
  distance: number;
  maneuver?: { type?: string; modifier?: string; location?: [number, number] };
}

export interface RoutePlanSource {
  name?: string;
  /** The brigade's display name, for the plan's title strip. */
  brigadeName?: string;
  /** Total route distance in metres. */
  distance?: number;
  /** Estimated duration in seconds. */
  estimatedDuration?: number;
  date: string;
  startTime: string;
  timeZone?: string;
  waypoints: PlanWaypoint[];
  navigationSteps?: PlanNavigationStep[];
  geometry?: { coordinates: [number, number][] };
  shareableLink?: string;
}

export interface BuiltPlan {
  input: RunPlanInput;
  pdf: Buffer;
  /** The email's map (route and pins drawn by Mapbox), or null. */
  mapPng: Buffer | null;
  subject: string;
  html: string;
  text: string;
}

/** A stored route as the plan's input: times in the run's zone, steps with their maneuvers. */
export function planInputFromRoute(route: RoutePlanSource): RunPlanInput {
  // The stored zone, else the first stop's zone; never an assumed city.
  const timeZone = resolveRouteTimeZone(route);
  const clockFormat = new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit', timeZone });
  const startEpoch = /^\d{4}-\d{2}-\d{2}$/.test(route.date) && /^\d{1,2}:\d{2}$/.test(route.startTime)
    ? zonedDateTimeToEpoch(route.date, route.startTime, timeZone)
    : NaN;
  const hasStart = !Number.isNaN(startEpoch);
  const input: RunPlanInput = {
    name: route.name || 'Santa run',
    brigadeName: route.brigadeName || undefined,
    date: route.date,
    // "5:00 pm" with the zone's short name beside it, e.g. "AEDT" or "BST".
    startTime: hasStart ? formatClock(startEpoch, timeZone) : route.startTime,
    timeZoneLabel: hasStart ? shortTimeZoneName(startEpoch, timeZone) : undefined,
    timeZone,
    distanceMetres: typeof route.distance === 'number' && route.distance > 0 ? route.distance : undefined,
    durationSeconds: typeof route.estimatedDuration === 'number' && route.estimatedDuration > 0 ? route.estimatedDuration : undefined,
    stops: route.waypoints.map((wp, index) => ({
      name: wp.name || `Stop ${index + 1}`,
      address: wp.address || undefined,
      coordinates: wp.coordinates as [number, number],
      plannedTime: wp.estimatedArrival ? clockFormat.format(new Date(wp.estimatedArrival)) : undefined,
      notes: wp.notes || undefined,
    })),
    steps: (route.navigationSteps || []).map(step => ({
      instruction: step.instruction,
      distance: step.distance,
      type: typeof step.maneuver?.type === 'string' ? step.maneuver.type : undefined,
      modifier: typeof step.maneuver?.modifier === 'string' ? step.maneuver.modifier : undefined,
      location: Array.isArray(step.maneuver?.location) && step.maneuver!.location.length === 2
        ? [Number(step.maneuver!.location[0]), Number(step.maneuver!.location[1])] as [number, number]
        : undefined,
    })),
    geometry: route.geometry,
    shareUrl: route.shareableLink || undefined,
  };
  return input;
}

/**
 * Turns a stored route into the plan. The PDF gets the plain base map with the
 * route, pins and turn arrows drawn over it; the email gets Mapbox's own drawn
 * map, which is only fetched when the plan is to be emailed.
 */
export async function buildPlan(route: RoutePlanSource, options: { size?: RunPlanPaper; email?: boolean } = {}): Promise<BuiltPlan> {
  const input = planInputFromRoute(route);
  const [baseMap, mapPng] = await Promise.all([
    fetchRouteBaseMap(input),
    options.email === false ? Promise.resolve(null) : fetchRunPlanMap(input),
  ]);
  const pdf = await buildRunPlanPdf(input, baseMap, { size: options.size });
  return {
    input,
    pdf,
    mapPng,
    subject: buildRunPlanSubject(input),
    html: buildRunPlanHtml(input, mapPng ? 'runmap' : null),
    text: buildRunPlanText(input),
  };
}

/** How long one Static Images request may take before the next is tried. */
const MAP_FETCH_TIMEOUT_MS = 15_000;

/**
 * The server's Mapbox token. MAPBOX_TOKEN is the server setting; the image also
 * carries the public token the SPA is built with (VITE_MAPBOX_TOKEN), used when
 * the server setting is absent, so the map does not silently disappear.
 */
export function serverMapboxToken(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.MAPBOX_TOKEN?.trim() || env.VITE_MAPBOX_TOKEN?.trim() || null;
}

/**
 * The route map PNG, or null. Tries the full map, then simpler overlays if
 * Mapbox refuses it. If no map can be drawn the plan still goes out, with a
 * placeholder. The URL carries the server's Mapbox token: it is fetched here and
 * never logged, returned or sent to the browser.
 */
export async function fetchRunPlanMap(input: RunPlanInput, env: NodeJS.ProcessEnv = process.env): Promise<Buffer | null> {
  const token = serverMapboxToken(env);
  if (!token) {
    console.warn('[runPlan] no Mapbox token on the server (MAPBOX_TOKEN); the plan is printed without a map');
    return null;
  }
  const requests = buildStaticMapRequests(input, token);
  if (requests.length === 0) {
    console.warn('[runPlan] the route has fewer than two points; the plan is printed without a map');
    return null;
  }
  for (const request of requests) {
    const result = await fetchMapImage(request.url, `${request.variant} map`, `${request.url.length} chars, ${request.pins} pins`);
    if (result.image) return result.image;
    // A refused token will be refused for every request.
    if (result.status === 401 || result.status === 403) return null;
  }
  return null;
}

/**
 * Fetches one Static Images URL with the map timeout. The URL carries the token,
 * so only `label` and `detail` are ever logged, never the URL.
 */
export async function fetchMapImage(url: string, label: string, detail = ''): Promise<{ image: Buffer | null; status?: number }> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(MAP_FETCH_TIMEOUT_MS) });
    if (response.ok) return { image: Buffer.from(await response.arrayBuffer()) };
    console.warn(`[runPlan] ${label} request${detail ? ` (${detail})` : ''} failed with status ${response.status}`);
    await response.body?.cancel().catch(() => undefined);
    return { image: null, status: response.status };
  } catch (error) {
    console.warn(`[runPlan] ${label} could not be fetched:`, error instanceof Error ? error.name : 'unknown error');
    return { image: null };
  }
}

/**
 * The printed PDFs' base map with the view it was drawn at, or null (no token,
 * no points, or Mapbox did not answer). The caller draws the route over it.
 */
export async function fetchRouteBaseMap(input: Pick<RunPlanInput, 'stops' | 'geometry'>, env: NodeJS.ProcessEnv = process.env): Promise<RouteMapImage | null> {
  const token = serverMapboxToken(env);
  if (!token) return null;
  const request = buildBaseMapRequest(routeMapPoints(input), token);
  if (!request) return null;
  const { image } = await fetchMapImage(request.url, 'base map', `zoom ${request.view.zoom}`);
  return image ? { image, view: request.view } : null;
}

/** Sends a built plan to one address, with the PDF and the inline map. */
export async function sendPlan(plan: BuiltPlan, to: string): Promise<SendResult> {
  const attachments = [
    { name: 'run-plan.pdf', contentType: 'application/pdf', contentInBase64: plan.pdf.toString('base64') },
    ...(plan.mapPng ? [{ name: 'route-map.png', contentType: 'image/png', contentInBase64: plan.mapPng.toString('base64'), contentId: 'runmap' }] : []),
  ];
  return sendRunPlanEmail({ to, subject: plan.subject, html: plan.html, text: plan.text, attachments });
}

/** A deliberately simple address check: one @, something on each side, no spaces. */
export function isPlausibleEmail(address: string): boolean {
  return address.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);
}
