import type { IStorageAdapter } from './types';
import { LocalStorageAdapter } from './localStorage';
import { LazyAzureStorageAdapter } from './lazyAzure';
import { HttpStorageAdapter } from './http';

/** Inputs that decide which storage adapter is used. */
export interface StorageEnv {
  /** VITE_DEV_MODE === 'true' */
  isDevMode: boolean;
  /** VITE_AZURE_STORAGE_CONNECTION_STRING (dev-only escape hatch; undefined/empty = none) */
  connectionString: string | undefined;
  /** True when running in a browser (window and document exist). */
  isBrowser: boolean;
}

/**
 * Pick the storage adapter for the given environment.
 *
 * 1. Browser:
 *    - dev  → LocalStorageAdapter (no API needed)
 *    - prod → HttpStorageAdapter('/api') (backend owns Azure Table Storage)
 *
 * 2. Non-browser (e.g. scripts, tests run under Node):
 *    - Azure credentials present → LazyAzureStorageAdapter
 *      (table prefix 'dev' in dev mode, none in prod)
 *    - no credentials → dev: LocalStorageAdapter, prod: HttpStorageAdapter('/api')
 *
 * The Azure SDK is Node-only and must never be used directly in the browser,
 * so the browser never reaches the Azure branch. LazyAzureStorageAdapter keeps
 * the SDK out of the client bundle by loading it on first use.
 */
export function selectStorageAdapter({ isDevMode, connectionString, isBrowser }: StorageEnv): IStorageAdapter {
  if (isBrowser) {
    if (isDevMode) {
      console.info('[Storage] Browser dev mode. Using localStorage adapter.');
      return new LocalStorageAdapter();
    }
    console.info('[Storage] Browser production mode. Using HTTP API adapter.');
    return new HttpStorageAdapter('/api');
  }

  if (connectionString) {
    console.info(
      isDevMode
        ? '[Storage] Dev mode with Azure credentials (non-browser). Using LazyAzureStorageAdapter with dev prefix.'
        : '[Storage] Production mode (non-browser). Using LazyAzureStorageAdapter.',
    );
    return new LazyAzureStorageAdapter(connectionString, isDevMode ? 'dev' : undefined);
  }

  if (isDevMode) {
    console.info('[Storage] Dev mode (non-browser). Using localStorage adapter.');
    return new LocalStorageAdapter();
  }
  console.info('[Storage] Production mode (non-browser) without credentials. Using HTTP API adapter.');
  return new HttpStorageAdapter('/api');
}

// Export singleton instance
export const storageAdapter = selectStorageAdapter({
  isDevMode: import.meta.env.VITE_DEV_MODE === 'true',
  connectionString: import.meta.env.VITE_AZURE_STORAGE_CONNECTION_STRING,
  isBrowser: typeof window !== 'undefined' && typeof document !== 'undefined',
});

// Export types for consumers
export type { IStorageAdapter, Brigade } from './types';
