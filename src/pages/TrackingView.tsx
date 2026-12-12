/**
 * TrackingView page
 * Public real-time Santa tracking interface
 * No authentication required - accessible via shareable link
 */

import { useEffect, useState, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useWebPubSub, useReverseGeocode } from '../hooks';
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
import {
  TrackingLoadingScreen,
  TrackingNotFoundScreen,
  TrackingAbortedAlert,
  TrackingRerouteNotice,
  TrackingStatusChips,
  TrackingHeader,
  TrackingSantaStatus,
  TrackingNotifyCard,
  TrackingSpotCard,
} from './tracking';
import mapboxgl from 'mapbox-gl';
import type { LocationBroadcast, Route } from '../types';
import type { RouteUpdateMessage } from '../types';
import { isLocationStale, minutesSinceUpdate, isNewerBroadcast } from '../utils/trackingStatus';
import { DEFAULT_ROUTE_TIME_ZONE, formatClockTime } from '../utils/countdown';
import { storageAdapter } from '../storage';
import 'mapbox-gl/dist/mapbox-gl.css';

/** Narrow screens, where the open sheet would cover most of the map. */
function isPhoneViewport(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 640px)').matches;
}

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
  // Shown when the truck has rerouted for an unplanned reason; cleared by the viewer.
  const [rerouteNotice, setRerouteNotice] = useState<string | null>(null);
  const displayGeometry = route?.geometry;
  // The start time is the brigade's wall-clock time in the route's own zone.
  const runTimeZone = route?.timeZone ?? DEFAULT_ROUTE_TIME_ZONE;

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
  const { isConnected, isConnecting, error: connectionError, viewerCount, runStatus, runStatusMessage } = webPubSub;
  const isReconnecting = useIsReconnecting(webPubSub, offline);

  useDemoSimulator({
    demo,
    displayGeometry,
    mapLoaded,
    onLocationUpdate: handleLocationUpdate,
    onLapRestart: () => setLiveWaypointIndex(0),
  });

  // Presentation state for demo mode: the "connection" is the local simulator.
  const effectiveConnected = demo ? true : preview ? false : isConnected;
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
      <div className="full-viewport" style={{ position: 'relative', width: '100%' }}>
      {/* Map Container */}
      <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />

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

      {/* Emergency stop — the truck was called away mid-run. Shown live over the
          map so families aren't left watching a frozen Santa. */}
      {runStatus === 'aborted' && route.status !== 'completed' && (
        <TrackingAbortedAlert message={runStatusMessage} />
      )}

      {/* Unplanned reroute: say so, and say where Santa is heading. Dismissable. */}
      {rerouteNotice && (
        <TrackingRerouteNotice message={rerouteNotice} onDismiss={() => setRerouteNotice(null)} />
      )}

      {/* Status chip stack — paused / reconnecting / stale-signal. Stacked in one
          column below the header so they never overlap each other or the map's
          other floating controls. */}
      {route.status !== 'completed' && (runStatus === 'paused' || isReconnecting || isSignalStale) && (
        <TrackingStatusChips
          runStatus={runStatus}
          runStatusMessage={runStatusMessage}
          isReconnecting={isReconnecting}
          isSignalStale={isSignalStale}
          staleMinutes={staleMinutes}
        />
      )}

      {/* Santa Tracker Header and Progress Panel — hidden in archive mode */}
      {route.status !== 'completed' && (
        <>
          <TrackingHeader
            route={route}
            demo={demo}
            effectiveViewerCount={effectiveViewerCount}
            effectiveConnected={effectiveConnected}
            isConnecting={isConnecting}
            runTimeZone={runTimeZone}
            onShare={() => setShowShareModal(true)}
          />

          {/* Bottom Sheet — iOS-style collapsible info panel. Capped to ~a
              third of the viewport so the map (the star of the show) stays
              visible; the header row is always tappable to collapse/expand. */}
          <div
            style={{
              position: 'absolute',
              bottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))',
              left: '0.75rem',
              right: '0.75rem',
              maxWidth: '600px',
              margin: '0 auto',
              zIndex: 1000,
            }}
          >
            {/* Re-centre on Santa — floats just above the sheet, wherever its top is */}
            {!isFollowing && currentLocation && (
              <button
                onClick={resumeFollowing}
                style={{
                  position: 'absolute',
                  bottom: 'calc(100% + 0.75rem)',
                  right: 0,
                  padding: '0.625rem 1rem',
                  background: 'var(--surface-raised)',
                  color: 'var(--santa-red-text, var(--santa-red))',
                  border: '2px solid var(--santa-red)',
                  borderRadius: '999px',
                  fontWeight: 700,
                  fontSize: '0.875rem',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)',
                  fontFamily: 'var(--font-body)',
                }}
              >
                🎅 Follow Santa
              </button>
            )}

            <section
              className="status-card"
              aria-label="Santa run status"
              style={{
                background: 'color-mix(in srgb, var(--surface-raised) 92%, transparent)',
                backdropFilter: 'blur(12px)',
                WebkitBackdropFilter: 'blur(12px)',
                borderRadius: 'var(--border-radius)',
                border: '1px solid rgba(0, 0, 0, 0.06)',
                borderTop: '3px solid var(--summer-gold)',
                boxShadow: '0 10px 30px rgba(0,0,0,0.15)',
                fontFamily: 'var(--font-body)',
                overflow: 'hidden',
              }}
            >
              {/* Always-visible header row: grabber, title, progress, chevron */}
              <button
                type="button"
                className="btn-plain"
                onClick={() => setPanelOpen((open) => !open)}
                aria-expanded={panelOpen}
                aria-controls="tracking-sheet-content"
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  padding: '0.75rem 1.25rem',
                  cursor: 'pointer',
                }}
              >
                <h2 style={{
                  fontFamily: 'var(--font-heading)',
                  fontWeight: 'bold',
                  color: 'var(--santa-red-text, var(--santa-red))',
                  margin: 0,
                  fontSize: '1.05rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}>
                  {route.status === 'active' ? '🎅 Santa is out' : '🎁 Santa’s route'}
                </h2>
                <span style={{
                  color: 'var(--text-secondary, var(--neutral-700))',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  marginLeft: 'auto',
                  textAlign: 'right',
                }}>
                  {route.status === 'active'
                    ? `${completedWaypoints} / ${totalWaypoints} stops done`
                    : `${totalWaypoints} stops`}
                  <span style={{ display: 'block', fontSize: '0.75rem', fontWeight: 500 }}>
                    {panelOpen ? 'Hide stops' : 'Show stops'}
                  </span>
                </span>
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                  style={{
                    flexShrink: 0,
                    transform: panelOpen ? 'rotate(0deg)' : 'rotate(180deg)',
                    transition: 'transform 0.3s ease',
                    color: 'var(--neutral-600)',
                  }}
                >
                  <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {/* Above the fold, always: where Santa is (or the countdown) and
                  when he reaches the viewer's spot. The stop list sits behind
                  the toggle above. */}
              <div
                style={{
                  padding: '0 1.25rem 0.9rem',
                  maxHeight: '45vh',
                  overflowY: 'auto',
                }}
              >
                <TrackingSantaStatus
                  route={route}
                  currentLocation={currentLocation}
                  street={street}
                  suburb={suburb}
                  countdownComplete={countdownComplete}
                  minutesRunLate={minutesRunLate}
                  runTimeZone={runTimeZone}
                  onCountdownComplete={() => setCompletedForRouteId(routeId)}
                  onShare={() => setShowShareModal(true)}
                />

                <TrackingSpotCard
                  viewerPin={viewerPin}
                  mySpotEta={mySpotEta}
                  isSignalStale={isSignalStale}
                  staleMinutes={staleMinutes}
                  pinSharingOffered={pinSharingOffered}
                  demo={demo}
                  shareWaiting={shareWaiting}
                  setShareWaiting={setShareWaiting}
                  pinBusy={pinBusy}
                  pinError={pinError}
                  setMySpot={setMySpot}
                  clearMySpot={clearMySpot}
                />
              </div>

              {/* Collapsible content — animates via the grid 0fr/1fr trick */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateRows: panelOpen ? '1fr' : '0fr',
                  transition: 'grid-template-rows 0.35s cubic-bezier(0.4, 0, 0.2, 1)',
                }}
              >
                <div id="tracking-sheet-content" inert={!panelOpen} style={{ overflow: 'hidden', minHeight: 0 }}>
                  <div
                    style={{
                      padding: '0 1.25rem 1.25rem',
                      maxHeight: 'calc(33vh - 48px)',
                      overflowY: 'auto',
                    }}
                  >
            <div style={{ marginBottom: '0.9rem' }}>
              <div
                style={{
                  width: '100%',
                  height: '10px',
                  backgroundColor: 'var(--border-color, var(--neutral-200))',
                  borderRadius: 'var(--border-radius-xs)',
                  overflow: 'hidden',
                  boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.1)',
                }}
              >
                <div
                  style={{
                    width: `${progressPercent}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, var(--christmas-green) 0%, var(--eucalyptus-green) 100%)',
                    transition: 'width 0.5s ease',
                    borderRadius: 'var(--border-radius-xs)',
                    boxShadow: '0 0 10px rgba(67, 160, 71, 0.4)',
                  }}
                />
              </div>
            </div>

            {route.waypoints.length > 0 && (
              <ol
                aria-label="Planned stops"
                style={{ listStyle: 'none', margin: '0 0 0.9rem', padding: 0, display: 'grid', gap: '0.35rem' }}
              >
                {route.waypoints.map((waypoint, index) => {
                  const done = waypoint.isCompleted || index < liveWaypointIndex;
                  // Viewers see stop times on their own device clock.
                  const plannedTime = waypoint.estimatedArrival ? formatClockTime(waypoint.estimatedArrival) : null;
                  return (
                    <li
                      key={waypoint.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        fontSize: '0.875rem',
                        color: done ? 'var(--neutral-600)' : 'var(--ink)',
                        textDecoration: done ? 'line-through' : 'none',
                      }}
                    >
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        {waypoint.name || `Stop ${index + 1}`}
                        {done && <span className="sr-only"> (passed)</span>}
                      </span>
                      {plannedTime && (
                        <span style={{ fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {plannedTime}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}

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
              style={{
                display: 'flex',
                justifyContent: 'center',
                gap: '1rem',
                marginTop: '0.75rem',
                fontSize: '0.7rem',
              }}
            >
              <Link to="/privacy" style={{ color: 'var(--neutral-600)', textDecoration: 'none', fontWeight: 500 }}>Privacy</Link>
              <Link to="/terms" style={{ color: 'var(--neutral-600)', textDecoration: 'none', fontWeight: 500 }}>Terms</Link>
            </nav>
                  </div>
                </div>
              </div>
            </section>
          </div>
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
            gap: '0.75rem',
            fontSize: '0.7rem',
            background: 'color-mix(in srgb, var(--surface-raised) 75%, transparent)',
            padding: '0.2rem 0.5rem',
            borderRadius: '6px',
            backdropFilter: 'blur(4px)',
          }}
        >
          <Link to="/privacy" style={{ color: 'var(--text-secondary, var(--neutral-700))', textDecoration: 'none' }}>Privacy</Link>
          <Link to="/terms" style={{ color: 'var(--text-secondary, var(--neutral-700))', textDecoration: 'none' }}>Terms</Link>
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
