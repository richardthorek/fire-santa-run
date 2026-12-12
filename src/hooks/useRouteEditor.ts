import { useState, useCallback } from 'react';
import type { Route, Waypoint } from '../types';
import type { GeoJSON } from '../types';
import type { NavigationStep } from '../types';
import { getDirections, nearestNeighborTsp } from '../utils/mapbox';
import {
  generateWaypointId,
  reorderWaypoints,
  sortWaypoints,
  validateRoute,
  calculateEstimatedArrivals,
  DEFAULT_NAVIGATION_SETTINGS,
} from '../utils/routeHelpers';

export interface OptimizationComparison {
  /** Distance/duration of the route in its current waypoint order (undefined if not yet planned). */
  originalDistance?: number;
  originalDuration?: number;
  /** Distance/duration of the TSP-optimised route. */
  optimizedDistance: number;
  optimizedDuration: number;
  /** Waypoints reordered for the optimised route. */
  optimizedWaypoints: Waypoint[];
  /** Route geometry for the optimised ordering. */
  optimizedGeometry: GeoJSON.LineString;
  /** Turn-by-turn steps for the optimised ordering. */
  optimizedSteps: NavigationStep[];
}

/**
 * Identity of the stops that shape the driving path (id + position, in
 * order). Used to drop a planning result that arrives after the stops have
 * changed, and to tell whether a saved path still matches the stops.
 */
export function waypointPathKey(waypoints: Waypoint[]): string {
  return sortWaypoints(waypoints)
    .map(wp => `${wp.id}@${wp.coordinates[0]},${wp.coordinates[1]}`)
    .join('|');
}

/**
 * Custom hook for managing route editing operations
 */
