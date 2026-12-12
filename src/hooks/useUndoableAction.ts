/**
 * useUndoableAction
 *
 * Holds an action back for a short window so the user can undo it. The
 * action only runs (commit) once the window ends, so there is nothing to
 * reverse on undo: nothing has been saved or broadcast yet.
 *
 * Used by the navigator's "Skip to next stop": an accidental tap on the move
 * shows a notice with "Undo" for a few seconds instead of skipping at once.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_UNDO_WINDOW_MS = 6000;

export interface UndoableAction<T> {
  /** The action waiting to run, or null when nothing is pending. */
  pending: T | null;
  /** Start the undo window for an action. Any earlier pending action runs first. */
  schedule: (payload: T) => void;
  /** Cancel the pending action; it never runs. */
  undo: () => void;
  /** Run the pending action now instead of waiting. */
  flush: () => void;
}

export function useUndoableAction<T>(
  commit: (payload: T) => void,
  delayMs: number = DEFAULT_UNDO_WINDOW_MS,
): UndoableAction<T> {
  const [pending, setPending] = useState<T | null>(null);
  const pendingRef = useRef<T | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  }, [commit]);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const flush = useCallback(() => {
    clearTimer();
    const payload = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    if (payload !== null) commitRef.current(payload);
  }, []);

  const undo = useCallback(() => {
    clearTimer();
    pendingRef.current = null;
    setPending(null);
  }, []);

  const schedule = useCallback(
    (payload: T) => {
      // Never silently drop an earlier action: run it before starting a new window.
      if (pendingRef.current !== null) flush();
      pendingRef.current = payload;
      setPending(payload);
      timerRef.current = setTimeout(flush, delayMs);
    },
    [delayMs, flush],
  );

  // Leaving the page (e.g. Stop) inside the window still applies the action,
  // so a skip the operator didn't undo isn't lost.
  useEffect(
    () => () => {
      clearTimer();
      const payload = pendingRef.current;
      pendingRef.current = null;
      if (payload !== null) commitRef.current(payload);
    },
    [],
  );

  return { pending, schedule, undo, flush };
}
