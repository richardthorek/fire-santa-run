/**
 * Builds a run's plan (map, PDF, email) and sends it. Used by the organiser's
 * "email me the plan" button, the dashboard's other-address send, the PDF
 * download, and the automatic email 24 hours before the run.
 */
import { buildRunPlanHtml, buildRunPlanSubject, buildRunPlanText, buildStaticMapUrl, type RunPlanInput } from './runPlan.js';
import { buildRunPlanPdf, type RunPlanPaper } from './runPlanPdf.js';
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
  const timeZone = route.timeZone || 'Australia/Sydney';
  const clockFormat = new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit', timeZone });
  const input: RunPlanInput = {
    name: route.name || 'Santa run',
    brigadeName: route.brigadeName || undefined,
    date: route.date,
    startTime: route.startTime,
    timeZoneLabel: `${timeZone.split('/').pop()?.replace(/_/g, ' ') ?? ''} time`,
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
    steps: (route.navigationSteps || []).map(step => ({ instruction: step.instruction, distance: step.distance })),
    geometry: route.geometry,
    shareUrl: route.shareableLink || undefined,
  };

  // If the map can't be drawn the plan still goes out, with a placeholder.
  // The URL carries the server's Mapbox token: it is fetched here and never
  // logged, returned or sent to the browser.
  let mapPng: Buffer | null = null;
  const token = process.env.MAPBOX_TOKEN;
  const mapUrl = token ? buildStaticMapUrl(input, token) : null;
  if (mapUrl) {
    try {
      const response = await fetch(mapUrl);
      if (response.ok) mapPng = Buffer.from(await response.arrayBuffer());
      else console.warn(`[runPlan] map request failed with status ${response.status}`);
    } catch (error) {
      console.warn('[runPlan] map could not be fetched:', error instanceof Error ? error.name : 'unknown error');
    }
  }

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
