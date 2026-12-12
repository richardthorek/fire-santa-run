import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useUndoableAction } from '../useUndoableAction';

describe('useUndoableAction (skip with undo)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not run the action straight away, and runs it after the window', () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useUndoableAction<string>(commit, 6000));

    act(() => result.current.schedule('stop-1'));
    expect(result.current.pending).toBe('stop-1');
    expect(commit).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(5999));
    expect(commit).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith('stop-1');
    expect(result.current.pending).toBeNull();
  });

  it('undo cancels the action so it never runs', () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useUndoableAction<string>(commit, 6000));

    act(() => result.current.schedule('stop-1'));
    act(() => result.current.undo());
    expect(result.current.pending).toBeNull();

    act(() => vi.advanceTimersByTime(10_000));
    expect(commit).not.toHaveBeenCalled();
  });

  it('scheduling a second action runs the first one instead of dropping it', () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useUndoableAction<string>(commit, 6000));

    act(() => result.current.schedule('stop-1'));
    act(() => result.current.schedule('stop-2'));
    expect(commit).toHaveBeenCalledWith('stop-1');
    expect(result.current.pending).toBe('stop-2');

    act(() => vi.advanceTimersByTime(6000));
    expect(commit).toHaveBeenLastCalledWith('stop-2');
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('applies a pending action when the page unmounts', () => {
    const commit = vi.fn();
    const { result, unmount } = renderHook(() => useUndoableAction<string>(commit, 6000));

    act(() => result.current.schedule('stop-1'));
    unmount();
    expect(commit).toHaveBeenCalledWith('stop-1');

    vi.advanceTimersByTime(10_000);
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
