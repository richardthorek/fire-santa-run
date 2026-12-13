/**
 * Pure helpers for the organiser's route detail page: which action is the
 * primary one for a status, what goes in the overflow menu, the next stop,
 * and how a drag on the bottom sheet's handle resolves.
 */
import type { RouteStatus, Waypoint } from '../types';
import { canDeleteRoute, canEditRoute, routeEditNeedsPublicWarning } from './routeHelpers';

export type PrimaryActionId = 'publish' | 'start' | 'resume' | 'archive' | 'restore';

export interface PrimaryAction {
  id: PrimaryActionId;
  label: string;
  /** Short hint about what the action does, for a title/tooltip. */
  hint: string;
  disabled: boolean;
  disabledReason?: string;
}

const NEEDS_DIRECTIONS = 'Route must have waypoints and navigation data. Please edit the route to add stops.';

/** The one primary action for a route in this status. */
export function primaryActionFor(status: RouteStatus, canNavigate: boolean): PrimaryAction {
  switch (status) {
    case 'draft':
      return { id: 'publish', label: 'Publish run', hint: 'Make the public tracking page and QR code live', disabled: false };
    case 'published':
      return {
        id: 'start',
        label: 'Start run',
        hint: 'Go live for the public and open the navigator',
        disabled: !canNavigate,
        disabledReason: canNavigate ? undefined : NEEDS_DIRECTIONS,
      };
    case 'active':
      return {
        id: 'resume',
        label: 'Resume run',
        hint: 'Return to the navigator',
        disabled: !canNavigate,
        disabledReason: canNavigate ? undefined : NEEDS_DIRECTIONS,
      };
    case 'completed':
      return { id: 'archive', label: 'Archive', hint: 'Move this finished run out of the dashboard list', disabled: false };
    case 'archived':
      return { id: 'restore', label: 'Restore', hint: 'Bring this run back from the archive', disabled: false };
  }
}

export type OverflowActionId =
  | 'edit'
  | 'share'
  | 'preview-public'
  | 'instructions'
  | 'navigate'
  | 'analytics'
  | 'export'
  | 'print'
  | 'offline'
  | 'duplicate'
  | 'unpublish'
  | 'reset-published'
  | 'reset-draft'
  | 'delete';

export interface OverflowAction {
  id: OverflowActionId;
  label: string;
  /** 'run' = everyday tools, 'status' = lifecycle changes, 'danger' = delete. */
  group: 'run' | 'status' | 'danger';
  disabled: boolean;
  /** Why the action is disabled, shown as the item's description. */
  reason?: string;
  danger?: boolean;
}

export interface OverflowContext {
  canNavigate: boolean;
  hasStops: boolean;
  isCached: boolean;
  isCaching: boolean;
  /** 0..100 while caching. */
  cachePercent: number;
  isDuplicating: boolean;
  isDeleting: boolean;
}

/**
 * Every secondary action for the overflow menu, in display order. Actions
 * that never apply to the status are left out; ones that apply but are
 * blocked right now are kept and disabled with a reason.
 */
export function overflowActionsFor(status: RouteStatus, ctx: OverflowContext): OverflowAction[] {
  const items: OverflowAction[] = [];
  const editable = canEditRoute(status);
  items.push({
    id: 'edit',
    label: 'Edit route',
    group: 'run',
    disabled: !editable,
    reason: !editable
      ? 'This run is currently live — end it before making changes.'
      : routeEditNeedsPublicWarning(status)
        ? 'Public — changes show on the tracking page and poster.'
        : undefined,
  });

  const canShare = status === 'published' || status === 'active' || status === 'completed';
  items.push({
    id: 'share',
    label: 'Share',
    group: 'run',
    disabled: !canShare,
    reason: canShare ? undefined : 'Route must be published before sharing',
  });
  items.push({ id: 'preview-public', label: 'Preview public page', group: 'run', disabled: false });
  // Every printed document (run plan, poster, turn-by-turn) in one place.
  items.push({ id: 'print', label: 'Print and PDFs', group: 'run', disabled: false });
  items.push({
    id: 'instructions',
    label: 'Turn-by-turn instructions',
    group: 'run',
    disabled: !ctx.canNavigate,
    reason: ctx.canNavigate ? undefined : 'Route must have navigation data. Please edit the route to fetch directions.',
  });
  // Published and active runs open the navigator through the primary action.
  if (status !== 'published' && status !== 'active') {
    items.push({
      id: 'navigate',
      label: 'Open navigator',
      group: 'run',
      disabled: !ctx.canNavigate,
      reason: ctx.canNavigate ? undefined : NEEDS_DIRECTIONS,
    });
  }
  items.push({ id: 'analytics', label: 'Analytics', group: 'run', disabled: false });
  items.push({ id: 'export', label: 'Export', group: 'run', disabled: false });
  if (ctx.hasStops) {
    items.push({
      id: 'offline',
      label: ctx.isCaching
        ? `Downloading map… ${ctx.cachePercent}%`
        : ctx.isCached
          ? 'Offline map saved — clear it'
          : 'Save map for offline use',
      group: 'run',
      disabled: ctx.isCaching,
    });
  }
  items.push({
    id: 'duplicate',
    label: ctx.isDuplicating ? 'Duplicating…' : 'Duplicate',
    group: 'run',
    disabled: ctx.isDuplicating,
  });

  if (status === 'published') {
    items.push({ id: 'unpublish', label: 'Unpublish (back to draft)', group: 'status', disabled: false });
  }
  // Reset is only for an ended run. A live run must be ended first.
  if (status === 'completed') {
    items.push({ id: 'reset-published', label: 'Reset to published', group: 'status', disabled: false });
    items.push({ id: 'reset-draft', label: 'Reset to draft', group: 'status', disabled: false });
  }

  const deletable = canDeleteRoute(status);
  items.push({
    id: 'delete',
    label: ctx.isDeleting ? 'Deleting…' : 'Delete run',
    group: 'danger',
    danger: true,
    disabled: !deletable || ctx.isDeleting,
    reason: deletable
      ? undefined
      : status === 'active'
        ? 'This run is currently live — end it before deleting.'
        : "This run is published and public — it can't be deleted while published.",
  });
  return items;
}

/**
 * Index (in stop order) of the next stop still to visit: the first stop not
 * yet completed. Null when there are no stops or every stop is done.
 */
export function nextStopIndex(sortedWaypoints: Pick<Waypoint, 'isCompleted'>[]): number | null {
  const i = sortedWaypoints.findIndex((w) => !w.isCompleted);
  return i === -1 ? null : i;
}

/** Drag distance (px) on the sheet handle that flips the sheet open or shut. */
export const SHEET_DRAG_THRESHOLD_PX = 40;

/**
 * Whether the bottom sheet ends expanded after a drag on its handle.
 * `deltaY` is end minus start in screen pixels (negative = dragged up).
 * Short drags leave the sheet as it was.
 */
export function resolveSheetDrag(wasExpanded: boolean, deltaY: number, threshold = SHEET_DRAG_THRESHOLD_PX): boolean {
  if (deltaY <= -threshold) return true;
  if (deltaY >= threshold) return false;
  return wasExpanded;
}
