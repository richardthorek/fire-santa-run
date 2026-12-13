/**
 * TrackingView page
 * Public real-time Santa tracking interface
 * No authentication required - accessible via shareable link
 */

import { useEffect, useState, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useWebPubSub, useReverseGeocode } from '../hooks';
import { useMediaQuery } from '../hooks/useMediaQuery';
import {
  useRouteData,
  useRouteStatusPolling,
  useRunLateStatus,
  useBasemapLightPreset,
  useMapView,
  useRouteOverlays,
  useViewerPin,
  useViewerPinSharing,
  usePushNotifications,
  useIsReconnecting,
  useDemoSimulator,
  frameRoute,
} from '../hooks/tracking';
import { ShareModal, SEO, ThankYouOverlay } from '../components';
import { addOrUpdateWaitingSpots, waitingSpotRouteLine } from '../components/map/waitingSpotLayer';
import {
  TrackingLoadingScreen,
  TrackingNotFoundScreen,
  TrackingRerouteNotice,
  TrackingHeader,
  TrackingStatusLine,
  TrackingSheet,
  TrackingLegalLinks,
  TrackingShareButton,
  TrackingNotifyCard,
  TrackingSpotAction,
  TrackingSpotSharing,
  describeStatusLine,
  estimatedLabel,
} from './tracking';
import mapboxgl from 'mapbox-gl';
import type { LocationBroadcast, Route } from '../types';
import type { RouteUpdateMessage } from '../types';
import { isLocationStale, minutesSinceUpdate, isNewerBroadcast } from '../utils/trackingStatus';
import { formatClockTime, formatRouteStartClock } from '../utils/countdown';
import { routeTimeZone } from '../utils/timeZone';
import { formatDistance } from '../utils/mapbox';
import { calculateDistance } from '../utils/navigation';
import { storageAdapter } from '../storage';
import 'mapbox-gl/dist/mapbox-gl.css';

/** Narrow screens, where the open sheet would cover most of the map. */
function isPhoneViewport(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 640px)').matches;
}

/**
 * Desktop: the details sit in a column on the right of the map, as on the
 * organiser's route page (RouteDetail, also 900px). Short screens (a sideways
 * phone, 500px tall or less) keep the bottom sheet and its landscape rules.
 */
const TRACKER_SIDE_PANEL_QUERY = '(min-width: 900px) and (min-height: 501px)';

export interface TrackingViewProps {
  routeId: string;
  /** Simulated demo run: baked-in route + scripted Santa, no backend. */
  demo?: boolean;
  /** The organiser's own route, shown as the public page before it is published. */
  previewRoute?: Route;
}

