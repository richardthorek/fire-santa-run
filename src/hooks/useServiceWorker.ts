import { useState, useEffect, useCallback, useRef } from 'react';
import { Workbox } from 'workbox-window';

export interface ServiceWorkerState {
  isRegistered: boolean;
  /**
   * True when a new version could not be loaded automatically and the user
   * should be offered the Update button: it is still waiting after
   * UPDATE_FALLBACK_MS, or the reload guard stopped an automatic reload.
   */
  isUpdateAvailable: boolean;
  registration: ServiceWorkerRegistration | null;
}

/** How long a new version may wait before the Update banner is shown. */
export const UPDATE_FALLBACK_MS = 30_000;
/** How long the Update button waits for `controlling` before a plain reload. */
export const RELOAD_TIMEOUT_MS = 3_000;
/** sessionStorage key holding the time of the last automatic update reload. */
export const RELOAD_GUARD_KEY = 'fsr:sw-update-reloaded-at';
/** An automatic reload within this window of the last one is skipped. */
export const RELOAD_GUARD_WINDOW_MS = 60_000;

const NAVIGATOR_PATH = /^\/routes\/[^/]+\/navigate\/?$/;

/**
 * A reload on the navigator would drop a driver's run mid-drive, so updates
 * are held while that page is open and applied once the driver leaves it.
 */
export function isUpdateHeld(pathname: string): boolean {
  return NAVIGATOR_PATH.test(pathname);
}

function recentlyAutoReloaded(): boolean {
  try {
    const at = Number(sessionStorage.getItem(RELOAD_GUARD_KEY));
    return at > 0 && Date.now() - at < RELOAD_GUARD_WINDOW_MS;
  } catch {
    return false;
  }
}

function markAutoReload(): void {
  try {
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // Storage unavailable: the reload still happens only once in this page.
  }
}

/**
 * Registers the service worker and loads new versions automatically.
 *
 * When a new worker is waiting it is sent SKIP_WAITING (sw.ts then claims the
 * open pages), and the page reloads once when the new worker takes control.
 * This is held while the driver is on /routes/:id/navigate and runs when they
 * leave it. If the new version has not loaded after UPDATE_FALLBACK_MS,
 * `isUpdateAvailable` turns on so the app shows the Update button, whose
 * `applyUpdate` always reloads (a plain reload after RELOAD_TIMEOUT_MS if the
 * new worker never takes control).
 *
 * Registration is skipped in development mode (VITE_DEV_MODE=true) and in
 * non-production builds to avoid caching issues during development.
 *
 * @param pathname the router's current path; defaults to window.location.pathname.
 */
export function useServiceWorker(pathname?: string) {
  const [state, setState] = useState<ServiceWorkerState>({
    isRegistered: false,
    isUpdateAvailable: false,
    registration: null,
  });

  const wbRef = useRef<Workbox | null>(null);
  const pathRef = useRef<string | undefined>(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);
  /** The user pressed Update: reload regardless of the hold and the guard. */
  const userRequestedRef = useRef(false);
  /** SKIP_WAITING has been sent, so a `controlling` event is ours to act on. */
  const skipSentRef = useRef(false);
  const reloadingRef = useRef(false);
  /** Lets the pathname effect retry a held update. */
  const tryAutoApplyRef = useRef<() => void>(() => {});

  const reload = useCallback(() => {
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    window.location.reload();
  }, []);

  // Update button: never held, never guarded, always ends in a reload.
  const applyUpdate = useCallback(() => {
    userRequestedRef.current = true;
    const wb = wbRef.current;
    if (wb) {
      skipSentRef.current = true;
      wb.messageSkipWaiting();
    }
    // If the worker never takes control (nothing waiting, message lost), a
    // plain reload still fetches the new version from the server.
    window.setTimeout(reload, wb ? RELOAD_TIMEOUT_MS : 0);
  }, [reload]);

  useEffect(() => {
    // Only register in production builds and when not in dev mode
    const isDevMode = import.meta.env.VITE_DEV_MODE === 'true';
    if (!('serviceWorker' in navigator) || !import.meta.env.PROD || isDevMode) {
      return;
    }

    const wb = new Workbox('/sw.js');
    wbRef.current = wb;
    const currentPath = () => pathRef.current ?? window.location.pathname;
    /** A new version is waiting and the page has not reloaded into it. */
    let pending = false;
    /** The new worker already controls the page (reload was held). */
    let controlledByNew = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const showBanner = () => setState((prev) => ({ ...prev, isUpdateAvailable: true }));

    // The new worker controls the page: reload into the new version unless
    // the driver is on the navigator or this tab has just auto-reloaded.
    const reloadIfAllowed = () => {
      if (reloadingRef.current) return;
      if (userRequestedRef.current) {
        reload();
        return;
      }
      if (isUpdateHeld(currentPath())) return;
      if (recentlyAutoReloaded()) {
        showBanner();
        return;
      }
      markAutoReload();
      reload();
    };

    // Runs on `waiting`, on route changes and when the page is hidden.
    const tryAutoApply = () => {
      if (!pending || reloadingRef.current || isUpdateHeld(currentPath())) return;
      if (controlledByNew) {
        reloadIfAllowed();
      } else if (!skipSentRef.current) {
        skipSentRef.current = true;
        wb.messageSkipWaiting();
      }
    };
    tryAutoApplyRef.current = tryAutoApply;

    wb.addEventListener('installed', (event) => {
      if (!event.isUpdate) {
        // First install – app is now ready for offline use
        console.info('[SW] App is ready to work offline.');
      }
    });

    wb.addEventListener('waiting', () => {
      pending = true;
      if (!fallbackTimer) {
        fallbackTimer = setTimeout(() => {
          if (!reloadingRef.current) showBanner();
        }, UPDATE_FALLBACK_MS);
      }
      tryAutoApply();
    });

    wb.addEventListener('controlling', (event) => {
      // The first install also claims the page; only an update reloads.
      if (!event.isUpdate && !skipSentRef.current) return;
      pending = true;
      controlledByNew = true;
      reloadIfAllowed();
    });

    // The tab going to the background (or away) is a safe point to load the
    // new version; when it comes back, check for a newer one.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        tryAutoApply();
      } else {
        wb.update().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', tryAutoApply);
    window.addEventListener('popstate', tryAutoApply);

    wb.register()
      .then((reg) => {
        if (reg) {
          setState((prev) => ({
            ...prev,
            isRegistered: true,
            registration: reg,
          }));
        }
      })
      .catch((err) => {
        console.error('[SW] Registration failed:', err);
      });

    return () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', tryAutoApply);
      window.removeEventListener('popstate', tryAutoApply);
      tryAutoApplyRef.current = () => {};
      // Workbox does not expose an unregister API on the Workbox class;
      // cleanup is handled by the browser lifecycle.
    };
  }, [reload]);

  // A held update loads as soon as the driver leaves the navigator.
  useEffect(() => {
    tryAutoApplyRef.current();
  }, [pathname]);

  return { ...state, applyUpdate };
}
