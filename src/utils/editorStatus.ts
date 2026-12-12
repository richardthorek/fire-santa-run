/**
 * Small pure helpers behind the route editor's visible status text:
 * why Publish is blocked, whether autosave may run, and number inputs.
 */
import type { Route } from '../types';
import { hasPlannedPath, isDateInPast } from './routeHelpers';

/**
 * Short, visible reason the Publish button is disabled, or '' when the route
 * can be published. Shown as inline text beside Publish (a hover tooltip is
 * invisible on touch screens). Ordered so the organiser sees the next thing
 * to do, not every problem at once.
 */
export function getPublishBlocker(route: Route, opts: { isPlanning?: boolean } = {}): string {
  if (route.status === 'published') return 'Already published';
  if (route.status !== 'draft') return 'Only draft runs can be published';
  if (!route.name.trim()) return 'Name the run first';
  if (!route.date) return 'Choose a date first';
  if (isDateInPast(route.date)) return 'Choose a current or future date';
  if (route.waypoints.length === 0) return 'Add at least 2 stops';
  if (route.waypoints.length === 1) return 'Add 1 more stop';
  if (opts.isPlanning) return 'Planning the driving path…';
  if (!hasPlannedPath(route)) return 'Plan the driving path first';
  return '';
}

export interface AutosaveState {
  /** The run already exists on the server (edit mode, or saved once). */
  persisted: boolean;
  status: Route['status'];
  isDirty: boolean;
  isSaving: boolean;
  /** The driving path is being planned; wait so it is saved with the stops. */
  isPlanning: boolean;
  /** Other organisers have this run open: a save could overwrite theirs. */
  otherEditors: number;
  /** An autosave found someone else's newer save; wait for a manual Save. */
  conflictPaused: boolean;
  /** validateRoute(route).valid */
  valid: boolean;
}

/**
 * Whether the editor may save on its own. Autosave is limited to drafts:
 * a published run is public, so its changes go live only on an explicit Save.
 * It never runs while another organiser is editing or after a conflict, so it
 * can't silently overwrite someone else's work.
 */
export function canAutosave(s: AutosaveState): boolean {
  return (
    s.persisted &&
    s.status === 'draft' &&
    s.isDirty &&
    !s.isSaving &&
    !s.isPlanning &&
    s.otherEditors === 0 &&
    !s.conflictPaused &&
    s.valid
  );
}

/**
 * Parse a number input without the `parseInt(x) || default` trap, which
 * turns a valid 0 into the default. Empty, non-numeric or negative input
 * falls back; 0 is kept only when `allowZero` is set.
 */
export function parseNumberInput(value: string, fallback: number, opts: { allowZero?: boolean; integer?: boolean } = {}): number {
  if (value.trim() === '') return fallback;
  const n = opts.integer ? parseInt(value, 10) : parseFloat(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  if (n === 0 && !opts.allowZero) return fallback;
  return n;
}

/** "Saved 3:42 pm" style label for the save status line. */
export function formatSavedAt(date: Date): string {
  return `Saved ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}
