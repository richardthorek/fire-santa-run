/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * /api/templates — brigade route templates.
 *
 * Templates are brigade-internal (names and waypoints for planning), so every
 * route requires a signed-in member of the brigade. Reads need membership;
 * writes and deletes need the `manage_routes` permission. Rows are partitioned
 * by brigadeId, matching the Azure storage adapter, so one brigade can never
 * read or change another's templates.
 */
import { Hono } from 'hono';
import { getTableClient, isDevMode } from '../utils/storage.js';
import { validateToken, checkBrigadeAccess, type AuthResult } from '../utils/auth.js';

const TEMPLATES_TABLE = isDevMode ? 'devtemplates' : 'templates';

export const templatesRouter = new Hono();

function escapeODataValue(value: string): string {
  return value.replace(/'/g, "''");
}

/** Strip Azure bookkeeping fields and parse the JSON-encoded waypoints. */
function entityToTemplate(entity: any) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { partitionKey, rowKey, timestamp, etag, waypoints, ...rest } = entity;
  let parsed: unknown = [];
  if (typeof waypoints === 'string' && waypoints) {
    try {
      parsed = JSON.parse(waypoints);
    } catch {
      parsed = [];
    }
  }
  return { ...rest, id: rowKey, brigadeId: partitionKey, waypoints: parsed };
}

function isValidTemplateBody(body: any, id?: string): body is Record<string, any> {
  return (
    body &&
    typeof body === 'object' &&
    typeof body.id === 'string' &&
    body.id.length > 0 &&
    (id === undefined || body.id === id) &&
    typeof body.name === 'string' &&
    body.name.trim().length > 0 &&
    Array.isArray(body.waypoints)
  );
}

/** Returns an error response for a caller who may not act on this brigade, else null. */
function denyUnless(authResult: AuthResult, brigadeId: string, permission: string | null) {
  if (!authResult.organizationId || authResult.organizationId !== brigadeId) {
    return { status: 403 as const, body: { error: 'Forbidden', message: 'You are not a member of this brigade' } };
  }
  if (permission) {
    const check = checkBrigadeAccess(authResult, brigadeId, permission);
    if (!check.authorized) {
      return { status: 403 as const, body: { error: 'Forbidden', message: check.error || 'Insufficient permissions' } };
    }
  }
  return null;
}

async function requireCaller(c: any, brigadeId: string | undefined, permission: string | null) {
  const authResult = await validateToken(c.req.raw);
  if (!authResult.authenticated) {
    return { error: c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401) };
  }
  if (!brigadeId) {
    return { error: c.json({ error: 'Missing brigadeId' }, 400) };
  }
  const denied = denyUnless(authResult, brigadeId, permission);
  if (denied) return { error: c.json(denied.body, denied.status) };
  return { brigadeId };
}

templatesRouter.get('/', async (c) => {
  try {
    const brigadeId = c.req.query('brigadeId');
    const caller = await requireCaller(c, brigadeId, null);
    if ('error' in caller) return caller.error;

    const client = await getTableClient(TEMPLATES_TABLE);
    const entities = client.listEntities({
      queryOptions: { filter: `PartitionKey eq '${escapeODataValue(caller.brigadeId!)}'` },
    });
    const templates: unknown[] = [];
    for await (const entity of entities) {
      templates.push(entityToTemplate(entity));
    }
    return c.json(templates);
  } catch (err) {
    console.error('GET /api/templates failed:', err);
    return c.json({ error: 'Failed to load templates' }, 500);
  }
});

templatesRouter.get('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const brigadeId = c.req.query('brigadeId');
    const caller = await requireCaller(c, brigadeId, null);
    if ('error' in caller) return caller.error;

    const client = await getTableClient(TEMPLATES_TABLE);
    try {
      const entity = await client.getEntity(caller.brigadeId!, id);
      return c.json(entityToTemplate(entity));
    } catch (err: any) {
      if (err?.statusCode === 404) return c.json({ error: 'Template not found' }, 404);
      throw err;
    }
  } catch (err) {
    console.error('GET /api/templates/:id failed:', err);
    return c.json({ error: 'Failed to load template' }, 500);
  }
});

templatesRouter.post('/', async (c) => {
  try {
    const body: any = await c.req.json().catch(() => null);
    const brigadeId = body?.brigadeId;
    const caller = await requireCaller(c, brigadeId, 'manage_routes');
    if ('error' in caller) return caller.error;
    if (!isValidTemplateBody(body)) {
      return c.json({ error: 'Missing or invalid fields: id, name, waypoints' }, 400);
    }

    const client = await getTableClient(TEMPLATES_TABLE);
    const { brigadeId: _ignored, ...template } = body;
    await client.upsertEntity({
      partitionKey: caller.brigadeId!,
      rowKey: template.id,
      ...template,
      waypoints: JSON.stringify(template.waypoints),
    }, 'Replace');
    return c.json({ ...template, brigadeId: caller.brigadeId }, 201);
  } catch (err) {
    console.error('POST /api/templates failed:', err);
    return c.json({ error: 'Failed to save template' }, 500);
  }
});

templatesRouter.put('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const body: any = await c.req.json().catch(() => null);
    const brigadeId = body?.brigadeId ?? c.req.query('brigadeId');
    const caller = await requireCaller(c, brigadeId, 'manage_routes');
    if ('error' in caller) return caller.error;
    if (!isValidTemplateBody(body, id)) {
      return c.json({ error: 'Missing or invalid fields: id, name, waypoints (id must match the URL)' }, 400);
    }

    const client = await getTableClient(TEMPLATES_TABLE);
    const { brigadeId: _ignored, ...template } = body;
    await client.upsertEntity({
      partitionKey: caller.brigadeId!,
      rowKey: id,
      ...template,
      waypoints: JSON.stringify(template.waypoints),
    }, 'Replace');
    return c.json({ ...template, brigadeId: caller.brigadeId });
  } catch (err) {
    console.error('PUT /api/templates/:id failed:', err);
    return c.json({ error: 'Failed to save template' }, 500);
  }
});

templatesRouter.delete('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const brigadeId = c.req.query('brigadeId');
    const caller = await requireCaller(c, brigadeId, 'manage_routes');
    if ('error' in caller) return caller.error;

    const client = await getTableClient(TEMPLATES_TABLE);
    let existing: any;
    try {
      existing = await client.getEntity(caller.brigadeId!, id);
    } catch (err: any) {
      if (err?.statusCode === 404) return c.body(null, 204);
      throw err;
    }
    // Built-in templates ship with the app and cannot be deleted.
    if (existing.isBuiltIn === true) {
      return c.json({ error: 'Forbidden', message: 'Built-in templates cannot be deleted' }, 403);
    }
    await client.deleteEntity(caller.brigadeId!, id);
    return c.body(null, 204);
  } catch (err) {
    console.error('DELETE /api/templates/:id failed:', err);
    return c.json({ error: 'Failed to delete template' }, 500);
  }
});