export function useRouteEditor(initialRoute: Route) {
  const [route, setRoute] = useState<Route>(initialRoute);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [optimizationError, setOptimizationError] = useState<string | null>(null);
  const [optimizationComparison, setOptimizationComparison] = useState<OptimizationComparison | null>(null);
  // Snapshot of the route as last loaded/saved — compared against the live
  // `route` state to detect unsaved changes (RouteEditor uses this to warn
  // before Cancel, in-app navigation, and tab close/refresh).
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() => JSON.stringify(initialRoute));
  const isDirty = JSON.stringify(route) !== savedSnapshot;

  /**
   * Update route metadata (name, date, description, etc.)
   */
  const updateMetadata = useCallback((updates: Partial<Route>) => {
    setRoute(prev => ({ ...prev, ...updates }));
  }, []);

  /**
   * Add a new waypoint
   */
  const addWaypoint = useCallback((coordinates: [number, number], address?: string, name?: string) => {
    const newWaypoint: Waypoint = {
      id: generateWaypointId(),
      coordinates,
      address,
      name,
      order: route.waypoints.length,
      isCompleted: false,
    };
    
    setOptimizationComparison(null);
    setRoute(prev => ({
      ...prev,
      waypoints: [...prev.waypoints, newWaypoint],
      // Clear navigation data when waypoints change
      geometry: undefined,
      navigationSteps: undefined,
      distance: undefined,
      estimatedDuration: undefined,
    }));
  }, [route.waypoints.length]);

  /**
   * Update an existing waypoint
   */
  const updateWaypoint = useCallback((waypointId: string, updates: Partial<Waypoint>) => {
    // Renaming a stop or editing its notes doesn't move it, so the planned
    // driving path stays valid; only a position change needs a re-plan.
    const movesStop = updates.coordinates !== undefined || updates.order !== undefined;
    if (movesStop) setOptimizationComparison(null);
    setRoute(prev => ({
      ...prev,
      waypoints: prev.waypoints.map(wp =>
        wp.id === waypointId ? { ...wp, ...updates } : wp
      ),
      ...(movesStop
        ? {
            geometry: undefined,
            navigationSteps: undefined,
            distance: undefined,
            estimatedDuration: undefined,
          }
        : {}),
    }));
  }, []);

  /**
   * Put a deleted stop back at its previous position (undo for delete).
   */
  const restoreWaypoint = useCallback((waypoint: Waypoint, index: number) => {
    setOptimizationComparison(null);
    setRoute(prev => {
      if (prev.waypoints.some(wp => wp.id === waypoint.id)) return prev;
      const sorted = sortWaypoints(prev.waypoints);
      const at = Math.max(0, Math.min(index, sorted.length));
      const next = [...sorted.slice(0, at), waypoint, ...sorted.slice(at)].map((wp, i) => ({ ...wp, order: i }));
      return {
        ...prev,
        waypoints: next,
        geometry: undefined,
        navigationSteps: undefined,
        distance: undefined,
        estimatedDuration: undefined,
      };
    });
  }, []);

  /**
   * Delete a waypoint
   */
  const deleteWaypoint = useCallback((waypointId: string) => {
    setOptimizationComparison(null);
    setRoute(prev => {
      const filteredWaypoints = prev.waypoints.filter(wp => wp.id !== waypointId);
      // Reorder remaining waypoints
      const reorderedWaypoints = filteredWaypoints.map((wp, index) => ({
        ...wp,
        order: index,
      }));
      
      return {
        ...prev,
        waypoints: reorderedWaypoints,
        // Clear navigation data when waypoints change
        geometry: undefined,
        navigationSteps: undefined,
        distance: undefined,
        estimatedDuration: undefined,
      };
    });
  }, []);

  /**
   * Reorder waypoints (after drag and drop)
   */
  const moveWaypoint = useCallback((fromIndex: number, toIndex: number) => {
    setOptimizationComparison(null);
    setRoute(prev => ({
      ...prev,
      waypoints: reorderWaypoints(prev.waypoints, fromIndex, toIndex),
      // Clear navigation data when waypoints change
      geometry: undefined,
      navigationSteps: undefined,
      distance: undefined,
      estimatedDuration: undefined,
    }));
  }, []);

  /**
   * Optimize route using Mapbox Directions API
   */
  const optimizeRoute = useCallback(async () => {
    if (route.waypoints.length < 2) {
      setOptimizationError('At least 2 waypoints required');
      return false;
    }

    setIsOptimizing(true);
    setOptimizationError(null);

    try {
      const coordinates = sortWaypoints(route.waypoints).map(wp => wp.coordinates);
      const result = await getDirections(coordinates);

      // Calculate start date/time for ETA calculation
      const startDateTime = new Date(`${route.date}T${route.startTime}`);

      // Create temporary route with navigation data to calculate ETAs
      const tempRoute: Route = {
        ...route,
        geometry: result.geometry,
        navigationSteps: result.steps,
        distance: result.distance,
        estimatedDuration: result.duration,
        navigationSettings: route.navigationSettings || DEFAULT_NAVIGATION_SETTINGS,
      };

      // Calculate ETAs for waypoints
      const waypointsWithETAs = calculateEstimatedArrivals(tempRoute, startDateTime);
      const etaById = new Map(waypointsWithETAs.map(wp => [wp.id, wp.estimatedArrival]));
      const plannedKey = waypointPathKey(route.waypoints);

      setRoute(prev => {
        // Planning runs automatically as stops change; if they changed again
        // while this request was in flight, this path is stale — drop it.
        if (waypointPathKey(prev.waypoints) !== plannedKey) return prev;
        return {
          ...prev,
          geometry: result.geometry,
          navigationSteps: result.steps,
          distance: result.distance,
          estimatedDuration: result.duration,
          // Merge ETAs by id so a rename made mid-request isn't lost.
          waypoints: prev.waypoints.map(wp =>
            etaById.has(wp.id) ? { ...wp, estimatedArrival: etaById.get(wp.id) } : wp
          ),
        };
      });

      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to optimize route';
      setOptimizationError(message);
      console.error('Route optimization error:', error);
      return false;
    } finally {
      setIsOptimizing(false);
    }
  }, [route]);

  /**
   * Validate the current route
   */
  const validate = useCallback(() => {
    return validateRoute(route);
  }, [route]);

  /**
   * Optimize the waypoint visit order using a nearest-neighbour TSP heuristic.
   *
   * The first and last waypoints are always kept in place; only intermediate
   * stops are reordered.  The result is stored in `optimizationComparison` for
   * the user to inspect — nothing is applied until `acceptOptimization` is
   * called.
   *
   * Returns `true` on success, `false` on error.
   */
  const tspOptimizeRoute = useCallback(async () => {
    if (route.waypoints.length < 3) {
      setOptimizationError('At least 3 waypoints are required to optimise route order');
      return false;
    }

    setIsOptimizing(true);
    setOptimizationError(null);

    try {
      const sorted = sortWaypoints(route.waypoints);
      const coordinates = sorted.map(wp => wp.coordinates);

      // Get the optimised visit order (first + last always kept in place)
      const optimizedIndices = nearestNeighborTsp(coordinates);

      // Build reordered waypoints
      const optimizedWaypoints = optimizedIndices.map((originalIdx, position) => ({
        ...sorted[originalIdx],
        order: position,
      }));

      // Calculate directions for the optimised order
      const optimizedCoordinates = optimizedIndices.map(i => coordinates[i]);
      const result = await getDirections(optimizedCoordinates);

      // Calculate ETAs for optimized waypoints
      const startDateTime = new Date(`${route.date}T${route.startTime}`);
      const tempRoute: Route = {
        ...route,
        waypoints: optimizedWaypoints,
        geometry: result.geometry,
        navigationSteps: result.steps,
        distance: result.distance,
        estimatedDuration: result.duration,
        navigationSettings: route.navigationSettings || DEFAULT_NAVIGATION_SETTINGS,
      };
      const optimizedWaypointsWithETAs = calculateEstimatedArrivals(tempRoute, startDateTime);

      setOptimizationComparison({
        originalDistance: route.distance,
        originalDuration: route.estimatedDuration,
        optimizedDistance: result.distance,
        optimizedDuration: result.duration,
        optimizedWaypoints: optimizedWaypointsWithETAs,
        optimizedGeometry: result.geometry,
        optimizedSteps: result.steps,
      });

      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to optimise route';
      setOptimizationError(message);
      console.error('TSP optimisation error:', error);
      return false;
    } finally {
      setIsOptimizing(false);
    }
  }, [route]);

  /**
   * Apply the pending TSP optimisation: reorder waypoints and update route geometry.
   */
  const acceptOptimization = useCallback(() => {
    if (!optimizationComparison) return;
    setRoute(prev => ({
      ...prev,
      waypoints: optimizationComparison.optimizedWaypoints,
      geometry: optimizationComparison.optimizedGeometry,
      navigationSteps: optimizationComparison.optimizedSteps,
      distance: optimizationComparison.optimizedDistance,
      estimatedDuration: optimizationComparison.optimizedDuration,
    }));
    setOptimizationComparison(null);
  }, [optimizationComparison]);

  /**
   * Dismiss the pending TSP optimisation without applying it.
   */
  const rejectOptimization = useCallback(() => {
    setOptimizationComparison(null);
  }, []);

  /**
   * Clear all waypoints
   */
  const clearWaypoints = useCallback(() => {
    setOptimizationComparison(null);
    setRoute(prev => ({
      ...prev,
      waypoints: [],
      geometry: undefined,
      navigationSteps: undefined,
      distance: undefined,
      estimatedDuration: undefined,
    }));
  }, []);

  /**
   * Reset the editor. With an argument, replaces the state wholesale — needed
   * because `initialRoute` is only read on first render, so pages that load a
   * route asynchronously (edit mode) must push the loaded route in once it
   * arrives or the editor keeps showing the empty placeholder it was
   * initialised with. Without an argument, resets to the initial route.
   */
  const resetRoute = useCallback((newRoute?: Route) => {
    const nextRoute = newRoute ?? initialRoute;
    setRoute(nextRoute);
    setSavedSnapshot(JSON.stringify(nextRoute));
    setOptimizationError(null);
    setOptimizationComparison(null);
  }, [initialRoute]);

  /**
   * Mark the current in-memory route as the saved baseline, clearing the
   * dirty flag. Call this after a successful save.
   */
  const markSaved = useCallback(() => {
    setSavedSnapshot(JSON.stringify(route));
  }, [route]);

  /**
   * After a save while staying on the page: `sent` is the editor state the
   * save started from, `saved` what was stored (with the planned path, new
   * status, server timestamps). If nothing was edited during the save, the
   * editor takes the stored route as-is; otherwise the newer edits are kept
   * and only the save-owned fields are carried over, leaving them dirty.
   */
  const applySaved = useCallback((sent: Route, saved: Route) => {
    const sentJson = JSON.stringify(sent);
    setRoute(prev => {
      if (JSON.stringify(prev) === sentJson) return saved;
      const samePath = waypointPathKey(prev.waypoints) === waypointPathKey(saved.waypoints);
      return {
        ...prev,
        status: saved.status,
        publishedAt: saved.publishedAt,
        shareableLink: saved.shareableLink,
        updatedAt: saved.updatedAt,
        lastEditedBy: saved.lastEditedBy,
        ...(!prev.geometry && samePath && saved.geometry
          ? {
              geometry: saved.geometry,
              navigationSteps: saved.navigationSteps,
              distance: saved.distance,
              estimatedDuration: saved.estimatedDuration,
            }
          : {}),
      };
    });
    setSavedSnapshot(JSON.stringify(saved));
  }, []);

  return {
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
    clearWaypoints,
    resetRoute,
    validate,
    isOptimizing,
    optimizationError,
    optimizationComparison,
    isDirty,
    markSaved,
    applySaved,
  };
}
