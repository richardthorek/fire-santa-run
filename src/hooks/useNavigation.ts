/**
 * Custom hook for turn-by-turn navigation, one leg at a time.
 *
 * The navigator never follows the whole planned route. It asks Mapbox for ONE
 * leg: from the truck's current position to the current stop (the first stop
 * not yet done or skipped). Instructions, the "then" line, off-route checks
 * and the distance to the stop all come from that leg only. When the stop is
 * done (automatically within ARRIVAL_RADIUS_M, or by the driver's Done
 * button) or skipped, the next leg is requested straight away from where the
 * truck is. A leg for a stop that is no longer current is never used, so a
 * step from a previous leg can't be shown.
 */

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useGeolocation } from './useGeolocation';
import type { GeoJSON, NavigationStep, Route, Waypoint } from '../types';
import {
  ARRIVAL_RADIUS_M,
  buildLegRequest,
  calculateDistance,
  calculateETA,
  composeReroutedPath,
  computeCumulativeDistances,
  computeStepAlongDistances,
  estimateMinutes,
  findCurrentStep,
  findLookAheadMisses,
  findNextWaypoint,
  formatETA,
  formatHeadToInstruction,
  canCompleteStop,
  isEffectivelyStopped,
  projectOntoRoute,
  pruneFixHistory,
  recordStopSightings,
  stopDisplayName,
  updateSmoothedSpeed,
  type StopSighting,
  type TimedFix,
} from '../utils/navigation';
import {
  voiceService,
  formatInstructionForVoice,
  announceWaypointArrival,
  announceRouteComplete,
} from '../utils/voice';
import { getDirections } from '../utils/mapbox';
import { calculateRealTimeETAs } from '../utils/routeHelpers';

export { ARRIVAL_RADIUS_M };

/** Off-route debounce thresholds, measured against the CURRENT LEG. GPS
 *  jitter near a road routinely reads 20-60m off for a fix or two; without
 *  debouncing the state flickered and could trigger needless reroutes. */
const OFF_ROUTE_ENTER_METERS = 60;
const OFF_ROUTE_CLEAR_METERS = 40;
const OFF_ROUTE_CONSECUTIVE_FIXES = 3;
const OFF_ROUTE_DEBOUNCE_MS = 8_000;
/** A fix this close to where the current leg was requested is never counted
 *  as off route: Mapbox snaps the leg's start to the nearest road, which can
 *  be well away from a truck in a station yard or car park. */
const LEG_START_GRACE_METERS = 100;
/** After a stop is finished (and at the start of navigation), the next stop is
 *  not completed automatically until this long has passed... */
export const ARRIVAL_DWELL_MS = 20_000;
/** ...or the truck has moved this far from where the previous stop finished.
 *  Stops a cluster of close stops completing in a chain. */
export const ARRIVAL_DWELL_MOVE_M = 30;
/** At most one automatic reroute in this window. */
const MIN_MS_BETWEEN_REROUTES = 30_000;
/** The opening "Head to <stop>" line shows until the truck is this far along a new leg. */
const LEG_OPENING_METERS = 30;
/** After a failed leg request (offline, no token), wait this long before trying again. */
export const LEG_RETRY_MS = 15_000;

/** Realistic fallback speed for a Santa run when GPS speed is unavailable or
 *  the truck is stationary, well below a generic urban default. */
const FALLBACK_SPEED_KMH = 15;

/** Directions for the leg to one stop. */
export interface NavigationLeg {
  stopId: string;
  geometry: GeoJSON.LineString;
  steps: NavigationStep[];
  distance: number;
  duration: number;
}

