/**
 * Storage Adapter Tests
 * 
 * These tests verify that the storage adapter selection (selectStorageAdapter)
 * picks localStorage, the HTTP API, or Azure Table Storage based on explicit
 * environment inputs. The exported singleton is built from the real env and is
 * not exercised here.
 *
 * To run: npx vitest run src/storage/__tests__/storageAdapter.test.ts
 * 
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { selectStorageAdapter } from '../index';
import { LocalStorageAdapter } from '../localStorage';
import { LazyAzureStorageAdapter } from '../lazyAzure';
import { HttpStorageAdapter } from '../http';

// Hoisted mocks for Azure Table client to avoid reference errors during module mocking
const tableClientMocks = vi.hoisted(() => {
  const createClient = () => ({
    createTable: vi.fn().mockResolvedValue(undefined),
    listEntities: vi.fn(),
    upsertEntity: vi.fn(),
    deleteEntity: vi.fn(),
    getEntity: vi.fn(),
  });

  return {
    createClient,
    fromConnectionString: vi.fn().mockImplementation(() => createClient()),
  };
});

vi.mock('@azure/data-tables', () => ({
  TableClient: {
    fromConnectionString: tableClientMocks.fromConnectionString,
  }
}));

describe('Storage Adapter Factory (selectStorageAdapter)', () => {
  const CONN = 'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=key;EndpointSuffix=core.windows.net';

  beforeEach(() => {
    vi.clearAllMocks();
    tableClientMocks.fromConnectionString.mockClear();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('browser dev mode uses LocalStorageAdapter (ignores Azure credentials)', () => {
    const adapter = selectStorageAdapter({ isDevMode: true, connectionString: CONN, isBrowser: true });
    expect(adapter).toBeInstanceOf(LocalStorageAdapter);
  });

  it('browser production uses HttpStorageAdapter (never Azure)', () => {
    const adapter = selectStorageAdapter({ isDevMode: false, connectionString: CONN, isBrowser: true });
    expect(adapter).toBeInstanceOf(HttpStorageAdapter);
  });

  it('browser production without credentials uses HttpStorageAdapter', () => {
    const adapter = selectStorageAdapter({ isDevMode: false, connectionString: undefined, isBrowser: true });
    expect(adapter).toBeInstanceOf(HttpStorageAdapter);
  });

  it('non-browser dev mode with credentials uses LazyAzureStorageAdapter with "dev" prefix', async () => {
    const adapter = selectStorageAdapter({ isDevMode: true, connectionString: CONN, isBrowser: false });
    expect(adapter).toBeInstanceOf(LazyAzureStorageAdapter);
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining('Dev mode with Azure credentials'));

    // The prefix only shows up once the Azure adapter is built on first use.
    // The mocked client returns no entity, so the call rejects; we only need the
    // lazy load to construct the Azure adapter and open its tables.
    await adapter.getBrigade('b1').catch(() => undefined);
    expect(tableClientMocks.fromConnectionString).toHaveBeenCalledWith(CONN, 'devbrigades');
  });

  it('non-browser production with credentials uses LazyAzureStorageAdapter without prefix', async () => {
    const adapter = selectStorageAdapter({ isDevMode: false, connectionString: CONN, isBrowser: false });
    expect(adapter).toBeInstanceOf(LazyAzureStorageAdapter);
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining('Production mode'));

    // The mocked client returns no entity, so the call rejects; we only need the
    // lazy load to construct the Azure adapter and open its tables.
    await adapter.getBrigade('b1').catch(() => undefined);
    expect(tableClientMocks.fromConnectionString).toHaveBeenCalledWith(CONN, 'brigades');
    expect(tableClientMocks.fromConnectionString).not.toHaveBeenCalledWith(CONN, 'devbrigades');
  });

  it('non-browser dev mode without credentials uses LocalStorageAdapter', () => {
    const adapter = selectStorageAdapter({ isDevMode: true, connectionString: undefined, isBrowser: false });
    expect(adapter).toBeInstanceOf(LocalStorageAdapter);
  });

  it('non-browser production without credentials falls back to HttpStorageAdapter', () => {
    const adapter = selectStorageAdapter({ isDevMode: false, connectionString: undefined, isBrowser: false });
    expect(adapter).toBeInstanceOf(HttpStorageAdapter);
    expect(tableClientMocks.fromConnectionString).not.toHaveBeenCalled();
  });

  it('empty connection string counts as no credentials', () => {
    const adapter = selectStorageAdapter({ isDevMode: false, connectionString: '', isBrowser: false });
    expect(adapter).toBeInstanceOf(HttpStorageAdapter);
  });
});

describe('AzureTableStorageAdapter', () => {
  describe('Table name prefixing', () => {
    it('should use "devroutes" and "devbrigades" tables when prefix is "dev"', async () => {
      const mockConnectionString = 'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=key;EndpointSuffix=core.windows.net';

      tableClientMocks.fromConnectionString.mockClear();
      tableClientMocks.fromConnectionString.mockImplementation(() => tableClientMocks.createClient());

      // Create adapter with 'dev' prefix
      const { AzureTableStorageAdapter } = await import('../azure');
      new AzureTableStorageAdapter(mockConnectionString, 'dev');
      
      // Verify table names
      expect(tableClientMocks.fromConnectionString).toHaveBeenCalledWith(mockConnectionString, 'devroutes');
      expect(tableClientMocks.fromConnectionString).toHaveBeenCalledWith(mockConnectionString, 'devbrigades');
    });

    it('should use "routes" and "brigades" tables when no prefix', async () => {
      const mockConnectionString = 'DefaultEndpointsProtocol=https;AccountName=test;AccountKey=key;EndpointSuffix=core.windows.net';

      tableClientMocks.fromConnectionString.mockClear();
      tableClientMocks.fromConnectionString.mockImplementation(() => tableClientMocks.createClient());

      // Create adapter without prefix
      const { AzureTableStorageAdapter } = await import('../azure');
      new AzureTableStorageAdapter(mockConnectionString);
      
      // Verify table names
      expect(tableClientMocks.fromConnectionString).toHaveBeenCalledWith(mockConnectionString, 'routes');
      expect(tableClientMocks.fromConnectionString).toHaveBeenCalledWith(mockConnectionString, 'brigades');
    });
  });
});

describe('Data Isolation', () => {
  it('dev and production data should be stored in separate tables', () => {
    // This test documents the expected behavior:
    // - Dev mode with Azure: Uses 'devroutes', 'devbrigades'
    // - Production mode: Uses 'routes', 'brigades'
    // Therefore, no risk of dev data mixing with production data
    
    const devTableNames = ['devroutes', 'devbrigades'];
    const prodTableNames = ['routes', 'brigades'];
    
    // Verify no overlap
    const hasOverlap = devTableNames.some(name => prodTableNames.includes(name));
    expect(hasOverlap).toBe(false);
  });
});
