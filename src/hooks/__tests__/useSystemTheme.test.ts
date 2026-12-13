import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { SYSTEM_DARK_QUERY, useDocumentTheme, useSystemTheme } from '../useSystemTheme';

type Listener = (event: MediaQueryListEvent) => void;

/** A controllable matchMedia: `set(true)` flips the device to dark and fires 'change'. */
function mockMatchMedia(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<Listener>();
  const queries: string[] = [];
  const matchMedia = vi.fn((query: string) => {
    queries.push(query);
    return {
      get matches() { return query === SYSTEM_DARK_QUERY ? dark : false; },
      media: query,
      onchange: null,
      addEventListener: (_: string, l: Listener) => listeners.add(l),
      removeEventListener: (_: string, l: Listener) => listeners.delete(l),
      addListener: (l: Listener) => listeners.add(l),
      removeListener: (l: Listener) => listeners.delete(l),
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  });
  vi.stubGlobal('matchMedia', matchMedia);
  return {
    queries,
    listeners,
    set(next: boolean) {
      dark = next;
      listeners.forEach((l) => l({ matches: next, media: SYSTEM_DARK_QUERY } as MediaQueryListEvent));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});

describe('useSystemTheme', () => {
  it('is dark when the device is set to dark', () => {
    const media = mockMatchMedia(true);
    const { result } = renderHook(() => useSystemTheme());
    expect(result.current).toBe('dark');
    expect(media.queries).toContain('(prefers-color-scheme: dark)');
  });

  it('is light when the device is set to light', () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useSystemTheme());
    expect(result.current).toBe('light');
  });

  it('follows changes to the device setting, both ways', () => {
    const media = mockMatchMedia(false);
    const { result } = renderHook(() => useSystemTheme());
    expect(result.current).toBe('light');
    act(() => media.set(true));
    expect(result.current).toBe('dark');
    act(() => media.set(false));
    expect(result.current).toBe('light');
  });

  it('stops listening on unmount', () => {
    const media = mockMatchMedia(false);
    const { unmount } = renderHook(() => useSystemTheme());
    expect(media.listeners.size).toBe(1);
    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it('falls back to light when matchMedia is unavailable', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { result } = renderHook(() => useSystemTheme());
    expect(result.current).toBe('light');
  });
});

describe('useDocumentTheme', () => {
  it('sets data-theme, updates it, and removes it on unmount when none was set', () => {
    const { rerender, unmount } = renderHook(({ t }) => useDocumentTheme(t), {
      initialProps: { t: 'dark' as 'light' | 'dark' },
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
    rerender({ t: 'light' });
    expect(document.documentElement.dataset.theme).toBe('light');
    unmount();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('restores the previous value on unmount', () => {
    document.documentElement.dataset.theme = 'custom';
    const { unmount } = renderHook(() => useDocumentTheme('dark'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    unmount();
    expect(document.documentElement.dataset.theme).toBe('custom');
  });
});
