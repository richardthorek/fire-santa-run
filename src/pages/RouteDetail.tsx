import { useState, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import { Archive, ArrowLeft, Flag, Info, Megaphone, Navigation, Play, RotateCcw } from 'lucide-react';
import { useRoutes } from '../hooks';
import { useWaitingSpotCells } from '../hooks/useWaitingSpotCells';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useDialog } from '../components/ui/dialogContext';
import { Button } from '../components/ui/Button';
import { useTileCache } from '../hooks/useTileCache';
import { useAuth } from '../context';
import {
  MapView,
  RouteStatusBadge,
  ShareModal,
  RoutePreviewModal,
  SEO,
  LoadingSkeleton,
  ExportMenu,
  PrintMenu,
  RouteComments
} from '../components';
import { OverflowMenu } from '../components/route/OverflowMenu';
import { StopList } from '../components/route/StopList';
import '../components/route/routeDetail.css';
import type { Route } from '../types';
import type { Brigade } from '../storage/types';
import { storageAdapter } from '../storage';
import { formatDistance, formatDuration } from '../utils/mapbox';
import { duplicateRoute, canEditRoute, routeEditNeedsPublicWarning, DEFAULT_NAVIGATION_SETTINGS } from '../utils/routeHelpers';
import { computeRouteLegs, computeArrivalTimes, computeTurnArrows, dropArrowsNearStops } from '../utils/routeLegs';
import {
  nextStopIndex,
  overflowActionsFor,
  primaryActionFor,
  resolveSheetDrag,
  type OverflowActionId,
  type PrimaryActionId,
} from '../utils/routeDetailActions';
import { zonedDateTimeToEpoch } from '../utils/countdown';
import { routeTimeZone as resolveRouteTimeZone } from '../utils/timeZone';
import { primeGeolocationPermission } from '../utils/primeGeolocation';
import { predictRouteDuration, CONFIDENCE_LABELS } from '../utils/etaPrediction';
import { format } from 'date-fns';
import { COLORS } from '../utils/constants';

export interface RouteDetailProps {
  routeId: string;
}

type PanelTab = 'stops' | 'details';

const PRIMARY_ICONS: Record<PrimaryActionId, typeof Play> = {
  publish: Megaphone,
  start: Play,
  resume: Navigation,
  archive: Archive,
  restore: RotateCcw,
};

