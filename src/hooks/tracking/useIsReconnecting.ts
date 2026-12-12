import { useState } from 'react';
import type { useWebPubSub } from '../useWebPubSub';

type WebPubSubState = ReturnType<typeof useWebPubSub>;

/**
 * Reconnect status: consumes useWebPubSub's `connectionStatus` field when
 * present; falls back to isConnecting-after-a-prior-connection when that field
 * isn't there.
 */
export function useIsReconnecting(webPubSub: WebPubSubState, demo: boolean): boolean {
  const { isConnected, isConnecting } = webPubSub;
  const connectionStatus = 'connectionStatus' in webPubSub
    ? (webPubSub as unknown as { connectionStatus?: 'connecting' | 'connected' | 'reconnecting' }).connectionStatus
    : undefined;
  // Latches true after the first successful connection. Set during render (React's
  // "adjust state when a prop changes" pattern) rather than in an effect, so the
  // latch is applied in the same render instead of a second commit.
  const [hasConnectedOnce, setHasConnectedOnce] = useState(false);
  if (isConnected && !hasConnectedOnce) setHasConnectedOnce(true);
  return !demo && (
    connectionStatus ? connectionStatus === 'reconnecting' : (isConnecting && hasConnectedOnce)
  );
}
