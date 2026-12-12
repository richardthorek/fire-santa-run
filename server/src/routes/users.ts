/* eslint-disable @typescript-eslint/no-explicit-any */
import { Hono } from 'hono';
import { getTableClient, isDevMode } from '../utils/storage.js';
import { validateToken } from '../utils/auth.js';

const USERS_TABLE = isDevMode ? 'devusers' : 'users';

/**
 * Local profile fields that aren't already covered by the Station Manager
 * session (which supplies id/email/name fresh on every request) — currently
 * just an avatar. organizationId is never persisted here; it always comes
 * from the caller's own SM token.
 */
function entityToUser(entity: any) {
  return {
    id: entity.rowKey,
    email: entity.email,
    name: entity.name,
    emailVerified: entity.emailVerified === true,
    createdAt: entity.createdAt,
    lastLoginAt: entity.lastLoginAt,
    profilePicture: entity.profilePicture,
  };
}

function userToEntity(user: any) {
  return {
    partitionKey: user.id,
    rowKey: user.id,
    email: user.email,
    name: user.name,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    profilePicture: user.profilePicture,
  };
}

/** Raster image types accepted as inline data-URL avatars. SVG is excluded
 * because it can carry script. */
const ALLOWED_DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** Azure Table string properties cap at 64 KiB (32K UTF-16 chars). */
export const MAX_PROFILE_PICTURE_DATA_URL = 32_000;
export const MAX_PROFILE_PICTURE_URL = 2_048;

/**
 * Validates a client-supplied profilePicture. Returns the value to store
 * ('' clears it), undefined when the field was omitted, or { error }.
 */
export function sanitizeProfilePicture(value: unknown): string | undefined | { error: string } {
  if (value === undefined) return undefined;
  if (value === null || value === '') return '';
  if (typeof value !== 'string') return { error: 'profilePicture must be a string' };
  if (value.startsWith('data:')) {
    if (value.length > MAX_PROFILE_PICTURE_DATA_URL) return { error: 'profilePicture image is too large' };
    if (!ALLOWED_DATA_IMAGE.test(value)) return { error: 'profilePicture must be a base64 PNG, JPEG, GIF or WebP image' };
    return value;
  }
  if (value.length > MAX_PROFILE_PICTURE_URL) return { error: 'profilePicture URL is too long' };
  let url: URL;
  try { url = new URL(value); } catch { return { error: 'profilePicture must be an https URL or a data:image URL' }; }
  if (url.protocol !== 'https:' || url.username || url.password) {
    return { error: 'profilePicture must be an https URL or a data:image URL' };
  }
  return value;
}

export const usersRouter = new Hono<{ Variables: { userId?: string; userEmail?: string } }>();

// The user directory holds emails — every route requires a valid token so it
// can never be enumerated or mutated anonymously. Writes are additionally
// restricted to the authenticated user's own record below. Reads are also
// self-only: records are keyed by the Station Manager user id and do not store
// an organizationId, so brigade co-membership of another user cannot be
// established here — and the client only ever reads its own profile. The
// platform-admin portal lists users via /api/admin instead.
usersRouter.use('*', async (c, next) => {
  const authResult = await validateToken(c.req.raw);
  if (!authResult.authenticated) {
    return c.json({ error: 'Unauthorized', message: authResult.error || 'Authentication required' }, 401);
  }
  c.set('userId', authResult.userId);
  c.set('userEmail', authResult.email);
  await next();
});

