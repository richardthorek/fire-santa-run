import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: { isUpdate?: boolean }) => void;

const workbox = vi.hoisted(() => {
  const instances: FakeWorkbox[] = [];
  class FakeWorkbox {
    listeners: Record<string, Listener[]> = {};
    messageSkipWaiting = vi.fn();
    update = vi.fn(() => Promise.resolve());
    register = vi.fn(() => Promise.resolve(undefined));
    constructor() {
      instances.push(this);
    }
    addEventListener(type: string, fn: Listener) {
      (this.listeners[type] ??= []).push(fn);
    }
    emit(type: string, event: { isUpdate?: boolean } = {}) {
      for (const fn of this.listeners[type] ?? []) fn(event);
    }
  }
  return { FakeWorkbox, instances };
});

vi.mock('workbox-window', () => ({ Workbox: workbox.FakeWorkbox }));

import {
  useServiceWorker,
  isUpdateHeld,
  RELOAD_GUARD_KEY,
  RELOAD_TIMEOUT_MS,
  UPDATE_FALLBACK_MS,
} from '../useServiceWorker';

const reload = vi.fn();
const originalLocation = window.location;

function lastWorkbox() {
  const wb = workbox.instances[workbox.instances.length - 1];
  if (!wb) throw new Error('Workbox was not created');
  return wb;
}

describe('useServiceWorker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    workbox.instances.length = 0;
    reload.mockReset();
    sessionStorage.clear();
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_DEV_MODE', 'false');
    Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
    Object.defineProperty(window, 'location', {
      value: { ...originalLocation, pathname: '/', reload },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    Object.defineProperty(window, 'location', { value: originalLocation, configurable: true });
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it('sends SKIP_WAITING as soon as a new version is waiting', () => {
    renderHook(() => useServiceWorker('/dashboard'));
    const wb = lastWorkbox();

    act(() => wb.emit('waiting'));

    expect(wb.messageSkipWaiting).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads once when the new worker takes control', () => {
    const { result } = renderHook(() => useServiceWorker('/dashboard'));
    const wb = lastWorkbox();

    act(() => wb.emit('waiting'));
    act(() => wb.emit('controlling', { isUpdate: true }));
    act(() => wb.emit('controlling', { isUpdate: true }));

    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(RELOAD_GUARD_KEY)).not.toBeNull();
    expect(result.current.isUpdateAvailable).toBe(false);
  });

  it('does not reload when the first install claims the page', () => {
    renderHook(() => useServiceWorker('/'));
    act(() => lastWorkbox().emit('controlling', { isUpdate: false }));
    expect(reload).not.toHaveBeenCalled();
  });

  it('holds the update on the navigator and loads it when the driver leaves', () => {
    const { rerender } = renderHook(({ path }) => useServiceWorker(path), {
      initialProps: { path: '/routes/abc/navigate' },
    });
    const wb = lastWorkbox();

    act(() => wb.emit('waiting'));
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();

    rerender({ path: '/routes/abc' });
    expect(wb.messageSkipWaiting).toHaveBeenCalledTimes(1);

    act(() => wb.emit('controlling', { isUpdate: true }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload the navigator when another tab activates the new worker', () => {
    const { rerender } = renderHook(({ path }) => useServiceWorker(path), {
      initialProps: { path: '/routes/abc/navigate' },
    });
    const wb = lastWorkbox();

    act(() => wb.emit('controlling', { isUpdate: true }));
    expect(reload).not.toHaveBeenCalled();

    rerender({ path: '/dashboard' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('skips a second automatic reload and shows the banner instead', () => {
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    const { result } = renderHook(() => useServiceWorker('/dashboard'));
    const wb = lastWorkbox();

    act(() => wb.emit('waiting'));
    act(() => wb.emit('controlling', { isUpdate: true }));

    expect(reload).not.toHaveBeenCalled();
    expect(result.current.isUpdateAvailable).toBe(true);
  });

  it('shows the banner if the new version is still waiting after the fallback delay', () => {
    const { result } = renderHook(() => useServiceWorker('/routes/abc/navigate'));
    act(() => lastWorkbox().emit('waiting'));
    expect(result.current.isUpdateAvailable).toBe(false);

    act(() => vi.advanceTimersByTime(UPDATE_FALLBACK_MS));
    expect(result.current.isUpdateAvailable).toBe(true);
  });

  it('Update button reloads when the new worker takes control, even on the navigator', () => {
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    const { result } = renderHook(() => useServiceWorker('/routes/abc/navigate'));
    const wb = lastWorkbox();
    act(() => wb.emit('waiting'));

    act(() => result.current.applyUpdate());
    expect(wb.messageSkipWaiting).toHaveBeenCalledTimes(1);

    act(() => wb.emit('controlling', { isUpdate: true }));
    expect(reload).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(RELOAD_TIMEOUT_MS));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('Update button falls back to a plain reload if control never changes', () => {
    const { result } = renderHook(() => useServiceWorker('/dashboard'));

    act(() => result.current.applyUpdate());
    act(() => vi.advanceTimersByTime(RELOAD_TIMEOUT_MS - 1));
    expect(reload).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not register outside production builds', () => {
    vi.stubEnv('PROD', false);
    renderHook(() => useServiceWorker('/'));
    expect(workbox.instances).toHaveLength(0);
  });
});

describe('isUpdateHeld', () => {
  it('holds only on the navigator page', () => {
    expect(isUpdateHeld('/routes/abc/navigate')).toBe(true);
    expect(isUpdateHeld('/routes/abc/navigate/')).toBe(true);
    expect(isUpdateHeld('/routes/abc')).toBe(false);
    expect(isUpdateHeld('/routes/abc/edit')).toBe(false);
    expect(isUpdateHeld('/track/abc')).toBe(false);
  });
});