/** `YYYY-MM-DD` as a local date (not UTC midnight, which can show the day before). */
function parseLocalDate(date: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Organiser's route detail page.
 *
 * Phone (< 900px): a one-row header, the map, and a bottom sheet. The sheet
 * peeks with the next stop, the route totals, the one primary action and a
 * "More" menu; dragging or tapping its handle opens the full stop list.
 * Desktop (>= 900px): the same header, the map, and the sheet's content as a
 * fixed side column. Nothing floats over the map except its own controls.
 */
export function RouteDetail({ routeId }: RouteDetailProps) {
  const navigate = useNavigate();
  const dialog = useDialog();
  const { routes, getRoute, deleteRoute, saveRoute, archiveRoute, restoreRoute } = useRoutes();
  const { user } = useAuth();
  const isDesktop = useMediaQuery('(min-width: 900px)');
  const [route, setRoute] = useState<Route | null>(null);
  const [brigade, setBrigade] = useState<Brigade | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDuplicating, setIsDuplicating] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const { isCached, isCaching, downloaded, total, error: tileError, downloadTiles, clearTileCache } =
    useTileCache(route);

  // Panel state: which tab, and (phone only) whether the sheet is open.
  const [tab, setTab] = useState<PanelTab>('stops');
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const dragStartRef = useRef<number | null>(null);
  const dragHandledRef = useRef(false);
  const peekRef = useRef<HTMLDivElement>(null);
  const [peekHeight, setPeekHeight] = useState(170);
  const [focusRequest, setFocusRequest] = useState<{ index: number; seq: number } | null>(null);

  const canNavigate = !!(route?.geometry && route?.navigationSteps && route.navigationSteps.length > 0);
  // "Families waiting here" markers for signed-in brigade users, while the
  // public page is live. Read-only authenticated feed; the server never sends
  // these to anonymous viewers, and a user without access just sees none.
  const waitingCells = useWaitingSpotCells(
    route?.id,
    !!user && (route?.status === 'published' || route?.status === 'active'),
  );

  // Stops in order, per-leg stats, arrival times and turn arrows, all derived
  // from the saved route.
  const sortedWaypoints = useMemo(
    () => (route ? [...route.waypoints].sort((a, b) => a.order - b.order) : []),
    [route],
  );
  const navSettings = route?.navigationSettings ?? DEFAULT_NAVIGATION_SETTINGS;
  const legs = useMemo(
    () => computeRouteLegs(sortedWaypoints, route?.navigationSteps, navSettings),
    [sortedWaypoints, route?.navigationSteps, navSettings],
  );
  const turnArrows = useMemo(
    () => dropArrowsNearStops(computeTurnArrows(route?.navigationSteps), sortedWaypoints.map((w) => w.coordinates)),
    [route?.navigationSteps, sortedWaypoints],
  );
  const routeTimeZone = resolveRouteTimeZone(route);
  const arrivalTimes = useMemo(() => {
    const hasStart = !!route?.date && /^\d{4}-\d{2}-\d{2}$/.test(route.date) && /^\d{2}:\d{2}$/.test(route.startTime ?? '');
    const startEpoch = hasStart ? zonedDateTimeToEpoch(route!.date, route!.startTime, routeTimeZone) : null;
    return computeArrivalTimes(sortedWaypoints, legs, startEpoch, navSettings.stopDurationMinutes * 60);
  }, [route, sortedWaypoints, legs, routeTimeZone, navSettings.stopDurationMinutes]);
  const arrivalLabels = useMemo(() => arrivalTimes.map((epoch) => {
    if (epoch == null) return '—';
    try {
      return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: routeTimeZone }).format(epoch);
    } catch {
      return format(new Date(epoch), 'h:mm a');
    }
  }), [arrivalTimes, routeTimeZone]);

  // The peeking sheet covers the bottom of the map on phones: keep the
  // route clear of it when fitting, and lift the Mapbox logo above it.
  useEffect(() => {
    const el = peekRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setPeekHeight(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [route]);
  const fitPadding = useMemo(
    () => (isDesktop
      ? { top: 48, bottom: 48, left: 48, right: 64 }
      : { top: 40, bottom: peekHeight + 24, left: 32, right: 56 }),
    [isDesktop, peekHeight],
  );

  useEffect(() => {
    const loadRoute = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const loadedRoute = await getRoute(routeId);
        setRoute(loadedRoute);
        if (loadedRoute?.brigadeId) {
          storageAdapter.getBrigade(loadedRoute.brigadeId).then(setBrigade).catch(() => setBrigade(null));
        }
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Failed to load route');
        setError(error);
        console.error('Error loading route:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadRoute();
  }, [routeId, getRoute]);

  const handleDelete = async () => {
    if (!route) return;

    setIsDeleting(true);
    try {
      await deleteRoute(route.id);
      // Navigate back to dashboard after deletion
      navigate('/dashboard');
    } catch (err) {
      console.error('Failed to delete route:', err);
      await dialog.alert('Failed to delete route. Please try again.');
      setIsDeleting(false);
    }
  };

  const handleDuplicate = async () => {
    if (!route) return;

    setIsDuplicating(true);
    try {
      const copy = duplicateRoute(route);
      await saveRoute(copy);
      navigate(`/routes/${copy.id}`);
    } catch (err) {
      console.error('Failed to duplicate route:', err);
      await dialog.alert('Failed to duplicate route. Please try again.');
      setIsDuplicating(false);
    }
  };

  const handleArchive = async () => {
    if (!route) return;
    setIsArchiving(true);
    try {
      await archiveRoute(route.id);
      navigate('/dashboard');
    } catch (err) {
      console.error('Failed to archive route:', err);
      await dialog.alert('Failed to archive route. Please try again.');
      setIsArchiving(false);
    }
  };

  const handleRestore = async () => {
    if (!route) return;
    setIsRestoring(true);
    try {
      await restoreRoute(route.id);
      // Reload route to reflect updated status
      const updated = await getRoute(routeId);
      setRoute(updated);
    } catch (err) {
      console.error('Failed to restore route:', err);
      await dialog.alert('Failed to restore route. Please try again.');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleEditClick = async () => {
    if (!route) return;
    if (!canEditRoute(route.status)) return;
    if (routeEditNeedsPublicWarning(route.status)) {
      const confirmed = await dialog.confirm({
        title: 'Edit a public run?',
        message: 'This run is public. Changes will show on the tracking page and poster.',
        confirmLabel: 'Continue editing',
      });
      if (!confirmed) return;
    }
    navigate(`/routes/${route.id}/edit`);
  };

  const handleNavigateClick = async () => {
    if (!route || !canNavigate) {
      await dialog.alert('Route must have waypoints and navigation data. Please edit the route to add stops.');
      return;
    }
    if (route.status === 'published') {
      const confirmed = await dialog.confirm({
        title: 'Start this run?',
        message: 'Starting this run will make Santa live for the public. The tracking page will show real-time location.',
        confirmLabel: 'Start run',
      });
      if (!confirmed) return;
      // The confirmed Start run is the one explicit action that makes a run
      // live. The navigator itself no longer changes status.
      await handleStatusChange('active');
    }
    primeGeolocationPermission();
    navigate(`/routes/${route.id}/navigate`);
  };

  const handleStatusChange = async (newStatus: Route['status']) => {
    if (!route) return;

    // Update route status
    const updatedRoute = { ...route, status: newStatus };

    // If publishing, set publishedAt timestamp
    if (newStatus === 'published' && !route.publishedAt) {
      updatedRoute.publishedAt = new Date().toISOString();
    }

    // If activating, set startedAt timestamp
    if (newStatus === 'active' && !route.startedAt) {
      updatedRoute.startedAt = new Date().toISOString();
    }

    // If completing, set completedAt timestamp and record the actual duration
    // so the predictive ETA model (#145) learns from this run
    if (newStatus === 'completed' && !route.completedAt) {
      updatedRoute.completedAt = new Date().toISOString();
      if (!updatedRoute.actualDuration && route.startedAt) {
        updatedRoute.actualDuration = Math.round(
          (Date.now() - new Date(route.startedAt).getTime()) / 1000
        );
      }
    }

    setRoute(updatedRoute);

    try {
      await saveRoute(updatedRoute);
    } catch (err) {
      console.error('Failed to save route status change:', err);
      await dialog.alert('Failed to update route status. Please try again.');
      // Revert local state on error
      setRoute(route);
    }
  };

  /**
   * Undo a run that was started or ended by mistake. Clears the run's start,
   * end and duration so it behaves like a fresh route at the chosen stage.
   */
  const resetRun = async (target: 'draft' | 'published') => {
    // A live run must be ended first; reset is only for an ended run.
    if (!route || route.status === 'active') return;
    const label = target === 'draft' ? 'draft' : 'published';
    const publicEffect = target === 'draft'
      ? 'The public tracking page and QR code will stop working until you publish the run again.'
      : 'The public tracking page will show this run as upcoming again instead of finished.';
    const ok = await dialog.confirm({
      title: `Reset to ${label}?`,
      message: `Its start time, end time and duration will be cleared. ${publicEffect}`,
      confirmLabel: `Reset to ${label}`,
      danger: true,
    });
    if (!ok) return;

    const updatedRoute: Route = {
      ...route,
      status: target,
      startedAt: '',
      completedAt: '',
      endedEarly: false,
      actualDuration: 0,
    };
    setRoute(updatedRoute);
    try {
      await saveRoute(updatedRoute);
    } catch (err) {
      console.error('Failed to reset run:', err);
      await dialog.alert('Failed to reset the run. Please try again.');
      setRoute(route);
    }
  };

  const handleEndRun = async () => {
    const ok = await dialog.confirm({
      title: 'End this run now?',
      message: 'The public tracking page will show the run as finished.',
      confirmLabel: 'End run',
      danger: true,
    });
    if (ok) handleStatusChange('completed');
  };

  const handleUnpublish = async () => {
    const ok = await dialog.confirm({
      title: 'Unpublish this run?',
      message: 'The public page and QR code will stop working until you publish it again. Stops and settings are kept.',
      confirmLabel: 'Unpublish',
      danger: true,
    });
    if (ok) handleStatusChange('draft');
  };

  const handleDeleteClick = async () => {
    if (!route) return;
    const ok = await dialog.confirm({
      title: 'Delete route?',
      message: `Are you sure you want to delete "${route.name}"? This action cannot be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (ok) await handleDelete();
  };

  // ----- Bottom sheet (phone) -----
  const onHandlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    dragStartRef.current = e.clientY;
    dragHandledRef.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onHandlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragStartRef.current == null) return;
    const delta = e.clientY - dragStartRef.current;
    // Visual feedback only for pulling an open sheet down.
    setDragOffset(sheetExpanded ? Math.max(0, delta) : 0);
  };
  const onHandlePointerEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragStartRef.current == null) return;
    const delta = e.clientY - dragStartRef.current;
    dragStartRef.current = null;
    setDragOffset(0);
    if (Math.abs(delta) >= 8) {
      dragHandledRef.current = true;
      setSheetExpanded((open) => resolveSheetDrag(open, delta));
    }
  };
  const onHandleClick = () => {
    if (dragHandledRef.current) {
      dragHandledRef.current = false;
      return;
    }
    setSheetExpanded((open) => !open);
  };

  const showStopOnMap = (index: number) => {
    setFocusRequest((prev) => ({ index, seq: (prev?.seq ?? 0) + 1 }));
    if (!isDesktop) setSheetExpanded(false);
  };

  const openDetails = () => {
    setTab('details');
    setSheetExpanded(true);
  };

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next: PanelTab = tab === 'stops' ? 'details' : 'stops';
    setTab(next);
    document.getElementById(`rd-tab-${next}`)?.focus();
  };

  if (isLoading) {
    return (
      <>
        <SEO title="Loading Route..." description="Loading route details" />
        <LoadingSkeleton />
      </>
    );
  }

  if (error || !route) {
    return (
      <>
        <SEO title="Route Not Found" description="The requested route could not be found" />
        <div style={{
          padding: '4rem 2rem',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '60vh',
        }}>
          <div style={{ fontSize: '64px', marginBottom: '1rem' }}>⚠️</div>
          <h2 style={{ color: COLORS.fireRed, marginBottom: '1rem' }}>Route Not Found</h2>
          <p style={{ color: COLORS.neutral700, maxWidth: '400px', marginBottom: '2rem' }}>
            {error?.message || 'The route you\'re looking for doesn\'t exist.'}
          </p>
          <a
            href="/dashboard"
            style={{
              padding: '0.75rem 1.5rem',
              background: `linear-gradient(135deg, ${COLORS.fireRed} 0%, ${COLORS.fireRedDark} 100%)`,
              color: 'white',
              textDecoration: 'none',
              borderRadius: '12px',
              fontWeight: 600,
            }}
          >
            ← Back to Dashboard
          </a>
        </div>
      </>
    );
  }

  // Predictive ETA (#145): adjust the estimate using the brigade's completed-run history
  const etaPrediction = route.status !== 'completed' && route.status !== 'archived'
    ? predictRouteDuration(route, routes)
    : null;

  const primary = primaryActionFor(route.status, canNavigate);
  const PrimaryIcon = PRIMARY_ICONS[primary.id];
  const primaryBusy = (primary.id === 'archive' && isArchiving) || (primary.id === 'restore' && isRestoring);
  const primaryLabel = primary.id === 'archive' && isArchiving
    ? 'Archiving…'
    : primary.id === 'restore' && isRestoring
      ? 'Restoring…'
      : primary.label;
  const runPrimary = () => {
    switch (primary.id) {
      case 'publish': return handleStatusChange('published');
      case 'start':
      case 'resume': return handleNavigateClick();
      case 'archive': return handleArchive();
      case 'restore': return handleRestore();
    }
  };

  const cachePercent = total > 0 ? Math.round((downloaded / total) * 100) : 0;
  const overflowItems = overflowActionsFor(route.status, {
    canNavigate,
    hasStops: route.waypoints.length > 0,
    isCached,
    isCaching,
    cachePercent,
    isDuplicating,
    isDeleting,
  });
  const runOverflow = (id: OverflowActionId) => {
    switch (id) {
      case 'edit': return void handleEditClick();
      case 'share': return setShareModalOpen(true);
      case 'preview-public':
        // A draft has no public page yet, so show the in-app preview.
        if (route.status === 'draft') return navigate(`/routes/${route.id}/preview`);
        return void window.open(`/track/${route.id}`, '_blank');
      case 'instructions': return setPreviewModalOpen(true);
      case 'navigate': return void handleNavigateClick();
      case 'analytics': return navigate(`/routes/${route.id}/analytics`);
      case 'export': return setExportMenuOpen(true);
      case 'print': return setPrintMenuOpen(true);
      case 'offline': return void (isCached ? clearTileCache() : downloadTiles());
      case 'duplicate': return void handleDuplicate();
      case 'unpublish': return void handleUnpublish();
      case 'reset-published': return void resetRun('published');
      case 'reset-draft': return void resetRun('draft');
      case 'delete': return void handleDeleteClick();
    }
  };

  // Summary: the next stop (or first stop before the run) and the totals.
  const isFinished = route.status === 'completed' || route.status === 'archived';
  const nextIdx = route.status === 'active' ? nextStopIndex(sortedWaypoints) : sortedWaypoints.length > 0 ? 0 : null;
  const nextStop = nextIdx != null ? sortedWaypoints[nextIdx] : null;
  const runDate = parseLocalDate(route.date);
  const totals = [
    `${sortedWaypoints.length} stop${sortedWaypoints.length === 1 ? '' : 's'}`,
    route.distance ? formatDistance(route.distance) : null,
    route.estimatedDuration ? formatDuration(route.estimatedDuration) : null,
    runDate ? format(runDate, 'EEE d MMM') : null,
  ].filter(Boolean).join(' · ');

  const fmtStamp = (iso: string) => format(new Date(iso), 'MMM dd, h:mm a');
  const panelBodyHidden = !isDesktop && !sheetExpanded;

  return (
    <>
      <SEO
        title={`${route.name} - Route Details`}
        description={route.description || `View details for ${route.name} Santa Run route`}
      />
      <div className={`rd ${isDesktop ? 'rd--desktop' : 'rd--phone'}`}>
        <header className="rd-header">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate('/dashboard')}
            aria-label="Back to dashboard"
            icon={<ArrowLeft size={20} />}
          >
            {isDesktop ? 'Back' : null}
          </Button>
          <div className="rd-header__title">
            <h1 title={route.name}>{route.name}</h1>
            <RouteStatusBadge status={route.status} />
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={openDetails}
            aria-label="Route info"
            aria-pressed={tab === 'details' && (isDesktop || sheetExpanded)}
            icon={<Info size={20} />}
          >
            {isDesktop ? 'Route info' : null}
          </Button>
        </header>

        <div
          className="rd-body"
          style={{ ['--rd-peek' as string]: isDesktop ? '0px' : `${peekHeight}px` }}
        >
          <div className="rd-map">
            <MapView
              waypoints={sortedWaypoints}
              routeGeometry={route.geometry}
              center={sortedWaypoints.length > 0 ? sortedWaypoints[0].coordinates : undefined}
              zoom={12}
              showControls={true}
              controlsPosition="top-right"
              interactive={true}
              height="100%"
              routeStyle="overview"
              turnArrows={turnArrows}
              fitBoundsPadding={fitPadding}
              focusRequest={focusRequest}
              waitingCells={waitingCells}
            />
          </div>

          <aside
            className="rd-panel"
            aria-label="Run summary and stops"
            data-expanded={isDesktop || sheetExpanded ? 'true' : 'false'}
            style={dragOffset ? { transform: `translateY(${dragOffset}px)`, transition: 'none' } : undefined}
          >
            <div className="rd-panel__peek" ref={peekRef}>
              {!isDesktop && (
                <button
                  type="button"
                  className="rd-handle"
                  aria-expanded={sheetExpanded}
                  aria-controls="rd-panel-body"
                  aria-label={sheetExpanded ? 'Collapse stop list' : 'Show all stops'}
                  onClick={onHandleClick}
                  onPointerDown={onHandlePointerDown}
                  onPointerMove={onHandlePointerMove}
                  onPointerUp={onHandlePointerEnd}
                  onPointerCancel={onHandlePointerEnd}
                >
                  <span className="rd-handle__bar" aria-hidden="true" />
                </button>
              )}

              <div className="rd-summary">
                {isFinished ? (
                  <div className="rd-summary__next">
                    <span className="rd-summary__next-name">
                      Run finished{route.completedAt ? ` ${format(new Date(route.completedAt), 'd MMM, h:mm a')}` : ''}
                    </span>
                  </div>
                ) : nextStop && nextIdx != null ? (
                  <div className="rd-summary__next">
                    <span className="rd-summary__next-label">{route.status === 'active' ? 'Next' : 'First stop'}</span>
                    <span className="rd-summary__next-name">
                      {nextIdx + 1}. {nextStop.name || nextStop.address || `Stop ${nextIdx + 1}`}
                    </span>
                    <span className="rd-summary__next-time">{arrivalLabels[nextIdx]}</span>
                  </div>
                ) : (
                  <div className="rd-summary__next">
                    <span className="rd-summary__next-name">
                      {sortedWaypoints.length === 0 ? 'No stops yet' : 'All stops visited'}
                    </span>
                  </div>
                )}
                <div className="rd-summary__totals">{totals}</div>
              </div>

              <div className="rd-actions">
                <Button
                  className="rd-actions__primary"
                  variant="primary"
                  onClick={() => void runPrimary()}
                  disabled={primary.disabled || primaryBusy}
                  title={primary.disabledReason ?? primary.hint}
                  icon={<PrimaryIcon size={18} />}
                >
                  {primaryLabel}
                </Button>
                {route.status === 'active' && (
                  <Button variant="secondary" onClick={() => void handleEndRun()} icon={<Flag size={18} />}>
                    End run
                  </Button>
                )}
                <OverflowMenu
                  items={overflowItems}
                  onSelect={runOverflow}
                  placement={isDesktop || sheetExpanded ? 'down' : 'up'}
                />
              </div>
              {tileError && <p role="alert" className="rd-alert">{tileError}</p>}
            </div>

            <div className="rd-panel__body" id="rd-panel-body" hidden={panelBodyHidden}>
              <div className="rd-tabs" role="tablist" aria-label="Route panels">
                <button
                  type="button"
                  role="tab"
                  id="rd-tab-stops"
                  className="rd-tab"
                  aria-selected={tab === 'stops'}
                  aria-controls="rd-tabpanel-stops"
                  tabIndex={tab === 'stops' ? 0 : -1}
                  onClick={() => setTab('stops')}
                  onKeyDown={onTabKeyDown}
                >
                  Stops ({sortedWaypoints.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  id="rd-tab-details"
                  className="rd-tab"
                  aria-selected={tab === 'details'}
                  aria-controls="rd-tabpanel-details"
                  tabIndex={tab === 'details' ? 0 : -1}
                  onClick={() => setTab('details')}
                  onKeyDown={onTabKeyDown}
                >
                  Details
                </button>
              </div>

              <div
                className="rd-tabpanel"
                role="tabpanel"
                id="rd-tabpanel-stops"
                aria-labelledby="rd-tab-stops"
                hidden={tab !== 'stops'}
              >
                <StopList
                  stops={sortedWaypoints}
                  legs={legs}
                  arrivals={arrivalLabels}
                  nextIndex={route.status === 'active' ? nextIdx : null}
                  stopDurationMinutes={navSettings.stopDurationMinutes}
                  onSelect={showStopOnMap}
                />
              </div>

              <div
                className="rd-tabpanel"
                role="tabpanel"
                id="rd-tabpanel-details"
                aria-labelledby="rd-tab-details"
                hidden={tab !== 'details'}
              >
                <div className="rd-details">
                  {route.description && <p>{route.description}</p>}

                  <section>
                    <h2>Plan</h2>
                    <dl className="rd-facts">
                      <dt>Date</dt>
                      <dd>{runDate ? format(runDate, 'EEEE d MMMM yyyy') : '—'}</dd>
                      <dt>Start</dt>
                      <dd>{arrivalLabels[0] ?? '—'}</dd>
                      <dt>Distance</dt>
                      <dd>{route.distance ? formatDistance(route.distance) : '—'}</dd>
                      <dt>Duration</dt>
                      <dd>{route.estimatedDuration ? formatDuration(route.estimatedDuration) : '—'}</dd>
                      {etaPrediction && (
                        <>
                          <dt>Predicted</dt>
                          <dd title={CONFIDENCE_LABELS[etaPrediction.confidence]}>
                            {formatDuration(etaPrediction.duration)}{' '}
                            <span style={{ fontWeight: 400 }}>
                              ({CONFIDENCE_LABELS[etaPrediction.confidence]}, {etaPrediction.sampleCount} past run{etaPrediction.sampleCount === 1 ? '' : 's'})
                            </span>
                          </dd>
                        </>
                      )}
                      {route.rerouteCount != null && route.rerouteCount > 0 && (
                        <>
                          <dt>Reroutes</dt>
                          <dd>{route.rerouteCount}</dd>
                        </>
                      )}
                    </dl>
                  </section>

                  {route.status === 'draft' && (
                    <section>
                      <h2>Public page QR code</h2>
                      <div className="rd-qr">
                        <div className="rd-qr__code">
                          <QRCodeCanvas
                            value={route.shareableLink || `${window.location.origin}/track/${route.id}`}
                            size={112}
                            includeMargin={false}
                          />
                        </div>
                        <p className="rd-qr__text">
                          Scanning works once the run is published. Before that, the public page shows “not found”.
                          Use “Preview public page” in the More menu to see it now.
                        </p>
                      </div>
                    </section>
                  )}

                  <section>
                    <h2>Timeline</h2>
                    <ul className="rd-timeline">
                      {route.createdAt && <li>Created {fmtStamp(route.createdAt)}</li>}
                      {route.publishedAt && <li>Published {fmtStamp(route.publishedAt)}</li>}
                      {route.startedAt && <li>Started {fmtStamp(route.startedAt)}</li>}
                      {route.completedAt && <li>Completed {fmtStamp(route.completedAt)}</li>}
                      {route.archivedAt && <li>Archived {fmtStamp(route.archivedAt)}</li>}
                      {route.lastEditedBy && (
                        <li>Last edited by {route.lastEditedBy.userName} {fmtStamp(route.lastEditedBy.at)}</li>
                      )}
                    </ul>
                  </section>

                  {/* Comments (#151 — brigade collaboration) */}
                  <section>
                    <RouteComments
                      route={route}
                      currentUser={user ? { id: user.id, name: user.name || user.email } : null}
                      onSave={async (updated) => {
                        await saveRoute(updated);
                        setRoute(updated);
                      }}
                    />
                  </section>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>

      {shareModalOpen && (
        <ShareModal
          route={route}
          isOpen={true}
          onClose={() => setShareModalOpen(false)}
        />
      )}

      {exportMenuOpen && (
        <ExportMenu
          route={route}
          brigade={brigade}
          onClose={() => setExportMenuOpen(false)}
        />
      )}

      {printMenuOpen && (
        <PrintMenu
          route={route}
          canPrintTurnByTurn={canNavigate}
          onOpenTurnByTurn={() => setPreviewModalOpen(true)}
          onClose={() => setPrintMenuOpen(false)}
        />
      )}

      {previewModalOpen && (
        <RoutePreviewModal
          route={route}
          isOpen={true}
          onClose={() => setPreviewModalOpen(false)}
        />
      )}
    </>
  );
}
