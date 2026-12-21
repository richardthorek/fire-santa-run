// @vitest-environment node
/**
 * /api/templates: brigade isolation, membership on reads, manage_routes on
 * writes, and built-in templates cannot be deleted.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;
const rows = new Map<string, Row>(); // key: `${partition}|${row}`
const key = (pk: string, rk: string) => `${pk}|${rk}`;

const tableClient = {
  getEntity: vi.fn(async (pk: string, rk: string) => {
    const e = rows.get(key(pk, rk));
    if (!e) throw Object.assign(new Error('not found'), { statusCode: 404 });
    return { ...e };
  }),
  upsertEntity: vi.fn(async (e: Row) => {
    rows.set(key(e.partitionKey as string, e.rowKey as string), { ...e });
  }),
  deleteEntity: vi.fn(async (pk: string, rk: string) => {
    rows.delete(key(pk, rk));
  }),
  listEntities: vi.fn(({ queryOptions }: { queryOptions: { filter: string } }) => {
    const m = /PartitionKey eq '([^']*)'/.exec(queryOptions.filter);
    const pk = m ? m[1] : '';
    const matches = [...rows.values()].filter((r) => r.partitionKey === pk);
    return (async function* () {
      for (const r of matches) yield r;
    })();
  }),
};

vi.mock('../../utils/storage.js', () => ({
  isDevMode: false,
  getTableClient: vi.fn(async () => tableClient),
}));

let caller: Record<string, unknown> = { authenticated: false };
vi.mock('../../utils/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../utils/auth.js')>('../../utils/auth.js');
  return {
    ...actual,
    validateToken: vi.fn(async () => caller),
  };
});

import { Hono } from 'hono';
import { templatesRouter } from '../templates.js';

const app = new Hono().route('/api/templates', templatesRouter);

const member = (role: 'owner' | 'admin' | 'viewer', organizationId = 'brigade-a') => ({
  authenticated: true,
  userId: 'u1',
  organizationId,
  role,
});

const template = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Template ${id}`,
  waypoints: [{ id: 'w1', coordinates: [150.1, -33.8], order: 0, name: 'Start' }],
  createdAt: '2026-12-21T00:00:00.000Z',
  ...extra,
});

beforeEach(() => {
  rows.clear();
  vi.clearAllMocks();
  caller = { authenticated: false };
});

describe('/api/templates auth', () => {
  it('rejects anonymous reads and writes', async () => {
    expect((await app.request('/api/templates?brigadeId=brigade-a')).status).toBe(401);
    const res = await app.request('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...template('t1'), brigadeId: 'brigade-a' }),
    });
    expect(res.status).toBe(401);
  });

  it('will not let a member of one brigade read another brigade', async () => {
    caller = member('owner', 'brigade-a');
    const res = await app.request('/api/templates?brigadeId=brigade-b');
    expect(res.status).toBe(403);
  });

  it('lets a viewer read but not write', async () => {
    caller = member('viewer');
    expect((await app.request('/api/templates?brigadeId=brigade-a')).status).toBe(200);
    const res = await app.request('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...template('t1'), brigadeId: 'brigade-a' }),
    });
    expect(res.status).toBe(403);
  });
});

describe('/api/templates CRUD', () => {
  beforeEach(() => {
    caller = member('admin');
  });

  it('creates, lists and fetches a template with waypoints intact', async () => {
    const created = await app.request('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...template('t1'), brigadeId: 'brigade-a' }),
    });
    expect(created.status).toBe(201);

    const list = await app.request('/api/templates?brigadeId=brigade-a');
    const items = await list.json();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 't1', brigadeId: 'brigade-a', name: 'Template t1' });
    expect(items[0].waypoints[0].coordinates).toEqual([150.1, -33.8]);

    const one = await app.request('/api/templates/t1?brigadeId=brigade-a');
    expect(one.status).toBe(200);
    expect((await one.json()).id).toBe('t1');
  });

  it('keeps brigades apart in listings', async () => {
    rows.set(key('brigade-b', 'x'), { partitionKey: 'brigade-b', rowKey: 'x', name: 'Other', waypoints: '[]' });
    await app.request('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...template('t1'), brigadeId: 'brigade-a' }),
    });
    const items = await (await app.request('/api/templates?brigadeId=brigade-a')).json();
    expect(items.map((t: { id: string }) => t.id)).toEqual(['t1']);
  });

  it('updates only when the body id matches the URL', async () => {
    const bad = await app.request('/api/templates/t1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...template('t2'), brigadeId: 'brigade-a' }),
    });
    expect(bad.status).toBe(400);

    const ok = await app.request('/api/templates/t1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...template('t1', { name: 'Renamed' }), brigadeId: 'brigade-a' }),
    });
    expect(ok.status).toBe(200);
    expect(rows.get(key('brigade-a', 't1'))?.name).toBe('Renamed');
  });

  it('rejects a body without waypoints', async () => {
    const res = await app.request('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 't1', name: 'No waypoints', brigadeId: 'brigade-a' }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown template', async () => {
    expect((await app.request('/api/templates/nope?brigadeId=brigade-a')).status).toBe(404);
  });

  it('deletes a user template and treats a missing one as deleted', async () => {
    rows.set(key('brigade-a', 't1'), { partitionKey: 'brigade-a', rowKey: 't1', name: 'Mine', waypoints: '[]' });
    expect((await app.request('/api/templates/t1?brigadeId=brigade-a', { method: 'DELETE' })).status).toBe(204);
    expect(rows.has(key('brigade-a', 't1'))).toBe(false);
    expect((await app.request('/api/templates/t1?brigadeId=brigade-a', { method: 'DELETE' })).status).toBe(204);
  });

  it('refuses to delete a built-in template', async () => {
    rows.set(key('brigade-a', 'b1'), { partitionKey: 'brigade-a', rowKey: 'b1', name: 'Built in', isBuiltIn: true, waypoints: '[]' });
    const res = await app.request('/api/templates/b1?brigadeId=brigade-a', { method: 'DELETE' });
    expect(res.status).toBe(403);
    expect(rows.has(key('brigade-a', 'b1'))).toBe(true);
  });
});
