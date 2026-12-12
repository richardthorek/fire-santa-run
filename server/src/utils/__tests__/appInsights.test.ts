// @vitest-environment node
/**
 * Application Insights bootstrap: no-op without a connection string, the v3
 * setup/start chain is called with the intended arguments, and a throwing
 * setup never propagates to the caller.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sdk = vi.hoisted(() => {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  const self = {} as Record<string, unknown>;
  for (const name of [
    'setAutoCollectConsole',
    'setAutoCollectExceptions',
    'setAutoCollectPerformance',
    'setAutoCollectDependencies',
    'setSendLiveMetrics',
    'start',
  ]) {
    chain[name] = vi.fn(() => self);
    self[name] = chain[name];
  }
  return { setup: vi.fn(() => self), chain };
});

vi.mock('applicationinsights', () => ({
  setup: sdk.setup,
}));

async function loadInit() {
  vi.resetModules(); // fresh module state so the `started` guard starts false
  const mod = await import('../appInsights.js');
  return mod.initAppInsights;
}

describe('initAppInsights', () => {
  const originalConnectionString = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalConnectionString === undefined) {
      delete process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;
    } else {
      process.env.APPLICATIONINSIGHTS_CONNECTION_STRING = originalConnectionString;
    }
    vi.restoreAllMocks();
  });

  it('is a no-op when no connection string is set', async () => {
    delete process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;
    const initAppInsights = await loadInit();

    initAppInsights();

    expect(sdk.setup).not.toHaveBeenCalled();
    expect(sdk.chain.start).not.toHaveBeenCalled();
  });

  it('configures the setup/start chain with the expected arguments', async () => {
    const connectionString = 'InstrumentationKey=00000000-0000-0000-0000-000000000000';
    process.env.APPLICATIONINSIGHTS_CONNECTION_STRING = connectionString;
    const initAppInsights = await loadInit();

    initAppInsights();

    expect(sdk.setup).toHaveBeenCalledWith(connectionString);
    expect(sdk.chain.setAutoCollectConsole).toHaveBeenCalledWith(true, true);
    expect(sdk.chain.setAutoCollectExceptions).toHaveBeenCalledWith(true);
    expect(sdk.chain.setAutoCollectPerformance).toHaveBeenCalledWith(false, false);
    expect(sdk.chain.setAutoCollectDependencies).toHaveBeenCalledWith(false);
    expect(sdk.chain.setSendLiveMetrics).toHaveBeenCalledWith(false);
    expect(sdk.chain.start).toHaveBeenCalledTimes(1);
  });

  it('is idempotent: a second call does not set up or start again', async () => {
    process.env.APPLICATIONINSIGHTS_CONNECTION_STRING = 'InstrumentationKey=abc';
    const initAppInsights = await loadInit();

    initAppInsights();
    initAppInsights();

    expect(sdk.setup).toHaveBeenCalledTimes(1);
    expect(sdk.chain.start).toHaveBeenCalledTimes(1);
  });

  it('does not propagate errors from a throwing setup', async () => {
    process.env.APPLICATIONINSIGHTS_CONNECTION_STRING = 'InstrumentationKey=abc';
    const initAppInsights = await loadInit();
    sdk.setup.mockImplementationOnce(() => {
      throw new Error('boom');
    });

    expect(() => initAppInsights()).not.toThrow();
    expect(console.error).toHaveBeenCalled();
  });
});
