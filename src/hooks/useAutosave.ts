import { useEffect, useRef } from 'react';

export interface UseAutosaveOptions {
  /** When false, any pending save is cancelled and nothing is scheduled. */
  enabled: boolean;
  /** Changes whenever the content changes; each change restarts the wait. */
  changeKey: string;
  /** Quiet period after the last change before saving. */
  delayMs?: number;
  save: () => void;
}

export const AUTOSAVE_DELAY_MS = 2500;

/**
 * Debounced autosave: calls `save` once the content has stopped changing for
 * `delayMs`. Any change, or disabling, restarts/cancels the pending save.
 */
export function useAutosave({ enabled, changeKey, delayMs = AUTOSAVE_DELAY_MS, save }: UseAutosaveOptions): void {
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => saveRef.current(), delayMs);
    return () => clearTimeout(timer);
  }, [enabled, changeKey, delayMs]);
}
