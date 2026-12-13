/**
 * Builds a run's plan (map, PDF, email) and sends it. Used by the organiser's
 * "email me the plan" button, the dashboard's other-address send, the PDF
 * download, and the automatic email 24 hours before the run.
 */
import { buildRunPlanHtml, buildRunPlanSubject, buildRunPlanText, buildStaticMapRequests, type RunPlanInput } from './runPlan.js';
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
  mapPng: Buffer | null;
  subject: string;
  html: string;
  text: string;
}

/** Turns a stored route into the plan: the map image is fetched here and attached. */
export async function buildPlan(route: RoutePlanSource, options: { size?: RunPlanPaper } = {}): Promise<BuiltPlan> {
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

  const mapPng = await fetchRunPlanMap(input);
  const pdf = await buildRunPlanPdf(input, mapPng, { size: options.size });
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
    try {
      const response = await fetch(request.url, { signal: AbortSignal.timeout(MAP_FETCH_TIMEOUT_MS) });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      console.warn(`[runPlan] ${request.variant} map request (${request.url.length} chars, ${request.pins} pins) failed with status ${response.status}`);
      // A refused token will be refused for every request.
      if (response.status === 401 || response.status === 403) return null;
    } catch (error) {
      console.warn(`[runPlan] ${request.variant} map could not be fetched:`, error instanceof Error ? error.name : 'unknown error');
    }
  }
  return null;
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
