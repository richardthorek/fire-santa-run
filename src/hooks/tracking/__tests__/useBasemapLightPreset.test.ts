import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Map as MapboxMap } from 'mapbox-gl';
import { useBasemapLightPreset } from '../useBasemapLightPreset';

type Listener = (event: MediaQueryListEvent) => void;

/** A controllable matchMedia: `set(true)` flips the device to dark and fires 'change'. */
function mockMatchMedia(initialDark: boolean, { legacyOnly = false } = {}) {
  let dark = initialDark;
  const listeners = new Set<Listener>();
  const queries: string[] = [];
  const matchMedia = vi.fn((query: string) => {
    queries.push(query);
    const list: Record<string, unknown> = {
      get matches() { return dark; },
      media: query,
      onchange: null,
      addListener: (l: Listener) => listeners.add(l),
      removeListener: (l: Listener) => listeners.delete(l),
      dispatchEvent: () => true,
    };
    if (!legacyOnly) {
      list.addEventListener = (_: string, l: Listener) => listeners.add(l);
      list.removeEventListener = (_: string, l: Listener) => listeners.delete(l);
    }
    return list as unknown as MediaQueryList;
  });
  vi.stubGlobal('matchMedia', matchMedia);
  return {
    queries,
    listeners,
    set(next: boolean) {
      dark = next;
      listeners.forEach((l) => l({ matches: next } as MediaQueryListEvent));
    },
  };
}

function fakeMap() {
  const setConfigProperty = vi.fn();
  const mapRef = { current: { setConfigProperty } as unknown as MapboxMap };
  return { mapRef, setConfigProperty };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useBasemapLightPreset', () => {
  it('uses night on a dark device', () => {
    const media = mockMatchMedia(true);
    const { mapRef, setConfigProperty } = fakeMap();
    renderHook(() => useBasemapLightPreset({ mapRef, mapLoaded: true }));
    expect(media.queries).toContain('(prefers-color-scheme: dark)');
    expect(setConfigProperty).toHaveBeenCalledTimes(1);
    expect(setConfigProperty).toHaveBeenCalledWith('basemap', 'lightPreset', 'night');
  });

  it('uses day on a light device', () => {
    mockMatchMedia(false);
    const { mapRef, setConfigProperty } = fakeMap();
    renderHook(() => useBasemapLightPreset({ mapRef, mapLoaded: true }));
    expect(setConfigProperty).toHaveBeenCalledWith('basemap', 'lightPreset', 'day');
  });

  it('follows the device when the setting changes, without repeating a preset', () => {
    const media = mockMatchMedia(false);
    const { mapRef, setConfigProperty } = fakeMap();
    renderHook(() => useBasemapLightPreset({ mapRef, mapLoaded: true }));
    act(() => media.set(true));
    expect(setConfigProperty).toHaveBeenLastCalledWith('basemap', 'lightPreset', 'night');
    act(() => media.set(true));
    expect(setConfigProperty).toHaveBeenCalledTimes(2);
    act(() => media.set(false));
    expect(setConfigProperty).toHaveBeenLastCalledWith('basemap', 'lightPreset', 'day');
    expect(setConfigProperty).toHaveBeenCalledTimes(3);
  });

  it('falls back to addListener where addEventListener is missing', () => {
    const media = mockMatchMedia(false, { legacyOnly: true });
    const { mapRef, setConfigProperty } = fakeMap();
    const { unmount } = renderHook(() => useBasemapLightPreset({ mapRef, mapLoaded: true }));
    act(() => media.set(true));
    expect(setConfigProperty).toHaveBeenLastCalledWith('basemap', 'lightPreset', 'night');
    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it('stops listening on unmount', () => {
    const media = mockMatchMedia(false);
    const { mapRef } = fakeMap();
    const { unmount } = renderHook(() => useBasemapLightPreset({ mapRef, mapLoaded: true }));
    expect(media.listeners.size).toBe(1);
    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it('does nothing until the map has loaded', () => {
    mockMatchMedia(true);
    const { mapRef, setConfigProperty } = fakeMap();
    renderHook(() => useBasemapLightPreset({ mapRef, mapLoaded: false }));
    expect(setConfigProperty).not.toHaveBeenCalled();
  });
});
