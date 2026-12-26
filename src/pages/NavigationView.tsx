/**
 * NavigationView page
 * Main turn-by-turn navigation interface for brigade operators
 */

import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useNavigation, useRoutes, useLocationBroadcast, useMediaSession, useSessionExpiry, useSessionKeepAlive } from '../hooks';
import { useUndoableAction } from '../hooks/useUndoableAction';
import { useSystemTheme } from '../hooks/useSystemTheme';
import { useWakeLock } from '../utils/wakeLock';
import { voiceService } from '../utils/voice';
import { NavigationHeader } from '../components/NavigationHeader';
import { NavigationMap } from '../components/NavigationMap';
import { NavigationPanel } from '../components/NavigationPanel';
import { NavigationMenu } from '../components/NavigationMenu';
import { NavigationStopList } from '../components/NavigationStopList';
import { StopPrompt } from '../components/StopPrompt';
import { NAV } from '../components/navigatorTheme';
import { BroadcastHealthBanner } from '../components/BroadcastHealthBanner';
import { enqueueAction } from '../storage/syncQueue';
import { useDialog } from '../components/ui/dialogContext';
import { clearStoredToken } from '../auth/suiteAuth';
import { stopDisplayName, type NavigationLegStatus } from '../utils/navigation';
import { getNavigatorLayout, navCameraPadding } from '../utils/navigatorLayout';
import { COLORS, TOUCH_TARGET, Z_INDEX } from '../utils/constants';

const HOUR_MS = 60 * 60_000;
/** A run with no answer to the stop prompt ends this long after the last stop. */
const DEFAULT_STOP_AFTER_MS = 2 * HOUR_MS;
import type { Route } from '../types';
import type { RerouteUpdate } from '../hooks/useNavigation';

/** Warn before starting when the Station Manager sign-in has under two hours left. */
const SESSION_WARNING_MS = 2 * 60 * 60 * 1000;

