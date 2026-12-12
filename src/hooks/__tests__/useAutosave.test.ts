/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAutosave } from '../useAutosave';

describe('useAutosave (debounce)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('saves once after the quiet period', () => {
    const save = vi.fn();
    renderHook(() => useAutosave({ enabled: true, changeKey: 'a', delayMs: 1000, save }));
    vi.advanceTimersByTime(999);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('restarts the wait on every change', () => {
    const save = vi.fn();
    const { rerender } = renderHook(
      ({ key }) => useAutosave({ enabled: true, changeKey: key, delayMs: 1000, save }),
      { initialProps: { key: 'a' } },
    );
    vi.advanceTimersByTime(800);
    rerender({ key: 'b' });
    vi.advanceTimersByTime(800);
    rerender({ key: 'c' });
    vi.advanceTimersByTime(800);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('does nothing while disabled and cancels a pending save when disabled', () => {
    const save = vi.fn();
    const { rerender } = renderHook(
      ({ enabled }) => useAutosave({ enabled, changeKey: 'a', delayMs: 1000, save }),
      { initialProps: { enabled: true } },
    );
    vi.advanceTimersByTime(500);
    rerender({ enabled: false });
    vi.advanceTimersByTime(5000);
    expect(save).not.toHaveBeenCalled();
  });

  it('calls the latest save callback without restarting the timer', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ save }) => useAutosave({ enabled: true, changeKey: 'a', delayMs: 1000, save }),
      { initialProps: { save: first } },
    );
    vi.advanceTimersByTime(600);
    rerender({ save: second });
    vi.advanceTimersByTime(400);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
