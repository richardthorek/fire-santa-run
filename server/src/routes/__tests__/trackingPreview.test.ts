// @vitest-environment node
/** /track/:id serves run-specific preview tags only for public runs. */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shell = '<html><head><meta property="og:title" content="Fire Santa Run" /><meta property="og:image" content="/og-image.svg" /><title>Fire Santa Run</title></head><body>app</body></html>';
const dir = mkdtempSync(join(tmpdir(), 'track-preview-'));
writeFileSync(join(dir, 'index.html'), shell);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let entity: Record<string, unknown> | null = null;
const findRouteEntityById = vi.fn(async () => entity);
vi.mock('../../utils/publicRouteLookup.js', () => ({ findRouteEntityById: (...a: unknown[]) => findRouteEntityById(...a) }));
vi.mock('../../utils/storage.js', () => ({ isDevMode: false, getTableClient: vi.fn(async () => ({})) }));

import { Hono } from 'hono';
import { createTrackingPreviewRouter } from '../trackingPreview.js';

process.env.APP_BASE_URL = 'https://santa.stationkit.com.au';
const app = new Hono().route('/', createTrackingPreviewRouter(dir));

beforeEach(() => {
  entity = null;
  findRouteEntityById.mockClear();
});

describe('/track/:routeId preview', () => {
  it('serves run tags for a published run', async () => {
    entity = { partitionKey: 'brigade-a', rowKey: 'r1', name: 'Patterson River', date: '2026-12-24', startTime: '18:00', status: 'published' };
    const res = await app.request('/track/r1');
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(body).toContain('Track Santa: Patterson River');
    expect(body).toContain('content="https://santa.stationkit.com.au/api/og-image?routeId=r1&amp;brigadeId=brigade-a"');
    expect(body).not.toContain('/og-image.svg');
  });

  it('serves the generic shell for a draft run', async () => {
    entity = { partitionKey: 'brigade-a', rowKey: 'r2', name: 'Secret plan', status: 'draft' };
    const body = await (await app.request('/track/r2')).text();
    expect(body).toBe(shell);
  });

  it('serves the generic shell for an unknown run', async () => {
    const body = await (await app.request('/track/missing')).text();
    expect(body).toBe(shell);
  });

  it('does not look up ids with unsafe characters', async () => {
    const body = await (await app.request('/track/bad%20id')).text();
    expect(body).toBe(shell);
    expect(findRouteEntityById).not.toHaveBeenCalled();
  });
});