function formatRemaining(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export interface NavigationViewProps {
  route: Route;
  onComplete?: () => void;
  onExit?: () => void;
}

/** After this long with no GPS fix at all, show a hint that something may be wrong. */
const LOADING_HINT_DELAY_MS = 15_000;

/** Visible screen height, kept up to date on resize and rotation. */
function useViewportHeight(): number {
  const read = () => (typeof window === 'undefined' ? 812 : window.visualViewport?.height ?? window.innerHeight);
  const [height, setHeight] = useState(read);
  useEffect(() => {
    const onResize = () => setHeight(read());
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);
  return height;
}

/** Height of an element, measured live. Callback-ref friendly. */
function useElementHeight(el: HTMLElement | null, withOffsetTop = false): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Measured inside the observer callback, which fires once on observe.
    const observer = new ResizeObserver(() => {
      setHeight(el.offsetHeight + (withOffsetTop ? el.offsetTop : 0));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, withOffsetTop]);
  return height;
}

export function NavigationView({ route, onComplete, onExit }: NavigationViewProps) {
  // Filled in once the broadcast hook exists; the navigation hook calls it after a reroute.
  const handleReroutedRef = useRef<(update: RerouteUpdate) => void>(() => {});
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  // Driving screen colours follow the device's light or dark setting.
  const navTheme = useSystemTheme();
  const [keepScreenOn, setKeepScreenOn] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  // Location access must be requested from a direct tap — iOS Safari silently
  // denies geolocation calls made from a mount effect instead of a user
  // gesture, with no native prompt at all. See handleEnableLocation below.
  const [locationEnabled, setLocationEnabled] = useState(false);
  const { saveRoute } = useRoutes();
  // Run-level fields every save must carry. useNavigation's route snapshot
  // still holds the pre-run status (e.g. 'published') and no startedAt, so a
  // per-stop save spread from it would flip a live run back to published and
  // drop Santa off the public tracker.
  const runMetaRef = useRef<Pick<Route, 'status' | 'startedAt'>>({
    status: route.status,
    startedAt: route.startedAt,
  });
  /** Save a run that has ended. If the save fails, queue it to be sent again. */
  const saveEndedRun = useCallback(async (endedRoute: Route) => {
    try {
      await saveRoute(endedRoute);
    } catch (error) {
      console.error('Failed to save the ended run, queued to retry:', error);
      await enqueueAction({ type: 'save-route', brigadeId: endedRoute.brigadeId, payload: endedRoute });
    }
  }, [saveRoute]);
  const navigate = useNavigate();
  const location = useLocation();
  const { remainingMs: sessionRemainingMs } = useSessionExpiry();
  // Keep the Station Manager sign-in alive for the whole time the navigator
  // is mounted: an immediate refresh on arrival covers a run starting on a
  // sign-in that's been sitting idle, and the ongoing interval/visibility
  // checks keep it alive through a long run (including before the operator
  // taps to enable location).
  useSessionKeepAlive(true);
  const sessionExpiresSoon =
    import.meta.env.VITE_DEV_MODE !== 'true' &&
    sessionRemainingMs !== null &&
    sessionRemainingMs < SESSION_WARNING_MS;
  // Filled in below once useLocationBroadcast has run; useNavigation's
  // onRouteComplete callback fires long after both hooks are initialised.
  const broadcastRunCompletedRef = useRef<() => void>(() => {});
  // Once every stop is done the run stays live until the driver chooses how it
  // stops. The final save is held here until then.
  const [stopPromptOpen, setStopPromptOpen] = useState(false);
  const finishDataRef = useRef<{ rerouteCount: number; finalRoute: Route } | null>(null);

  const {
    navigationState,
    position,
    locationError,
    permission,
    updatedRoute,
    leg,
    startNavigation,
    stopNavigation,
    completeWaypoint,
    skipWaypoint,
  } = useNavigation({
    route,
    onRerouted: (update) => handleReroutedRef.current(update),
    onRouteComplete: (finalRerouteCount, finalRoute) => {
      // All stops are done, but the run stays live: the driver chooses when it
      // stops (see StopPrompt). The final save happens in finishRunNow.
      finishDataRef.current = { rerouteCount: finalRerouteCount, finalRoute };
      setStopPromptOpen(true);
    },
    onWaypointComplete: (_waypoint, waypoints) => {
      // Persist every completion as it happens (isCompleted + actualArrival),
      // not just the final one — otherwise a reload mid-run lost all progress.
      saveRoute({ ...updatedRoute, ...runMetaRef.current, waypoints }).catch(error => {
        console.error('Failed to save waypoint completion:', error);
      });
    },
    voiceEnabled,
    locationEnabled,
  });

  // Keep screen awake during navigation (only when user has enabled the toggle)
  const { isSupported: wakeLockSupported } = useWakeLock(
    navigationState.isNavigating && keepScreenOn
  );

  // Broadcast location updates for real-time tracking
  const {
    isOnline,
    viewerCount,
    viewerPins,
    broadcastRunCompleted,
    broadcastRunStatus,
    sendRouteUpdate,
    broadcastHealth,
    lastSuccessfulBroadcastAt,
  } = useLocationBroadcast({
    routeId: route.id,
    position,
    routeProgress: {
      currentWaypointIndex: navigationState.nextWaypoint?.order || 0,
      completedWaypoints: navigationState.completedWaypointIds,
      estimatedArrival: navigationState.etaToNextWaypoint || undefined,
    },
    isNavigating: navigationState.isNavigating,
    nextWaypointEta: navigationState.etaToNextWaypoint || undefined,
  });
  useEffect(() => {
    broadcastRunCompletedRef.current = broadcastRunCompleted;
  }, [broadcastRunCompleted]);

  // Stable identity so NavigationMap's layer effect doesn't run every GPS tick.
  const viewerCells = useMemo(() => viewerPins?.cells ?? [], [viewerPins]);

  // Start navigation once the user has granted the location tap. Gated on
  // locationEnabled rather than firing on mount so the geolocation request
  // carries the tap's user gesture.
  //
  // This does NOT change the run's status. Making a run live is an explicit,
  // confirmed action on the Dashboard / RouteDetail ("Start run"). Opening the
  // navigator on a published or draft run must never make it public.
  useEffect(() => {
    if (locationEnabled && !hasStarted) {
      startNavigation();
      setHasStarted(true);
    }
  }, [locationEnabled, hasStarted, startNavigation]);

  const handleEnableLocation = useCallback(() => {
    // Unlock speechSynthesis synchronously inside this tap's call stack — iOS
    // Safari only allows the API to produce audio the first time when it's
    // invoked directly from a user gesture, not from a later async effect.
    voiceService.unlock();
    setLocationEnabled(true);
  }, []);

  // Skip the tap gate when permission is already resolved — e.g. the
  // "Navigate" button that brought the user here already primed the
  // request within its own click gesture (see primeGeolocationPermission).
  useEffect(() => {
    if (!locationEnabled && (permission === 'granted' || permission === 'denied')) {
      setLocationEnabled(true);
    }
  }, [locationEnabled, permission]);

  const handleStopNavigation = useCallback(() => {
    stopNavigation();
    if (onExit) {
      onExit();
    } else {
      window.history.back();
    }
  }, [stopNavigation, onExit]);

  const handleToggleVoice = useCallback(() => {
    // Also unlock on the voice toggle tap — a driver who starts with voice
    // off and switches it on mid-run needs the same gesture-bound unlock.
    voiceService.unlock();
    setVoiceEnabled(v => !v);
  }, []);

  // Pause/resume: a temporary hold the public sees ("back shortly"), without
  // stopping local navigation or GPS.
  const [isPaused, setIsPaused] = useState(false);
  const handleTogglePause = useCallback(() => {
    const next = !isPaused;
    setIsPaused(next);
    broadcastRunStatus(next ? 'paused' : 'active');
  }, [isPaused, broadcastRunStatus]);

  // Emergency stop: the truck has been called away (e.g. a real callout). Tell
  // viewers explicitly, then leave navigation. Only reached after the
  // control is held down (HoldToConfirmButton), so a brush of the thumb can't end the run.
  // Saves the new path for the run and tells viewers it has changed. The
  // original published path is kept so viewers can still see it.
  const handleRerouted = useCallback(async (update: RerouteUpdate) => {
    const publishedGeometry = route.publishedGeometry ?? route.geometry;
    saveRoute({
      ...updatedRoute,
      ...runMetaRef.current,
      publishedGeometry,
      geometry: update.geometry,
      navigationSteps: update.navigationSteps,
      distance: update.distance,
      estimatedDuration: update.estimatedDuration,
    }).catch(error => {
      console.error('Failed to save rerouted path:', error);
    });
    await sendRouteUpdate('unplanned', update.nextWaypointName);
  }, [route, updatedRoute, saveRoute, sendRouteUpdate]);
  useEffect(() => {
    handleReroutedRef.current = handleRerouted;
  }, [handleRerouted]);

  // Driver's choice after the last stop. The default end (2 hours) is sent as
  // soon as the prompt opens, so a driver who never answers still gets a stop.
  const promptSentRef = useRef(false);
  const promptEndsAtRef = useRef<number>(0);
  useEffect(() => {
    if (!stopPromptOpen || promptSentRef.current) return;
    promptSentRef.current = true;
    promptEndsAtRef.current = Date.now() + DEFAULT_STOP_AFTER_MS;
    broadcastRunStatus('active', undefined, new Date(promptEndsAtRef.current).toISOString());
  }, [stopPromptOpen, broadcastRunStatus]);

  const finishRunNow = useCallback(async () => {
    const data = finishDataRef.current;
    setStopPromptOpen(false);
    if (!data) return;
    // Mark route as completed, saving the reroute count for summary display.
    // `finalRoute` already includes the very last waypoint's completion.
    const now = Date.now();
    const completedRoute = {
      ...data.finalRoute,
      startedAt: runMetaRef.current.startedAt,
      status: 'completed' as const,
      completedAt: new Date().toISOString(),
      rerouteCount: data.rerouteCount,
      actualDuration: runMetaRef.current.startedAt
        ? Math.floor((now - new Date(runMetaRef.current.startedAt).getTime()) / 1000)
        : undefined,
    };
    // Tell open tracking pages the run is done so they flip to the
    // thank-you state live. Sent before the save, which may be slow or fail.
    broadcastRunCompletedRef.current();
    await saveEndedRun(completedRoute);
    if (onComplete) {
      onComplete();
    }
  }, [saveEndedRun, onComplete]);

  // Stop in X hours: the run stays live at its last stop until then, and the
  // driver can leave the navigator.
  const stopInHours = useCallback((hours: number) => {
    setStopPromptOpen(false);
    promptEndsAtRef.current = Date.now() + hours * HOUR_MS;
    broadcastRunStatus('active', undefined, new Date(promptEndsAtRef.current).toISOString());
    if (onExit) {
      onExit();
    } else {
      window.history.back();
    }
  }, [broadcastRunStatus, onExit]);

  // Extend: one more hour from the current end (or now, if that has passed).
  // The server clamps it to midnight.
  const extendRun = useCallback(() => {
    const base = Math.max(Date.now(), promptEndsAtRef.current);
    promptEndsAtRef.current = base + HOUR_MS;
    broadcastRunStatus('active', undefined, new Date(promptEndsAtRef.current).toISOString());
  }, [broadcastRunStatus]);

  const handleEmergencyStop = useCallback(() => {
    broadcastRunStatus('aborted', 'Santa has been called away to help. We’ll share a new time as soon as we can.');
    // Only a live run can end: the navigator also opens on planned runs.
    const { status, startedAt } = runMetaRef.current;
    if (status === 'active') {
      const now = Date.now();
      void saveEndedRun({
        ...updatedRoute,
        startedAt,
        status: 'completed',
        endedEarly: true,
        completedAt: new Date(now).toISOString(),
        actualDuration: startedAt ? Math.floor((now - new Date(startedAt).getTime()) / 1000) : undefined,
      });
    }
    handleStopNavigation();
  }, [broadcastRunStatus, handleStopNavigation, saveEndedRun, updatedRoute]);

  // Done: the driver marks the current stop done. Only within the one
  // arrival radius (ARRIVAL_RADIUS_M), the same one the automatic arrival uses.
  const handleCompleteWaypoint = useCallback(() => {
    if (navigationState.nextWaypoint) {
      completeWaypoint(navigationState.nextWaypoint.id);
    }
  }, [navigationState.nextWaypoint, completeWaypoint]);

  // Skip with undo: the skip is held for a few seconds with an "Undo" notice
  // and only then marks the stop skipped (saved + broadcast) and starts the
  // next leg from where the truck is. Committing by id means a stop marked
  // Done meanwhile isn't skipped as well: finishing a stop twice is a no-op.
  const commitSkip = useCallback((waypointId: string) => {
    skipWaypoint(waypointId);
  }, [skipWaypoint]);
  const skipUndo = useUndoableAction<string>(commitSkip);
  const scheduleSkip = skipUndo.schedule;
  const handleSkipToNext = useCallback(() => {
    if (navigationState.nextWaypoint) {
      scheduleSkip(navigationState.nextWaypoint.id);
    }
  }, [navigationState.nextWaypoint, scheduleSkip]);
  const pendingSkipWaypoint =
    skipUndo.pending !== null && !navigationState.completedWaypointIds.includes(skipUndo.pending)
      ? updatedRoute.waypoints.find(wp => wp.id === skipUndo.pending) ?? null
      : null;
  const pendingSkipName = pendingSkipWaypoint ? stopDisplayName(pendingSkipWaypoint) : null;

  const [menuOpen, setMenuOpen] = useState(false);
  const [showAllStops, setShowAllStops] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const closeStops = useCallback(() => setShowAllStops(false), []);
  const dialog = useDialog();
  const handleExitRequest = useCallback(async () => {
    setMenuOpen(false);
    // One-tap exit is too easy to hit by accident on the move.
    const ok = await dialog.confirm({
      title: 'Stop navigation?',
      message: 'You will leave the navigator.',
      confirmLabel: 'Stop',
      danger: true,
    });
    if (ok) handleStopNavigation();
  }, [dialog, handleStopNavigation]);

  // Layout: the map fills the screen; the compact header sits over its top
  // and the driving panel over its bottom. Header and panel together cover
  // at most half the screen so the map always keeps at least half; the panel
  // pins Done / Skip and lets its directions scroll. The camera is padded by
  // both, measured.
  const viewportHeight = useViewportHeight();
  const [topOverlayEl, setTopOverlayEl] = useState<HTMLDivElement | null>(null);
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null);
  const headerBottom = useElementHeight(topOverlayEl, true);
  const panelHeight = useElementHeight(panelEl);
  const layout = getNavigatorLayout(viewportHeight, headerBottom);
  const cameraPadding = useMemo(
    () => navCameraPadding(headerBottom, panelHeight, viewportHeight),
    [headerBottom, panelHeight, viewportHeight],
  );

  // Done is allowed whenever the truck is within ARRIVAL_RADIUS_M of the
  // current stop (the hook's canCompleteStop, which the hint matches), not only
  // when the automatic arrival fires. Further out the stop can be skipped.
  const canCompleteWaypoint = navigationState.canCompleteCurrentStop;

  const legStatus: NavigationLegStatus = !navigationState.nextWaypoint
    ? 'finished'
    : navigationState.isRerouting
      ? 'rerouting'
      : navigationState.isOffRoute
        ? 'off-route'
        : !navigationState.hasLeg && navigationState.isLoadingLeg
          ? 'loading'
          : !navigationState.hasLeg && navigationState.legFailed
            ? 'straight-line'
            : 'on-route';
  const currentStopName = navigationState.nextWaypoint
    ? stopDisplayName(navigationState.nextWaypoint, navigationState.nextWaypointNumber ?? undefined)
    : null;

  // Lock-screen media controls and audio ducking
  useMediaSession({
    route,
    currentInstruction: navigationState.currentInstruction,
    voiceEnabled,
    onToggleVoice: handleToggleVoice,
    onNextWaypoint: handleSkipToNext,
    isNavigating: navigationState.isNavigating,
  });

  // Only block navigation entirely for a permission denial, or when we've
  // never received a single position fix. Any other transient GPS error
  // (timeout, temporary unavailability) while we already have a last-known
  // position keeps navigating and shows a small non-blocking strip instead —
  // a truck under tree cover shouldn't have its whole screen replaced by an
  // error every time a fix times out.
  const hasPosition = position !== null;
  const isPermissionDenied = permission === 'denied' || locationError?.code === 1;
  const showBlockingLocationError = isPermissionDenied || (!hasPosition && locationError !== null);

  // Hint shown on the loading screen if no fix has arrived after a while.
  const [showLoadingHint, setShowLoadingHint] = useState(false);
  useEffect(() => {
    if (hasPosition) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShowLoadingHint(false);
      return;
    }
    const timer = setTimeout(() => setShowLoadingHint(true), LOADING_HINT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hasPosition]);

  // Require an explicit tap before requesting location. iOS Safari denies
  // geolocation requests made outside a user gesture without ever showing
  // the native permission prompt, so we can't request this on mount.
  if (!locationEnabled) {
    return (
      <div style={screenStyles.container}>
        <div style={screenStyles.icon}>📍</div>
        <h2 style={screenStyles.heading}>Enable Location</h2>
        <p style={screenStyles.body}>
          Navigation needs your location to guide the run. Tap below and allow access when your
          device asks.
        </p>
        {sessionExpiresSoon && (
          <div role="alert" style={screenStyles.sessionWarning}>
            {sessionRemainingMs !== null && sessionRemainingMs <= 0
              ? 'Your sign-in has expired, so the public can’t see Santa. Sign in again before starting.'
              : `Your sign-in expires in ${formatRemaining(sessionRemainingMs ?? 0)}. Sign in again now so broadcasting doesn’t stop partway through the run.`}
            <button
              type="button"
              onClick={() => {
                clearStoredToken();
                const returnUrl = `${location.pathname}${location.search}${location.hash}`;
                navigate(`/login?returnUrl=${encodeURIComponent(returnUrl)}`, { replace: true });
              }}
              style={screenStyles.sessionButton}
            >
              Sign in again
            </button>
          </div>
        )}
        <button onClick={handleEnableLocation} style={screenStyles.primaryButton}>
          Enable Location &amp; Start
        </button>
      </div>
    );
  }

  // Blocking location error — permission denied, or no fix has ever arrived.
  if (showBlockingLocationError) {
    const message = isPermissionDenied
      ? 'Navigation requires access to your device location. Please enable location permissions in your browser settings and reload the page.'
      : locationError?.code === 2
      ? 'Unable to determine your location. Please check your device settings and try again.'
      : 'Location request timed out and no position has been found yet. Please check your device settings and try again.';

    return (
      <div style={screenStyles.container}>
        <div style={screenStyles.icon}>{isPermissionDenied ? '🚫' : '📍'}</div>
        <h2 style={{ ...screenStyles.heading, color: 'var(--santa-red)' }}>
          {isPermissionDenied ? 'Location Permission Denied' : 'Location Access Required'}
        </h2>
        <p style={screenStyles.body}>{message}</p>
        <button onClick={handleStopNavigation} style={screenStyles.dangerButton}>
          Exit Navigation
        </button>
      </div>
    );
  }

  // Loading state — waiting for the first GPS fix.
  if (!position) {
    return (
      <div style={screenStyles.container}>
        <div style={screenStyles.icon}>🎅</div>
        <div style={screenStyles.loadingTitle}>Starting Navigation</div>
        <div style={screenStyles.body}>Getting your location...</div>
        {showLoadingHint && (
          <p style={{ ...screenStyles.body, fontSize: '0.875rem', marginTop: '-0.5rem' }}>
            Still waiting on a GPS fix. Check that location access is allowed and you have a clear
            view of the sky, or exit and try again.
          </p>
        )}
        <button onClick={handleStopNavigation} style={screenStyles.dangerButton}>
          Exit
        </button>
      </div>
    );
  }

  // Transient GPS trouble while we still have a last-known position — a
  // small strip under the header, not a blocking screen.
  const showWeakGpsStrip = locationError !== null && !showBlockingLocationError;

  return (
    <div
      className="full-viewport"
      data-nav-theme={navTheme}
      style={{
        position: 'relative',
        width: '100vw',
        overflow: 'hidden',
      }}
    >
      {/* Full-screen map; header and panel sit over it and pad the camera. */}
      <NavigationMap
        route={updatedRoute}
        legGeometry={leg?.geometry ?? null}
        userPosition={position}
        completedWaypointIds={navigationState.completedWaypointIds}
        skippedWaypointIds={navigationState.skippedWaypointIds}
        currentStopId={navigationState.nextWaypoint?.id ?? null}
        viewerCells={viewerCells}
        padding={cameraPadding}
      />

      {/* Top overlay: offline strip, compact header, then status banners in
          one flow so nothing overlaps. Clicks pass through the gaps. */}
      <div ref={setTopOverlayEl} style={overlayStyles.top}>
        {/* Offline — map tiles come from cache and location broadcasts are
            queued by the service worker until the connection returns. */}
        {!isOnline && (
          <div role="status" aria-live="polite" style={overlayStyles.offline}>
            <span aria-hidden="true">📶</span>
            Offline — navigation continues; location updates will sync when reconnected
          </div>
        )}

        <NavigationHeader
          stopNumber={navigationState.nextWaypointNumber}
          totalStops={updatedRoute.waypoints.length}
          stopName={currentStopName}
          status={legStatus}
          isPaused={isPaused}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen(open => !open)}
        />

        {isPaused && (
          <div role="status" aria-live="polite" style={bannerStackStyles.pausedPill}>
            Paused — viewers see “back shortly”
          </div>
        )}
        {showWeakGpsStrip && (
          <div role="status" aria-live="polite" style={bannerStackStyles.weakGpsStrip}>
            <span aria-hidden="true">📡</span>
            Weak GPS signal — using last known position
          </div>
        )}
        <div style={{ pointerEvents: 'auto' }}>
          <BroadcastHealthBanner
            broadcastHealth={broadcastHealth}
            lastSuccessfulBroadcastAt={lastSuccessfulBroadcastAt}
          />
        </div>
      </div>

      {/* Menu: voice, keep screen on, pause, all stops, exit and end run. */}
      {menuOpen && (
        <div
          style={{
            ...overlayStyles.menu,
            top: headerBottom !== null ? `${headerBottom + 8}px` : '5rem',
          }}
        >
          <NavigationMenu
            voiceEnabled={voiceEnabled}
            onToggleVoice={handleToggleVoice}
            wakeLockSupported={wakeLockSupported}
            keepScreenOn={keepScreenOn}
            onToggleKeepScreenOn={() => setKeepScreenOn(on => !on)}
            isPaused={isPaused}
            onTogglePause={handleTogglePause}
            onShowAllStops={() => {
              setMenuOpen(false);
              setShowAllStops(true);
            }}
            onExit={handleExitRequest}
            onEndRun={handleEmergencyStop}
            onClose={closeMenu}
          />
        </div>
      )}

      {stopPromptOpen && (
        <div style={{ ...overlayStyles.bottom, maxHeight: `${layout.panelMaxHeight}px` }}>
          <StopPrompt onStopNow={finishRunNow} onStopIn={stopInHours} onExtend={extendRun} />
        </div>
      )}

      {/* Driving panel: with the header, at most half the screen, so the map keeps the rest. */}
      <div
        ref={setPanelEl}
        data-testid="navigator-panel"
        style={{ ...overlayStyles.bottom, maxHeight: `${layout.panelMaxHeight}px` }}
      >
        <NavigationPanel
          instruction={navigationState.currentInstruction}
          instructionKind={navigationState.instructionKind}
          maneuverType={navigationState.maneuverType}
          maneuverModifier={navigationState.maneuverModifier}
          distanceToManeuver={navigationState.distanceToNextManeuver}
          thenInstruction={navigationState.thenInstruction}
          thenManeuverType={navigationState.thenManeuverType}
          thenManeuverModifier={navigationState.thenManeuverModifier}
          isLoadingLeg={navigationState.isLoadingLeg && !navigationState.hasLeg}
          nextWaypoint={navigationState.nextWaypoint}
          nextWaypointNumber={navigationState.nextWaypointNumber}
          totalWaypoints={updatedRoute.waypoints.length}
          distanceToWaypoint={navigationState.distanceToNextWaypoint}
          minutesToWaypoint={navigationState.minutesToNextWaypoint}
          eta={navigationState.etaToNextWaypoint}
          scheduleVarianceMinutes={navigationState.scheduleVarianceMinutes}
          canCompleteWaypoint={canCompleteWaypoint}
          onCompleteWaypoint={handleCompleteWaypoint}
          onSkip={handleSkipToNext}
          onShowAllStops={() => setShowAllStops(true)}
          onStopNavigation={handleStopNavigation}
          completedWaypoints={navigationState.completedWaypointIds.length}
          viewerCount={viewerCount}
          waitingCount={viewerPins?.total ?? null}
          rerouteCount={navigationState.rerouteCount}
          pendingSkipName={pendingSkipName}
          onUndoSkip={skipUndo.undo}
        />
      </div>

      {showAllStops && (
        <NavigationStopList
          waypoints={updatedRoute.waypoints}
          currentStopId={navigationState.nextWaypoint?.id ?? null}
          skippedWaypointIds={navigationState.skippedWaypointIds}
          onClose={closeStops}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styles — festive but clean, using the app's design tokens rather than raw
// hex, so this page follows the same look as the rest of the app.
// ---------------------------------------------------------------------------

const screenStyles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100vh',
    padding: '2rem 1.5rem',
    textAlign: 'center',
    background: 'linear-gradient(180deg, var(--paper) 0%, var(--sand-light, var(--paper)) 100%)',
    gap: '0.25rem',
  },
  icon: { fontSize: '48px', marginBottom: '0.5rem' },
  heading: {
    color: 'var(--ink)',
    fontFamily: 'var(--font-heading)',
    marginBottom: '0.5rem',
  },
  loadingTitle: {
    fontSize: '1.25rem',
    fontWeight: 700,
    color: 'var(--ink)',
    fontFamily: 'var(--font-heading)',
    marginBottom: '0.25rem',
  },
  body: {
    color: 'var(--slate-500)',
    marginBottom: '1rem',
    maxWidth: '400px',
  },
  primaryButton: {
    padding: '0.875rem 1.75rem',
    fontSize: '1rem',
    fontWeight: 700,
    border: 'none',
    borderRadius: 'var(--border-radius-md)',
    cursor: 'pointer',
    background: `linear-gradient(135deg, ${COLORS.christmasGreenText} 0%, var(--christmas-green-dark) 100%)`,
    color: 'var(--snow)',
    boxShadow: 'var(--ui-shadow)',
    minHeight: TOUCH_TARGET.recommended,
  },
  sessionWarning: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '0.75rem',
    maxWidth: '400px',
    marginBottom: '1.25rem',
    padding: '0.875rem 1rem',
    borderRadius: 'var(--border-radius-md)',
    background: 'var(--summer-gold)',
    color: 'var(--summer-gold-ink)',
    fontWeight: 600,
    fontSize: '0.9375rem',
  },
  sessionButton: {
    padding: '0.625rem 1.25rem',
    fontSize: '0.9375rem',
    fontWeight: 700,
    border: 'none',
    borderRadius: 'var(--border-radius-md)',
    cursor: 'pointer',
    background: 'var(--summer-gold-ink)',
    color: 'var(--summer-gold)',
    minHeight: TOUCH_TARGET.recommended,
  },
  dangerButton: {
    padding: '0.875rem 1.75rem',
    fontSize: '1rem',
    fontWeight: 700,
    border: 'none',
    borderRadius: 'var(--border-radius-md)',
    cursor: 'pointer',
    background: 'var(--santa-red)',
    color: 'var(--snow)',
    boxShadow: 'var(--ui-shadow)',
    minHeight: TOUCH_TARGET.recommended,
  },
};