usersRouter.post('/register', async (c) => {
  try {
    const user = await c.req.json() as any;
    if (!user.id || !user.email || !user.name) return c.json({ error: 'Missing required fields: id, email, name' }, 400);
    if (user.id !== c.get('userId')) return c.json({ error: 'Forbidden', message: 'You can only register your own account' }, 403);
    const profilePicture = sanitizeProfilePicture(user.profilePicture);
    if (typeof profilePicture === 'object') return c.json({ error: 'Invalid profilePicture', message: profilePicture.error }, 400);
    const client = await getTableClient(USERS_TABLE);
    const now = new Date().toISOString();
    const entity = userToEntity({ ...user, profilePicture, emailVerified: false, createdAt: now, lastLoginAt: now });
    await client.createEntity(entity);
    console.log(`Registered user: ${user.id} (${user.email})`);
    return c.json(entityToUser(entity), 201);
  } catch (error: unknown) {
    console.error('Error registering user:', error);
    if ((error as { statusCode?: number }).statusCode === 409) return c.json({ error: 'User already exists' }, 409);
    return c.json({ error: 'Failed to register user', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

usersRouter.get('/by-email/:email', async (c) => {
  try {
    const email = c.req.param('email');
    const callerId = c.get('userId');
    const callerEmail = c.get('userEmail');
    // Self-only: the email must be the caller's own (from their token), and
    // the record is fetched by its key — no filter query or table scan.
    if (!callerId || !callerEmail || email.toLowerCase() !== callerEmail.toLowerCase()) {
      return c.json({ error: 'Forbidden', message: 'You can only look up your own account' }, 403);
    }
    const client = await getTableClient(USERS_TABLE);
    try {
      const entity = await client.getEntity(callerId, callerId);
      return c.json(entityToUser(entity));
    } catch (error: unknown) {
      if ((error as { statusCode?: number }).statusCode === 404) return c.json({ error: 'User not found' }, 404);
      throw error;
    }
  } catch (error) {
    console.error('Error retrieving user by email:', error);
    return c.json({ error: 'Failed to retrieve user by email', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

usersRouter.put('/', async (c) => {
  try {
    const user = await c.req.json() as any;
    if (!user.id || !user.email || !user.name) return c.json({ error: 'Missing required fields: id, email, name' }, 400);
    if (user.id !== c.get('userId')) return c.json({ error: 'Forbidden', message: 'You can only modify your own account' }, 403);
    const profilePicture = sanitizeProfilePicture(user.profilePicture);
    if (typeof profilePicture === 'object') return c.json({ error: 'Invalid profilePicture', message: profilePicture.error }, 400);
    // lastLoginAt is server-owned: the client PUTs its profile on every sign-in,
    // so stamp the server's clock rather than trusting a client value.
    user.profilePicture = profilePicture;
    user.lastLoginAt = new Date().toISOString();
    const client = await getTableClient(USERS_TABLE);
    try {
      await client.getEntity(user.id, user.id);
      const entity = userToEntity(user);
      await client.updateEntity(entity, 'Merge');
      console.log(`Updated user: ${user.id} (${user.email})`);
      return c.json(entityToUser(entity));
    } catch (error: unknown) {
      if ((error as { statusCode?: number }).statusCode === 404) {
        const entity = userToEntity(user);
        await client.createEntity(entity);
        console.log(`Created user: ${user.id} (${user.email})`);
        return c.json(entityToUser(entity), 201);
      }
      throw error;
    }
  } catch (error) {
    console.error('Error saving user:', error);
    return c.json({ error: 'Failed to save user', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

usersRouter.get('/:userId', async (c) => {
  try {
    const userId = c.req.param('userId');
    if (userId !== c.get('userId')) return c.json({ error: 'Forbidden', message: 'You can only view your own account' }, 403);
    const client = await getTableClient(USERS_TABLE);
    const entity = await client.getEntity(userId, userId);
    return c.json(entityToUser(entity));
  } catch (error: unknown) {
    console.error('Error retrieving user:', error);
    if ((error as { statusCode?: number }).statusCode === 404) return c.json({ error: 'User not found' }, 404);
    return c.json({ error: 'Failed to retrieve user', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});

usersRouter.patch('/:userId', async (c) => {
  try {
    const userId = c.req.param('userId');
    if (userId !== c.get('userId')) return c.json({ error: 'Forbidden', message: 'You can only modify your own account' }, 403);
    const updates = await c.req.json() as any;
    const profilePicture = sanitizeProfilePicture(updates.profilePicture);
    if (typeof profilePicture === 'object') return c.json({ error: 'Invalid profilePicture', message: profilePicture.error }, 400);
    const client = await getTableClient(USERS_TABLE);
    const existingEntity = await client.getEntity(userId, userId);
    const existingUser = entityToUser(existingEntity);
    const updatedUser = {
      ...existingUser,
      name: updates.name !== undefined ? updates.name : existingUser.name,
      profilePicture: profilePicture !== undefined ? profilePicture : existingUser.profilePicture,
      // lastLoginAt is server-owned; a client-supplied value is ignored.
    };
    await client.updateEntity(userToEntity(updatedUser), 'Merge');
    console.log(`Updated user: ${userId}`);
    return c.json(updatedUser);
  } catch (error: unknown) {
    console.error('Error updating user:', error);
    if ((error as { statusCode?: number }).statusCode === 404) return c.json({ error: 'User not found' }, 404);
    return c.json({ error: 'Failed to update user', message: error instanceof Error ? error.message : 'Unknown error' }, 500);
  }
});
