import { useState, useCallback, useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useBrigade } from '../context';
import { useRoutes, useRouteEditor } from '../hooks';
import { useDialog } from '../components/ui/dialogContext';
import { useTemplates } from '../hooks/useTemplates';
import { useEditingPresence } from '../hooks/useEditingPresence';
import { useAutosave } from '../hooks/useAutosave';
import { waypointPathKey } from '../hooks/useRouteEditor';
import { MapView, WaypointList, AddressSearch, ShareModal, EntitlementGate } from '../components';
import { WaypointEditModal } from '../components/WaypointEditModal';
import { createNewRoute, generateShareableLink, canPublishRoute, isDateInPast, generateWaypointId, generateTemplateId, DEFAULT_NAVIGATION_SETTINGS, retimeWaypointsToStart, sortWaypoints } from '../utils/routeHelpers';
import { EDITOR_STACKED_QUERY } from '../utils/editorLayout';
import { getPublishBlocker, canAutosave, parseNumberInput, formatSavedAt } from '../utils/editorStatus';
import { reverseGeocode, getDirections, type GeocodingResult } from '../utils/mapbox';
import { formatDistance, formatDuration } from '../utils/mapbox';
import { COLORS, Z_INDEX, MAP_LAYOUT } from '../utils/constants';
import { getDefaultMapCenter } from '../utils/mapCenter';
import { primeGeolocationPermission } from '../utils/primeGeolocation';
import { DEFAULT_CENTER } from '../config/mapbox';
import type { Route, RouteTemplate, Waypoint } from '../types';
import { computeLegLabels, computeRouteLegs, computeTurnArrows, dropArrowsNearStops } from '../utils/routeLegs';
import { zonedDateTimeToEpoch } from '../utils/countdown';
import { formatClockWithZone, listTimeZones, routeTimeZone, timeZoneForCoordinates } from '../utils/timeZone';

export interface RouteEditorProps {
  routeId?: string;
  mode: 'new' | 'edit';
}


const setupInputStyle: CSSProperties = {
  width: '100%',
  padding: '0.7rem',
  border: '1px solid #e0e0e0',
  borderRadius: '8px',
  fontSize: '1rem',
  boxSizing: 'border-box',
  fontWeight: 400,
};

/** Delete-undo notice stays up this long. */
const UNDO_TIMEOUT_MS = 8000;

/** How long after stops change before the driving path is re-planned. */
const AUTO_PLAN_DELAY_MS = 600;

/** Ids for inputs whose labels must be programmatically tied to them. */
const FIELD_IDS = {
  name: 'route-editor-name',
  description: 'route-editor-description',
  date: 'route-editor-date',
  startTime: 'route-editor-start-time',
  timeZone: 'route-editor-time-zone',
  walkingSpeed: 'route-editor-walking-speed',
  stopDuration: 'route-editor-stop-duration',
  transitSpeed: 'route-editor-transit-speed',
  setupName: 'route-setup-name',
  setupDate: 'route-setup-date',
  setupStartTime: 'route-setup-start-time',
} as const;

