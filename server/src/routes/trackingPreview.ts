/**
 * GET /track/:routeId — the SPA shell with this run's own link-preview tags.
 *
 * Public runs get their name, date and social card in the head. Anything else
 * (unknown, draft, or not yet public) gets the unmodified shell, so the page a
 * viewer sees is unchanged and nothing about a private run leaks.
 */
import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getTableClient, isDevMode } from '../utils/storage.js';
import { findRouteEntityById } from '../utils/publicRouteLookup.js';
import { PUBLIC_ROUTE_STATUSES } from '../utils/routeVisibility.js';
import { renderRunPreviewHtml } from '../utils/trackingPreview.js';

const ROUTES_TABLE = isDevMode ? 'devroutes' : 'routes';
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function createTrackingPreviewRouter(staticRoot: string) {
  const router = new Hono();
  let shell: string | null = null;

  async function loadShell(): Promise<string | null> {
    if (shell === null) {
      try {
        shell = await readFile(join(staticRoot, 'index.html'), 'utf8');
      } catch {
        return null;
      }
    }
    return shell;
  }

  router.get('/track/:routeId', async (c) => {
    const html = await loadShell();
    if (html === null) return c.text('Not found', 404);

    const headers = { 'Cache-Control': 'no-cache' };
    const routeId = c.req.param('routeId');
    if (!SAFE_ID.test(routeId)) return c.html(html, 200, headers);

    try {
      const client = await getTableClient(ROUTES_TABLE);
      const entity = await findRouteEntityById(client, routeId);
      if (!entity || !PUBLIC_ROUTE_STATUSES.has(entity.status)) {
        return c.html(html, 200, headers);
      }
      const appBaseUrl = process.env.APP_BASE_URL || new URL(c.req.url).origin;
      const preview = renderRunPreviewHtml(html, {
        routeId,
        brigadeId: entity.partitionKey,
        name: String(entity.name ?? 'Santa run'),
        date: typeof entity.date === 'string' ? entity.date : undefined,
        startTime: typeof entity.startTime === 'string' ? entity.startTime : undefined,
        appBaseUrl,
      });
      return c.html(preview, 200, headers);
    } catch (err) {
      // A lookup failure must not break the page: viewers still get the shell.
      console.warn('[track-preview] lookup failed, serving generic shell:', err);
      return c.html(html, 200, headers);
    }
  });

  return router;
}
