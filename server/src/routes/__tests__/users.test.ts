// @vitest-environment node
/**
 * Auth gates on /api/users: profiles are self-only (by id and by email, with
 * no table scan), and PATCH/PUT validate profilePicture and own lastLoginAt.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = new Map<string, Record<string, unknown>>();
const listEntities = vi.fn();
const tableClient = {
  getEntity: vi.fn(async (pk: string) => {
    const e = store.get(pk);
    if (!e) throw Object.assign(new Error('not found'), { statusCode: 404 });
    return e;
  }),
  updateEntity: vi.fn(async (e: Record<string, unknown>) => { store.set(e.partitionKey as string, { ...store.get(e.partitionKey as string), ...e }); }),
  createEntity: vi.fn(async (e: Record<string, unknown>) => { store.set(e.partitionKey as string, e); }),
  listEntities,
};

vi.mock('../../utils/storage.js', () => ({
  isDevMode: false,
  getTableClient: vi.fn(async () => tableClient),
}));

let caller: { authenticated: boolean; userId?: string; email?: string } = { authenticated: true, userId: 'alice', email: 'Alice@Example.com' };
vi.mock('../../utils/auth.js', () => ({
  validateToken: vi.fn(async () => caller),
}));

const { usersRouter, sanitizeProfilePicture, MAX_PROFILE_PICTURE_DATA_URL } = await import('../users');

const json = (method: string, body: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  caller = { authenticated: true, userId: 'alice', email: 'Alice@Example.com' };
  store.set('alice', { partitionKey: 'alice', rowKey: 'alice', email: 'alice@example.com', name: 'Alice', lastLoginAt: '2026-01-01T00:00:00.000Z' });
  store.set('bob', { partitionKey: 'bob', rowKey: 'bob', email: 'bob@example.com', name: 'Bob' });
});

describe('GET /:userId', () => {
  it('rejects unauthenticated callers', async () => {
    caller = { authenticated: false };
    expect((await usersRouter.request('/alice')).status).toBe(401);
  });

  it('returns the caller\'s own profile', async () => {
    const res = await usersRouter.request('/alice');
    expect(res.status).toBe(200);
    expect((await res.json()).email).toBe('alice@example.com');
  });

  it('forbids reading another user\'s profile', async () => {
    const res = await usersRouter.request('/bob');
    expect(res.status).toBe(403);
    expect(tableClient.getEntity).not.toHaveBeenCalled();
  });
});

describe('GET /by-email/:email', () => {
  it('returns the caller\'s own profile by key lookup (case-insensitive email)', async () => {
    const res = await usersRouter.request('/by-email/alice%40example.com');
    expect(res.status).toBe(200);
    expect((await res.json()).id).toBe('alice');
    expect(tableClient.getEntity).toHaveBeenCalledWith('alice', 'alice');
    expect(listEntities).not.toHaveBeenCalled();
  });

  it('forbids looking up another user\'s email and never scans the table', async () => {
    const res = await usersRouter.request('/by-email/bob%40example.com');
    expect(res.status).toBe(403);
    expect(tableClient.getEntity).not.toHaveBeenCalled();
    expect(listEntities).not.toHaveBeenCalled();
  });

  it('returns 404 when the caller has no profile yet', async () => {
    store.delete('alice');
    expect((await usersRouter.request('/by-email/alice%40example.com')).status).toBe(404);
  });
});

describe('PATCH /:userId', () => {
  it('forbids patching another user', async () => {
    expect((await usersRouter.request('/bob', json('PATCH', { name: 'x' }))).status).toBe(403);
  });

  it('ignores a client-set lastLoginAt', async () => {
    const res = await usersRouter.request('/alice', json('PATCH', { lastLoginAt: '1999-01-01T00:00:00.000Z' }));
    expect(res.status).toBe(200);
    expect((await res.json()).lastLoginAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('accepts an https profilePicture', async () => {
    const res = await usersRouter.request('/alice', json('PATCH', { profilePicture: 'https://cdn.example.com/a.png' }));
    expect(res.status).toBe(200);
    expect((await res.json()).profilePicture).toBe('https://cdn.example.com/a.png');
  });

  it.each([
    'javascript:alert(1)',
    'http://example.com/a.png',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'data:text/html;base64,PGI+',
    `data:image/png;base64,${'A'.repeat(MAX_PROFILE_PICTURE_DATA_URL)}`,
  ])('rejects unsafe profilePicture %#', async (profilePicture) => {
    const res = await usersRouter.request('/alice', json('PATCH', { profilePicture }));
    expect(res.status).toBe(400);
    expect(tableClient.updateEntity).not.toHaveBeenCalled();
  });
});

describe('PUT /', () => {
  it('stamps lastLoginAt on the server and validates profilePicture', async () => {
    const before = Date.now();
    const res = await usersRouter.request('/', json('PUT', { id: 'alice', email: 'alice@example.com', name: 'Alice', lastLoginAt: '1999-01-01T00:00:00.000Z' }));
    expect(res.status).toBe(200);
    expect(Date.parse((await res.json()).lastLoginAt)).toBeGreaterThanOrEqual(before);

    const bad = await usersRouter.request('/', json('PUT', { id: 'alice', email: 'alice@example.com', name: 'Alice', profilePicture: 'javascript:alert(1)' }));
    expect(bad.status).toBe(400);
  });
});

describe('sanitizeProfilePicture', () => {
  it('allows small raster data URLs and clearing', () => {
    expect(sanitizeProfilePicture('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(sanitizeProfilePicture(null)).toBe('');
    expect(sanitizeProfilePicture(undefined)).toBeUndefined();
    expect(sanitizeProfilePicture(42)).toEqual({ error: expect.any(String) });
  });
});
