/**
 * The public tracker follows the device's light or dark setting while it is
 * open, and puts the previous theme back when it closes.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('mapbox-gl', () => ({ default: { Marker: vi.fn() } }));
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));

vi.mock('../hooks', () => ({
  useWebPubSub: () => ({ error: null, viewerCount: null, runStatus: null, runStatusMessage: null }),
  useReverseGeocode: () => ({ street: null, suburb: null }),
}));

vi.mock('../hooks/tracking', () => ({
  // Loading: the page renders its loading screen, after every hook has run.
  useRouteData: () => ({ route: null, setRoute: vi.fn(), loading: true, error: null }),
  useRouteStatusPolling: vi.fn(),
  useRunLateStatus: () => null,
  useBasemapLightPreset: vi.fn(),
  useMapView: () => ({
    mapContainerRef: { current: null },
    mapRef: { current: null },
    santaMarkerRef: { current: null },
    waypointMarkerElsRef: { current: [] },
    lastLocationRef: { current: null },
    mapLoaded: false,
    isFollowing: true,
    setIsFollowing: vi.fn(),
    isFollowingRef: { current: true },
  }),
  useRouteOverlays: vi.fn(),
  useViewerPin: () => ({}),
  useViewerPinSharing: () => false,
  usePushNotifications: () => ({}),
  useIsReconnecting: () => false,
  useDemoSimulator: vi.fn(),
  frameRoute: vi.fn(),
}));

import { TrackingView } from '../pages/TrackingView';

type Listener = (event: MediaQueryListEvent) => void;

function mockSystemDark(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<Listener>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return query === '(prefers-color-scheme: dark)' ? dark : false; },
    media: query,
    addEventListener: (_: string, l: Listener) => listeners.add(l),
    removeEventListener: (_: string, l: Listener) => listeners.delete(l),
  }));
  return {
    set(next: boolean) {
      dark = next;
      listeners.forEach((l) => l({ matches: next } as MediaQueryListEvent));
    },
  };
}

function renderTracker() {
  return render(
    <MemoryRouter>
      <TrackingView routeId="r1" />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});

describe('TrackingView theme', () => {
  it('uses dark when the device is set to dark', () => {
    mockSystemDark(true);
    renderTracker();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('uses light when the device is set to light', () => {
    mockSystemDark(false);
    renderTracker();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('switches when the device setting changes', () => {
    const media = mockSystemDark(false);
    renderTracker();
    act(() => media.set(true));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('restores the previous theme on unmount', () => {
    document.documentElement.dataset.theme = 'organiser';
    mockSystemDark(true);
    const { unmount } = renderTracker();
    expect(document.documentElement.dataset.theme).toBe('dark');
    unmount();
    expect(document.documentElement.dataset.theme).toBe('organiser');
  });

  it('removes data-theme on unmount when none was set before', () => {
    mockSystemDark(false);
    const { unmount } = renderTracker();
    unmount();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
