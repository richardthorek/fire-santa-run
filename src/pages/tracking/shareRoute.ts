import type { Route } from '../../types';
import { buildShareMessage } from '../../utils/shareMessage';

/**
 * The tracker's single Share action: the phone's own share sheet first, and
 * the ShareModal (link, message, QR) where there is no share sheet or it fails.
 * Closing the share sheet without sharing does nothing.
 */
export async function shareRouteOrFallback(
  route: Pick<Route, 'id' | 'name' | 'date' | 'startTime' | 'timeZone' | 'shareableLink'> & Partial<Pick<Route, 'waypoints'>>,
  openFallback: () => void,
): Promise<'native' | 'fallback' | 'cancelled'> {
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  if (!canNativeShare) {
    openFallback();
    return 'fallback';
  }
  const link = route.shareableLink || `${window.location.origin}/track/${route.id}`;
  try {
    // The link is already in the text; passing `url` too makes some share
    // targets paste it twice.
    await navigator.share({ title: `Track Santa: ${route.name}`, text: buildShareMessage(route, link) });
    return 'native';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    openFallback();
    return 'fallback';
  }
}