export interface NavigationState {
  isNavigating: boolean;
  currentStepIndex: number;
  /** What to do next. "Head to <stop> · <distance>" at the start of a leg, or while the leg is loading. */
  currentInstruction: string;
  /** 'head-to' for the opening line of a leg, 'step' for a turn from the leg. */
  instructionKind: 'head-to' | 'step';
  maneuverType: string;
  maneuverModifier?: string;
  distanceToNextManeuver: number;
  /** The instruction after the current one on the same leg, or null. */
  thenInstruction: string | null;
  thenManeuverType?: string;
  thenManeuverModifier?: string;
  /** The current stop: the first one not yet done or skipped. */
  nextWaypoint: Waypoint | null;
  /** 1-based number of the current stop. */
  nextWaypointNumber: number | null;
  /** Along the leg when it is loaded, otherwise straight-line. */
  distanceToNextWaypoint: number;
  etaToNextWaypoint: string | null;
  minutesToNextWaypoint: number | null;
  /** Minutes ahead (positive) or behind (negative) the planned schedule. */
  scheduleVarianceMinutes: number | null;
  routeProgress: number;
  /** The driver may tap Done: within ARRIVAL_RADIUS_M of the current stop. */
  canCompleteCurrentStop: boolean;
  /** Truly off the current leg (debounced). */
  isOffRoute: boolean;
  isRerouting: boolean;
  /** A leg is being requested for the current stop. */
  isLoadingLeg: boolean;
  hasLeg: boolean;
  /** The last leg request for the current stop failed; showing straight-line guidance until a retry works. */
  legFailed: boolean;
  completedWaypointIds: string[];
  skippedWaypointIds: string[];
  rerouteCount: number;
}

export interface UseNavigationOptions {
  route: Route;
  /** Fired once when the run completes; `finalRoute` includes the very last
   *  waypoint's completion. */
  onRouteComplete?: (rerouteCount: number, finalRoute: Route) => void;
  /** Called after an off-route reroute with the new path, to save and share. */
  onRerouted?: (update: RerouteUpdate) => void;
  /** Fired for every stop that is done or skipped, with the full up-to-date
   *  waypoints array so callers can persist it. */
  onWaypointComplete?: (waypoint: Waypoint, waypoints: Waypoint[]) => void;
  voiceEnabled?: boolean;
  /** Gates the underlying geolocation watch (iOS needs a user gesture). */
  locationEnabled?: boolean;
}

/** The path after an unplanned reroute, ready to save and share with viewers. */
export interface RerouteUpdate {
  geometry: NonNullable<Route['geometry']>;
  navigationSteps: NonNullable<Route['navigationSteps']>;
  distance: number;
  estimatedDuration: number;
  /** The stop the truck is now heading to. */
  nextWaypointName?: string;
}

type LegReason = 'start' | 'advance' | 'reroute';

function speak(text: string, priority: 'high' | 'low' = 'high') {
  voiceService.speak(text, priority).catch(() => {
    // Ignore voice errors (e.g. interrupted)
  });
}

