import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { brigadesRouter } from './routes/brigades.js';
import { routesRouter } from './routes/routes.js';
import { usersRouter } from './routes/users.js';
import { negotiateRouter } from './routes/negotiate.js';
import { broadcastRouter } from './routes/broadcast.js';
import { jobsRouter } from './routes/jobs.js';
import { viewerPinsRouter } from './routes/viewerPins.js';
import { analyticsRouter } from './routes/analytics.js';
import { healthRouter } from './routes/health.js';
import { telemetryRouter } from './routes/telemetry.js';
import { pushRouter } from './routes/push.js';
import { auditRouter } from './routes/audit.js';
import { ogImageRouter } from './routes/ogImage.js';
import { templatesRouter } from './routes/templates.js';
import { adminRouter } from './routes/admin.js';

const isDevMode = process.env.DEV_MODE === 'true';
// CORS_ORIGIN may be a comma-separated list. Default is the public domain.
const ALLOWED_ORIGINS = (process.env.CORS_ORIGIN || 'https://santa.stationkit.com.au')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const isAllowedOrigin = (origin: string | undefined): boolean => !!origin && ALLOWED_ORIGINS.includes(origin);

/**
 * Content-Security-Policy (Tier 1b hardening, post-launch audit 2026-09).
 * This server serves both the API and the built SPA (main.ts mounts static
 * file / SPA-fallback routes on this same app after createApp() registers
 * this middleware), so the header applies to the HTML document too, not just
 * JSON responses. Built from the external hosts the client actually talks
 * to (grepped from src/): Mapbox GL JS (api.mapbox.com, plus its telemetry
 * sibling events.mapbox.com; mapbox-gl also spins up parsing workers from
 * blob: URLs, hence worker-src/child-src), Google Fonts (stylesheet +
 * font files), and Station Manager (SUITE_AUTH_URL —
 * read live so this tracks whatever the deployment is actually configured
 * to call, including through the santa.stationkit.com.au domain move).
 * 'unsafe-inline' on style-src is a deliberate, common tradeoff: this is a
 * React app with real inline `style={{...}}` usage throughout — removing
 * that would be a much larger refactor than this hardening pass, and inline
 * *styles* are a materially smaller XSS vector than inline *scripts* (which
 * stay locked to 'self' — the Vite build emits only hashed same-origin
 * script files, no inline script content).
 *
 * Shipped as Report-Only rather than enforcing: this could not be verified
 * against a real browser session with real Mapbox/Station Manager traffic
 * from the environment this was written in (no Mapbox token, no live
 * deployment to test against). Report-Only asks browsers to evaluate the
 * policy and log violations to the console without blocking anything, so it
 * is safe to ship as-is. Before flipping to enforcing (rename the header to
 * `Content-Security-Policy`), load the app in a real browser — production or
 * a local build with a real VITE_MAPBOX_TOKEN — exercise the map (public
 * tracking, route editor), sign-in (Station Manager redirect/session calls),
 * and push notification opt-in, and confirm devtools shows zero CSP
 * violations for legitimate requests.
 */
function buildCsp(): string {
  let suiteAuthHost = 'stationkit.com.au';
  try {
    suiteAuthHost = new URL(process.env.SUITE_AUTH_URL || 'https://stationkit.com.au').host;
  } catch {
    // Fall back to the default host above if SUITE_AUTH_URL is malformed —
    // validateServerEnv() already flags a malformed value as fatal at startup.
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://api.mapbox.com",
    `connect-src 'self' https://api.mapbox.com https://events.mapbox.com https://${suiteAuthHost}`,
    "worker-src 'self' blob:",
    "child-src blob:",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}
const CONTENT_SECURITY_POLICY = buildCsp();

export function createApp() {
  const app = new Hono();

  // CORS preflight: answer OPTIONS before any route handler runs so authed
  // cross-origin writes (which send an Authorization header) pass preflight.
  app.options('*', (c) => {
    const origin = c.req.header('origin');
    const headers = new Headers({ Vary: 'Origin' });
    if (isDevMode || isAllowedOrigin(origin)) {
      headers.set('Access-Control-Allow-Origin', isDevMode ? (origin ?? '*') : (origin as string));
      headers.set('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'Authorization,Content-Type');
      headers.set('Access-Control-Max-Age', '86400');
    }
    return new Response(null, { status: 204, headers });
  });

  // Security headers + CORS on every response.
  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('X-Frame-Options', 'DENY');
    c.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.res.headers.set('X-Permitted-Cross-Domain-Policies', 'none');
    // Report-Only until verified against a real browser session — see buildCsp() above.
    c.res.headers.set('Content-Security-Policy-Report-Only', CONTENT_SECURITY_POLICY);
    // Only enforce strict CORS in production; dev uses Vite's proxy.
    // Always set Vary: Origin so caches don't serve a CORS response cross-origin.
    if (!isDevMode) {
      c.res.headers.set('Vary', 'Origin');
      const origin = c.req.header('origin');
      if (isAllowedOrigin(origin)) {
        c.res.headers.set('Access-Control-Allow-Origin', origin as string);
      }
    }
  });

  // Request body caps. Must be registered before the routers below: Hono runs
  // middleware in registration order, so the small limit on anonymous public
  // POSTs is checked first and the 2 MiB default for the rest of /api cannot
  // override it. Legitimate route saves with geometry fit under the default.
  const payloadTooLarge = (c: Context) => c.json({ error: 'Payload too large' }, 413);
  const smallBody = bodyLimit({ maxSize: 16 * 1024, onError: payloadTooLarge });
  const defaultBody = bodyLimit({ maxSize: 2 * 1024 * 1024, onError: payloadTooLarge });
  app.use('/api/push/subscribe', smallBody);
  app.use('/api/push/unsubscribe', smallBody);
  app.use('/api/viewer-pins', smallBody);
  // Error reports carry untrimmed stack traces, so they get more room.
  app.use('/api/client-errors', bodyLimit({ maxSize: 64 * 1024, onError: payloadTooLarge }));
  app.use('/api/*', defaultBody);

  // Health, readiness, and client telemetry ingestion.
  app.route('/api', healthRouter);
  app.route('/api', telemetryRouter);

  // API routes
  app.route('/api/brigades', brigadesRouter);
  app.route('/api/routes', routesRouter);
  app.route('/api/jobs', jobsRouter);
  app.route('/api/users', usersRouter);
  app.route('/api', negotiateRouter);
  app.route('/api', broadcastRouter);
  app.route('/api', viewerPinsRouter);
  app.route('/api/analytics', analyticsRouter);
  app.route('/api/push', pushRouter);
  app.route('/api/audit', auditRouter);
  app.route('/api', ogImageRouter);
  app.route('/api/admin', adminRouter);
  app.route('/api/templates', templatesRouter);

  return app;
}
