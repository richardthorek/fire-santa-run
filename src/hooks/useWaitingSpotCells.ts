/**
 * Read-only feed of "families waiting here" cells for a signed-in brigade user
 * on the route overview page.
 *
 * Opens the authenticated `editor` realtime connection (the same negotiate +
 * signed-token path the route editor uses; it needs manage_routes on the
 * route's brigade). The socket is receive-only: this hook never sends
 * anything, and joining does not announce editing presence. The server sends
 * waiting-spot cells only on authenticated connections, never to anonymous
 * public viewers.
 *
 * Reconnects with capped backoff; stops for good on 401/402/403/404 (the user
 * cannot see this route's waiting spots).
 */

import { useEffect, useState } from 'react';
import type { ViewerPinsMessage } from '../types';
import { getApiAuthHeaders } from '../auth/apiToken';
import { openRealtimeSocket, TOKEN_TRANSPORT_PARAM, type NegotiateResponse } from '../utils/realtimeSocket';

const isDevMode = import.meta.env.VITE_DEV_MODE === 'true';
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';
const MAX_RETRY_MS = 30_000;

type Cells = ViewerPinsMessage['cells'];

function pinCells(data: unknown, routeId: string): Cells | null {
  const msg = data as Partial<ViewerPinsMessage> | null;
  if (!msg || msg.type !== 'viewer-pins' || msg.routeId !== routeId || !Array.isArray(msg.cells)) return null;
  return msg.cells;
}

export function useWaitingSpotCells(routeId: string | undefined, enabled: boolean): Cells {
  const [state, setState] = useState<{ key: string; cells: Cells }>({ key: '', cells: [] });
  const key = enabled && routeId ? routeId : '';

  useEffect(() => {
    if (!enabled || !routeId) return;

    let disposed = false;
    let ws: WebSocket | null = null;
    let channel: BroadcastChannel | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const apply = (data: unknown) => {
      const cells = pinCells(data, routeId);
      if (cells) setState({ key: routeId, cells });
    };

    if (isDevMode) {
      channel = new BroadcastChannel(`santa-tracking-${routeId}`);
      channel.onmessage = (event) => apply(event.data);
      return () => channel?.close();
    }

    const scheduleRetry = () => {
      if (disposed) return;
      const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** attempt++);
      retryTimer = setTimeout(connect, delay);
    };

    async function connect() {
      retryTimer = null;
      try {
        const response = await fetch(
          `${API_BASE_URL}/negotiate?routeId=${encodeURIComponent(routeId!)}&role=editor&${TOKEN_TRANSPORT_PARAM}`,
          { headers: await getApiAuthHeaders() },
        );
        if ([401, 402, 403, 404].includes(response.status)) return; // not permitted: stay quiet
        if (!response.ok) throw new Error(`negotiate failed: ${response.status}`);
        const negotiated = (await response.json()) as NegotiateResponse;
        if (disposed) return;

        ws = openRealtimeSocket(negotiated);
        ws.onopen = () => {
          attempt = 0;
        };
        ws.onmessage = (event) => {
          try {
            apply(JSON.parse(event.data));
          } catch {
            // ignore non-JSON frames
          }
        };
        ws.onclose = () => {
          ws = null;
          scheduleRetry();
        };
      } catch {
        scheduleRetry();
      }
    }

    connect();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [routeId, enabled]);

  // Cells from a previous route (or while disabled) are never shown.
  return state.key === key && key ? state.cells : EMPTY;
}

const EMPTY: Cells = [];