export function useNavigation({ route, onRouteComplete, onRerouted, onWaypointComplete, voiceEnabled = true, locationEnabled = true }: UseNavigationOptions) {
  const { position, error: locationError, permission } = useGeolocation({
    watch: locationEnabled,
    enableHighAccuracy: true,
    backgroundTracking: true,
  });

  const [isNavigating, setIsNavigating] = useState(() => route.status === 'active');
  const [isRerouting, setIsRerouting] = useState(false);
  const [isLoadingLeg, setIsLoadingLeg] = useState(false);
  const [legFailed, setLegFailed] = useState(false);
  // Seeded from stops already done (resuming after a reload mid-run).
  const [completedWaypointIds, setCompletedWaypointIds] = useState<string[]>(
    () => route.waypoints.filter(wp => wp.isCompleted).map(wp => wp.id),
  );
  const [skippedWaypointIds, setSkippedWaypointIds] = useState<string[]>([]);
  const [updatedRoute, setUpdatedRoute] = useState<Route>(route);
  const [leg, setLeg] = useState<NavigationLeg | null>(null);
  const [rerouteCount, setRerouteCount] = useState(0);
  const [isOffRouteDebounced, setIsOffRouteDebounced] = useState(false);

  // Stops that are done or skipped. Updated synchronously so a stop can only
  // ever be finished once, even if arrival and a Done tap land together.
  const finishedIdsRef = useRef<Set<string>>(new Set(route.waypoints.filter(wp => wp.isCompleted).map(wp => wp.id)));
  // Latest waypoints, updated synchronously on each finish so two finishes in
  // one tick build on each other rather than on a stale render.
  const waypointsRef = useRef<Waypoint[]>(route.waypoints);
  // What the GPS fixes show of the current stop and the stops after it.
  const sightingsRef = useRef<Map<string, StopSighting>>(new Map());

  // The planned path, kept to rebuild the full run after a reroute.
  const plannedRef = useRef<{ geometry?: GeoJSON.LineString; steps?: NavigationStep[] }>({
    geometry: route.geometry,
    steps: route.navigationSteps,
  });

  // Leg request bookkeeping. Each request gets a sequence number; a response
  // for an older request (or for a stop that is no longer current) is dropped.
  const legSeqRef = useRef(0);
  const legInFlightRef = useRef<{ stopId: string; seq: number } | null>(null);
  const legFailureRef = useRef<{ stopId: string; at: number } | null>(null);
  const hasRequestedFirstLegRef = useRef(false);

  // Per-step voice de-duplication for the current leg. Cleared on each new leg.
  const announcedApproachStepsRef = useRef<Set<number>>(new Set());
  const announcedImminentStepsRef = useRef<Set<number>>(new Set());
  // Frozen plan-time arrival per stop, captured at navigation start.
  const [plannedArrivals, setPlannedArrivals] = useState<Map<string, string>>(new Map());

  // Monotonic along-leg progress carried between GPS ticks.
  const lastAlongRouteDistanceRef = useRef<number | null>(null);
  // Smoothed (EMA) GPS speed in m/s for ETAs.
  const smoothedSpeedRef = useRef<number | null>(null);

  // Off-route debounce bookkeeping.
  const offRouteConsecutiveRef = useRef(0);
  const offRouteSinceRef = useRef<number | null>(null);
  const lastRerouteAtRef = useRef<number>(-Infinity);
  // Where the current leg was requested from (the truck's position then).
  const legOriginRef = useRef<[number, number] | null>(null);
  // Recent fixes, to tell a parked truck from a moving one when the device
  // reports no speed.
  const recentFixesRef = useRef<TimedFix[]>([]);
  // Automatic arrival is held after each finish (and at start): until
  // ARRIVAL_DWELL_MS has passed, or the truck has moved ARRIVAL_DWELL_MOVE_M
  // from `coordinates` (null at start: time only).
  const arrivalHoldRef = useRef<{ at: number; coordinates: [number, number] | null } | null>(null);
  useEffect(() => {
    if (isNavigating) arrivalHoldRef.current = { at: Date.now(), coordinates: null };
  }, [isNavigating]);

  const updatedRouteRef = useRef(updatedRoute);
  useEffect(() => {
    updatedRouteRef.current = updatedRoute;
    // Keep the synchronous copy in step with state (ETA refreshes), without
    // ever un-finishing a stop.
    waypointsRef.current = updatedRoute.waypoints.map(wp =>
      finishedIdsRef.current.has(wp.id) && !wp.isCompleted
        ? (waypointsRef.current.find(w => w.id === wp.id) ?? { ...wp, isCompleted: true })
        : wp,
    );
  }, [updatedRoute]);

  const voiceEnabledRef = useRef(voiceEnabled);
  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    voiceService.updateSettings({ enabled: voiceEnabled, language: 'en-AU' });
  }, [voiceEnabled]);

  const onReroutedRef = useRef(onRerouted);
  useEffect(() => {
    onReroutedRef.current = onRerouted;
  }, [onRerouted]);

  // The current stop: first not done or skipped.
  const currentStop = useMemo(() => findNextWaypoint(updatedRoute.waypoints), [updatedRoute.waypoints]);
  const currentStopIndex = currentStop ? updatedRoute.waypoints.findIndex(wp => wp.id === currentStop.id) : -1;

  // Only a leg for the CURRENT stop is ever used.
  const activeLeg = leg && currentStop && leg.stopId === currentStop.id ? leg : null;

  const cumulativeDistances = useMemo(
    () => (activeLeg ? computeCumulativeDistances(activeLeg.geometry.coordinates) : []),
    [activeLeg],
  );
  const stepAlongDistances = useMemo(
    () => (activeLeg ? computeStepAlongDistances(activeLeg.geometry, activeLeg.steps, cumulativeDistances) : []),
    [activeLeg, cumulativeDistances],
  );

  // One projection per GPS tick, against the current leg.
  const match = useMemo(() => {
    if (!position || !activeLeg || cumulativeDistances.length < 2) return null;
    const projection = projectOntoRoute(
      position.coordinates,
      activeLeg.geometry,
      cumulativeDistances,
      lastAlongRouteDistanceRef.current,
    );
    const { stepIndex, distanceToManeuver } =
      stepAlongDistances.length > 0
        ? findCurrentStep(projection.alongRouteDistance, stepAlongDistances)
        : { stepIndex: 0, distanceToManeuver: 0 };
    const legLength = cumulativeDistances[cumulativeDistances.length - 1] ?? 0;
    return { projection, stepIndex, distanceToManeuver, legLength };
  }, [position, activeLeg, cumulativeDistances, stepAlongDistances]);

  useEffect(() => {
    if (match) lastAlongRouteDistanceRef.current = match.projection.alongRouteDistance;
  }, [match]);

  useEffect(() => {
    if (!position) return;
    smoothedSpeedRef.current = updateSmoothedSpeed(smoothedSpeedRef.current, position.speed);
    const now = Date.now();
    recentFixesRef.current = pruneFixHistory(
      [...recentFixesRef.current, { at: now, coordinates: position.coordinates }],
      now,
    );
  }, [position]);

  const navigationState = useMemo<NavigationState>(() => {
    const total = updatedRoute.waypoints.length;
    const finishedCount = updatedRoute.waypoints.filter(wp => wp.isCompleted).length;
    const stopName = currentStop ? stopDisplayName(currentStop, currentStopIndex + 1) : '';

    const base: NavigationState = {
      isNavigating,
      currentStepIndex: 0,
      currentInstruction: '',
      instructionKind: 'head-to',
      maneuverType: 'depart',
      distanceToNextManeuver: 0,
      thenInstruction: null,
      nextWaypoint: isNavigating ? currentStop : null,
      nextWaypointNumber: isNavigating && currentStop ? currentStopIndex + 1 : null,
      distanceToNextWaypoint: 0,
      etaToNextWaypoint: null,
      minutesToNextWaypoint: null,
      scheduleVarianceMinutes: null,
      routeProgress: total > 0 ? (finishedCount / total) * 100 : 0,
      canCompleteCurrentStop: false,
      isOffRoute: false,
      isRerouting,
      isLoadingLeg,
      hasLeg: activeLeg !== null,
      legFailed: legFailed && activeLeg === null,
      completedWaypointIds,
      skippedWaypointIds,
      rerouteCount,
    };

    if (!isNavigating || !position || !currentStop) return base;

    // Distance to the stop: along the leg when we have it, else straight-line.
    const distanceToStop = match
      ? Math.max(0, match.legLength - match.projection.alongRouteDistance)
      : calculateDistance(position.coordinates, currentStop.coordinates);
    // Read-only: the smoothed speed is committed from an effect, never mutated here.
    const speed = smoothedSpeedRef.current;
    const eta = calculateETA(distanceToStop, speed, FALLBACK_SPEED_KMH);
    const minutes = estimateMinutes(distanceToStop, speed, FALLBACK_SPEED_KMH);

    // Schedule variance against the frozen plan, once the run is live.
    let scheduleVarianceMinutes: number | null = null;
    if (updatedRoute.status === 'active') {
      const withTimes = updatedRoute.waypoints.filter(
        wp => wp.isCompleted && wp.actualArrival && plannedArrivals.has(wp.id),
      );
      const last = withTimes[withTimes.length - 1];
      if (last) {
        const plannedMs = new Date(plannedArrivals.get(last.id)!).getTime();
        const actualMs = new Date(last.actualArrival!).getTime();
        if (!Number.isNaN(plannedMs) && !Number.isNaN(actualMs)) {
          scheduleVarianceMinutes = Math.round((plannedMs - actualMs) / 60_000);
        }
      }
    }

    const legFraction = match && match.legLength > 0 ? match.projection.alongRouteDistance / match.legLength : 0;
    const routeProgress = total > 0 ? Math.min(100, ((finishedCount + legFraction) / total) * 100) : 0;

    const common = {
      ...base,
      distanceToNextWaypoint: distanceToStop,
      etaToNextWaypoint: formatETA(eta),
      minutesToNextWaypoint: minutes,
      scheduleVarianceMinutes,
      routeProgress,
      canCompleteCurrentStop: canCompleteStop(position.coordinates, currentStop),
      isOffRoute: isOffRouteDebounced,
    };

    const headTo = formatHeadToInstruction(stopName, distanceToStop);
    if (!activeLeg || !match) {
      return { ...common, currentInstruction: headTo, distanceToNextManeuver: distanceToStop };
    }

    const steps = activeLeg.steps;
    const { stepIndex, distanceToManeuver } = match;
    // At the start of a leg the instruction is "Head to <stop> · <distance>",
    // with the first turn as the "then" line, until the truck is under way.
    const isOpening =
      steps.length === 0 ||
      steps[stepIndex]?.maneuver.type === 'depart' ||
      (stepIndex <= 1 && match.projection.alongRouteDistance < LEG_OPENING_METERS);
    const step = isOpening ? undefined : steps[stepIndex];
    const then = isOpening ? steps.find(s => s.maneuver.type !== 'depart') : steps[stepIndex + 1];
    return {
      ...common,
      currentStepIndex: stepIndex,
      currentInstruction: step ? step.instruction : headTo,
      instructionKind: step ? 'step' : 'head-to',
      maneuverType: step?.maneuver.type ?? 'depart',
      maneuverModifier: step?.maneuver.modifier,
      distanceToNextManeuver: step ? distanceToManeuver : distanceToStop,
      thenInstruction: then?.instruction ?? null,
      thenManeuverType: then?.maneuver.type,
      thenManeuverModifier: then?.maneuver.modifier,
    };
  }, [isNavigating, position, updatedRoute, currentStop, currentStopIndex, activeLeg, match, isRerouting, isLoadingLeg, legFailed, completedWaypointIds, skippedWaypointIds, rerouteCount, plannedArrivals, isOffRouteDebounced]);

  /** Request the leg from `origin` to `stop`. */
  const requestLeg = useCallback(async (
    stop: Waypoint,
    origin: { coordinates: [number, number]; heading: number | null },
    reason: LegReason,
  ) => {
    const seq = ++legSeqRef.current;
    legInFlightRef.current = { stopId: stop.id, seq };
    setIsLoadingLeg(true);
    if (reason === 'reroute') setIsRerouting(true);

    const stopNumber = waypointsRef.current.findIndex(wp => wp.id === stop.id) + 1;
    const name = stopDisplayName(stop, stopNumber);
    const { coordinates, bearings } = buildLegRequest(origin.coordinates, stop, origin.heading);

    try {
      let directions: Awaited<ReturnType<typeof getDirections>>;
      try {
        directions = await getDirections(coordinates, { bearings });
      } catch (error) {
        // A heading can rule out every road near the truck (e.g. facing into
        // a yard). Try once more without it before waiting LEG_RETRY_MS.
        if (!bearings.some(b => b !== null) || seq !== legSeqRef.current) throw error;
        console.warn('Directions failed with the heading; retrying without it:', error);
        directions = await getDirections(coordinates);
      }
      if (seq !== legSeqRef.current || finishedIdsRef.current.has(stop.id)) return; // superseded

      legFailureRef.current = null;
      setLegFailed(false);
      legOriginRef.current = origin.coordinates;
      lastAlongRouteDistanceRef.current = null;
      offRouteConsecutiveRef.current = 0;
      offRouteSinceRef.current = null;
      setIsOffRouteDebounced(false);
      announcedApproachStepsRef.current = new Set([0]); // the opening is spoken below
      announcedImminentStepsRef.current = new Set([0]);
      setLeg({
        stopId: stop.id,
        geometry: directions.geometry,
        steps: directions.steps,
        distance: directions.distance,
        duration: directions.duration,
      });

      if (reason === 'reroute') {
        setRerouteCount(c => c + 1);
        const index = waypointsRef.current.findIndex(wp => wp.id === stop.id);
        const path = composeReroutedPath(
          { geometry: directions.geometry, steps: directions.steps, distance: directions.distance, duration: directions.duration },
          plannedRef.current,
          waypointsRef.current,
          index,
        );
        setUpdatedRoute(prev => ({
          ...prev,
          geometry: path.geometry,
          navigationSteps: path.navigationSteps,
          distance: path.distance,
          estimatedDuration: path.estimatedDuration,
        }));
        onReroutedRef.current?.({ ...path, nextWaypointName: name });
      } else if (voiceEnabledRef.current) {
        const opening = formatHeadToInstruction(name, directions.distance).replace(' · ', ', ');
        speak(reason === 'start' ? `Navigation started. ${opening}` : `Next, ${opening.charAt(0).toLowerCase()}${opening.slice(1)}`);
      }
    } catch (error) {
      if (seq !== legSeqRef.current) return;
      console.error('Could not get directions for the next leg:', error);
      legFailureRef.current = { stopId: stop.id, at: Date.now() };
      setLegFailed(true);
      if (reason === 'start' && voiceEnabledRef.current) speak(`Navigation started. Head to ${name}`);
    } finally {
      if (seq === legSeqRef.current) {
        legInFlightRef.current = null;
        setIsLoadingLeg(false);
        setIsRerouting(false);
      }
    }
  }, []);

  // Make sure there is a leg for the current stop: on start, and straight
  // after each stop is done or skipped. Always from the truck's position.
  useEffect(() => {
    if (!isNavigating || !position || !currentStop) return;
    if (leg && leg.stopId === currentStop.id) return;
    const inFlight = legInFlightRef.current;
    if (inFlight && inFlight.stopId === currentStop.id) return;
    const failure = legFailureRef.current;
    if (failure && failure.stopId === currentStop.id && Date.now() - failure.at < LEG_RETRY_MS) return;

    const reason: LegReason = hasRequestedFirstLegRef.current ? 'advance' : 'start';
    hasRequestedFirstLegRef.current = true;
    void requestLeg(currentStop, { coordinates: position.coordinates, heading: position.heading }, reason);
  }, [isNavigating, position, currentStop, leg, requestLeg]);

  const startNavigation = useCallback(() => {
    setIsNavigating(true);
    const planned = new Map<string, string>();
    for (const wp of updatedRouteRef.current.waypoints) {
      if (wp.estimatedArrival) planned.set(wp.id, wp.estimatedArrival);
    }
    setPlannedArrivals(planned);
  }, []);

  const stopNavigation = useCallback(() => {
    setIsNavigating(false);
    legSeqRef.current += 1; // drop any leg still loading
    legInFlightRef.current = null;
    voiceService.cancel();
  }, []);

  /** Mark a stop done or skipped. Idempotent: a finished stop stays finished. */
  const finishWaypoint = useCallback((waypointId: string, kind: 'done' | 'skipped' | 'missed', arrivedAt?: string) => {
    if (finishedIdsRef.current.has(waypointId)) return;
    const waypoint = waypointsRef.current.find(wp => wp.id === waypointId);
    if (!waypoint) return;
    finishedIdsRef.current.add(waypointId);
    arrivalHoldRef.current = {
      at: Date.now(),
      coordinates: recentFixesRef.current[recentFixesRef.current.length - 1]?.coordinates ?? null,
    };

    // Same data as before for both: the stop is marked completed with a time.
    const actualArrival = arrivedAt ?? new Date().toISOString();
    const outcome = { isCompleted: true, actualArrival, ...(kind === 'missed' ? { missed: true } : {}) };
    const finished = { ...waypoint, ...outcome };
    const newWaypoints = waypointsRef.current.map(wp => (wp.id === waypointId ? finished : wp));
    waypointsRef.current = newWaypoints;

    setUpdatedRoute(prev => ({
      ...prev,
      waypoints: prev.waypoints.map(wp => (wp.id === waypointId ? { ...wp, ...outcome } : wp)),
    }));
    setCompletedWaypointIds(prev => (prev.includes(waypointId) ? prev : [...prev, waypointId]));
    if (kind !== 'done') setSkippedWaypointIds(prev => [...prev, waypointId]);
    // The next leg is requested by the effect above on the next render.
    setLeg(null);
    setLegFailed(false);
    setIsOffRouteDebounced(false);
    offRouteConsecutiveRef.current = 0;
    offRouteSinceRef.current = null;

    // The last stop is saved once, with the finished run. Saving it here as
    // well would race that save, and could leave the run marked as live.
    const runFinished = newWaypoints.every(wp => wp.isCompleted);
    if (!runFinished) onWaypointComplete?.(finished, newWaypoints);

    const number = newWaypoints.findIndex(wp => wp.id === waypointId) + 1;
    if (voiceEnabledRef.current) {
      speak(kind === 'done' ? announceWaypointArrival(waypoint.name) : `Skipped ${stopDisplayName(waypoint, number)}`);
    }

    if (runFinished) {
      setIsNavigating(false);
      if (voiceEnabledRef.current) speak(announceRouteComplete());
      onRouteComplete?.(rerouteCount, { ...updatedRouteRef.current, waypoints: newWaypoints });
    }
  }, [onWaypointComplete, onRouteComplete, rerouteCount]);

  const completeWaypoint = useCallback((waypointId: string) => finishWaypoint(waypointId, 'done'), [finishWaypoint]);
  const skipWaypoint = useCallback((waypointId: string) => finishWaypoint(waypointId, 'skipped'), [finishWaypoint]);

  /** Skip the current stop. */
  const skipToNextWaypoint = useCallback(() => {
    const next = findNextWaypoint(waypointsRef.current);
    if (next) skipWaypoint(next.id);
  }, [skipWaypoint]);

  /** Reroute to the CURRENT stop only, from the truck's position and heading. */
  const reroute = useCallback(() => {
    if (!position || !currentStop || legInFlightRef.current) return;
    lastRerouteAtRef.current = Date.now();
    void requestLeg(currentStop, { coordinates: position.coordinates, heading: position.heading }, 'reroute');
  }, [position, currentStop, requestLeg]);

  // Off-route debounce against the current leg, and a quiet automatic reroute
  // once confirmed (no prompt), at most once per MIN_MS_BETWEEN_REROUTES.
  useEffect(() => {
    if (!isNavigating || !match || !position) return;

    const offBy = match.projection.offRouteDistance;
    const now = Date.now();

    if (offBy <= OFF_ROUTE_CLEAR_METERS) {
      offRouteConsecutiveRef.current = 0;
      offRouteSinceRef.current = null;
      if (isOffRouteDebounced) {
        // Syncing debounced off-route state to GPS ticks, which aren't React state.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setIsOffRouteDebounced(false);
      }
      return;
    }

    // Parked (station yard, car park, waiting at a stop): no off-route
    // checks, so a truck sitting off the road never reroutes over and over.
    if (isEffectivelyStopped(position.speed, recentFixesRef.current, position.coordinates, now)) {
      offRouteConsecutiveRef.current = 0;
      offRouteSinceRef.current = null;
      return;
    }

    // Near where this leg started: the leg may begin on a road some way off,
    // so a fix here is never counted as off route.
    const origin = legOriginRef.current;
    if (origin && calculateDistance(position.coordinates, origin) <= LEG_START_GRACE_METERS) return;

    if (offBy > OFF_ROUTE_ENTER_METERS) {
      if (offRouteConsecutiveRef.current === 0) offRouteSinceRef.current = now;
      offRouteConsecutiveRef.current += 1;
    }
    // Between the clear and enter thresholds: leave counters as-is (hysteresis).

    const elapsed = offRouteSinceRef.current !== null ? now - offRouteSinceRef.current : 0;
    const shouldBeOffRoute =
      offRouteConsecutiveRef.current >= OFF_ROUTE_CONSECUTIVE_FIXES || elapsed >= OFF_ROUTE_DEBOUNCE_MS;

    if (shouldBeOffRoute && !isOffRouteDebounced) setIsOffRouteDebounced(true);

    if (
      shouldBeOffRoute &&
      !isRerouting &&
      !legInFlightRef.current &&
      now - lastRerouteAtRef.current >= MIN_MS_BETWEEN_REROUTES
    ) {
      reroute();
    }
  }, [match, position, isNavigating, isOffRouteDebounced, isRerouting, reroute]);

  // Voice cues for the current leg's turns, and automatic arrival.
  useEffect(() => {
    if (!isNavigating || !position) return;

    const { currentStepIndex, distanceToNextManeuver, currentInstruction, instructionKind, nextWaypoint } = navigationState;

    if (voiceEnabled && activeLeg && instructionKind === 'step' && currentInstruction) {
      if (distanceToNextManeuver <= 40 && !announcedImminentStepsRef.current.has(currentStepIndex)) {
        speak(formatInstructionForVoice(currentInstruction, distanceToNextManeuver), 'high');
        announcedImminentStepsRef.current.add(currentStepIndex);
        announcedApproachStepsRef.current.add(currentStepIndex);
      } else if (
        distanceToNextManeuver <= 250 &&
        distanceToNextManeuver > 40 &&
        !announcedApproachStepsRef.current.has(currentStepIndex)
      ) {
        speak(formatInstructionForVoice(currentInstruction, distanceToNextManeuver), 'low');
        announcedApproachStepsRef.current.add(currentStepIndex);
      }
    }

    // Arrival: within ARRIVAL_RADIUS_M of the current stop marks it done once,
    // unless still held after the previous finish (or the start). Done and
    // Skip are never held.
    const hold = arrivalHoldRef.current;
    const held =
      hold !== null &&
      Date.now() - hold.at < ARRIVAL_DWELL_MS &&
      (hold.coordinates === null || calculateDistance(position.coordinates, hold.coordinates) < ARRIVAL_DWELL_MOVE_M);
    if (
      nextWaypoint &&
      !held &&
      !finishedIdsRef.current.has(nextWaypoint.id) &&
      canCompleteStop(position.coordinates, nextWaypoint)
    ) {
      const id = nextWaypoint.id;
      queueMicrotask(() => completeWaypoint(id));
    }

    // Look-ahead: the truck has reached the next two stops but never came
    // within reach of the current one, so the current one is missed. The
    // two later stops are done at the times the truck reached them.
    const now = Date.now();
    recordStopSightings(sightingsRef.current, waypointsRef.current, position.coordinates, now);
    const misses = findLookAheadMisses(waypointsRef.current, sightingsRef.current);
    if (misses) {
      const toIso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());
      const sightings = sightingsRef.current;
      const missedId = misses.missed.id;
      const missedAt = toIso(sightings.get(missedId)?.closest?.at);
      const reached = misses.reached.map(wp => ({ id: wp.id, at: toIso(sightings.get(wp.id)?.reachedAt) }));
      queueMicrotask(() => {
        finishWaypoint(missedId, 'missed', missedAt);
        for (const stop of reached) finishWaypoint(stop.id, 'done', stop.at);
      });
    }
  }, [isNavigating, position, voiceEnabled, navigationState, activeLeg, completeWaypoint, finishWaypoint]);

  // Refresh ETAs every 30 seconds. Keeps completion flags from the latest
  // state so a stop finished meanwhile isn't overwritten.
  useEffect(() => {
    if (!isNavigating) return;

    const updateETAs = () => {
      const currentRoute = updatedRouteRef.current;
      if (!currentRoute.navigationSteps || currentRoute.navigationSteps.length === 0) return;
      const next = findNextWaypoint(currentRoute.waypoints);
      if (!next) return;
      const index = currentRoute.waypoints.findIndex(wp => wp.id === next.id);
      const withETAs = calculateRealTimeETAs(currentRoute, index, new Date(), smoothedSpeedRef.current ?? undefined);
      setUpdatedRoute(prev => ({
        ...prev,
        waypoints: prev.waypoints.map(wp => {
          const fresh = withETAs.find(w => w.id === wp.id);
          return fresh && !wp.isCompleted ? { ...wp, estimatedArrival: fresh.estimatedArrival } : wp;
        }),
      }));
    };

    const intervalId = setInterval(updateETAs, 30000);
    return () => clearInterval(intervalId);
  }, [isNavigating]);

  return {
    navigationState,
    position,
    locationError,
    permission,
    updatedRoute,
    /** The current leg (driver to current stop), or null while it loads. */
    leg: activeLeg,
    startNavigation,
    stopNavigation,
    completeWaypoint,
    skipWaypoint,
    skipToNextWaypoint,
    reroute,
  };
}