export function TrackingView({ routeId, demo = false, previewRoute }: TrackingViewProps) {
  // Preview shows the organiser's own route before it is published. It has no
  // live feed, so the live features are off, as in demo mode, but nothing is simulated.
  const preview = !!previewRoute;
  const offline = demo || preview;
  const { route, setRoute, loading, error } = useRouteData(routeId, demo, previewRoute);
  const [currentLocation, setCurrentLocation] = useState<LocationBroadcast | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  // Highest waypoint index Santa has passed, from live broadcasts — lets the
  // progress bar and markers update in real time without refetching the route.
  const [liveWaypointIndex, setLiveWaypointIndex] = useState(0);
  // Track which routeId the countdown has completed for, so the "It's time!"
  // message naturally resets when navigating to a different route — no effect needed.
  const [completedForRouteId, setCompletedForRouteId] = useState<string | null>(null);
  const countdownComplete = completedForRouteId === routeId;
  // Bottom info sheet. On phones it starts collapsed so the map and Santa's
  // status (always shown above the fold) come first; the stop list is a tap
  // away. Larger screens have room to start with it open.
  const [panelOpen, setPanelOpen] = useState(() => !isPhoneViewport());
  const wideViewport = useMediaQuery(TRACKER_SIDE_PANEL_QUERY);
  // Shown when the truck has rerouted for an unplanned reason; cleared by the viewer.
  const [rerouteNotice, setRerouteNotice] = useState<string | null>(null);
  const displayGeometry = route?.geometry;
  // The start time is the brigade's wall-clock time in the route's own zone.
  const runTimeZone = routeTimeZone(route);

  // The tracker is night-first: dark tokens while it's open, the viewer's own
  // theme restored on the way out.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    root.dataset.theme = 'dark';
    return () => {
      if (previous === undefined) delete root.dataset.theme;
      else root.dataset.theme = previous;
    };
  }, []);

  // When the last live broadcast arrived — drives the "Santa's signal may be
  // patchy" staleness chip. Re-checked on a timer, not just on new broadcasts,
  // since staleness is defined by time passing with nothing new arriving.
  const [lastLocationUpdateAt, setLastLocationUpdateAt] = useState<number | null>(null);
  // The newest truck fix accepted so far, used to drop replayed or older messages.
  const lastFixAtRef = useRef<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const {
    mapContainerRef,
    mapRef,
    santaMarkerRef,
    waypointMarkerElsRef,
    lastLocationRef,
    mapLoaded,
    isFollowing,
    setIsFollowing,
    isFollowingRef,
  } = useMapView(route);

  useBasemapLightPreset({ mapRef, mapLoaded, nowTick, runTimeZone });

  // Desktop shows the details beside the map, always open. Not in archive
  // mode, where the header and sheet are hidden and the map fills the screen.
  const sideLayout = wideViewport && !!route && route.status !== 'completed';

  // Switching between the side column and the bottom sheet (a window resized
  // across the breakpoint) changes the map's width: size the canvas to it and,
  // unless the viewer has taken the map, frame the route in the new space.
  const lastSideLayoutRef = useRef(sideLayout);
  useEffect(() => {
    const map = mapRef.current;
    if (lastSideLayoutRef.current === sideLayout || !map || !mapLoaded) return;
    lastSideLayoutRef.current = sideLayout;
    map.resize();
    if (isFollowingRef.current && route) frameRoute(map, route, lastLocationRef.current);
  }, [sideLayout, mapRef, mapLoaded, isFollowingRef, lastLocationRef, route]);

  // Tapping the map collapses the open sheet, so the map comes back into view.
  // Mapbox's own click event ignores drags, so panning leaves the sheet alone.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const collapse = () => setPanelOpen(false);
    map.on('click', collapse);
    return () => {
      map.off('click', collapse);
    };
  }, [mapRef, mapLoaded]);

  // Signal's gone quiet: Santa was broadcasting but nothing's arrived for a
  // while. Computed here (ahead of this component's early returns) so it can
  // drive both the marker-dimming effect below and the status chip in the
  // final render. Only meaningful once we've heard from him at least once,
  // and not once the run has actually finished.
  const isSignalStale =
    !offline &&
    route?.status !== 'completed' &&
    !!currentLocation &&
    isLocationStale(lastLocationUpdateAt, nowTick);
  const staleMinutes = lastLocationUpdateAt ? minutesSinceUpdate(lastLocationUpdateAt, nowTick) : 0;

  const [showThankYou, setShowThankYou] = useState(true);

  const {
    viewerPin,
    pinBusy,
    pinError,
    shareWaiting,
    setShareWaiting,
    viewerPinId,
    setMySpot,
    clearMySpot,
    mySpotEta,
  } = useViewerPin({ mapRef, currentLocation, displayGeometry });

  const { pushPublicKey, pushEnv, notifyState, notifyError, handleNotifyMe } = usePushNotifications(routeId);

  useRouteOverlays({
    mapRef,
    mapLoaded,
    route,
    displayGeometry,
    isSignalStale,
    liveWaypointIndex,
    santaMarkerRef,
    waypointMarkerElsRef,
    lastLocationRef,
  });

  // Handle location updates
  const handleLocationUpdate = (location: LocationBroadcast) => {
    // Final message of a run: flip to the thank-you state live. Waypoints are
    // marked done so the summary reflects a finished run.
    if (location.status === 'completed') {
      setRoute(prev => (prev && prev.status !== 'completed'
        ? {
            ...prev,
            status: 'completed',
            completedAt: new Date().toISOString(),
            waypoints: prev.waypoints.map(w => ({ ...w, isCompleted: true })),
          }
        : prev));
      return;
    }

    // Freshness is the truck's own fix time, not when this message arrived:
    // a replayed or late-joiner position must not look live. Older or
    // duplicate fixes are dropped so Santa never jumps backwards.
    if (!isNewerBroadcast(lastFixAtRef.current, location.timestamp)) return;
    lastFixAtRef.current = location.timestamp;
    setCurrentLocation(location);
    // A device clock running ahead must not make a position look fresher than now.
    setLastLocationUpdateAt(Math.min(location.timestamp, Date.now()));
    if (typeof location.currentWaypointIndex === 'number') {
      // Never go backwards — guards against out-of-order messages. (The
      // looping demo simulator is the one exception: it explicitly resets
      // liveWaypointIndex to 0 via onLapRestart before this fires again.)
      setLiveWaypointIndex(prev => Math.max(prev, location.currentWaypointIndex!));
    }

    if (!mapRef.current) return;

    // In archive mode (completed route) do not auto-pan the map
    if (route?.status === 'completed') return;

    lastLocationRef.current = location.location;

    // Update or create Santa marker with bouncing animation
    if (santaMarkerRef.current) {
      santaMarkerRef.current.setLngLat(location.location);
    } else {
      // Mapbox positions the marker by writing an inline `transform` onto the
      // element it's given. The bob animation also animates `transform`, and a
      // running CSS animation overrides inline styles — so putting the animation
      // class on the marker root pins Santa to the map's top-left corner. Keep
      // the animation on an inner element instead.
      const el = document.createElement('div');
      const inner = document.createElement('div');
      inner.className = 'santa-marker-icon'; // CSS bob animation
      inner.style.fontSize = '56px';
      inner.style.lineHeight = '1';
      inner.style.cursor = 'pointer';
      inner.textContent = '🎅';
      el.appendChild(inner);

      const marker = new mapboxgl.Marker(el)
        .setLngLat(location.location)
        .addTo(mapRef.current);

      santaMarkerRef.current = marker;

      // First sighting: frame the whole route with Santa on it, so families
      // see both where he is and where he is heading.
      if (isFollowingRef.current && route) {
        frameRoute(mapRef.current, route, location.location, 1000);
      }
      return;
    }

    // Follow Santa with a smooth pan, keeping the viewer's zoom — unless the
    // viewer took control of the map.
    if (isFollowingRef.current) {
      mapRef.current.easeTo({
        center: location.location,
        duration: 1500,
      });
    }
  };

  // The truck has rerouted: re-read the stored route, which holds the new path.
  const handleRouteUpdate = (update: RouteUpdateMessage) => {
    setRerouteNotice(
      update.nextStop
        ? `Santa has rerouted for an unplanned reason and is heading to ${update.nextStop}. The new route is shown solid; the original is shown faint.`
        : 'Santa has rerouted for an unplanned reason. The new route is shown solid; the original is shown faint.',
    );
    storageAdapter.getPublicRoute(routeId).then(r => {
      if (r) setRoute(r);
    }).catch(() => {
      // Keep the current line if the refresh fails; the next update retries.
    });
  };

  // Connect to Web PubSub for real-time updates (skipped in demo mode — the
  // simulator below produces the same messages locally).
  const webPubSub = useWebPubSub({
    routeId,
    role: 'viewer',
    onLocationUpdate: handleLocationUpdate,
    onRouteUpdate: handleRouteUpdate,
    enabled: !offline,
  });
  const { error: connectionError, viewerCount, runStatus, runStatusMessage, viewerPins } = webPubSub;

  // "Families waiting here": the same numbered elf markers the driver sees,
  // snapped onto the route. Counts only, from k-anonymous cells.
  const waitingCells = viewerPins?.cells;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    addOrUpdateWaitingSpots(map, waitingCells ?? [], waitingSpotRouteLine(displayGeometry, route?.waypoints));
  }, [mapRef, mapLoaded, waitingCells, displayGeometry, route?.waypoints]);
  const isReconnecting = useIsReconnecting(webPubSub, offline);

  useDemoSimulator({
    demo,
    displayGeometry,
    mapLoaded,
    onLocationUpdate: handleLocationUpdate,
    onLapRestart: () => setLiveWaypointIndex(0),
  });

  // Presentation state for demo mode: the "viewers" are made up.
  const effectiveViewerCount = demo ? 12 : preview ? 0 : viewerCount;

  // Reverse-geocode Santa's current position to get street name / suburb
  const { street, suburb } = useReverseGeocode(currentLocation?.location ?? null);

  const runEnded =
    route?.status === 'completed' || runStatus === 'completed' || runStatus === 'aborted';
  const pinSharingOffered = useViewerPinSharing({ demo: offline, routeId, viewerPin, shareWaiting, runEnded, viewerPinId });

  const minutesRunLate = useRunLateStatus({ demo: offline, route, currentLocation, countdownComplete, runTimeZone });

  useRouteStatusPolling({ routeId, demo: offline, countdownComplete, currentLocation, route, setRoute });

  const resumeFollowing = useCallback(() => {
    isFollowingRef.current = true;
    setIsFollowing(true);
    if (mapRef.current && lastLocationRef.current) {
      mapRef.current.easeTo({
        center: lastLocationRef.current,
        zoom: Math.max(mapRef.current.getZoom(), 14),
        duration: 800,
      });
    }
  }, [isFollowingRef, lastLocationRef, mapRef, setIsFollowing]);

  // Loading state
  if (loading) {
    return <TrackingLoadingScreen />;
  }

  // Error state
  if (error) {
    return <TrackingNotFoundScreen />;
  }

  if (!route) {
    return null;
  }

  // Calculate progress — blend stored completion flags with live broadcasts so
  // the bar moves in real time as Santa passes each stop.
  const completedWaypoints = route.waypoints.filter(
    (w, index) => w.isCompleted || index < liveWaypointIndex
  ).length;
  const totalWaypoints = route.waypoints.length;
  const progressPercent = totalWaypoints > 0 ? (completedWaypoints / totalWaypoints) * 100 : 0;

  // The next stop Santa has not reached yet, for the status line and the stops row.
  const nextStopIndex = route.waypoints.findIndex((w, index) => !w.isCompleted && index >= liveWaypointIndex);
  const nextStop = nextStopIndex >= 0 ? route.waypoints[nextStopIndex] : null;
  const distanceToNext = currentLocation && nextStop
    ? formatDistance(calculateDistance(currentLocation.location, nextStop.coordinates))
    : null;

  // The one status line: every state (waiting, due, late, live, paused,
  // patchy signal) in the same place.
  const statusLine = describeStatusLine({
    routeStatus: route.status,
    runStatus,
    runStatusMessage,
    hasLocation: !!currentLocation,
    street,
    suburb,
    distanceToNext,
    nextStopEta: currentLocation?.nextWaypointEta ?? null,
    completedStops: completedWaypoints,
    totalStops: totalWaypoints,
    countdownComplete,
    minutesRunLate,
    startClock: formatRouteStartClock(route.date, route.startTime, runTimeZone),
    isSignalStale,
    staleMinutes,
    isReconnecting,
    viewerCount: effectiveViewerCount,
  });

  // Stops row: the first stop before the run, the next stop during it.
  const stopLabel = (index: number) => {
    const stop = route.waypoints[index];
    const time = stop.estimatedArrival ? formatClockTime(stop.estimatedArrival) : null;
    return [stop.name || `Stop ${index + 1}`, time ? estimatedLabel(time, true) : null].filter(Boolean).join(', ');
  };
  const stopsSummary = panelOpen || sideLayout ? (
    <>Stops <span style={{ color: 'var(--text-secondary, var(--neutral-700))' }}>· estimated times, on your clock</span></>
  ) : nextStop ? (
    <>
      {currentLocation || completedWaypoints > 0 ? 'Next stop' : 'First stop'}{' '}
      <span style={{ color: 'var(--text-secondary, var(--neutral-700))' }}>· {stopLabel(nextStopIndex)}</span>
    </>
  ) : (
    <>{totalWaypoints} {totalWaypoints === 1 ? 'stop' : 'stops'}</>
  );

  // SEO meta tags for social sharing
  const seoTitle = `Track Santa - ${route.name}`;
  const seoDescription = `🎅 Track Santa in real-time for ${route.name}! See Santa's location live as your local crew brings Christmas joy on ${route.date}.`;
  const seoUrl = route.shareableLink || `${window.location.origin}/track/${route.id}`;
  // Dynamic OG image generated server-side with route map, brigade name, and festive branding.
  // window.location.origin automatically resolves to the correct host (localhost, staging, or
  // production) so the og:image URL is always environment-agnostic without extra configuration.
  const ogImageUrl = `${window.location.origin}/api/og-image?routeId=${encodeURIComponent(route.id)}&brigadeId=${encodeURIComponent(route.brigadeId)}`;

  return (
    <>
      <SEO
        title={seoTitle}
        description={seoDescription}
        image={ogImageUrl}
        url={seoUrl}
        type="website"
        twitterCard="summary_large_image"
      />
      {/* Scoped pulse for the Santa marker while its signal is stale — kept
          local rather than added to index.css since it's only used here. */}
      <style>{`
        @keyframes santa-stale-pulse {
          0%, 100% { opacity: 0.5; }
          50% { opacity: 0.85; }
        }
      `}</style>
      <div
        className={sideLayout ? 'full-viewport tracker-layout--side' : 'full-viewport'}
        style={{ position: 'relative', width: '100%' }}
      >
      {/* Map Container. On desktop it ends at the side column; the same
          element either way, so the map is never recreated on resize. */}
      <div
        ref={mapContainerRef}
        style={sideLayout
          ? { position: 'absolute', top: 0, left: 0, bottom: 0, right: 'var(--route-side-panel-width, 380px)' }
          : { width: '100%', height: '100%' }}
      />

      {/* Post-event Thank You Overlay (archive mode) — closable so the frozen
          map is reachable, reopenable from a small floating button. */}
      {route.status === 'completed' && showThankYou && (
        <ThankYouOverlay route={route} onClose={() => setShowThankYou(false)} />
      )}
      {route.status === 'completed' && !showThankYou && (
        <button
          type="button"
          onClick={() => setShowThankYou(true)}
          style={{
            position: 'absolute',
            bottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1000,
            minHeight: '44px',
            padding: '0.6rem 1.25rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            background: 'var(--santa-red)',
            color: 'white',
            border: 'none',
            borderRadius: '999px',
            fontWeight: 700,
            fontSize: '0.9rem',
            fontFamily: 'var(--font-body)',
            cursor: 'pointer',
            boxShadow: '0 4px 14px rgba(214,40,40,0.35)',
          }}
        >
          🎁 View run summary
        </button>
      )}

      {/* Emergency stop: the status line in the sheet says so ("Run stopped ·
          Santa's been called away"), once, and announces it assertively. */}

      {/* Unplanned reroute: say so, and say where Santa is heading. Dismissable. */}
      {rerouteNotice && (
        <TrackingRerouteNotice message={rerouteNotice} onDismiss={() => setRerouteNotice(null)} />
      )}

      {/* Header and bottom sheet (side column on desktop) — hidden in archive mode */}
      {route.status !== 'completed' && (
        <>
          <TrackingHeader route={route} demo={demo} runTimeZone={runTimeZone} />

          <TrackingSheet
            layout={sideLayout ? 'side' : 'sheet'}
            open={panelOpen}
            onToggle={() => setPanelOpen((open) => !open)}
            status={
              <TrackingStatusLine
                status={statusLine}
                startDate={route.date}
                startTime={route.startTime}
                timeZone={runTimeZone}
                onCountdownComplete={() => setCompletedForRouteId(routeId)}
              />
            }
            stopsSummary={stopsSummary}
            floating={!isFollowing && currentLocation ? (
              <button
                type="button"
                onClick={resumeFollowing}
                style={{
                  minHeight: '44px',
                  padding: '0 1rem',
                  background: 'var(--surface-raised)',
                  color: 'var(--santa-red-text, var(--santa-red))',
                  border: '2px solid var(--santa-red)',
                  borderRadius: '999px',
                  fontWeight: 700,
                  fontSize: '0.875rem',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)',
                  fontFamily: 'var(--font-body)',
                  whiteSpace: 'nowrap',
                }}
              >
                🎅 Follow Santa
              </button>
            ) : null}
            actions={
              <>
                <TrackingSpotAction
                  viewerPin={viewerPin}
                  mySpotEta={mySpotEta}
                  isSignalStale={isSignalStale}
                  staleMinutes={staleMinutes}
                  pinBusy={pinBusy}
                  setMySpot={setMySpot}
                  clearMySpot={clearMySpot}
                />
                <TrackingShareButton route={route} onFallback={() => setShowShareModal(true)} />
              </>
            }
            afterActions={pinError ? (
              <p role="alert" style={{ margin: '0.4rem 0 0', fontSize: '0.8rem', color: 'var(--santa-red-text, var(--fire-red))', fontWeight: 600 }}>
                {pinError}
              </p>
            ) : null}
          >
            <div
              role="progressbar"
              aria-label="Stops passed"
              aria-valuemin={0}
              aria-valuemax={totalWaypoints}
              aria-valuenow={completedWaypoints}
              style={{
                width: '100%',
                height: '6px',
                margin: '0.75rem 0 0.25rem',
                backgroundColor: 'var(--border-color, var(--neutral-200))',
                borderRadius: '3px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${progressPercent}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, var(--christmas-green) 0%, var(--eucalyptus-green) 100%)',
                  transition: 'width 0.5s ease',
                }}
              />
            </div>

            {route.waypoints.length > 0 && (
              <ol aria-label="Planned stops" style={{ listStyle: 'none', margin: '0.25rem 0 0', padding: 0 }}>
                {route.waypoints.map((waypoint, index) => {
                  const done = waypoint.isCompleted || index < liveWaypointIndex;
                  // Viewers see stop times on their own device clock.
                  const plannedTime = waypoint.estimatedArrival ? formatClockTime(waypoint.estimatedArrival) : null;
                  return (
                    <li
                      key={waypoint.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.75rem',
                        minHeight: '44px',
                        fontSize: '0.875rem',
                        borderBottom: '1px solid var(--border-color, rgba(0,0,0,0.08))',
                        color: done ? 'var(--neutral-600)' : 'var(--ink)',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          flexShrink: 0,
                          display: 'grid',
                          placeItems: 'center',
                          fontSize: '0.75rem',
                          fontWeight: 800,
                          background: done ? 'var(--christmas-green)' : 'var(--summer-gold)',
                          color: 'var(--summer-gold-ink)',
                        }}
                      >
                        {index + 1}
                      </span>
                      <span style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere', textDecoration: done ? 'line-through' : 'none' }}>
                        {waypoint.name || `Stop ${index + 1}`}
                        {done && <span className="sr-only"> (passed)</span>}
                      </span>
                      {plannedTime && (
                        <span style={{ flexShrink: 0, paddingRight: '0.25rem', whiteSpace: 'nowrap', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary, var(--neutral-700))' }}>
                          {estimatedLabel(plannedTime)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}

            <TrackingSpotSharing
              viewerPin={viewerPin}
              pinSharingOffered={pinSharingOffered}
              demo={demo}
              shareWaiting={shareWaiting}
              setShareWaiting={setShareWaiting}
            />

            {preview && (
              <div
                role="status"
                style={{
                  marginTop: '0.75rem',
                  padding: '0.75rem 1rem',
                  backgroundColor: 'rgba(255, 230, 0, 0.15)',
                  borderRadius: 'var(--border-radius-xs)',
                  borderLeft: '4px solid var(--summer-gold)',
                  fontSize: '0.875rem',
                  color: 'var(--neutral-900)',
                }}
              >
                <strong>Preview only.</strong> This is how the public page will look once
                the run is published. Nobody else can see it yet, and live tracking starts
                when you go live.
              </div>
            )}

            {/* Demo mode: label the simulation and convert interested crews */}
            {demo && (
              <div
                style={{
                  marginTop: '0.75rem',
                  padding: '0.75rem 1rem',
                  backgroundColor: 'rgba(255, 230, 0, 0.15)',
                  borderRadius: 'var(--border-radius-xs)',
                  borderLeft: '4px solid var(--summer-gold)',
                  fontSize: '0.875rem',
                  color: 'var(--neutral-900)',
                }}
              >
                <strong>This is a simulated demo run.</strong> Everything works exactly
                like this on the night — your community follows the real truck live.{' '}
                <Link to="/" style={{ color: 'var(--santa-red-text, var(--fire-red))', fontWeight: 700 }}>
                  Set it up for your town →
                </Link>
              </div>
            )}

            <TrackingNotifyCard
              demo={demo}
              currentLocation={currentLocation}
              pushPublicKey={pushPublicKey}
              pushEnv={pushEnv}
              notifyState={notifyState}
              notifyError={notifyError}
              onNotifyMe={handleNotifyMe}
            />

            {connectionError && (
              <div style={{
                marginTop: '1rem',
                padding: '0.75rem',
                backgroundColor: 'rgba(211, 47, 47, 0.1)',
                borderRadius: 'var(--border-radius-xs)',
                borderLeft: '4px solid var(--fire-red)',
              }}>
                <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--santa-red-text, var(--fire-red))', fontWeight: 600 }}>
                  ⚠️ {connectionError}
                </p>
              </div>
            )}

            {/* Legal links live inside the sheet so they never overlap the map */}
            <nav
              aria-label="Legal"
              style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', marginTop: '0.5rem', fontSize: '0.75rem' }}
            >
              <TrackingLegalLinks color="var(--neutral-600)" />
            </nav>
          </TrackingSheet>
        </>
      )}

      {/* Legal links — floating overlay only in archive mode; during a live
          run they live inside the bottom sheet instead. */}
      {route.status === 'completed' && (
        <nav
          aria-label="Legal"
          style={{
            position: 'absolute',
            bottom: '0.4rem',
            right: '0.6rem',
            zIndex: 1000,
            display: 'flex',
            gap: '0.25rem',
            fontSize: '0.7rem',
            background: 'color-mix(in srgb, var(--surface-raised) 75%, transparent)',
            padding: '0 0.25rem',
            borderRadius: '6px',
            backdropFilter: 'blur(4px)',
          }}
        >
          <TrackingLegalLinks color="var(--text-secondary, var(--neutral-700))" />
        </nav>
      )}

      {/* Share Modal */}
      {showShareModal && route && (
        <ShareModal
          route={route}
          isOpen={true}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </div>
    </>
  );
}
