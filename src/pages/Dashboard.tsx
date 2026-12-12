import { useState, useMemo, useCallback, useEffect, useId, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Download, FolderOpen, MoreHorizontal, Plus, Settings, SlidersHorizontal, Upload } from 'lucide-react';
import { useRoutes } from '../hooks';
import { useDialog } from '../components/ui/dialogContext';
import { RouteStatusBadge, ShareModal, SEO, DashboardSkeleton, AppLayout, HighlightedText, OnboardingChecklist, ImportModal, ExportMenu, EntitlementBanner, NextRunStrip } from '../components';
import type { Route, RouteStatus } from '../types';
import { formatDistance, formatDuration } from '../utils/mapbox';
import { primeGeolocationPermission } from '../utils/primeGeolocation';
import {
  isApproachingAutoArchive,
  daysUntilAutoArchive,
  DEFAULT_ARCHIVE_THRESHOLD_DAYS,
  searchRoutes,
  findNextRun,
  formatRouteDateTime,
  filterRoutes,
  sortRoutes,
  canEditRoute,
  type RouteFilterOptions,
  type RouteSortOptions,
} from '../utils/routeHelpers';
import { useBrigade } from '../context';
import './Dashboard.css';

/** Upcoming runs first (live, then soonest), past runs after. */
const DEFAULT_SORT: RouteSortOptions = { field: 'upcoming', order: 'asc' };

interface RouteActionsMenuProps {
  brigadeId?: string;
  onImport: () => void;
  onExport: () => void;
}

/**
 * One overflow menu for the less frequent route actions: template library,
 * import, export and brigade settings. A disclosure (button + list) that
 * closes on Escape, on an outside click and after choosing an item.
 */
function RouteActionsMenu({ brigadeId, onImport, onExport }: RouteActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div className="dash-menu" ref={wrapperRef}>
      <button
        ref={buttonRef}
        type="button"
        className="ui-btn ui-btn--secondary ui-btn--sm"
        aria-label="More route actions"
        title="Templates, import, export and settings"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(v => !v)}
      >
        <MoreHorizontal size={20} aria-hidden="true" />
      </button>
      <ul id={listId} className="dash-menu__list" hidden={!open}>
        <li>
          <Link to="/templates" className="dash-menu__item" aria-label="Browse route template library" onClick={close}>
            <FolderOpen size={18} aria-hidden="true" /> Templates
          </Link>
        </li>
        <li>
          <button
            type="button"
            className="dash-menu__item"
            aria-label="Import routes from a backup, GPX or KML file"
            onClick={() => { close(); onImport(); }}
          >
            <Upload size={18} aria-hidden="true" /> Import
          </button>
        </li>
        <li>
          <button
            type="button"
            className="dash-menu__item"
            aria-label="Export all brigade routes"
            onClick={() => { close(); onExport(); }}
          >
            <Download size={18} aria-hidden="true" /> Export
          </button>
        </li>
        {brigadeId && (
          <li>
            <Link to={`/dashboard/${brigadeId}/settings`} className="dash-menu__item" aria-label="Brigade settings" onClick={close}>
              <Settings size={18} aria-hidden="true" /> Settings
            </Link>
          </li>
        )}
      </ul>
    </div>
  );
}

function canShareRoute(status: RouteStatus): boolean {
  return status === 'published' || status === 'active' || status === 'completed';
}

