import { TableClient, TableServiceClient } from '@azure/data-tables';

export const isDevMode = process.env.DEV_MODE === 'true';

// Azurite's fixed, publicly-documented local-emulator account — not a secret,
// every Azurite installation accepts this same well-known key. DEV_MODE with
// no explicit connection string defaults here, mirroring the frontend's
// "DEV_MODE implies localStorage" convention: `npm run dev` (which also
// starts Azurite — see package.json) works with no Azure account at all.
const AZURITE_CONNECTION_STRING =
  'DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;TableEndpoint=http://127.0.0.1:10002/devstoreaccount1;';

export const STORAGE_CONNECTION_STRING: string = (
  process.env.AZURE_STORAGE_CONNECTION_STRING ||
  process.env.VITE_AZURE_STORAGE_CONNECTION_STRING ||
  (isDevMode ? AZURITE_CONNECTION_STRING : '')
);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const ENDPOINT_KEYS = ['tableendpoint', 'blobendpoint', 'queueendpoint', 'fileendpoint'];

/**
 * Whether a storage connection string targets a local development emulator
 * (Azurite) rather than a real Azure Storage account. Deliberately strict:
 *
 * - `UseDevelopmentStorage=true` (the SDK's own Azurite shorthand) → local.
 * - Otherwise at least one `*Endpoint=` must be present and EVERY endpoint
 *   present must have a loopback hostname (127.0.0.1, localhost, ::1).
 *   A bare `AccountName=devstoreaccount1` with no endpoint is NOT local: the
 *   SDK would resolve it to *.core.windows.net.
 * - Empty / unparseable → not local.
 */
export function isLocalDevStorage(connectionString: string | undefined | null): boolean {
  if (!connectionString) return false;
  const parts = new Map<string, string>();
  for (const segment of connectionString.split(';')) {
    const idx = segment.indexOf('=');
    if (idx <= 0) continue;
    parts.set(segment.slice(0, idx).trim().toLowerCase(), segment.slice(idx + 1).trim());
  }
  if ((parts.get('usedevelopmentstorage') || '').toLowerCase() === 'true') return true;

  const endpoints = ENDPOINT_KEYS.map((k) => parts.get(k)).filter((v): v is string => !!v);
  if (endpoints.length === 0) return false;
  return endpoints.every((endpoint) => {
    try {
      return LOOPBACK_HOSTS.has(new URL(endpoint).hostname.toLowerCase());
    } catch {
      return false;
    }
  });
}

/**
 * Whether DEV_MODE (which makes validateToken() return a platform admin for
 * every request) is permitted in this process. Returns a reason when refused.
 *
 * DEV_MODE is only honoured when storage is a local emulator AND the process
 * shows no sign of being a deployed container: NODE_ENV=production (set by
 * the runtime Docker stage) or CONTAINER_APP_NAME (injected by Azure
 * Container Apps). The container check closes the gap where DEV_MODE=true
 * with no connection string silently defaults to the Azurite string above.
 */
export function devModeRefusalReason(env: NodeJS.ProcessEnv = process.env, connectionString = STORAGE_CONNECTION_STRING): string | null {
  if (env.DEV_MODE !== 'true') return null;
  if (env.NODE_ENV === 'production') {
    return 'DEV_MODE=true is not allowed when NODE_ENV=production (DEV_MODE disables authentication).';
  }
  if (env.CONTAINER_APP_NAME) {
    return 'DEV_MODE=true is not allowed inside Azure Container Apps (DEV_MODE disables authentication).';
  }
  if (!isLocalDevStorage(connectionString)) {
    return (
      'DEV_MODE=true requires a local Azurite storage connection (UseDevelopmentStorage=true or loopback ' +
      'endpoints). The configured storage looks like a real account — DEV_MODE disables authentication.'
    );
  }
  return null;
}

/** True only when DEV_MODE is set AND permitted (see devModeRefusalReason). */
export const isDevModeAuthBypassAllowed: boolean = isDevMode && devModeRefusalReason() === null;

// Azurite serves plaintext HTTP; @azure/data-tables refuses non-HTTPS
// endpoints unless explicitly told the insecure hop is intentional. Only
// ever relaxed in DEV_MODE (the sole path that targets Azurite) — a real
// Azure Storage endpoint is always HTTPS and unaffected.
const clientOptions = isDevMode ? { allowInsecureConnection: true } : undefined;

// Cache created tables so we only attempt creation once per table per process.
const createdTables = new Set<string>();
const serviceClient = STORAGE_CONNECTION_STRING
  ? TableServiceClient.fromConnectionString(STORAGE_CONNECTION_STRING, clientOptions)
  : null;

/**
 * Lightweight reachability probe for readiness checks. Lists at most one table
 * to confirm the account is reachable. Never throws.
 */
export async function pingStorage(): Promise<StorageHealth> {
  if (!serviceClient) {
    return { configured: false, ok: false, error: 'connection string not configured' };
  }
  try {
    const page = serviceClient.listTables().byPage({ maxPageSize: 1 });
    await page.next();
    return { configured: true, ok: true };
  } catch (error) {
    return { configured: true, ok: false, error: (error as Error).message };
  }
}

export interface StorageHealth {
  /** Whether a connection string is present. */
  configured: boolean;
  /** Whether the storage account responded to a lightweight request. */
  ok: boolean;
  /** Error detail when `ok` is false. */
  error?: string;
}

/**
 * Get a TableClient and auto-create the table if it does not exist.
 */
export async function getTableClient(tableName: string): Promise<TableClient> {
  if (!STORAGE_CONNECTION_STRING) {
    throw new Error('Azure Storage connection string not configured');
  }

  if (!createdTables.has(tableName) && serviceClient) {
    try {
      await serviceClient.createTable(tableName);
    } catch (error: unknown) {
      // Ignore if table already exists; surface other errors.
      const err = error as { statusCode?: number; code?: string };
      if (err?.statusCode !== 409 && err?.code !== 'TableAlreadyExists') {
        throw error;
      }
    }
    createdTables.add(tableName);
  }

  return TableClient.fromConnectionString(STORAGE_CONNECTION_STRING, tableName, clientOptions);
}