/** Phones, upright or sideways (matches the stacked CSS layout); updates on resize. */
const NARROW_QUERY = EDITOR_STACKED_QUERY;
function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches);
  useEffect(() => {
    const media = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

export function RouteEditor({ routeId, mode }: RouteEditorProps) {
  const navigate = useNavigate();
  const dialog = useDialog();
  const { user } = useAuth();
  const { brigade, isEntitled, isLoading: brigadeLoading } = useBrigade();
  const { saveRoute, getRoute } = useRoutes();
  const { saveTemplate } = useTemplates();
  const [initialRoute, setInitialRoute] = useState<Route | null>(null);
  const [isLoading, setIsLoading] = useState(routeId ? true : false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Set when a save is rejected for billing/permission reasons (402/403) so we
  // can swap the editor for the subscribe screen instead of a dead-end toast.
  const [paywalled, setPaywalled] = useState(false);
  const [editingWaypoint, setEditingWaypoint] = useState<Waypoint | null>(null);
  const [autoZoom, setAutoZoom] = useState(true);
  // Save feedback: the editor stays open after saving and shows when it last saved.
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // True once the run exists on the server (edit mode, or a new run saved once).
  const [persisted, setPersisted] = useState(mode === 'edit');
  // Set when an autosave finds someone else's newer save; autosave then waits
  // for a manual Save, which asks before overwriting.
  const [conflictPaused, setConflictPaused] = useState(false);
  // Last deleted stop and where it was, for the Undo notice.
  const [lastDeleted, setLastDeleted] = useState<{ waypoint: Waypoint; index: number } | null>(null);
  // Server timestamp of the version this editor is based on (conflict check).
  const baseUpdatedAtRef = useRef<string | undefined>(undefined);
  const savingRef = useRef(false);
  // Set after a successful publish; shows the share modal before leaving.
  const [publishedRoute, setPublishedRoute] = useState<Route | null>(null);
  const [mapCenter, setMapCenter] = useState<[number, number]>(DEFAULT_CENTER);
  const [mapZoom, setMapZoom] = useState(5); // Default Australia-wide zoom

  // Determine default map center and zoom level
  useEffect(() => {
    let mounted = true;
    getDefaultMapCenter(brigade).then(center => {
      if (mounted) {
        setMapCenter(center);
        
        // Set appropriate zoom based on which center is being used
        if (brigade?.stationCoordinates) {
          // Brigade station - close zoom
          setMapZoom(13);
        } else if (center[0] !== DEFAULT_CENTER[0] || center[1] !== DEFAULT_CENTER[1]) {
          // User location was used - medium zoom for local area
          setMapZoom(12);
        } else {
          // Australia fallback - wide zoom
          setMapZoom(5);
        }
      }
    });
    return () => {
      mounted = false;
    };
  }, [brigade]);

  // Memoize brigade station info to avoid recreating object on every render
  const stationCoordinates = brigade?.stationCoordinates;
  const stationName = brigade?.name;
  const brigadeStation = useMemo(() => {
    if (!stationCoordinates || stationName === undefined) return undefined;
    return {
      coordinates: stationCoordinates,
      name: stationName,
    };
  }, [stationCoordinates, stationName]);

  const {
    route,
    updateMetadata,
    addWaypoint,
    updateWaypoint,
    deleteWaypoint,
    restoreWaypoint,
    moveWaypoint,
    optimizeRoute,
    tspOptimizeRoute,
    acceptOptimization,
    rejectOptimization,
    resetRoute,
    validate,
    isOptimizing,
    optimizationError,
    optimizationComparison,
    isDirty,
    applySaved,
  } = useRouteEditor(initialRoute || createNewRoute(user?.brigadeId || '', user?.email));

  // Directions and per-leg labels for the editor map, the same overview as the
  // route page. Derived from the saved route, so they update after each re-plan.
  const editorStops = useMemo(() => sortWaypoints(route.waypoints), [route.waypoints]);
  const editorNavSettings = route.navigationSettings ?? DEFAULT_NAVIGATION_SETTINGS;
  const editorLegs = useMemo(
    () => computeRouteLegs(editorStops, route.navigationSteps, editorNavSettings),
    [editorStops, route.navigationSteps, editorNavSettings],
  );
  const editorTurnArrows = useMemo(
    () => dropArrowsNearStops(computeTurnArrows(route.navigationSteps), editorStops.map((w) => w.coordinates)),
    [route.navigationSteps, editorStops],
  );
  const editorLegLabels = useMemo(() => computeLegLabels(editorLegs), [editorLegs]);

  // The run's time zone follows its start point: placing or moving the first
  // stop sets it from the stop's coordinates (an offline lookup), until the
  // organiser picks a zone themselves. A saved route that already stores a
  // zone keeps it when opened.
  const startPoint = editorStops[0]?.coordinates;
  const startZone = useMemo(() => timeZoneForCoordinates(startPoint), [startPoint]);
  const startKey = startPoint ? `${startPoint[0]},${startPoint[1]}` : '';
  const zoneOverriddenRef = useRef(false);
  const zoneStartRef = useRef<{ routeId: string; key: string } | null>(null);
  useEffect(() => {
    const prev = zoneStartRef.current;
    zoneStartRef.current = { routeId: route.id, key: startKey };
    const firstSight = !prev || prev.routeId !== route.id;
    if (firstSight) zoneOverriddenRef.current = false;
    if (!startZone || startZone === route.timeZone) return;
    if (firstSight ? !!route.timeZone : prev.key === startKey || zoneOverriddenRef.current) return;
    updateMetadata({ timeZone: startZone });
  }, [route.id, route.timeZone, startKey, startZone, updateMetadata]);
  const timeZoneOptions = useMemo(() => {
    const zones = listTimeZones();
    const current = route.timeZone;
    return current && !zones.includes(current) ? [current, ...zones] : zones;
  }, [route.timeZone]);
  const zonePreview = useMemo(() => {
    const zone = routeTimeZone(route);
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(route.date) && /^\d{1,2}:\d{2}$/.test(route.startTime);
    const epoch = valid ? zonedDateTimeToEpoch(route.date, route.startTime, zone) : NaN;
    return Number.isNaN(epoch) ? '' : formatClockWithZone(epoch, zone);
  }, [route]);

  // Multi-operator presence (#151): announce this editor and see who else has
  // the same saved route open. Disabled for unsaved new routes.
  const { activeEditors } = useEditingPresence({
    routeId: routeId || '',
    user: user ? { id: user.id, name: user.name || user.email } : null,
    enabled: mode === 'edit' && !!routeId,
  });

  // Tracks which route id has been pushed into the editor, so re-runs of the
  // load effect (e.g. auth context identity changes) never clobber edits.
  const loadedRouteIdRef = useRef<string | null>(null);

  // Load existing route for edit mode. The editor hook only reads its initial
  // route on first render, so the loaded route must be pushed in explicitly
  // via resetRoute once it arrives.
  useEffect(() => {
    if (mode === 'edit' && routeId) {
      if (loadedRouteIdRef.current === routeId) return;
      // Don't load the route until brigade context finishes loading to ensure
      // getRoute has access to a properly initialized user brigadeId
      if (brigadeLoading) return;
      setIsLoading(true);
      getRoute(routeId).then(route => {
        if (route) {
          loadedRouteIdRef.current = routeId;
          baseUpdatedAtRef.current = route.updatedAt;
          setInitialRoute(route);
          resetRoute(route);
        } else {
          navigate('/dashboard');
        }
        setIsLoading(false);
      });
    } else if (mode === 'new' && user?.brigadeId && !initialRoute) {
      const fresh = createNewRoute(user.brigadeId, user.email);
      setInitialRoute(fresh);
      resetRoute(fresh);
    }
  }, [mode, routeId, getRoute, user, navigate, resetRoute, initialRoute, brigadeLoading]);

  // Warn before an unsaved edit is lost: browser close/refresh/tab-switch-away.
  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Chrome requires returnValue to be set to show the native prompt.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // In-app navigation away from the editor (Cancel, header Navigate button):
  // BrowserRouter (not a data router) doesn't support useBlocker, so unsaved
  // changes are guarded at each of these call sites instead.
  const confirmDiscardIfDirty = useCallback(async () => {
    if (!isDirty) return true;
    return dialog.confirm({
      title: 'Leave without saving?',
      message: 'You have unsaved changes.',
      confirmLabel: 'Leave',
      cancelLabel: 'Keep editing',
      danger: true,
    });
  }, [isDirty, dialog]);

  const handleCancel = useCallback(async () => {
    if (!(await confirmDiscardIfDirty())) return;
    navigate('/dashboard');
  }, [confirmDiscardIfDirty, navigate]);

  const handleNavigateToRun = useCallback(async () => {
    if (!(await confirmDiscardIfDirty())) return;
    primeGeolocationPermission();
    navigate(`/routes/${route.id}/navigate`);
  }, [confirmDiscardIfDirty, navigate, route.id]);

  // A new run starts with a short setup step (name, date, start time) before
  // any stops can be added. Existing runs skip straight to the stops panel.
  const [setupConfirmed, setSetupConfirmed] = useState(mode !== 'new');
  const isNarrow = useNarrowScreen();
  const showSetupStep = mode === 'new' && !setupConfirmed;
  const setupReady = route.name.trim() !== '' && route.date !== '' && route.startTime !== '' && !isDateInPast(route.date);

  const handleMapClick = useCallback(async (coordinates: [number, number]) => {
    if (showSetupStep) return;
    try {
      // Restrict to street addresses so a tapped stop is labelled with the
      // nearest address, not a nearby POI or place name.
      const address = await reverseGeocode(coordinates, 'address');
      addWaypoint(coordinates, address, address.split(',')[0]);
    } catch (error) {
      console.error('Failed to geocode:', error);
      addWaypoint(coordinates);
    }
  }, [addWaypoint, showSetupStep]);

  const handleAddressSelect = useCallback((result: GeocodingResult) => {
    addWaypoint(
      result.center,
      result.place_name,
      result.place_name.split(',')[0]
    );
  }, [addWaypoint]);

  const handleEditWaypoint = useCallback((waypoint: Waypoint) => {
    setEditingWaypoint(waypoint);
  }, []);

  const closeWaypointModal = useCallback(() => setEditingWaypoint(null), []);

  const handleSaveWaypointEdit = useCallback((values: { name: string; notes: string }) => {
    if (editingWaypoint) {
      updateWaypoint(editingWaypoint.id, values);
      setEditingWaypoint(null);
    }
  }, [editingWaypoint, updateWaypoint]);

  // Delete is instant; the notice below offers Undo for the last deleted stop.
  const handleDeleteWaypoint = useCallback((waypointId: string) => {
    const sorted = sortWaypoints(route.waypoints);
    const index = sorted.findIndex(wp => wp.id === waypointId);
    if (index === -1) return;
    setLastDeleted({ waypoint: sorted[index], index });
    deleteWaypoint(waypointId);
  }, [route.waypoints, deleteWaypoint]);

  const handleUndoDelete = useCallback(() => {
    if (!lastDeleted) return;
    restoreWaypoint(lastDeleted.waypoint, lastDeleted.index);
    setLastDeleted(null);
  }, [lastDeleted, restoreWaypoint]);

  useEffect(() => {
    if (!lastDeleted) return;
    const timer = setTimeout(() => setLastDeleted(null), UNDO_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [lastDeleted]);

  // Plan the driving path automatically whenever the stops change, so
  // organisers never have to find a "Plan Route" button. A failed attempt for
  // a given set of stops isn't retried automatically (no request loop when
  // offline); the Re-plan button retries it.
  const stopsKey = waypointPathKey(route.waypoints);
  const autoPlanAttemptedRef = useRef<string | null>(null);
  const needsPath = route.waypoints.length >= 2 && !route.geometry;
  useEffect(() => {
    if (showSetupStep || !needsPath || isOptimizing || optimizationComparison) return;
    if (autoPlanAttemptedRef.current === stopsKey) return;
    const timer = setTimeout(() => {
      autoPlanAttemptedRef.current = stopsKey;
      void optimizeRoute();
    }, AUTO_PLAN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [showSetupStep, needsPath, isOptimizing, optimizationComparison, stopsKey, optimizeRoute]);

  const handleSave = useCallback(async (shouldPublish = false, auto = false) => {
    if (savingRef.current) return;
    const validation = validate();
    if (!validation.valid) {
      if (!auto) setSaveError(validation.errors.join(', '));
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    const sent = route;

    try {
      // Multi-operator conflict detection: warn if someone else saved this
      // route since we loaded or last saved it (last-edit-wins after confirmation).
      try {
        const stored = await getRoute(route.id);
        const base = persisted ? baseUpdatedAtRef.current : route.updatedAt;
        if (stored?.updatedAt && stored.updatedAt !== base) {
          if (auto) {
            // Never overwrite silently: pause autosave until a manual Save.
            setConflictPaused(true);
            return;
          }
          const who = stored.lastEditedBy?.userName || 'Another member';
          const overwrite = await dialog.confirm({
            title: 'Someone else saved',
            message:
              `${who} saved changes to this route while you were editing. ` +
              'Saving now will overwrite their changes. Continue?',
            confirmLabel: 'Overwrite',
            danger: true,
          });
          if (!overwrite) {
            setIsSaving(false);
            return;
          }
        }
      } catch {
        // Conflict check is best-effort; never block saving on it
      }

      // Editing waypoints clears the planned geometry, so a route can reach
      // save/publish with stops but no path. Public viewers watch Santa travel
      // BETWEEN stops, so always persist the driving path — plan it silently
      // here rather than requiring an explicit "Plan Route" click. Best-effort:
      // never block saving on the Directions API.
      let plannedPath: Partial<Route> = {};
      if (!route.geometry && route.waypoints.length >= 2) {
        try {
          const directions = await getDirections(route.waypoints.map(w => w.coordinates));
          plannedPath = {
            geometry: directions.geometry,
            navigationSteps: directions.steps,
            distance: directions.distance,
            estimatedDuration: directions.duration,
          };
        } catch (err) {
          console.warn('Could not auto-plan route path before save:', err);
        }
      }

      // Keep stop times on the route's current start time (see retimeWaypointsToStart).
      const routeToSave: Route = retimeWaypointsToStart({
        ...route,
        ...plannedPath,
        // Persist the zone; a route without one takes its start point's.
        timeZone: route.timeZone || timeZoneForCoordinates(sortWaypoints(route.waypoints)[0]?.coordinates),
        status: shouldPublish ? 'published' : route.status,
        publishedAt: shouldPublish && !route.publishedAt ? new Date().toISOString() : route.publishedAt,
        shareableLink: shouldPublish ? generateShareableLink(route.id) : route.shareableLink,
      });

      // saveRoute stamps updatedAt/lastEditedBy onto the object it is given.
      await saveRoute(routeToSave);
      const saved: Route = { ...routeToSave };
      // The server stamps its own updatedAt; read it back so the next save's
      // conflict check compares against this save, not the original load.
      try {
        const fresh = await getRoute(saved.id);
        baseUpdatedAtRef.current = fresh?.updatedAt ?? saved.updatedAt;
      } catch {
        baseUpdatedAtRef.current = saved.updatedAt;
      }

      // Stay on the page: take the stored route back into the editor and
      // show when it was saved.
      applySaved(sent, saved);
      setPersisted(true);
      setConflictPaused(false);
      setSavedAt(new Date());

      if (shouldPublish) {
        // Publishing is the moment of highest sharing intent — surface the
        // share link + QR right here instead of a blocking alert().
        setPublishedRoute(saved);
      }
    } catch (error) {
      // Entitlement/permission rejection (lapsed mid-session): swap to the
      // entitlement gate rather than leaving them staring at a toast.
      const status = (error as { status?: number })?.status;
      if (status === 402 || status === 403) {
        setPaywalled(true);
        return;
      }
      const message = error instanceof Error ? error.message : 'Failed to save route';
      setSaveError(auto ? `Autosave failed: ${message}` : message);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [route, validate, saveRoute, getRoute, applySaved, dialog, persisted]);

  // Autosave existing draft runs a short while after the last edit.
  const autosaveEnabled = canAutosave({
    persisted,
    status: route.status,
    isDirty,
    isSaving,
    isPlanning: isOptimizing,
    otherEditors: activeEditors.length,
    conflictPaused,
    valid: validate().valid,
  }) && !showSetupStep;
  const autosave = useCallback(() => { void handleSave(false, true); }, [handleSave]);
  useAutosave({ enabled: autosaveEnabled, changeKey: JSON.stringify(route), save: autosave });

  const handleSaveAsTemplate = useCallback(async () => {
    if (!route.name.trim()) {
      setSaveError('Please enter a route name before saving as a template.');
      return;
    }
    if (!user?.brigadeId) return;

    setIsSavingTemplate(true);
    setSaveError(null);

    try {
      const template: RouteTemplate = {
        id: generateTemplateId(),
        brigadeId: user.brigadeId,
        name: route.name,
        description: route.description,
        category: 'My Templates',
        isBuiltIn: false,
        waypoints: route.waypoints.map(wp => ({
          id: generateWaypointId(),
          coordinates: wp.coordinates,
          address: wp.address,
          name: wp.name,
          order: wp.order,
          notes: wp.notes,
        })),
        createdAt: new Date().toISOString(),
        createdBy: user.email,
      };
      await saveTemplate(template);
      navigate('/templates');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to save template');
    } finally {
      setIsSavingTemplate(false);
    }
  }, [route, user, saveTemplate, navigate]);

  if (isLoading || brigadeLoading) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center' }}>
        <p>Loading route...</p>
      </div>
    );
  }

  // Soft gate: an unentitled organisation is stopped at the door with an
  // "enable in Station Manager" screen rather than being allowed to fill in a
  // route and hit a 402 on save. isEntitled is always true in dev mode, so
  // this never blocks local work. `paywalled` covers the rarer case of
  // entitlement lapsing mid-edit.
  if (!isEntitled || paywalled) {
    return (
      <EntitlementGate
        title={mode === 'new' ? 'Enable Fire Santa Run to create a run' : 'Enable Fire Santa Run to edit this run'}
        message="Planning routes and broadcasting a live run needs an organisation with Fire Santa Run enabled. Public live tracking is always free."
      />
    );
  }

  // ---- Status + actions (header on wide screens, sticky bottom bar on phones) ----
  const publishBlocker = getPublishBlocker(route, { isPlanning: isOptimizing });
  const canPublish = canPublishRoute(route) && !isOptimizing;
  const planFailed = needsPath && !isOptimizing && !!optimizationError;
  const saveStatusText = isSaving
    ? 'Saving…'
    : conflictPaused
      ? 'Someone else saved — autosave paused'
      : isDirty
        ? (autosaveEnabled ? 'Unsaved changes — autosaving' : 'Unsaved changes')
        : savedAt
          ? formatSavedAt(savedAt)
          : persisted ? 'All changes saved' : 'Not saved yet';

  const statusLine = (
    <div
      className="route-editor-status"
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.25rem 0.75rem', fontSize: '0.8125rem' }}
    >
      <span role="status" aria-live="polite" style={{ color: 'var(--neutral-600)', fontWeight: 600 }}>
        {saveStatusText}
      </span>
      {publishBlocker && (
        <span id="route-editor-publish-blocker" style={{ color: COLORS.summerGoldText, fontWeight: 600 }}>
          {publishBlocker}
          {planFailed && (
            <>
              {' '}
              <button
                type="button"
                onClick={() => { void optimizeRoute(); }}
                style={{
                  marginLeft: '0.25rem',
                  padding: '0.125rem 0.5rem',
                  border: `1px solid ${COLORS.summerGoldText}`,
                  borderRadius: '6px',
                  background: 'white',
                  color: COLORS.summerGoldText,
                  fontWeight: 700,
                  fontSize: '0.8125rem',
                  cursor: 'pointer',
                }}
              >
                Re-plan
              </button>
            </>
          )}
        </span>
      )}
    </div>
  );

  const navigateButton = route.geometry && route.navigationSteps && route.navigationSteps.length > 0 ? (
    <button
      type="button"
      onClick={handleNavigateToRun}
      style={{
        padding: '0.5rem 1rem',
        border: 'none',
        borderRadius: '8px',
        background: `linear-gradient(135deg, ${COLORS.oceanBlueText} 0%, ${COLORS.deepNavyBlue} 100%)`,
        color: 'white',
        cursor: 'pointer',
        fontWeight: 600,
        fontSize: '0.875rem',
        whiteSpace: 'nowrap',
      }}
    >
      🧭 Navigate
    </button>
  ) : null;

  const templateEnabled = !isSavingTemplate && !!route.name.trim();
  const templateButton = (
    // Enabled: solid dark-blue outline button (unmistakably clickable).
    // Disabled: grey text + grey border, matching disabled Publish.
    <button
      type="button"
      onClick={handleSaveAsTemplate}
      disabled={!templateEnabled}
      title={route.name.trim() ? 'Save as a reusable template' : 'Enter a route name first'}
      style={{
        padding: '0.5rem 1rem',
        border: `2px solid ${route.name.trim() ? '#0277BD' : COLORS.neutral300}`,
        borderRadius: '8px',
        background: 'white',
        color: route.name.trim() ? '#0277BD' : '#9e9e9e',
        cursor: templateEnabled ? 'pointer' : 'not-allowed',
        fontWeight: 700,
        fontSize: '0.875rem',
        whiteSpace: 'nowrap',
      }}
    >
      {isSavingTemplate ? 'Saving...' : '📋 Save as Template'}
    </button>
  );

  const closeShareModal = () => setPublishedRoute(null);

  const actionButtonBase: CSSProperties = {
    padding: '0.5rem 1rem',
    borderRadius: '8px',
    fontWeight: 600,
    fontSize: '0.875rem',
    whiteSpace: 'nowrap',
    minHeight: '40px',
  };

  const coreActions = (
    <>
      <button
        type="button"
        onClick={handleCancel}
        style={{
          ...actionButtonBase,
          border: '1px solid #e0e0e0',
          background: 'white',
          color: 'var(--neutral-900)',
          cursor: 'pointer',
          fontWeight: 500,
        }}
      >
        Close
      </button>
      <button
        type="button"
        onClick={() => handleSave(false)}
        disabled={isSaving}
        style={{
          ...actionButtonBase,
          border: 'none',
          backgroundColor: COLORS.summerGold,
          color: COLORS.neutral900,
          cursor: isSaving ? 'not-allowed' : 'pointer',
        }}
      >
        {isSaving ? 'Saving...' : 'Save'}
      </button>
      <button
        type="button"
        onClick={() => handleSave(true)}
        disabled={isSaving || !canPublish}
        aria-describedby={publishBlocker ? 'route-editor-publish-blocker' : undefined}
        style={{
          ...actionButtonBase,
          border: 'none',
          backgroundColor: canPublish ? COLORS.christmasGreenText : COLORS.neutral300,
          color: canPublish ? 'white' : '#757575',
          cursor: isSaving || !canPublish ? 'not-allowed' : 'pointer',
        }}
      >
        Publish
      </button>
    </>
  );

  return (
    <div
      className="route-editor-container full-viewport"
      // No inline overflow here: an inline `overflow: hidden` beat the phone
      // media query's `overflow-y: auto`, so the stacked editor could not
      // scroll past the route name. Overflow is set in the <style> below.
      style={{
      position: 'relative',
      width: '100vw',
    }}>
      {/* Full-screen Map */}
      <div className="route-editor-map" style={{ position: 'absolute', inset: 0 }}>
        <MapView
          waypoints={route.waypoints}
          routeGeometry={route.geometry}
          onMapClick={handleMapClick}
          center={mapCenter}
          zoom={mapZoom}
          height="100%"
          autoZoom={autoZoom}
          fitBoundsPadding={MAP_LAYOUT.fitBoundsPadding.withSidebar}
          brigadeStation={brigadeStation}
          routeStyle="overview"
          turnArrows={editorTurnArrows}
          legLabels={editorLegLabels}
        />
      </div>

      {/* Floating Header Panel */}
      <div 
        className="route-editor-header"
        style={{
        position: 'absolute',
        top: '1rem',
        left: '1rem',
        right: '1rem',
        backgroundColor: 'rgba(255, 255, 255, 0.95)',
        backdropFilter: 'blur(10px)',
        borderRadius: '16px',
        padding: '1rem 1.5rem',
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
        border: '2px solid var(--summer-gold)',
        zIndex: 1000,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem 1rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', flex: '1 1 auto', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem 1rem', flexWrap: 'wrap', minWidth: 0 }}>
              <h1 className="route-editor-title" style={{
                margin: 0,
                fontSize: '1.25rem',
                color: 'var(--fire-red)',
                whiteSpace: 'nowrap',
                fontFamily: 'var(--font-heading)',
                textShadow: '1px 1px 2px rgba(0,0,0,0.1)',
              }}>
                {mode === 'new' ? '➕ Create Route' : '✏️ Edit Route'}
              </h1>
              {route.geometry && (
                <div style={{
                  display: 'flex',
                  gap: '0.75rem',
                  fontSize: '0.875rem',
                  color: '#616161',
                  whiteSpace: 'nowrap',
                }}>
                  <span><span aria-hidden="true">📍</span> {route.waypoints.length} stops</span>
                  {route.distance && <span><span aria-hidden="true">🛣️</span> {formatDistance(route.distance)}</span>}
                  {route.estimatedDuration && <span><span aria-hidden="true">⏱️</span> {formatDuration(route.estimatedDuration)}</span>}
                </div>
              )}
            </div>
            {!isNarrow && statusLine}
          </div>
          {!isNarrow && (
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {navigateButton}
              {templateButton}
              {coreActions}
            </div>
          )}
          {/* Phones during setup: the bottom bar is hidden, so keep a way out. */}
          {isNarrow && showSetupStep && (
            <button
              type="button"
              onClick={handleCancel}
              style={{ ...actionButtonBase, border: '1px solid #e0e0e0', background: 'white', color: 'var(--neutral-900)', cursor: 'pointer' }}
            >
              Close
            </button>
          )}
        </div>
      </div>

      {saveError && (
        <div style={{
          position: 'absolute',
          top: '7rem',
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '1rem 1.5rem',
          backgroundColor: '#ffebee',
          color: COLORS.fireRedDark,
          borderRadius: '12px',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
          zIndex: 1001,
          maxWidth: '90%',
        }}>
          {saveError}
        </div>
      )}

      {/* Multi-operator presence (#151): who else has this route open */}
      {activeEditors.length > 0 && (
        <div
          role="status"
          style={{
            position: 'absolute',
            top: '7rem',
            right: '1rem',
            padding: '0.6rem 1rem',
            backgroundColor: 'rgba(255, 249, 230, 0.95)',
            color: COLORS.summerGoldText,
            border: '1px solid var(--summer-gold)',
            borderRadius: '12px',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
            zIndex: 1001,
            maxWidth: 'min(320px, 80vw)',
            fontSize: '0.85rem',
            fontWeight: 600,
          }}
        >
          <span aria-hidden="true">👀</span>{' '}
          {activeEditors.length === 1
            ? `${activeEditors[0].userName} is also editing this route`
            : `${activeEditors.map(e => e.userName).join(', ')} are also editing this route`}
        </div>
      )}

      {optimizationError && (
        <div style={{
          position: 'absolute',
          top: MAP_LAYOUT.headerTop,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '1rem 1.5rem',
          backgroundColor: '#ffebee',
          color: COLORS.fireRedDark,
          borderRadius: '12px',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)',
          zIndex: Z_INDEX.errorMessage,
          maxWidth: '90%',
        }}>
          {optimizationError}
        </div>
      )}

      {/* New run: name, date and start time before any stops are added */}
      {showSetupStep && (
        <form
          aria-labelledby="route-setup-heading"
          onSubmit={(e) => {
            e.preventDefault();
            if (setupReady) setSetupConfirmed(true);
          }}
          style={{
            position: 'absolute',
            top: isNarrow ? 'auto' : '7rem',
            right: '1rem',
            bottom: isNarrow ? '0.5rem' : 'auto',
            left: isNarrow ? '0.5rem' : 'auto',
            width: isNarrow ? 'auto' : 'min(400px, calc(100vw - 2rem))',
            backgroundColor: 'var(--surface-raised)',
            borderRadius: '16px',
            padding: '1.25rem',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
            border: '2px solid var(--christmas-green)',
            display: 'grid',
            gap: '1rem',
            zIndex: 900,
            ...(isNarrow ? { position: 'fixed' as const, maxHeight: '60vh', overflowY: 'auto' as const } : {}),
          }}
        >
          <h2 id="route-setup-heading" style={{ margin: 0, fontSize: '1.25rem', color: 'var(--santa-red)', fontFamily: 'var(--font-display)' }}>
            Set up your run
          </h2>
          <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--neutral-600)' }}>
            Name it and choose when it starts. Then add stops by searching an address or clicking the map.
          </p>
          <label htmlFor={FIELD_IDS.setupName} style={{ display: 'grid', gap: '0.375rem', fontWeight: 600, fontSize: '0.875rem' }}>
            Run name
            <input
              id={FIELD_IDS.setupName}
              type="text"
              value={route.name}
              onChange={(e) => updateMetadata({ name: e.target.value })}
              placeholder={`e.g., Christmas Eve ${new Date().getFullYear()} - North Route`}
              required
              autoFocus
              style={setupInputStyle}
            />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <label htmlFor={FIELD_IDS.setupDate} style={{ display: 'grid', gap: '0.375rem', fontWeight: 600, fontSize: '0.875rem' }}>
              Date
              <input
                id={FIELD_IDS.setupDate}
                type="date"
                value={route.date}
                onChange={(e) => updateMetadata({ date: e.target.value })}
                required
                style={setupInputStyle}
              />
            </label>
            <label htmlFor={FIELD_IDS.setupStartTime} style={{ display: 'grid', gap: '0.375rem', fontWeight: 600, fontSize: '0.875rem' }}>
              Start time
              <input
                id={FIELD_IDS.setupStartTime}
                type="time"
                value={route.startTime}
                onChange={(e) => updateMetadata({ startTime: e.target.value })}
                required
                style={setupInputStyle}
              />
            </label>
          </div>
          {route.date && isDateInPast(route.date) && (
            <p role="alert" style={{ margin: 0, fontSize: '0.8125rem', color: COLORS.summerGoldText }}>
              This date has passed. Choose a current or future date.
            </p>
          )}
          <button
            type="submit"
            disabled={!setupReady}
            style={{
              padding: '0.8rem 1rem',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: setupReady ? 'var(--santa-red)' : 'var(--neutral-300)',
              color: setupReady ? 'white' : 'var(--neutral-600)',
              fontWeight: 700,
              fontSize: '1rem',
              cursor: setupReady ? 'pointer' : 'not-allowed',
            }}
          >
            Continue to stops
          </button>
        </form>
      )}

      {/* Phones: address search directly under the header, so stops can be added straight away.
          It sits in the phone's column layout (order 1, after the header) rather than at a fixed offset. */}
      {isNarrow && !showSetupStep && (
        <div
          role="search"
          aria-label="Add a stop by address"
          style={{ order: 1, padding: '0.5rem 0.75rem', backgroundColor: 'var(--surface-raised)' }}
        >
          <AddressSearch
            onSelect={handleAddressSelect}
            proximity={route.waypoints.length > 0 ? route.waypoints[route.waypoints.length - 1].coordinates : undefined}
            placeholder="Search an address to add a stop"
          />
        </div>
      )}

      {/* Floating Right Sidebar Panel */}
      <div 
        className="route-editor-sidebar"
        style={{
        position: 'absolute',
        top: '7rem',
        right: '1rem',
        bottom: '1rem',
        width: 'min(400px, calc(100vw - 2rem))',
        maxWidth: 'calc(100vw - 5rem)', // Leave room for map controls on the right
        backgroundColor: 'rgba(255, 255, 255, 0.95)',
        backdropFilter: 'blur(10px)',
        borderRadius: '16px',
        padding: '1.5rem',
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
        border: '2px solid var(--christmas-green)',
        overflowY: 'auto',
        flexDirection: 'column',
        gap: '1.5rem',
        zIndex: 900, // Lower than map controls (which are typically 1000)
        display: showSetupStep ? 'none' : 'flex',
      }}>
        {/* Route Metadata Form */}
        <div>
          <h3 style={{ 
            margin: '0 0 1rem 0', 
            fontSize: '1.125rem', 
            color: 'var(--fire-red)',
            fontFamily: 'var(--font-heading)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}>
            <span>🎄</span> Route Details
          </h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <label htmlFor={FIELD_IDS.name} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.875rem' }}>
                Route Name *
              </label>
              <input
                id={FIELD_IDS.name}
                type="text"
                value={route.name}
                onChange={(e) => updateMetadata({ name: e.target.value })}
                placeholder={`e.g., Christmas Eve ${new Date().getFullYear()} - North Route`}
                style={{
                  width: '100%',
                  padding: '0.75rem',
                  border: '1px solid #e0e0e0',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label htmlFor={FIELD_IDS.description} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.875rem' }}>
                Description
              </label>
              <textarea
                id={FIELD_IDS.description}
                value={route.description || ''}
                onChange={(e) => updateMetadata({ description: e.target.value })}
                placeholder="Brief description of the route..."
                rows={3}
                style={{
                  width: '100%',
                  padding: '0.75rem',
                  border: '1px solid #e0e0e0',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  fontFamily: 'inherit',
                  resize: 'vertical',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div>
                <label htmlFor={FIELD_IDS.date} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.875rem' }}>
                  Date *
                </label>
                <input
                  id={FIELD_IDS.date}
                  type="date"
                  value={route.date}
                  onChange={(e) => updateMetadata({ date: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    border: `1px solid ${isDateInPast(route.date) ? COLORS.summerGold : '#e0e0e0'}`,
                    borderRadius: '8px',
                    fontSize: '1rem',
                    boxSizing: 'border-box',
                  }}
                />
                {isDateInPast(route.date) && (
                  <p style={{ margin: '0.375rem 0 0 0', fontSize: '0.75rem', color: COLORS.summerGoldText }}>
                    ⚠️ This date has passed — you can save as a draft, but you'll need a current or future date to publish.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={FIELD_IDS.startTime} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.875rem' }}>
                  Start Time *
                </label>
                <input
                  id={FIELD_IDS.startTime}
                  type="time"
                  value={route.startTime}
                  onChange={(e) => updateMetadata({ startTime: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    border: '1px solid #e0e0e0',
                    borderRadius: '8px',
                    fontSize: '1rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>

            <div style={{ marginTop: '1rem' }}>
              <label htmlFor={FIELD_IDS.timeZone} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, fontSize: '0.875rem' }}>
                Time zone
              </label>
              <select
                id={FIELD_IDS.timeZone}
                value={route.timeZone ?? ''}
                aria-describedby={`${FIELD_IDS.timeZone}-hint`}
                onChange={(e) => {
                  zoneOverriddenRef.current = true;
                  updateMetadata({ timeZone: e.target.value || undefined });
                }}
                style={{
                  width: '100%',
                  padding: '0.75rem',
                  border: '1px solid #e0e0e0',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                  background: '#fff',
                }}
              >
                {!route.timeZone && <option value="">Set from the start point</option>}
                {timeZoneOptions.map((zone) => (
                  <option key={zone} value={zone}>{zone.replace(/_/g, ' ')}</option>
                ))}
              </select>
              <p id={`${FIELD_IDS.timeZone}-hint`} style={{ margin: '0.375rem 0 0 0', fontSize: '0.75rem', color: '#616161' }}>
                {startZone
                  ? (route.timeZone && route.timeZone !== startZone
                    ? <>The start point is in {startZone.replace(/_/g, ' ')}. </>
                    : <>Set from the start point. </>)
                  : <>Set automatically when you place the first stop. </>}
                {zonePreview && <>Start shows as {zonePreview}.</>}
                {startZone && route.timeZone && route.timeZone !== startZone && (
                  <>
                    {' '}
                    <button
                      type="button"
                      onClick={() => {
                        zoneOverriddenRef.current = false;
                        updateMetadata({ timeZone: startZone });
                      }}
                      style={{ background: 'none', border: 'none', padding: 0, color: 'var(--fire-red)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
                    >
                      Use the start point&apos;s zone
                    </button>
                  </>
                )}
              </p>
            </div>
          </div>
        </div>

        {/* Address Search — on phones this lives in the top search bar instead */}
        {!isNarrow && (
        <div>
          <h3 style={{ 
            margin: '0 0 1rem 0', 
            fontSize: '1.125rem', 
            color: 'var(--fire-red)',
            fontFamily: 'var(--font-heading)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}>
            <span>📍</span> Add Waypoint
          </h3>
          <AddressSearch
            onSelect={handleAddressSelect}
            proximity={route.waypoints.length > 0 ? route.waypoints[route.waypoints.length - 1].coordinates : undefined}
            placeholder="Search for an address..."
          />
          <p style={{ margin: '0.5rem 0 0 0', fontSize: '0.875rem', color: '#616161' }}>
            Or click on the map to add a waypoint
          </p>
        </div>
        )}

        {/* Waypoints List — sits directly under Add Waypoint (the list an
            organizer works with most); Route Tools + Advanced settings follow */}
        <div>
          <h3 style={{
            margin: '0 0 1rem 0', 
            fontSize: '1.125rem', 
            color: 'var(--fire-red)',
            fontFamily: 'var(--font-heading)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}>
            <span>🎁</span> Waypoints ({route.waypoints.length})
          </h3>
          <WaypointList
            waypoints={route.waypoints}
            onReorder={moveWaypoint}
            onEdit={handleEditWaypoint}
            onDelete={handleDeleteWaypoint}
            editable={true}
            showETA={!!route.geometry && !!route.navigationSteps}
          />
        </div>

        {/* Map Controls Section */}
        <div>
          <h3 style={{ 
            margin: '0 0 1rem 0', 
            fontSize: '1.125rem', 
            color: 'var(--fire-red)',
            fontFamily: 'var(--font-heading)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}>
            <span>🛠️</span> Route Tools
          </h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {/* The driving path is planned automatically as stops change; a
                Re-plan control appears beside Publish only if planning fails.
                On phones, Navigate and Save as Template live here so the
                bottom action bar stays to one row. */}
            {isNarrow && (navigateButton || templateButton) && (
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {navigateButton}
                {templateButton}
              </div>
            )}

            {/* Optimize Route Order Button — shown when 3+ waypoints */}
            {route.waypoints.length >= 3 && !optimizationComparison && (
              <button
                onClick={tspOptimizeRoute}
                disabled={isOptimizing}
                style={{
                  width: '100%',
                  padding: '0.875rem 1.5rem',
                  background: isOptimizing
                    ? 'linear-gradient(135deg, #9e9e9e 0%, #757575 100%)'
                    : 'linear-gradient(135deg, #FFA726 0%, #F57C00 100%)',
                  color: isOptimizing ? 'white' : COLORS.summerGoldInk,
                  border: 'none',
                  borderRadius: '12px',
                  fontWeight: 600,
                  fontSize: '1rem',
                  cursor: isOptimizing ? 'not-allowed' : 'pointer',
                  boxShadow: '0 4px 12px rgba(255, 167, 38, 0.4)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                }}
              >
                {isOptimizing ? '🔄 Optimising...' : '✨ Optimise Route Order'}
              </button>
            )}

            {/* Before/after comparison panel */}
            {optimizationComparison && (
              <div style={{
                backgroundColor: '#fffde7',
                border: '2px solid #FFA726',
                borderRadius: '12px',
                padding: '1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
              }}>
                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#BF360C', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  ✨ Route Order Optimisation
                </div>

                {/* Comparison rows */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', fontSize: '0.875rem' }}>
                  <div style={{
                    padding: '0.625rem',
                    backgroundColor: 'white',
                    borderRadius: '8px',
                    border: '1px solid #e0e0e0',
                  }}>
                    <div style={{ color: '#616161', marginBottom: '0.25rem', fontWeight: 600 }}>Current order</div>
                    {optimizationComparison.originalDistance !== undefined ? (
                      <>
                        <div>🛣️ {formatDistance(optimizationComparison.originalDistance)}</div>
                        {optimizationComparison.originalDuration !== undefined && (
                          <div>⏱️ {formatDuration(optimizationComparison.originalDuration)}</div>
                        )}
                      </>
                    ) : (
                      <div style={{ color: '#757575', fontStyle: 'italic' }}>Not yet planned</div>
                    )}
                  </div>

                  <div style={{
                    padding: '0.625rem',
                    backgroundColor: '#e8f5e9',
                    borderRadius: '8px',
                    border: '1px solid #a5d6a7',
                  }}>
                    <div style={{ color: '#2e7d32', marginBottom: '0.25rem', fontWeight: 600 }}>Optimised order</div>
                    <div>🛣️ {formatDistance(optimizationComparison.optimizedDistance)}</div>
                    <div>⏱️ {formatDuration(optimizationComparison.optimizedDuration)}</div>
                  </div>
                </div>

                {/* Savings callout */}
                {optimizationComparison.originalDistance !== undefined &&
                  optimizationComparison.optimizedDistance < optimizationComparison.originalDistance && (() => {
                    const { originalDuration, optimizedDuration } = optimizationComparison;
                    const durationSaving =
                      originalDuration !== undefined && originalDuration > optimizedDuration
                        ? ` / ~${formatDuration(originalDuration - optimizedDuration)}`
                        : '';
                    return (
                      <div style={{ fontSize: '0.875rem', color: '#2e7d32', fontWeight: 600, textAlign: 'center' }}>
                        🎉 Save ~{formatDistance(optimizationComparison.originalDistance - optimizationComparison.optimizedDistance)}
                        {durationSaving}
                      </div>
                    );
                  })()
                }

                {/* New waypoint order preview */}
                <div style={{ fontSize: '0.8125rem', color: '#616161' }}>
                  <div style={{ fontWeight: 600, marginBottom: '0.25rem' }}>New stop order:</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem' }}>
                    {optimizationComparison.optimizedWaypoints.map((wp, idx) => (
                      <span
                        key={wp.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.2rem',
                          padding: '0.125rem 0.375rem',
                          borderRadius: '999px',
                          backgroundColor: idx === 0 || idx === optimizationComparison.optimizedWaypoints.length - 1
                            ? '#D32F2F' : '#FFA726',
                          color: idx === 0 || idx === optimizationComparison.optimizedWaypoints.length - 1 ? 'white' : COLORS.summerGoldInk,
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {/* Truncated to ~18 chars to fit pill badges in the sidebar */}
                        {idx + 1}. {(wp.name || wp.address?.split(',')[0] || `Stop ${idx + 1}`).slice(0, 18)}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Accept / Reject */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                  <button
                    onClick={rejectOptimization}
                    style={{
                      padding: '0.625rem',
                      border: '1px solid #e0e0e0',
                      borderRadius: '8px',
                      background: 'white',
                      color: '#424242',
                      cursor: 'pointer',
                      fontWeight: 600,
                      fontSize: '0.875rem',
                    }}
                  >
                    ✖ Keep Current
                  </button>
                  <button
                    onClick={acceptOptimization}
                    style={{
                      padding: '0.625rem',
                      border: 'none',
                      borderRadius: '8px',
                      background: `linear-gradient(135deg, ${COLORS.christmasGreenText} 0%, ${COLORS.christmasGreenDeep} 100%)`,
                      color: 'white',
                      cursor: 'pointer',
                      fontWeight: 600,
                      fontSize: '0.875rem',
                      boxShadow: '0 2px 8px rgba(67, 160, 71, 0.4)',
                    }}
                  >
                    ✔ Apply Optimised
                  </button>
                </div>
              </div>
            )}
            
            {/* Auto-Zoom Toggle */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0.75rem',
              backgroundColor: '#f5f5f5',
              borderRadius: '8px',
              border: '1px solid #e0e0e0',
            }}>
              <label 
                htmlFor="auto-zoom-toggle" 
                style={{ 
                  fontSize: '0.875rem', 
                  fontWeight: 500,
                  color: '#424242',
                  cursor: 'pointer',
                }}
              >
                Auto-zoom to fit markers
              </label>
              <input
                id="auto-zoom-toggle"
                type="checkbox"
                checked={autoZoom}
                onChange={(e) => setAutoZoom(e.target.checked)}
                style={{
                  width: '20px',
                  height: '20px',
                  cursor: 'pointer',
                }}
              />
            </div>
          </div>
        </div>

        {/* Advanced Navigation Settings — set-once tuning, kept below the
            sections organizers work in every session */}
        <details style={{
          border: '1px solid #e0e0e0',
          borderRadius: '8px',
          padding: '1rem',
          backgroundColor: '#fafafa',
        }}>
          <summary style={{
            cursor: 'pointer',
            fontWeight: 600,
            fontSize: '1rem',
            color: '#616161',
            userSelect: 'none',
          }}>
            ⚙️ Advanced Navigation Settings
          </summary>
          <div style={{ marginTop: '1rem', display: 'grid', gap: '1rem' }}>
            <div>
              <label htmlFor={FIELD_IDS.walkingSpeed} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, color: '#616161' }}>
                Walking Speed (km/h)
              </label>
              <input
                id={FIELD_IDS.walkingSpeed}
                type="number"
                min="1"
                max="10"
                step="0.5"
                value={route.navigationSettings?.walkingSpeedKmh ?? DEFAULT_NAVIGATION_SETTINGS.walkingSpeedKmh}
                onChange={(e) => updateMetadata({
                  navigationSettings: {
                    ...DEFAULT_NAVIGATION_SETTINGS,
                    ...route.navigationSettings,
                    walkingSpeedKmh: parseNumberInput(e.target.value, DEFAULT_NAVIGATION_SETTINGS.walkingSpeedKmh),
                  }
                })}
                style={{
                  width: '100%',
                  padding: '0.75rem',
                  border: '1px solid #e0e0e0',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                }}
              />
              <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.75rem', color: '#616161' }}>
                Average speed for Santa's slow-moving route (default: {DEFAULT_NAVIGATION_SETTINGS.walkingSpeedKmh} km/h)
              </p>
            </div>
            <div>
              <label htmlFor={FIELD_IDS.stopDuration} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, color: '#616161' }}>
                Stop Duration (minutes)
              </label>
              <input
                id={FIELD_IDS.stopDuration}
                type="number"
                min="0"
                max="30"
                step="1"
                value={route.navigationSettings?.stopDurationMinutes ?? DEFAULT_NAVIGATION_SETTINGS.stopDurationMinutes}
                onChange={(e) => updateMetadata({
                  navigationSettings: {
                    ...DEFAULT_NAVIGATION_SETTINGS,
                    ...route.navigationSettings,
                    // 0 is valid: a drive-past run with no stopping time.
                    stopDurationMinutes: parseNumberInput(e.target.value, DEFAULT_NAVIGATION_SETTINGS.stopDurationMinutes, { allowZero: true, integer: true }),
                  }
                })}
                style={{
                  width: '100%',
                  padding: '0.75rem',
                  border: '1px solid #e0e0e0',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                }}
              />
              <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.75rem', color: '#616161' }}>
                Time spent at each waypoint (default: {DEFAULT_NAVIGATION_SETTINGS.stopDurationMinutes} min)
              </p>
            </div>
            <div>
              <label htmlFor={FIELD_IDS.transitSpeed} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600, color: '#616161' }}>
                Transit Speed (km/h)
              </label>
              <input
                id={FIELD_IDS.transitSpeed}
                type="number"
                min="40"
                max="100"
                step="5"
                value={route.navigationSettings?.transitSpeedKmh ?? DEFAULT_NAVIGATION_SETTINGS.transitSpeedKmh}
                onChange={(e) => updateMetadata({
                  navigationSettings: {
                    ...DEFAULT_NAVIGATION_SETTINGS,
                    ...route.navigationSettings,
                    transitSpeedKmh: parseNumberInput(e.target.value, DEFAULT_NAVIGATION_SETTINGS.transitSpeedKmh, { integer: true }),
                  }
                })}
                style={{
                  width: '100%',
                  padding: '0.75rem',
                  border: '1px solid #e0e0e0',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                }}
              />
              <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.75rem', color: '#616161' }}>
                Speed for high-speed road segments (≥60 km/h, default: {DEFAULT_NAVIGATION_SETTINGS.transitSpeedKmh} km/h)
              </p>
            </div>
          </div>
        </details>
      </div>

      {/* Mobile: Vertical Layout on Small Screens, Floating Panels on Larger Screens */}
      <style>
        {`
          .route-editor-container {
            overflow: hidden;
          }

          @media ${NARROW_QUERY} {
            /* The whole editor is one scrolling column on phones. */
            .route-editor-container {
              display: flex;
              flex-direction: column;
              overflow-y: auto;
              overflow-x: hidden;
              -webkit-overflow-scrolling: touch;
              overscroll-behavior-y: contain;
              /* Never taller or wider than the space it is given (the dev
                 banner pushes it down 40px), or the bottom bar is cut off. */
              max-height: 100%;
              width: 100% !important;
            }

            .route-editor-map {
              position: relative !important;
              inset: auto !important;
              height: 45vh;
              min-height: 260px;
              flex-shrink: 0;
              order: 2;
            }

            /* Compact one-row header; the actions live in the bottom bar. */
            .route-editor-header {
              position: relative !important;
              top: auto !important;
              left: auto !important;
              right: auto !important;
              margin: 0;
              padding: 0.5rem 0.75rem !important;
              border: none !important;
              border-bottom: 2px solid var(--summer-gold) !important;
              border-radius: 0 !important;
              order: 1;
              box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
            }

            .route-editor-title {
              font-size: 1.05rem !important;
            }

            .route-editor-actionbar {
              padding-left: max(0.75rem, env(safe-area-inset-left)) !important;
              padding-right: max(0.75rem, env(safe-area-inset-right)) !important;
            }

            .route-editor-sidebar {
              position: relative !important;
              top: auto !important;
              right: auto !important;
              bottom: auto !important;
              left: auto !important;
              width: 100% !important;
              max-width: none !important;
              max-height: none !important;
              box-sizing: border-box;
              overflow: visible !important;
              padding: 1rem !important;
              border: none !important;
              border-radius: 0;
              order: 3;
              flex-shrink: 0;
              box-shadow: none;
              border-top: 1px solid #e0e0e0 !important;
            }
          }

          /* Sideways phone: keep the map short so the form is reachable. */
          @media (max-height: 500px) {
            .route-editor-map {
              height: 55vh;
              min-height: 180px;
            }
          }
        `}
      </style>

      {/* Phones: compact sticky bottom action bar with the save status and
          the publish blocker always visible above the buttons. */}
      {isNarrow && !showSetupStep && (
        <div
          className="route-editor-actionbar"
          style={{
            order: 4,
            position: 'sticky',
            bottom: 0,
            zIndex: 1000,
            backgroundColor: 'var(--surface-raised)',
            borderTop: '1px solid #e0e0e0',
            boxShadow: '0 -2px 8px rgba(0, 0, 0, 0.1)',
            padding: '0.5rem 0.75rem calc(0.5rem + env(safe-area-inset-bottom))',
            display: 'grid',
            gap: '0.375rem',
          }}
        >
          {statusLine}
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 1fr', gap: '0.5rem' }}>
            {coreActions}
          </div>
        </div>
      )}

      {/* Undo for the last deleted stop (in-page, not a browser alert) */}
      {lastDeleted && (
        <div
          role="status"
          style={{
            position: 'fixed',
            left: '50%',
            bottom: isNarrow ? '7.5rem' : '1.5rem',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '0.625rem 0.75rem 0.625rem 1rem',
            backgroundColor: COLORS.neutral900,
            color: 'white',
            borderRadius: '10px',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.3)',
            zIndex: 1500,
            maxWidth: 'calc(100vw - 2rem)',
            fontSize: '0.875rem',
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Removed {lastDeleted.waypoint.name || `stop ${lastDeleted.index + 1}`}
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            style={{
              padding: '0.375rem 0.75rem',
              border: '1px solid white',
              borderRadius: '6px',
              background: 'transparent',
              color: 'white',
              fontWeight: 700,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            Undo
          </button>
        </div>
      )}

      {/* Stop edit dialog */}
      {editingWaypoint && (
        <WaypointEditModal
          key={editingWaypoint.id}
          initialName={editingWaypoint.name || ''}
          initialNotes={editingWaypoint.notes || ''}
          onSave={handleSaveWaypointEdit}
          onClose={closeWaypointModal}
        />
      )}

      {/* Post-publish share moment: link + QR while sharing intent is highest.
          Closing it returns to the editor, which now shows the run as published. */}
      {publishedRoute && (
        <ShareModal
          route={publishedRoute}
          isOpen={true}
          onClose={closeShareModal}
        />
      )}
    </div>
  );
}
