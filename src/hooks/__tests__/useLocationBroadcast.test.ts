/**
 * Tests for useLocationBroadcast hook
 *
 * Verifies that:
 * - Location broadcasts are sent during active navigation
 * - Broadcasts are throttled to BROADCAST_INTERVAL_MS
 * - Broadcasts are attempted even when offline (WebPubSub not connected)
 *   so the service worker can queue them via BackgroundSync
 * - No broadcasts are sent when not navigating or position is null
 *
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLocationBroadcast } from '../useLocationBroadcast';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

const mockSendLocation = vi.fn().mockResolvedValue({ ok: true });
const mockSendRunStatus = vi.fn().mockResolvedValue({ ok: true });
const mockDisconnect = vi.fn();
const mockConnect = vi.fn();

// Default: WebPubSub appears connected
let mockIsConnected = true;

vi.mock('../useWebPubSub', () => ({
  useWebPubSub: () => ({
    isConnected: mockIsConnected,
    isConnecting: false,
    error: null,
    viewerCount: null,
    sendLocation: mockSendLocation,
    sendRunStatus: mockSendRunStatus,
    disconnect: mockDisconnect,
    connect: mockConnect,
  }),
}));

vi.mock('../../auth/suiteAuth', () => ({
  restoreSession: vi.fn().mockResolvedValue(null),
  refreshSession: vi.fn().mockResolvedValue(null),
}));

// Default: device is online
let mockIsOnline = true;

vi.mock('../useNetworkStatus', () => ({
  useNetworkStatus: () => ({ isOnline: mockIsOnline }),
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ROUTE_ID = 'route-123';

function makePosition(lng = 151.2093, lat = -33.8688) {
  return {
    coordinates: [lng, lat] as [number, number],
    timestamp: Date.now(),
    heading: null,
    speed: null,
    accuracy: 10,
  };
}

const routeProgress = {
  currentWaypointIndex: 0,
  completedWaypoints: [],
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useLocationBroadcast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockIsConnected = true;
    mockIsOnline = true;
    mockSendLocation.mockClear();
    mockSendRunStatus.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('sends a location broadcast when navigating with a known position', () => {
    const position = makePosition();

    renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position,
        routeProgress,
        isNavigating: true,
      })
    );

    expect(mockSendLocation).toHaveBeenCalledTimes(1);
    expect(mockSendLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        routeId: ROUTE_ID,
        location: position.coordinates,
        timestamp: position.timestamp,
      })
    );
  });

  it('does not send a broadcast when isNavigating is false', () => {
    renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position: makePosition(),
        routeProgress,
        isNavigating: false,
      })
    );

    expect(mockSendLocation).not.toHaveBeenCalled();
  });

  it('does not send a broadcast when position is null', () => {
    renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position: null,
        routeProgress,
        isNavigating: true,
      })
    );

    expect(mockSendLocation).not.toHaveBeenCalled();
  });

  it('sends a broadcast even when the WebPubSub connection is down (offline queuing)', () => {
    // Simulate being disconnected from WebPubSub (e.g., negotiate failed while offline)
    mockIsConnected = false;

    renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position: makePosition(),
        routeProgress,
        isNavigating: true,
      })
    );

    // The broadcast should still be attempted so the service worker can queue it
    expect(mockSendLocation).toHaveBeenCalledTimes(1);
  });

  it('sends a broadcast even when the device is offline (isOnline false)', () => {
    mockIsOnline = false;

    renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position: makePosition(),
        routeProgress,
        isNavigating: true,
      })
    );

    // Broadcast still attempted; service worker will queue via BackgroundSync
    expect(mockSendLocation).toHaveBeenCalledTimes(1);
  });

  it('throttles broadcasts to the 5-second interval', () => {
    const { rerender } = renderHook(
      ({ position }: { position: ReturnType<typeof makePosition> }) =>
        useLocationBroadcast({
          routeId: ROUTE_ID,
          position,
          routeProgress,
          isNavigating: true,
        }),
      { initialProps: { position: makePosition() } }
    );

    expect(mockSendLocation).toHaveBeenCalledTimes(1);

    // Re-render with a new position before the throttle window expires
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    rerender({ position: makePosition(151.21, -33.87) });
    expect(mockSendLocation).toHaveBeenCalledTimes(1); // still throttled

    // Advance past the throttle window
    act(() => {
      vi.advanceTimersByTime(3100);
    });
    rerender({ position: makePosition(151.22, -33.86) });
    expect(mockSendLocation).toHaveBeenCalledTimes(2);
  });

  it('returns isConnected and isOnline', () => {
    mockIsConnected = true;
    mockIsOnline = true;

    const { result } = renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position: makePosition(),
        routeProgress,
        isNavigating: true,
      })
    );

    expect(result.current.isConnected).toBe(true);
    expect(result.current.isOnline).toBe(true);
  });

  it('reflects offline status via isOnline return value', () => {
    mockIsOnline = false;

    const { result } = renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position: makePosition(),
        routeProgress,
        isNavigating: true,
      })
    );

    expect(result.current.isOnline).toBe(false);
  });

  it('includes nextWaypointEta in the broadcast when provided', () => {
    const ETA = '10:30 AM';

    renderHook(() =>
      useLocationBroadcast({
        routeId: ROUTE_ID,
        position: makePosition(),
        routeProgress,
        isNavigating: true,
        nextWaypointEta: ETA,
      })
    );

    expect(mockSendLocation).toHaveBeenCalledWith(
      expect.objectContaining({ nextWaypointEta: ETA })
    );
  });

  describe('delivering the end of a run', () => {
    const mount = () => renderHook(() =>
      useLocationBroadcast({ routeId: ROUTE_ID, position: null, routeProgress, isNavigating: false }));
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    it('keeps trying after the navigator closes, with the original end time', async () => {
      mockSendRunStatus.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: false, status: 503 });
      const { result, unmount } = mount();
      const endedAt = Date.now();
      act(() => { void result.current.broadcastRunStatus('aborted', 'Called away'); });
      unmount();
      await wait(60_000);
      expect(mockSendRunStatus.mock.calls).toEqual(Array(3).fill(['aborted', 'Called away', endedAt]));
    });

    it('reports a finished run even with no GPS position', async () => {
      const { result } = mount();
      act(() => result.current.broadcastRunCompleted());
      await wait(0);
      expect(mockSendRunStatus).toHaveBeenCalledWith('completed', undefined, expect.any(Number));
      expect(mockSendLocation).not.toHaveBeenCalled();
    });

    it('stops once the navigator is reopened on the same run', async () => {
      mockSendRunStatus.mockResolvedValueOnce({ ok: false });
      const { result, unmount } = mount();
      act(() => { void result.current.broadcastRunStatus('aborted'); });
      unmount();
      mount();
      await wait(60_000);
      expect(mockSendRunStatus).toHaveBeenCalledTimes(1);
    });

    it('does not repeat a pause or a refused request', async () => {
      mockSendRunStatus.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: false, status: 404 });
      const { result } = mount();
      act(() => { void result.current.broadcastRunStatus('paused'); });
      await wait(60_000);
      act(() => { void result.current.broadcastRunStatus('completed'); });
      await wait(60_000);
      expect(mockSendRunStatus).toHaveBeenCalledTimes(2);
    });
  });

  describe('broadcastHealth', () => {
    it('starts and stays "ok" while sends succeed', async () => {
      const { result } = renderHook(() =>
        useLocationBroadcast({
          routeId: ROUTE_ID,
          position: makePosition(),
          routeProgress,
          isNavigating: true,
        })
      );

      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.broadcastHealth).toBe('ok');
      expect(result.current.lastSuccessfulBroadcastAt).not.toBeNull();
    });

    it('degrades then fails after consecutive non-auth failures', async () => {
      mockSendLocation.mockResolvedValue({ ok: false, status: 500 });

      const { result, rerender } = renderHook(
        ({ position }: { position: ReturnType<typeof makePosition> }) =>
          useLocationBroadcast({ routeId: ROUTE_ID, position, routeProgress, isNavigating: true }),
        { initialProps: { position: makePosition() } }
      );

      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.broadcastHealth).toBe('degraded');

      act(() => {
        vi.advanceTimersByTime(6000);
      });
      rerender({ position: makePosition(151.21, -33.87) });
      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.broadcastHealth).toBe('failing');
    });

    it('goes "auth-expired" on a 401 when silent session restore fails', async () => {
      mockSendLocation.mockResolvedValue({ ok: false, status: 401 });

      const { result } = renderHook(() =>
        useLocationBroadcast({
          routeId: ROUTE_ID,
          position: makePosition(),
          routeProgress,
          isNavigating: true,
        })
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(result.current.broadcastHealth).toBe('auth-expired');
    });

    it('recovers to "ok" on a 401 followed by a successful silent restore + retry', async () => {
      const { restoreSession } = await import('../../auth/suiteAuth');
      vi.mocked(restoreSession).mockResolvedValueOnce({
        token: 'fresh-token',
        userId: 'u1',
        email: 'a@b.com',
        planCode: null,
        santaRunEnabled: true,
        isPlatformAdmin: false,
        memberships: [],
      });
      mockSendLocation
        .mockResolvedValueOnce({ ok: false, status: 401 })
        .mockResolvedValueOnce({ ok: true });

      const { result } = renderHook(() =>
        useLocationBroadcast({
          routeId: ROUTE_ID,
          position: makePosition(),
          routeProgress,
          isNavigating: true,
        })
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockSendLocation).toHaveBeenCalledTimes(2);
      expect(result.current.broadcastHealth).toBe('ok');
    });
  });
});