export function Dashboard() {
  const navigate = useNavigate();
  const { routes, isLoading, error, archiveRoute, restoreRoute, saveRoute } = useRoutes();
  const { brigade, refreshBrigade, isEntitled } = useBrigade();
  const dialog = useDialog();
  const [searchParams, setSearchParams] = useSearchParams();

  // Returning from Stripe Checkout: refresh the brigade so the webhook-updated
  // subscription state is reflected, then clear the query param.
  useEffect(() => {
    if (searchParams.get('checkout') === 'success') {
      refreshBrigade();
      const next = new URLSearchParams(searchParams);
      next.delete('checkout');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, refreshBrigade]);
  const [filterStatus, setFilterStatus] = useState<RouteStatus | 'all'>('all');
  const [shareModalRoute, setShareModalRoute] = useState<Route | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // Search and filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<RouteFilterOptions>({});
  const [sortOptions, setSortOptions] = useState<RouteSortOptions>(DEFAULT_SORT);

  // Resolve brigade archive threshold (must be positive, fallback to default)
  const archiveThreshold =
    brigade?.archiveThresholdDays != null && brigade.archiveThresholdDays > 0
      ? brigade.archiveThresholdDays
      : DEFAULT_ARCHIVE_THRESHOLD_DAYS;

  // Non-archived routes (shown in 'all' and other status tabs)
  const activeRoutes = routes.filter(r => r.status !== 'archived');
  const nextRun = useMemo(() => findNextRun(routes), [routes]);

  // Apply search, filter, and sort with useMemo for performance
  const filteredRoutes = useMemo(() => {
    // Start with base routes based on status filter
    let filtered = filterStatus === 'all'
      ? activeRoutes
      : filterStatus === 'archived'
      ? routes.filter(r => r.status === 'archived')
      : routes.filter(r => r.status === filterStatus);

    // Apply search query
    if (searchQuery.trim()) {
      filtered = filtered.filter(route => searchRoutes(route, searchQuery));
    }

    // Apply advanced filters
    filtered = filtered.filter(route => filterRoutes(route, filters));

    // Apply sorting
    return sortRoutes(filtered, sortOptions);
  }, [routes, activeRoutes, filterStatus, searchQuery, filters, sortOptions]);

  const statusCounts = {
    all: activeRoutes.length,
    draft: routes.filter(r => r.status === 'draft').length,
    published: routes.filter(r => r.status === 'published').length,
    active: routes.filter(r => r.status === 'active').length,
    completed: routes.filter(r => r.status === 'completed').length,
    archived: routes.filter(r => r.status === 'archived').length,
  };

  // Routes approaching auto-archive (within 7 days of threshold)
  const approachingArchive = activeRoutes.filter(r => isApproachingAutoArchive(r, archiveThreshold));

  const handleArchive = async (e: React.MouseEvent, routeId: string) => {
    e.stopPropagation();
    setArchivingId(routeId);
    try {
      await archiveRoute(routeId);
    } catch {
      await dialog.alert('Failed to archive route. Please try again.');
    } finally {
      setArchivingId(null);
    }
  };

  const handleRestore = async (e: React.MouseEvent, routeId: string) => {
    e.stopPropagation();
    setRestoringId(routeId);
    try {
      await restoreRoute(routeId);
    } catch {
      await dialog.alert('Failed to restore route. Please try again.');
    } finally {
      setRestoringId(null);
    }
  };

  // Debounced search handler for performance
  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
  }, []);

  const clearFilters = useCallback(() => {
    setSearchQuery('');
    setFilters({});
    setSortOptions(DEFAULT_SORT);
  }, []);

  const hasActiveFilters = searchQuery.trim() !== '' ||
    Object.keys(filters).some(key => {
      const value = filters[key as keyof RouteFilterOptions];
      return value !== undefined && (Array.isArray(value) ? value.length > 0 : true);
    });

  if (isLoading) {
    return (
      <>
        <SEO title="Dashboard" description="Manage your Santa Run routes" />
        <DashboardSkeleton />
      </>
    );
  }

  if (error) {
    return (
      <>
        <SEO title="Dashboard" description="Manage your Santa Run routes" />
        <div style={{ 
          padding: '2rem', 
          textAlign: 'center', 
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '60vh',
        }}>
          <div style={{ fontSize: '64px', marginBottom: '1rem' }}>⚠️</div>
          <h2 style={{ color: '#d32f2f', marginBottom: '1rem' }}>Unable to Load Routes</h2>
          <p style={{ color: '#616161', maxWidth: '400px' }}>
            {error.message}
          </p>
          <button
            onClick={() => window.location.reload()}
            style={{
              marginTop: '1.5rem',
              padding: '0.75rem 1.5rem',
              background: 'linear-gradient(135deg, #D32F2F 0%, #B71C1C 100%)',
              color: 'white',
              border: 'none',
              borderRadius: '12px',
              fontSize: '1rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            🔄 Retry
          </button>
        </div>
      </>
    );
  }

  const statusTabs = ['all', 'draft', 'published', 'active', 'completed', 'archived'] as const;
  const numberField = (
    label: string,
    key: 'minStops' | 'maxStops',
  ) => (
    <label className="dash-filters__field">
      <span>{label}</span>
      <input
        type="number"
        min="0"
        placeholder="Any"
        value={filters[key] || ''}
        onChange={(e) => setFilters({ ...filters, [key]: e.target.value ? parseInt(e.target.value) : undefined })}
      />
    </label>
  );
  const distanceField = (label: string, key: 'minDistance' | 'maxDistance') => (
    <label className="dash-filters__field">
      <span>{label}</span>
      <input
        type="number"
        min="0"
        step="0.1"
        placeholder="Any"
        value={filters[key] ? (filters[key] / 1000).toFixed(1) : ''}
        onChange={(e) => setFilters({ ...filters, [key]: e.target.value ? parseFloat(e.target.value) * 1000 : undefined })}
      />
    </label>
  );

  return (
    <>
      <SEO title="Dashboard" description="Manage your Santa Run routes - Plan and track Christmas routes for your brigade or community group" />
      <AppLayout>
      <div className="dash">
      <div className="dash__inner">
        <div className="christmas-lights dash__lights" />

        {/* Entitlement prompt — shown when the organisation is not entitled */}
        <EntitlementBanner />

        {/* (a) Up next: one compact strip; secondary actions sit behind "More". */}
        {nextRun && <NextRunStrip route={nextRun} onShare={setShareModalRoute} />}

        {/* (b) Routes: section header, toolbar, status tabs, list. */}
        <section className="dash-routes" aria-labelledby="dash-routes-heading">
          <header className="dash-head">
            <div className="dash-head__text">
              <h1 id="dash-routes-heading" className="dash-head__title">
                <span aria-hidden="true">🎅</span> Santa run routes
              </h1>
              <span className="dash-head__count">
                {statusCounts.all} {statusCounts.all === 1 ? 'route' : 'routes'}
              </span>
            </div>
            <div className="dash-head__actions">
              {isEntitled ? (
                <Link
                  to="/routes/new"
                  aria-label="Create new Santa Run route"
                  className="ui-btn ui-btn--primary ui-btn--sm dash-head__create"
                >
                  <Plus size={18} aria-hidden="true" /> Create route
                </Link>
              ) : (
                // Not entitled: soft-gate the action so members hit the entitlement prompt
                // (rendered in EntitlementBanner above) rather than a 402 in the editor.
                <button
                  type="button"
                  aria-label="Enable Fire Santa Run to create new routes"
                  title="Fire Santa Run must be enabled for your organisation to create routes"
                  disabled
                  className="ui-btn ui-btn--primary ui-btn--sm"
                >
                  <span aria-hidden="true">🔒</span> Create route
                </button>
              )}
              {/* (d) Templates, import, export and settings in one overflow menu. */}
              <RouteActionsMenu
                brigadeId={brigade?.id}
                onImport={() => setImportModalOpen(true)}
                onExport={() => setExportMenuOpen(true)}
              />
            </div>
          </header>

          {/* Search, sort and filters */}
          <div className="dash-toolbar">
            <div className="dash-toolbar__search">
              <input
                type="search"
                placeholder="Search by name, description or address"
                value={searchQuery}
                onChange={handleSearchChange}
                aria-label="Search routes"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="dash-toolbar__clear-search"
                >
                  ✕
                </button>
              )}
            </div>
            <div className="dash-toolbar__controls">
              <select
                value={`${sortOptions.field}-${sortOptions.order}`}
                onChange={(e) => {
                  const [field, order] = e.target.value.split('-') as [typeof sortOptions.field, typeof sortOptions.order];
                  setSortOptions({ field, order });
                }}
                aria-label="Sort routes"
                className="dash-toolbar__sort"
              >
                <option value="upcoming-asc">Upcoming first</option>
                <option value="date-desc">Newest first</option>
                <option value="date-asc">Oldest first</option>
                <option value="name-asc">Name A–Z</option>
                <option value="name-desc">Name Z–A</option>
                <option value="distance-asc">Shortest first</option>
                <option value="distance-desc">Longest first</option>
                <option value="views-desc">Most views</option>
                <option value="views-asc">Least views</option>
              </select>
              <button
                type="button"
                onClick={() => setShowFilters(!showFilters)}
                aria-label={showFilters ? 'Hide filters' : 'Show filters'}
                aria-expanded={showFilters}
                className={`ui-btn ui-btn--secondary ui-btn--sm dash-toolbar__filters ${showFilters ? 'dash-toolbar__filters--on' : ''}`}
              >
                <SlidersHorizontal size={18} aria-hidden="true" /> Filters
              </button>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  aria-label="Clear all filters"
                  className="ui-btn ui-btn--ghost ui-btn--sm"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {showFilters && (
            <div className="dash-filters">
              <label className="dash-filters__field">
                <span>Date from</span>
                <input
                  type="date"
                  value={filters.dateFrom || ''}
                  onChange={(e) => setFilters({ ...filters, dateFrom: e.target.value || undefined })}
                />
              </label>
              <label className="dash-filters__field">
                <span>Date to</span>
                <input
                  type="date"
                  value={filters.dateTo || ''}
                  onChange={(e) => setFilters({ ...filters, dateTo: e.target.value || undefined })}
                />
              </label>
              {distanceField('Min distance (km)', 'minDistance')}
              {distanceField('Max distance (km)', 'maxDistance')}
              {numberField('Min stops', 'minStops')}
              {numberField('Max stops', 'maxStops')}
            </div>
          )}

          {/* Status filter tabs */}
          <nav aria-label="Route status filters" className="dash-tabs" role="tablist">
            {statusTabs.map(status => {
              const isSelected = filterStatus === status;
              const tabLabel = status === 'all' ? 'All' : status.charAt(0).toUpperCase() + status.slice(1);
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setFilterStatus(status)}
                  role="tab"
                  aria-selected={isSelected}
                  aria-label={`Show ${status} routes (${statusCounts[status]})`}
                  className={`dash-tabs__tab ${isSelected ? 'dash-tabs__tab--on' : ''} ${status === 'archived' ? 'dash-tabs__tab--archived' : ''}`}
                >
                  {tabLabel} <span className="dash-tabs__count">{statusCounts[status]}</span>
                </button>
              );
            })}
          </nav>

          {/* Auto-archive notification banner */}
          {approachingArchive.length > 0 && filterStatus !== 'archived' && (
            <div role="alert" className="dash-archive-note">
              <span aria-hidden="true">⏳</span>
              <div>
                <strong>Auto-archive reminder</strong>{' '}
                {approachingArchive.length === 1
                  ? `"${approachingArchive[0].name}" will be automatically archived in ${daysUntilAutoArchive(approachingArchive[0], archiveThreshold)} day(s).`
                  : `${approachingArchive.length} completed routes will be automatically archived soon.`}
                {' '}You can archive them now or restore them later from the Archived tab.
              </div>
            </div>
          )}

          {/* Routes list */}
          {filteredRoutes.length === 0 ? (
            <div role="region" aria-label="No routes found" className="dash-empty">
              <div aria-hidden="true" className="dash-empty__icon">{filterStatus === 'archived' ? '📦' : '🎄'}</div>
              <h2 className="dash-empty__title">
                {filterStatus === 'all' ? 'No routes yet' : filterStatus === 'archived' ? 'No archived routes' : `No ${filterStatus} routes`}
              </h2>
              <p className="dash-empty__text">
                {filterStatus === 'archived'
                  ? 'Completed routes that have been archived will appear here.'
                  : <>Create your first Santa run route to get started! <span role="img" aria-label="Santa">🎅</span></>
                }
              </p>
              {filterStatus !== 'archived' && (
                <Link to="/routes/new" aria-label="Create your first route" className="ui-btn ui-btn--primary ui-btn--sm dash-head__create">
                  Create first route
                </Link>
              )}
            </div>
          ) : (
            <ul aria-label="Routes" className="dash-list">
              {filteredRoutes.map(route => {
                const shareable = canShareRoute(route.status);
                const editable = canEditRoute(route.status);
                return (
                <li
                  key={route.id}
                  className="dash-card"
                  // Mouse convenience only: the whole card is clickable, while the
                  // title link below is the keyboard/screen-reader entry point.
                  onClick={() => navigate(`/routes/${route.id}`)}
                >
                  <div className="dash-card__head">
                    <h3 className="dash-card__title">
                      <Link to={`/routes/${route.id}`} onClick={(e) => e.stopPropagation()}>
                        <HighlightedText text={route.name} query={searchQuery} />
                      </Link>
                    </h3>
                    <RouteStatusBadge status={route.status} />
                  </div>

                  {route.description && (
                    <p className="dash-card__desc">
                      <HighlightedText text={route.description} query={searchQuery} />
                    </p>
                  )}

                  <p className="dash-card__date">
                    <span aria-hidden="true">📅</span> {formatRouteDateTime(route.date, route.startTime)}
                  </p>

                  <dl className="dash-card__stats">
                    <div>
                      <dt>Stops</dt>
                      <dd>{route.waypoints.length}</dd>
                    </div>
                    <div>
                      <dt>Distance</dt>
                      <dd>{route.distance ? formatDistance(route.distance) : '—'}</dd>
                    </div>
                    <div>
                      <dt>Duration</dt>
                      <dd>{route.estimatedDuration ? formatDuration(route.estimatedDuration) : '—'}</dd>
                    </div>
                  </dl>

                  <div className="dash-card__actions">
                    {route.status === 'archived' ? (
                      <button
                        type="button"
                        onClick={(e) => handleRestore(e, route.id)}
                        disabled={restoringId === route.id}
                        aria-label={`Restore ${route.name} from archive`}
                        className="dash-card__btn dash-card__btn--restore"
                      >
                        {restoringId === route.id ? 'Restoring...' : '♻️ Restore'}
                      </button>
                    ) : (
                      <>
                        {/* Navigate doubles as the single "go live" action for
                            published (Start Run) and active (Resume Run) routes —
                            matches RouteDetail's primary action, with the same
                            confirm before making Santa live for the public. */}
                        {route.geometry && route.navigationSteps && route.navigationSteps.length > 0 && (() => {
                          const isGoLive = route.status === 'published' || route.status === 'active';
                          const label = route.status === 'active' ? '🔴 Resume Run' : route.status === 'published' ? '🚀 Start Run' : '🧭 Navigate';
                          return (
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (route.status === 'published') {
                                  const ok = await dialog.confirm({
                                    title: 'Start this run?',
                                    message: 'Starting this run will make Santa live for the public. The tracking page will show real-time location.',
                                    confirmLabel: 'Start run',
                                  });
                                  if (!ok) return;
                                  // The confirmed Start run is the one explicit action
                                  // that makes a run live; the navigator does not.
                                  try {
                                    await saveRoute({
                                      ...route,
                                      status: 'active',
                                      startedAt: new Date().toISOString(),
                                    });
                                  } catch {
                                    await dialog.alert('Failed to start the run. Please try again.');
                                    return;
                                  }
                                }
                                primeGeolocationPermission();
                                navigate(`/routes/${route.id}/navigate`);
                              }}
                              className={`dash-card__btn ${isGoLive ? 'dash-card__btn--golive' : 'dash-card__btn--navigate'}`}
                            >
                              {label}
                            </button>
                          );
                        })()}
                        {/* Edit — disabled for live (active) routes; published
                            routes get a "this is public" confirm first. */}
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (!canEditRoute(route.status)) return;
                            if (route.status === 'published') {
                              const ok = await dialog.confirm({
                                title: 'Edit a public run?',
                                message: 'This run is public. Changes will show on the tracking page and poster.',
                                confirmLabel: 'Continue editing',
                              });
                              if (!ok) return;
                            }
                            navigate(`/routes/${route.id}/edit`);
                          }}
                          disabled={!editable}
                          title={!editable ? 'This run is currently live — end it before making changes.' : undefined}
                          className="dash-card__btn dash-card__btn--edit"
                        >
                          {editable ? '✏️ Edit' : '🔒 Edit'}
                        </button>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            // Only allow sharing for published, active, or completed routes
                            if (shareable) {
                              setShareModalRoute(route);
                            } else {
                              await dialog.alert('Route must be published before sharing');
                            }
                          }}
                          className="dash-card__btn dash-card__btn--share"
                          disabled={route.status === 'draft'}
                        >
                          🔗 Share
                        </button>
                        {/* Archive button for completed routes */}
                        {route.status === 'completed' && (
                          <button
                            type="button"
                            onClick={(e) => handleArchive(e, route.id)}
                            disabled={archivingId === route.id}
                            aria-label={`Archive ${route.name}`}
                            className="dash-card__btn dash-card__btn--archive"
                          >
                            {archivingId === route.id ? 'Archiving...' : '📦 Archive'}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* (c) Getting started: compact, collapsible, below the list. Hidden
            for good once dismissed (stored per brigade) or once complete. */}
        {brigade && (
          <OnboardingChecklist
            brigade={brigade}
            routes={routes}
            defaultExpanded={routes.length === 0}
          />
        )}

      {/* Share Modal */}
      {shareModalRoute && (
        <ShareModal
          route={shareModalRoute}
          isOpen={true}
          onClose={() => setShareModalRoute(null)}
        />
      )}

      {/* Import Modal (#153) */}
      {importModalOpen && brigade && (
        <ImportModal
          brigadeId={brigade.id}
          existingRoutes={routes}
          onClose={() => setImportModalOpen(false)}
          onImport={async (importedRoutes) => {
            for (const route of importedRoutes) {
              await saveRoute(route);
            }
          }}
        />
      )}

      {/* Bulk Export Menu (#152) */}
      {exportMenuOpen && (
        <ExportMenu
          routes={routes}
          brigade={brigade}
          onClose={() => setExportMenuOpen(false)}
        />
      )}
    </div>
    </div>
    </AppLayout>
    </>
  );
}
