/**
 * Allowlist for Web Push subscription endpoints.
 *
 * /api/push/subscribe is anonymous and the server later POSTs to whatever
 * endpoint was stored (via web-push). Without this check anyone could make
 * the server send requests to arbitrary HTTPS hosts (blind SSRF). Browsers
 * only ever hand out endpoints on their vendor's push service, so we accept
 * those hosts and nothing else.
 *
 * Hosts, by browser:
 * - Chrome, Brave, Opera, Vivaldi, Samsung Internet and other Chromium
 *   browsers: Firebase Cloud Messaging — fcm.googleapis.com. Older Chrome
 *   subscriptions used android.googleapis.com/gcm/send and the legacy
 *   gcm-http/gcm-https.googleapis.com hosts.
 * - Firefox (desktop and Android): Mozilla autopush —
 *   updates.push.services.mozilla.com, so allow *.push.services.mozilla.com.
 * - Microsoft Edge: Windows Push Notification Service —
 *   regional hosts such as wns2-xxx.notify.windows.com, so *.notify.windows.com.
 * - Safari (macOS 13+, iOS/iPadOS 16.4+): web.push.apple.com. Apple's docs
 *   tell servers to allow *.push.apple.com, so the suffix is accepted too.
 */

/** Hosts accepted only as an exact match. */
const EXACT_HOSTS: ReadonlySet<string> = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  // Legacy GCM endpoints still issued to older Chromium-based browsers.
  'gcm-http.googleapis.com',
  'gcm-https.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

/** Parent domains; any subdomain (not the bare domain) is accepted. */
const HOST_SUFFIXES: readonly string[] = [
  '.push.services.mozilla.com',
  '.notify.windows.com',
  '.push.apple.com',
];

/** Upper bound on endpoint length, matching the existing route check. */
export const MAX_PUSH_ENDPOINT_LENGTH = 1000;

/**
 * True when `endpoint` is an https URL on a known browser push service, with
 * no credentials and no explicit non-default port.
 */
export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length === 0 || endpoint.length > MAX_PUSH_ENDPOINT_LENGTH) {
    return false;
  }

  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }

  if (url.protocol !== 'https:') return false;
  if (url.username !== '' || url.password !== '') return false;
  // URL normalises an explicit :443 to '' for https, so any value here is a
  // non-default port.
  if (url.port !== '') return false;

  // WHATWG URL lowercases and punycode-encodes the host. A trailing dot
  // ("fcm.googleapis.com.") is kept and will not match — that is intended.
  const host = url.hostname;
  if (EXACT_HOSTS.has(host)) return true;
  return HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}