const EDGE = '0.75rem';

const overlayStyles: Record<string, React.CSSProperties> = {
  top: {
    position: 'absolute',
    top: `calc(${EDGE} + env(safe-area-inset-top, 0px))`,
    left: EDGE,
    right: EDGE,
    zIndex: Z_INDEX.errorMessage,
    display: 'flex',
    flexDirection: 'column',
    gap: '0.5rem',
    // Let map gestures through the gaps; children opt back in.
    pointerEvents: 'none',
  },
  menu: {
    position: 'absolute',
    right: EDGE,
    left: EDGE,
    zIndex: Z_INDEX.modal,
    display: 'flex',
    flexDirection: 'column',
    pointerEvents: 'none',
  },
  offline: {
    pointerEvents: 'auto',
    backgroundColor: NAV.overlaySurface,
    border: `1px solid ${NAV.border}`,
    borderRadius: 'var(--border-radius-sm)',
    color: NAV.text,
    padding: '0.5rem 0.875rem',
    textAlign: 'center',
    fontSize: '0.875rem',
    fontWeight: 600,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.5rem',
  },
  bottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: Z_INDEX.floatingPanel,
    // The panel fills this box and scrolls inside, keeping Done / Skip pinned.
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
};

const bannerStackStyles: Record<string, React.CSSProperties> = {
  weakGpsStrip: {
    pointerEvents: 'auto',
    backgroundColor: 'var(--surface-warning)',
    color: COLORS.summerGoldText, // --text-warning-strong on --surface-warning is only 4.3:1
    padding: '0.5rem 0.875rem',
    borderRadius: 'var(--border-radius-sm)',
    fontSize: '0.8125rem',
    fontWeight: 600,
    display: 'flex',
    alignItems: 'center',
    gap: '0.4rem',
    boxShadow: 'var(--ui-shadow-soft)',
  },
  pausedPill: {
    pointerEvents: 'auto',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255, 167, 38, 0.97)',
    color: '#3E2723',
    padding: '0.4rem 0.9rem',
    borderRadius: '999px',
    fontSize: '0.8125rem',
    fontWeight: 700,
    boxShadow: 'var(--ui-shadow)',
  },
};
